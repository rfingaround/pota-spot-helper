const DEFAULTS = {
  bridgeUrl: "http://127.0.0.1:8730",
  dryRun: true,
  redactCallsigns: true,
  digitalModePolicy: "set",
  myCall: "",
  myGridsquare: "",
  txPower: "",
  myLocation: "",
  respotTemplate: "",
  loggingEnabled: true
};

const $ = (id) => document.getElementById(id);
const status = (msg) => { $("status").textContent = msg; };

async function load() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  $("bridgeUrl").value = s.bridgeUrl;
  $("dryRun").checked = !!s.dryRun;
  $("redactCallsigns").checked = s.redactCallsigns !== false;
  $("digitalModePolicy").value = s.digitalModePolicy || "set";
  $("myCall").value = s.myCall || "";
  $("myGridsquare").value = s.myGridsquare || "";
  $("txPower").value = s.txPower || "";
  $("myLocation").value = s.myLocation || "";
  $("respotTemplate").value = s.respotTemplate || "";
  updateRespotPreview();
  $("loggingEnabled").checked = s.loggingEnabled !== false;
}

/**
 * Show what the template produces, using the current field values.
 *
 * Uses the same expandTemplate the dialog uses — a preview that reimplements the
 * expansion is a preview that can disagree with the real thing.
 */
function updateRespotPreview() {
  const el = $("respotPreview");
  if (!el) return;
  const sample = {
    rstSent: "59",
    rstRcvd: "59",
    callsign: "N0CALL",
    ref: "US-0001",
    band: "20M",
    mode: "SSB",
    freqKhz: 14250,
    comment: $("previewComment") ? $("previewComment").value.trim() : ""
  };
  el.textContent = buildRespotComment(sample, {
    myCall: $("myCall").value.trim().toUpperCase() || "MYCALL",
    myGridsquare: $("myGridsquare").value.trim().toUpperCase() || "FN20",
    myLocation: $("myLocation").value.trim() || "NJ",
    respotTemplate: $("respotTemplate").value.trim()
  });
}

for (const id of ["myCall", "myGridsquare", "myLocation", "respotTemplate"]) {
  const el = $(id);
  if (el) el.addEventListener("input", updateRespotPreview);
}

async function save() {
  const bridgeUrl = $("bridgeUrl").value.trim() || DEFAULTS.bridgeUrl;
  const dryRun = $("dryRun").checked;
  const redactCallsigns = $("redactCallsigns").checked;
  const digitalModePolicy = $("digitalModePolicy").value;
  // Uppercase: callsigns are case-insensitive and a logger stores whatever it is
  // given, so normalise here rather than in every adapter.
  const myCall = $("myCall").value.trim().toUpperCase();
  const myGridsquare = $("myGridsquare").value.trim().toUpperCase();
  // Not uppercased and not normalised: power is free text ("5", "100", "5W")
  // and the operator's own wording is what goes in the log.
  const txPower = $("txPower").value.trim();
  const myLocation = $("myLocation").value.trim();
  const respotTemplate = $("respotTemplate").value.trim();
  const loggingEnabled = $("loggingEnabled").checked;
  await chrome.storage.sync.set({
    bridgeUrl,
    dryRun,
    redactCallsigns,
    digitalModePolicy,
    myCall,
    myGridsquare,
    txPower,
    myLocation,
    respotTemplate,
    loggingEnabled
  });
  status(
    `saved: ${bridgeUrl}  dryRun=${dryRun}  redact=${redactCallsigns}  ` +
      `ft8=${digitalModePolicy}  myCall=${myCall || "(unset)"}  log=${loggingEnabled}`
  );
}

/**
 * Open the bridge's settings page.
 *
 * It is served BY the bridge, so the URL is the bridge URL — no path to guess and
 * nothing to keep in step. Opens in a new tab: this page may have unsaved edits,
 * and navigating away would lose them.
 *
 * ONE CHECK FIRST, and it exists because of a real report: a user running the
 * Python reference bridge (pota-bridge.py) clicked this and got a raw
 * `{"error": "unknown path"}` in a new tab. That bridge has no settings page at
 * all — it is configured by command-line flags — so the link promised a page that
 * does not exist on it.
 *
 * So: look at what the bridge actually serves at its root. HTML means a settings
 * page and the tab opens. Anything else means there is no page there, and saying
 * so here is far better than opening a tab that answers a question nobody asked.
 */
$("bridgecfg").addEventListener("click", async (ev) => {
  ev.preventDefault();
  const url = $("bridgeUrl").value.trim() || DEFAULTS.bridgeUrl;

  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    // Cannot tell "the bridge is down" from "this extension is not allowed to
    // fetch that address" — host_permissions cover loopback, so a bridge on a
    // LAN address fails here while working perfectly in a tab. Both are answered
    // by opening the tab, which is what this link did before the check existed.
    window.open(url, "_blank", "noopener");
    status(
      `Could not check ${url} from here, so the settings page was opened in a tab.\n\n` +
      `If that tab shows an error, the bridge is not running. If it shows raw JSON,\n` +
      `it is the reference bridge (pota-bridge.py), which has no settings page —\n` +
      `the shipped Go bridge is the one that does.`
    );
    return;
  }

  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (type.includes("text/html")) {
    window.open(url, "_blank", "noopener");
    return;
  }

  // Not a settings page, and we could reach it — so this is the reference bridge,
  // or something else entirely. Say which bridge has the page, because the fix
  // depends on it: the Go bridge is the one that ships.
  let why = "";
  try {
    const body = await res.json();
    if (body && body.note) why = "\n\n" + body.note;
  } catch (err) {
    /* not JSON either — the generic message below is still correct */
  }
  status(
    `No settings page at ${url} (HTTP ${res.status}).${why}\n\n` +
    `This bridge is configured by command-line flags only. The shipped Go bridge\n` +
    `serves a settings page here instead — see the release downloads.`
  );
});

async function test() {
  const url = ($("bridgeUrl").value.trim() || DEFAULTS.bridgeUrl) + "/health";
  status("testing " + url + " …");
  try {
    const res = await fetch(url);
    const body = await res.json();
    status(`OK ${res.status}\n${JSON.stringify(body, null, 2)}`);
  } catch (err) {
    status(
      `FAILED: ${err}\n\n` +
      `Most likely the bridge is not running.\n` +
      // `--port` on purpose: Go's flag package accepts one dash or two, and the
      // Python bridge accepts only two. So this one form is right for either.
      `Start it with:  pota-bridge --port 8730`
    );
  }
}

$("save").addEventListener("click", save);
$("test").addEventListener("click", test);
load();
