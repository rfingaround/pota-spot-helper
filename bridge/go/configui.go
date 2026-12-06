package main

// configui.go — the bridge's settings page, served by the bridge itself.
//
// WHY SERVED BY THE BRIDGE, AND NOT A CHROME EXTENSION PAGE
//
// A page served from the same origin as the API it edits needs no token, no CORS
// exception and no shared secret: the browser's own same-origin policy is the
// protection. That is not a convenience, it is the point — the alternative
// (letting the extension POST config to loopback) means any web page can too.
//
// The two things that make it actually safe:
//
//   1. No Access-Control-Allow-Origin on /api/config. A hostile page cannot read
//      it, and a JSON POST is not a "simple request", so the preflight fails and
//      the browser blocks the write before it happens.
//   2. hostAllowed() on every request — the DNS rebinding fix. See configfile.go.
//
// The UI is a single HTML string with no framework and no external assets, so
// there is nothing to install and nothing to fetch.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

const configPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>POTA Spot Helper — bridge settings</title>
<style>
  :root { --ink:#1a1a1a; --dim:#5a5a5a; --line:#e2e2e2; --bg:#fbfaf8; --accent:#1867c0; }
  @media (prefers-color-scheme:dark){
    :root { --ink:#e8e6e3; --dim:#a09c97; --line:#33302c; --bg:#191817; --accent:#7fb3a3; }
  }
  * { box-sizing:border-box }
  body {
    margin:0; padding:2rem 1rem; background:var(--bg); color:var(--ink);
    font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  }
  main { max-width:44rem; margin:0 auto }
  h1 { font-size:1.3rem; margin:0 0 .2rem }
  .sub { color:var(--dim); margin:0 0 1.6rem }
  fieldset { border:1px solid var(--line); border-radius:6px; margin:0 0 1.2rem; padding:.9rem 1rem }
  legend { padding:0 .4rem; color:var(--dim); font-size:.85rem; text-transform:uppercase; letter-spacing:.05em }
  label { display:block; margin:.7rem 0 }
  label:first-of-type { margin-top:.2rem }
  label > span { display:block; font-size:.88rem; color:var(--dim); margin-bottom:.15rem }
  input[type=text] {
    width:100%; padding:.4rem .5rem; border:1px solid var(--line); border-radius:4px;
    background:transparent; color:inherit; font:inherit;
  }
  input[type=text]:focus { outline:2px solid var(--accent); border-color:var(--accent) }
  .row { display:flex; gap:.7rem }
  .row label { flex:1 }
  .check { display:flex; align-items:center; gap:.5rem; margin:.5rem 0 }
  .check span { color:inherit; font-size:1rem; margin:0 }
  .hint { font-size:.85rem; color:var(--dim); margin:.2rem 0 .6rem }
  .over { border-left:3px solid #f9a825; padding-left:.6rem; margin:.4rem 0 .8rem;
          font-size:.85rem; color:var(--dim) }
  code { font-family:ui-monospace,Menlo,Consolas,monospace;
         background:rgba(128,128,128,.12); padding:0 .25rem; border-radius:3px }
  .actions { display:flex; align-items:center; gap:.8rem; margin-top:1.4rem }
  button { font:inherit; padding:.45rem 1.1rem; border-radius:4px; cursor:pointer;
           border:1px solid var(--accent); background:var(--accent); color:#fff }
  button.ghost { background:transparent; color:var(--accent) }
  button:disabled { opacity:.6; cursor:default }
  #status { font-size:.9rem }
  #status.ok { color:#2e7d32 }
  #status.err { color:#c62828 }
  .warn { background:#fff8e1; border-left:3px solid #f9a825; padding:.6rem .8rem;
          border-radius:3px; font-size:.9rem; margin-bottom:1.2rem }
</style>
</head>
<body>
<main>
  <h1>POTA Spot Helper — bridge</h1>
  <p class="sub">Settings for this machine. The file is the source of truth;
     command-line flags override it, and any override is shown below the field.</p>

  <div id="banner"></div>

  <form id="form">
    <fieldset>
      <legend>Logger</legend>
      <label>
        <span>Log target</span>
        <select id="log_target" style="width:100%;padding:.4rem;border-radius:4px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit">
          <option value="">— logging off —</option>
        </select>
      </label>
      <div class="hint">Which logger to send QSOs to. Each speaks a different protocol.</div>
      <div id="over_log_target"></div>

      <label>
        <span>Log address (host:port)</span>
        <input type="text" id="log_addr" placeholder="127.0.0.1:12060" spellcheck="false">
      </label>
      <div class="hint">Leave empty to use the target's default port where it has one.</div>
      <div id="over_log_addr"></div>
    </fieldset>

    <fieldset>
      <legend>Rig</legend>
      <label>
        <span>Rig control</span>
        <select id="rig_control" style="width:100%;padding:.4rem;border-radius:4px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit">
          <option value="rigctld">rigctld — cross-platform, any Hamlib rig</option>
          <option value="aclog">AC Log — Windows only, keeps AC Log in sync</option>
        </select>
      </label>
      <div id="over_rig_control"></div>

      <label>
        <span>rigctld address</span>
        <input type="text" id="rigctld" placeholder="127.0.0.1:4532" spellcheck="false">
      </label>
      <div id="over_rigctld"></div>

      <label>
        <span>AC Log address (only used when rig control is AC Log)</span>
        <input type="text" id="aclog_addr" placeholder="127.0.0.1:1100" spellcheck="false">
      </label>
      <div id="over_aclog_addr"></div>
    </fieldset>

    <fieldset>
      <legend>Bridge</legend>
      <label>
        <span>Listen address</span>
        <input type="text" id="http_addr" placeholder="127.0.0.1:8730" spellcheck="false">
      </label>
      <div class="hint">Changing this needs a restart — the bridge is already
        listening on the old one.</div>
      <div id="over_http_addr"></div>

      <div class="check">
        <input type="checkbox" id="dry_run">
        <span>Dry run — log the commands, never write to the rig or a logger</span>
      </div>
      <div id="over_dry_run"></div>
    </fieldset>

    <div class="actions">
      <button type="submit" id="save">Save</button>
      <button type="button" class="ghost" id="reload">Reload from file</button>
      <span id="status"></span>
    </div>
  </form>
</main>

<script>
const FIELDS = ["log_target","log_addr","rig_control","rigctld","aclog_addr","http_addr","dry_run"];
let state = null;

const $ = (id) => document.getElementById(id);
const setStatus = (msg, kind) => {
  const el = $("status");
  el.textContent = msg;
  el.className = kind || "";
};

function fillTargets(available) {
  const sel = $("log_target");
  for (const name of (available || [])) {
    const o = document.createElement("option");
    o.value = name;
    o.textContent = name;
    sel.appendChild(o);
  }
}

function render() {
  const c = state.config || {};
  $("log_target").value = c.log_target || "";
  $("log_addr").value = c.log_addr || "";
  $("rig_control").value = c.rig_control || "rigctld";
  $("rigctld").value = c.rigctld || "";
  $("aclog_addr").value = c.aclog_addr || "";
  $("http_addr").value = c.http_addr || "";
  $("dry_run").checked = !!c.dry_run;

  // Say which fields a flag is forcing. A setting that looks editable but is
  // ignored is worse than one that is absent.
  for (const f of FIELDS) {
    const box = $("over_" + f);
    if (!box) continue;
    const why = (state.overrides || {})[f];
    box.innerHTML = why
      ? '<div class="over">Overridden by a command-line flag: <code>' + why + "</code>. " +
        "Edit the flag to change this, not this page.</div>"
      : "";
  }

  const banner = $("banner");
  banner.innerHTML = "";
  if (state.restart_needed) {
    banner.innerHTML =
      '<div class="warn"><strong>Restart needed.</strong> The listen address changed; ' +
      "the bridge is still on the old one until it is restarted.</div>";
  }
  if (state.config_file_writable === false) {
    banner.innerHTML +=
      '<div class="warn">The config file is not writable: <code>' +
      (state.config_file || "?") + "</code>. Settings cannot be saved.</div>";
  }
}

async function load() {
  const r = await fetch("/api/config");
  state = await r.json();
  fillTargets(state.log_targets);
  render();
  setStatus("loaded");
}

$("reload").addEventListener("click", load);

$("form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("save").disabled = true;
  setStatus("saving…");

  const body = {
    log_target: $("log_target").value,
    log_addr: $("log_addr").value.trim(),
    rig_control: $("rig_control").value,
    rigctld: $("rigctld").value.trim(),
    aclog_addr: $("aclog_addr").value.trim(),
    http_addr: $("http_addr").value.trim(),
    dry_run: $("dry_run").checked
  };

  try {
    const r = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const out = await r.json();
    if (!r.ok || out.ok === false) {
      setStatus(out.error || ("save failed (" + r.status + ")"), "err");
    } else {
      state = out;
      fillTargetsReset();
      render();
      setStatus(out.restart_needed
        ? "saved — restart the bridge to apply the listen address"
        : "saved and applied", "ok");
    }
  } catch (err) {
    setStatus("save failed: " + err, "err");
  } finally {
    $("save").disabled = false;
  }
});

// The target list is rebuilt rather than appended to, so a reload does not
// duplicate the options.
function fillTargetsReset() {
  const sel = $("log_target");
  const keep = sel.value;
  while (sel.options.length > 1) sel.remove(1);
  fillTargets(state.log_targets);
  sel.value = keep;
}

load();
</script>
</body>
</html>
`

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

// handleConfigPage serves the UI. Same origin as the API, so the browser's own
// rules protect both.
func handleConfigPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	// No CORS header. Nothing outside this origin should read this.
	fmt.Fprint(w, configPage)
}

// handleConfigGet returns the current config, the available log targets, and
// which fields a flag is overriding.
func handleConfigGet(w http.ResponseWriter, r *http.Request) {
	payload := map[string]any{
		"config":      currentConfig(),
		"log_targets": strings.Split(adapterNames(), ", "),
		"overrides":   overrides,
		"config_file": cfg.configPath,
	}
	payload["config_file_writable"] = configWritable(cfg.configPath)
	writeJSONNoCORS(w, http.StatusOK, payload)
}

// handleConfigPost writes the file and applies what can be applied.
func handleConfigPost(w http.ResponseWriter, r *http.Request) {
	var incoming bridgeConfig
	if err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
		writeJSONNoCORS(w, http.StatusBadRequest, map[string]any{
			"ok": false, "error": "bad JSON: " + err.Error(),
		})
		return
	}

	// Validate before writing, so a typo cannot leave a config the next start
	// refuses to load.
	if incoming.LogTarget != "" {
		if _, ok := adapters[incoming.LogTarget]; !ok {
			writeJSONNoCORS(w, http.StatusBadRequest, map[string]any{
				"ok":    false,
				"error": fmt.Sprintf("unknown log target %q (have: %s)", incoming.LogTarget, adapterNames()),
			})
			return
		}
	}
	if incoming.RigControl != "" && incoming.RigControl != "rigctld" && incoming.RigControl != "aclog" {
		writeJSONNoCORS(w, http.StatusBadRequest, map[string]any{
			"ok": false, "error": `rig_control must be "rigctld" or "aclog"`,
		})
		return
	}

	before := cfg.httpAddr
	if err := saveConfig(cfg.configPath, incoming); err != nil {
		writeJSONNoCORS(w, http.StatusInternalServerError, map[string]any{
			"ok": false, "error": "could not write " + cfg.configPath + ": " + err.Error(),
		})
		return
	}

	// Apply, then re-apply any flag overrides so a flag still wins over the file.
	applyConfig(incoming)
	reapplyOverrides()

	restart := cfg.httpAddr != before
	say("config saved by %s%s", r.RemoteAddr, map[bool]string{true: " (restart needed)", false: ""}[restart])

	payload := map[string]any{
		"ok":             true,
		"config":         currentConfig(),
		"log_targets":    strings.Split(adapterNames(), ", "),
		"overrides":      overrides,
		"config_file":    cfg.configPath,
		"restart_needed": restart,
	}
	payload["config_file_writable"] = configWritable(cfg.configPath)
	writeJSONNoCORS(w, http.StatusOK, payload)
}

// configWritable reports whether the file can be written, so the UI can say so
// before someone fills in a form and loses it.
func configWritable(path string) bool {
	if path == "" {
		return false
	}
	f, err := osOpenAppend(path)
	if err != nil {
		// The file may not exist yet; test the directory instead.
		return dirWritable(filepathDir(path))
	}
	f.Close()
	return true
}

// writeJSONNoCORS is writeJSON without the CORS header, for the config paths.
//
// The absence is deliberate and load-bearing: with it, any page could read the
// bridge's settings. Without it, only this origin can.
func writeJSONNoCORS(w http.ResponseWriter, code int, payload any) {
	body, _ := json.MarshalIndent(payload, "", "  ")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	w.Write(body)
}
