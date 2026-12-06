/*
 * background.js — MV3 service worker.
 *
 * Holds the bridge URL so the page never learns it, and does the actual fetch.
 * Fire-and-forget: one request per click, no persistent connection. That keeps
 * us clear of the service-worker lifetime problem entirely.
 *
 * See the topic's plugin-design.md for why the bridge exists at all:
 * extensions speak HTTP/WebSocket, rigctld speaks raw TCP.
 */

const DEFAULTS = {
  bridgeUrl: "http://127.0.0.1:8730",
  dryRun: true,
  myCall: "",
  loggingEnabled: true
};

// ---------------------------------------------------------------------------
// Debug log — a ring buffer of the last DEBUG_CAP events.
//
// Lives in the SERVICE WORKER, not the content script, so there is one writer
// and no read-modify-write race between contexts. content.js sends events here
// by message. Popup reads them back.
//
// Bounded on purpose: a debug log that grows without limit is a liability, and
// "the last N events" is what actually answers "what just happened?".
//
// PRIVACY: entries contain callsigns, park references and frequencies. It is a
// local file on the operator's own machine, never sent anywhere automatically —
// but that is worth knowing before pasting one into a public issue.
// ---------------------------------------------------------------------------
const DEBUG_CAP = 50;
const DEBUG_KEY = "debugLog";

async function logEvent(kind, detail) {
  try {
    const stored = await chrome.storage.local.get(DEBUG_KEY);
    const entries = stored[DEBUG_KEY] || [];
    entries.push({ t: Date.now(), kind, detail });
    while (entries.length > DEBUG_CAP) entries.shift();
    await chrome.storage.local.set({ [DEBUG_KEY]: entries });
  } catch (err) {
    // Never let logging break a tune.
    console.warn("[POTA Spot Helper] could not write debug log:", err);
  }
}

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;

  // A debug log line from the content script. Fire and forget.
  // Note: type is "trace" — "log" is the QSO-logging message below.
  if (msg.type === "trace") {
    logEvent(msg.kind, msg.detail);
    return false;
  }

  // A capabilities query from the content script. It CANNOT fetch /health
  // itself: pota.app is HTTPS and the bridge is HTTP, so a content-script fetch
  // is blocked as mixed content. Same reason /tune and /log go through here.
  if (msg.type === "health") {
    (async () => {
      const settings = await getSettings();
      try {
        const res = await fetch(settings.bridgeUrl + "/health");
        const h = await res.json();
        sendResponse({ ok: true, health: h });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg.type !== "tune" && msg.type !== "log") return false;

  // Everything below is async, and a throw inside it used to mean NO reply at
  // all — which the content script reports as "no reply from the extension",
  // hiding the actual cause. A listener that can fail silently is a listener
  // whose bugs take an hour to find, so every path here now ends in a
  // sendResponse.
  (async () => {
    let settings;
    try {
      settings = await getSettings();
    } catch (err) {
      logEvent("settings.error", { error: String(err) });
      sendResponse({ ok: false, error: "could not read settings: " + err });
      return;
    }

    // -----------------------------------------------------------------------
    // QSO logging. The bridge does the actual work — a browser extension cannot
    // send UDP, which several loggers need.
    // -----------------------------------------------------------------------
    if (msg.type === "log") {
      const payload = {
        callsign: msg.callsign,
        mycall: settings.myCall || "",
        band: msg.band,
        hz: msg.hz,
        mode: msg.mode,
        ref: msg.ref,
        park_name: msg.parkName || "",
        rst_sent: msg.rstSent || "",
        rst_rcvd: msg.rstRcvd || "",
        tx_power: msg.txPower || "",
        comment: msg.comment || ""
      };

      if (settings.dryRun) {
        logEvent("log.dryrun", payload);
        console.log("[POTA Spot Helper] DRY RUN — would log:", payload);
        sendResponse({ ok: true, dryRun: true, sent: payload });
        return;
      }

      if (!payload.mycall) {
        logEvent("log.error", { error: "no callsign set" });
        sendResponse({ ok: false, error: "set your callsign in Settings first" });
        return;
      }

      logEvent("log.request", { url: settings.bridgeUrl, ...payload });
      try {
        const res = await fetch(settings.bridgeUrl + "/log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const body = await res.json().catch(() => ({}));
        logEvent("log.response", {
          status: res.status,
          ok: body.ok,
          target: body.target,
          error: body.error
        });
        sendResponse({ ok: res.ok && body.ok !== false, status: res.status, ...body });
      } catch (err) {
        logEvent("log.error", { url: settings.bridgeUrl, error: String(err) });
        sendResponse({ ok: false, error: String(err), hint: "is the bridge running?" });
      }
      return;
    }
    const payload = {
      hz: msg.hz,
      mode: msg.mode,
      band: msg.band,
      callsign: msg.callsign,
      ref: msg.ref,
      spotId: msg.spotId
    };

    // No xit in the request: the offset is a BRIDGE setting, not an extension
    // one. The extension cannot know it, and should not — the bridge owns what is
    // sent to the rig, and one place for it means one place to check.

    if (settings.dryRun) {
      logEvent("tune.dryrun", payload);
      console.log("[POTA Spot Helper] DRY RUN — would send:", payload);
      sendResponse({ ok: true, dryRun: true, sent: payload });
      return;
    }

    logEvent("tune.request", { url: settings.bridgeUrl, ...payload });

    try {
      const res = await fetch(settings.bridgeUrl + "/tune", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const body = await res.json().catch(() => ({}));
      logEvent("tune.response", {
        status: res.status,
        ok: body.ok,
        asked: payload.hz,
        rig: body.read_back && body.read_back.hz,
        mode: body.read_back && body.read_back.mode,
        // The CW transmitter offset, when configured. In the log because it is the
        // one part of a tune that moves where the transmitter is, and a report of
        // "I was off frequency" is answered by this line or not at all.
        xit: body.xit || undefined,
        why: body.frequency || body.mode || body.error || undefined
      });
      sendResponse({ ok: res.ok && body.ok !== false, status: res.status, ...body });
    } catch (err) {
      // Most common cause: the bridge is not running.
      logEvent("tune.error", { url: settings.bridgeUrl, error: String(err) });
      sendResponse({ ok: false, error: String(err), hint: "is the bridge running?" });
    }
  })().catch((err) => {
    // A last-resort net. Reaching here means a bug — but it is reported rather
    // than swallowed. Silence is what made the last one expensive to find: the
    // content script can only say "no reply from the extension".
    logEvent("handler.error", { type: msg.type, error: String(err) });
    try {
      sendResponse({ ok: false, error: "internal error: " + err });
    } catch (e) {
      // channel already closed; nothing useful left to do
    }
  });

  return true; // keep the channel open for the async response
});
