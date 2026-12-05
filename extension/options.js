const DEFAULTS = {
  bridgeUrl: "http://127.0.0.1:8730",
  dryRun: true,
  redactCallsigns: true,
  digitalModePolicy: "set"
};

const $ = (id) => document.getElementById(id);
const status = (msg) => { $("status").textContent = msg; };

async function load() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  $("bridgeUrl").value = s.bridgeUrl;
  $("dryRun").checked = !!s.dryRun;
  $("redactCallsigns").checked = s.redactCallsigns !== false;
  $("digitalModePolicy").value = s.digitalModePolicy || "set";
}

async function save() {
  const bridgeUrl = $("bridgeUrl").value.trim() || DEFAULTS.bridgeUrl;
  const dryRun = $("dryRun").checked;
  const redactCallsigns = $("redactCallsigns").checked;
  const digitalModePolicy = $("digitalModePolicy").value;
  await chrome.storage.sync.set({
    bridgeUrl,
    dryRun,
    redactCallsigns,
    digitalModePolicy
  });
  status(`saved: ${bridgeUrl}  dryRun=${dryRun}  redact=${redactCallsigns}  ft8=${digitalModePolicy}`);
}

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
