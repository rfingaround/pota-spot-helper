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
 */
$("bridgecfg").addEventListener("click", (ev) => {
  ev.preventDefault();
  const url = $("bridgeUrl").value.trim() || DEFAULTS.bridgeUrl;
  window.open(url, "_blank", "noopener");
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
      `Start it with:  pota-bridge.py --port 8730`
    );
  }
}

$("save").addEventListener("click", save);
$("test").addEventListener("click", test);
load();
