/*
 * popup.js — the two switches, a readout of what the bridge thinks, the debug
 * log, and Report Issue.
 *
 * IMPORTANT: there are TWO dry runs and they are different things:
 *   - this one (extension setting) decides whether the extension even sends
 *     a request;
 *   - the bridge's own --dry-run decides whether the bridge writes to rigctld.
 * Either one being on means nothing moves. The readout below shows both.
 */

const DEFAULTS = {
  bridgeUrl: "http://127.0.0.1:8730",
  dryRun: true,
  enabled: true,
  myCall: "",
  loggingEnabled: true
};
const DEBUG_CAP = 50;

// ---------------------------------------------------------------------------
// ONE PLACE for the project's URLs — kept in step with about.js.
// ---------------------------------------------------------------------------
const LINKS = {
  site: "https://rfingaround.com/pota-spot-helper/",
  repo: "https://github.com/rfingaround/pota-spot-helper",
  issues: "https://github.com/rfingaround/pota-spot-helper/issues"
};

const manifestName = () => chrome.runtime.getManifest().name;

// ---------------------------------------------------------------------------
// Report Issue — copy only. No destination, no navigation, no transmission.
//
// DECISION (operator, 2026-12-05): the button puts the report on the clipboard
// and stops there. The user creates the report wherever they want it.
//
// Why this is the right shape, not a placeholder:
//
//   * the extension TRANSMITS NOTHING. Nothing to disclose, nothing to leak;
//   * the user sees exactly what they are about to post, before posting it;
//   * no tracker to pick, no account, no token, no rate limiting, no moderation
//     queue, and nothing to maintain at any number of users;
//   * it works for email, an issue tracker, a Slack message or a text file.
//
// If a destination is ever wanted, this is the place: build a URL from a
// REPORT_TARGET block and chrome.tabs.create it. Do NOT put the body in a URL —
// it is 1-2 KB and percent-encoding triples it, past the ~8 KB limit.
// ---------------------------------------------------------------------------

/** The report body, exactly as it goes on the clipboard. */
function reportIntro() {
  return `<!--
  POTA Spot Helper bug report.

  Fill in "What happened", then paste this whole thing wherever you are filing
  the report. It was copied to your clipboard.

  Read it first: it contains pota.app spot data — callsigns, park references and
  frequencies. Callsigns are masked by default; turn that off in Settings only if
  you are sure. Remove anything else you would not post publicly.
-->
`;
}

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Status readout
// ---------------------------------------------------------------------------
async function render() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  $("enabled").checked = s.enabled !== false;
  $("dryRun").checked = !!s.dryRun;

  const lines = [`bridge: ${s.bridgeUrl}`];

  try {
    const res = await fetch(s.bridgeUrl + "/health");
    const h = await res.json();
    lines.push(`bridge: up`);
    lines.push(`rig: ${h.rig_power ?? "?"}`);
    lines.push(
      `bridge dry run: ${h.dry_run ? "ON" : "off"}` +
        (h.dry_run ? "  ← will NOT move the rig" : "")
    );
    const lg = h.logging || {};
    lines.push(
      `QSO logging: ${lg.configured ? `${lg.target} → ${lg.address}` : "not configured"}`
    );
    if (!lg.configured && lg.available) {
      lines.push(`  (bridge supports: ${lg.available})`);
    }
    // The CW transmitter offset changes where the radio actually transmits, so it
    // is shown here rather than left to be discovered from a signal report.
    const xit = h.cw_xit || {};
    if (xit.enabled) {
      lines.push(`CW XIT: ${xit.offset_hz > 0 ? "+" : ""}${xit.offset_hz} Hz on a CW tune`);
      if (xit.available === false) {
        lines.push(`  ← not available: needs rig control = rigctld`);
      } else if (xit.supported === "no") {
        lines.push(`  ← this rig reports no XIT function`);
      } else if (xit.supported === "unknown") {
        lines.push(`  ← rig XIT support could not be determined`);
      }
    } else {
      lines.push(`CW XIT: off`);
    }
  } catch (err) {
    lines.push(`bridge: UNREACHABLE`);
    // Not "is pota-bridge.py running?" — the shipped bridge is the Go one, and
    // naming the reference implementation here sent people to a bridge with no
    // settings page and a different set of flags.
    lines.push(`  is the bridge running?`);
  }

  lines.push(
    `extension dry run: ${s.dryRun ? "ON" : "off"}` +
      (s.dryRun ? "  ← will NOT send" : "")
  );
  lines.push(`my callsign: ${s.myCall || "(unset — Log button hidden)"}`);

  $("state").textContent = lines.join("\n");
}

// ---------------------------------------------------------------------------
// Debug log
// ---------------------------------------------------------------------------
function fmtTime(ms) {
  const d = new Date(ms);
  return d.toTimeString().slice(0, 8);
}

async function renderLog() {
  const stored = await chrome.storage.local.get("debugLog");
  const entries = stored.debugLog || [];
  $("cap").textContent = DEBUG_CAP;
  if (!entries.length) {
    $("log").textContent = "(nothing logged yet — click a Tune button)";
    return entries;
  }
  $("log").textContent = entries
    .map((e) => {
      const detail = e.detail ? " " + JSON.stringify(e.detail) : "";
      return `${fmtTime(e.t)} ${e.kind}${detail}`;
    })
    .join("\n");
  $("log").scrollTop = $("log").scrollHeight;
  return entries;
}

$("toggleLog").addEventListener("click", async () => {
  const box = $("logbox");
  const showing = box.style.display === "block";
  box.style.display = showing ? "none" : "block";
  $("toggleLog").textContent = showing ? "Show debug log" : "Hide debug log";
  if (!showing) await renderLog();
});

// ---------------------------------------------------------------------------
// Report Issue
//
// A report has to be actionable on its own. That means the environment block
// below is gathered automatically — rig, Hamlib, browser, extension, time — so
// the person reading it does not have to ask "what rig?" and wait a day.
//
// Everything here is gathered defensively: if the bridge is down, the report
// still builds, with the fields that could not be read marked as such. A report
// you cannot send because the thing that broke is what gathers the report is
// worse than useless.
// ---------------------------------------------------------------------------

async function gatherEnv() {
  const env = {
    extension: chrome.runtime.getManifest().version,
    browser: navigator.userAgent,
    platform: navigator.platform || "(not reported)",
    when: new Date().toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    bridgeUrl: null,
    bridgeVersion: null,
    rigPower: null,
    bridgeDryRun: null,
    hamlib: null,
    rigModel: null,
    rigManufacturer: null,
    rigBackend: null,
    rigPort: null,
    bridgeError: null
  };

  const s = await chrome.storage.sync.get(DEFAULTS);
  env.bridgeUrl = s.bridgeUrl;
  env.extensionDryRun = !!s.dryRun;

  try {
    const res = await fetch(s.bridgeUrl + "/health");
    const h = await res.json();
    env.bridgeVersion = h.bridge_version ?? null;
    env.rigPower = h.rig_power ?? null;
    env.bridgeDryRun = h.dry_run ?? null;
    const rig = h.rig || {};
    env.hamlib = rig.hamlib_version ?? null;
    env.rigModel = rig.model_name ?? null;
    env.rigManufacturer = rig.manufacturer ?? null;
    env.rigBackend = rig.backend_version ?? null;
    env.rigPort = rig.port_type ?? null;
    // Also surface the settings that change behaviour, so a report explains
    // itself without a follow-up question.
    env.redactCallsigns = s.redactCallsigns !== false;
    env.digitalModePolicy = s.digitalModePolicy || "set";
    env.myCallSet = !!s.myCall;
    env.loggingEnabled = s.loggingEnabled !== false;
    env.loggingConfigured = !!(h.logging && h.logging.configured);
    env.loggingTarget = (h.logging && h.logging.target) || null;
  } catch (err) {
    env.bridgeError = String(err);
  }

  return env;
}

function envBlock(e) {
  const rows = [
    ["extension", `v${e.extension}`],
    ["browser", e.browser],
    ["platform", e.platform],
    ["when", `${e.when} (${e.timezone})`],
    ["bridge", e.bridgeError ? `UNREACHABLE — ${e.bridgeError}` : `${e.bridgeUrl} (v${e.bridgeVersion})`],
    ["bridge dry run", e.bridgeDryRun],
    ["extension dry run", e.extensionDryRun],
    ["rig power", e.rigPower],
    ["hamlib", e.hamlib],
    ["rig", [e.rigManufacturer, e.rigModel].filter(Boolean).join(" ") || null],
    ["rig backend", e.rigBackend],
    ["rig port", e.rigPort],
    ["callsigns redacted", e.redactCallsigns],
    ["FT8/FT4 policy", e.digitalModePolicy],
    ["my callsign set", e.myCallSet],
    ["logging enabled", e.loggingEnabled],
    ["logging configured", e.loggingConfigured],
    ["log target", e.loggingTarget]
  ];
  return rows
    .map(([k, v]) => `- **${k}:** ${v === null || v === undefined ? "_(not available)_" : v}`)
    .join("\n");
}

async function buildReport() {
  const env = await gatherEnv();
  const entries = await renderLog();

  // Last few lines, as asked. 20 is enough to show a click, its request and its
  // response, with room for the events either side.
  const recent = (entries || []).slice(-20);
  const logText = recent.length
    ? recent
        .map((e) => {
          const detail = e.detail ? " " + JSON.stringify(e.detail) : "";
          return `${new Date(e.t).toISOString()} ${e.kind}${detail}`;
        })
        .join("\n")
    : "(no events logged)";

  return `${reportIntro()}
## What happened

<!-- What did you do, what did you expect, what happened instead? -->



## Environment

${envBlock(env)}


## Debug log (last ${recent.length})

\`\`\`
${logText}
\`\`\`

---

_${manifestName()} v${chrome.runtime.getManifest().version} — ${LINKS.site}_

_Not affiliated with or endorsed by Parks on the Air, Inc._
`;
}

$("report").addEventListener("click", async (e) => {
  e.preventDefault();
  const body = await buildReport();

  // Copy and stop. Nothing is transmitted and nothing is opened — the user
  // decides where the report goes.
  try {
    await navigator.clipboard.writeText(body);
    $("report").textContent = "Copied — paste it into your report";
  } catch (err) {
    console.warn("[POTA Spot Helper] clipboard write failed:", err);
    $("report").textContent = "Copy failed — see console";
  }
  setTimeout(() => ($("report").textContent = "Copy report to clipboard"), 5000);
});

$("opts").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

$("enabled").addEventListener("change", async (e) => {
  // content.js listens to storage.onChanged, so no reload is needed.
  await chrome.storage.sync.set({ enabled: e.target.checked });
  render();
});

$("dryRun").addEventListener("change", async (e) => {
  await chrome.storage.sync.set({ dryRun: e.target.checked });
  render();
});

render();
