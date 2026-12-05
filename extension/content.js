/*
 * content.js — reads pota.app spot rows/cards and injects one Tune button each.
 *
 * The DOM contract (see the topic's dom-contract.md) is a DELIBERATE, VERSIONED
 * extension API. pota.app sets a version marker on <html>:
 *
 *     document.documentElement.setAttribute("ext-hooks", "1")
 *
 * and applies the same attribute set to every spot representation:
 *
 *     ext-spot="" ext-actv="NX9T" ext-sptr="W4MTO" ext-ref="US-6888"
 *     ext-freq="7177" ext-mode="LSB" ext-band="40M" ext-time="1796483671"
 *
 * CRITICAL: the hooks are applied to THREE different element types, because the
 * spots page has three views and all three are extension-enabled:
 *
 *     table view   -> <tr ext-spot>        (v-data-table item)
 *     list view    -> <tr ext-spot>        (v-table)
 *     card view    -> <div class="v-col">  (v-col in a v-row grid)
 *     detail dialog-> the card component again
 *
 * So the selector must be `[ext-spot]`, NOT `tr[ext-spot]`. Selecting on `tr`
 * silently misses card view — which is exactly the bug where switching between
 * table and card view left the buttons undrawn.
 *
 * Scope: the spots page ONLY.
 */

const HOOKS_VERSION = "1";

// Any element carrying the hook. NOT `tr[ext-spot]` — see the note above.
const SPOT_SELECTOR = "[ext-spot]";
const SLOT_SELECTOR = '[ext-slot="btn-acts"]';
const MARKER = "data-psh";

// The glyphs. SVG files, loaded as images — NOT masks.
//
// Why not a mask (which is what the previous icons8 glyph used): these carry
// their own palette (white/silver/yellow) and that palette assumes a DARK
// background — the charcoal tile from the app icon. As a `currentColor` mask they
// would take the page's colour and the white/silver parts would vanish on
// pota.app's light theme. Verified by rendering. So they keep their own colours,
// and the button supplies the dark background they expect (.psh-chip).
//
// chrome.runtime.getURL() is the only reliable way to reach an extension file
// from a content script — a relative url() resolves against the PAGE and 404s.
// Both files must be in web_accessible_resources.
const GLYPH_URL = {
  tune: chrome.runtime.getURL("icons/glyph-tune.svg"),
  mark: chrome.runtime.getURL("icons/glyph-mark.svg")
};

// ---------------------------------------------------------------------------
// "Can't hear this" marks — a local, visual-only note to self.
//
// Purely for the user: it never touches the rig and never leaves the machine.
// The point is to stop re-trying a station that is not coming in.
//
// KEY: callsign + band + park. A spot expires in ~30 min and is re-spotted
// constantly, so keying on the spot alone would lose the mark within the hour.
// Band matters because "can't hear NX9T on 40m" is a propagation statement, not a
// statement about NX9T — they may be fine on 20m. Park matters because the same
// activator moves between parks, and "can't hear them from US-6888" does not
// carry over to the next park they activate.
//
// TTL: 15 minutes — roughly the life of a spot. The mark is about right now.
//
// STORAGE: chrome.storage.local, deliberately NOT sync — "can't hear this"
// depends on this station's antenna and location, so syncing it to another
// machine would be wrong.
// ---------------------------------------------------------------------------
const MARKS_KEY = "mutedSpots";
const MARK_TTL_MS = 15 * 60 * 1000;
let marks = {}; // "CALLSIGN|BAND|PARK" -> timestamp

function markKey(spot) {
  return [
    (spot.callsign || "").toUpperCase(),
    spot.band || "",
    (spot.ref || "").toUpperCase()
  ].join("|");
}

function pruneMarks(raw) {
  const now = Date.now();
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (typeof v === "number" && now - v < MARK_TTL_MS) out[k] = v;
  }
  return out;
}

function isMarked(spot) {
  return Object.prototype.hasOwnProperty.call(marks, markKey(spot));
}

async function loadMarks() {
  try {
    const stored = await chrome.storage.local.get(MARKS_KEY);
    marks = pruneMarks(stored[MARKS_KEY]);
    // Persist the prune so the store cannot grow forever.
    await chrome.storage.local.set({ [MARKS_KEY]: marks });
  } catch (err) {
    console.warn("[POTA Spot Helper] could not read marks:", err);
  }
}

async function toggleMark(spot) {
  const key = markKey(spot);
  if (Object.prototype.hasOwnProperty.call(marks, key)) delete marks[key];
  else marks[key] = Date.now();
  try {
    await chrome.storage.local.set({ [MARKS_KEY]: marks });
  } catch (err) {
    console.warn("[POTA Spot Helper] could not save mark:", err);
  }
  return Object.prototype.hasOwnProperty.call(marks, key);
}

// ---------------------------------------------------------------------------
// Mode mapping: pota.app string -> Hamlib token.
// See plugin-design.md "Mode mapping". Most are direct; FT8/FT4 is the real one.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// The rig's supported modes, from the bridge's /health (`M ?` behind it).
//
// `M <token> 0` with a token the rig does not know returns RPRT 0 and silently
// does nothing. Knowing the list up front means the button can say so BEFORE
// anything is sent, instead of reporting a read-back mismatch afterwards.
//
// null means "not known yet" — and that must never block a tune. A capability
// query that fails is not a reason to refuse to work.
// ---------------------------------------------------------------------------
let rigSupportedModes = null;

async function loadRigCapabilities() {
  try {
    const s = await chrome.storage.sync.get({ bridgeUrl: "http://127.0.0.1:8730" });
    const res = await fetch(s.bridgeUrl + "/health");
    const h = await res.json();
    if (Array.isArray(h.supported_modes) && h.supported_modes.length) {
      rigSupportedModes = h.supported_modes.map((m) => String(m).toUpperCase());
      console.log("[POTA Spot Helper] rig supports:", rigSupportedModes.join(" "));
    } else {
      rigSupportedModes = null;
    }
  } catch (err) {
    // Bridge down, or an older bridge without the field. Unknown, not fatal.
    rigSupportedModes = null;
  }
  applyCapabilityLook();
}

/** true = supported, false = not, null = unknown (proceed and let it fail visibly). */
function modeKnownSupported(tok) {
  if (!rigSupportedModes || !tok) return null;
  return rigSupportedModes.includes(tok.toUpperCase());
}

/** Reflect known-unsupported modes on the Tune buttons. */
function applyCapabilityLook() {
  document.querySelectorAll("button.psh-tune").forEach((btn) => {
    const spotEl = btn.closest(SPOT_SELECTOR);
    if (!spotEl) return;
    const spot = readSpot(spotEl);
    const tok = mapMode(spot.potaMode, spot.hz);
    const supported = modeKnownSupported(tok);
    const bad = supported === false;
    btn.classList.toggle("psh-unsupported", bad);
    if (bad) {
      btn.setAttribute(
        "title",
        `POTA Spot Helper — this rig does not support ${tok} (spot says ${spot.potaMode})`
      );
    }
  });
}

const MODE_MAP = {
  CW: "CW",
  CWR: "CWR",
  LSB: "LSB",
  USB: "USB",
  AM: "AM",
  FM: "FM",
  RTTY: "RTTY",
  RTTYR: "RTTYR",
  FT8: "PKTUSB", // DATA-USB — confirmed available on the FTDX-10
  FT4: "PKTUSB"
};

function mapMode(potaMode, hz) {
  if (!potaMode) return null;
  const key = String(potaMode).trim().toUpperCase();
  if (MODE_MAP[key]) return MODE_MAP[key];

  // Bare "SSB" is the only case needing the frequency rule. The site normally
  // resolves it to USB/LSB, so this is a fallback only.
  if (key === "SSB" || key === "PHONE") {
    return hz >= 10_000_000 ? "USB" : "LSB";
  }
  return null; // unknown — caller decides, does not guess
}

// ---------------------------------------------------------------------------
// Reading a spot element. Always called at click time, never cached at inject
// time. The attributes are identical on a table row, a list row and a card.
// ---------------------------------------------------------------------------
function readSpot(el) {
  const freqKhz = parseFloat(el.getAttribute("ext-freq"));
  return {
    spotId: el.getAttribute("ext-time") || "", // no stable id in the DOM; time is the best proxy
    callsign: el.getAttribute("ext-actv") || "",
    spotter: el.getAttribute("ext-sptr") || "",
    ref: el.getAttribute("ext-ref") || "",
    band: el.getAttribute("ext-band") || "",
    potaMode: el.getAttribute("ext-mode") || "",
    freqKhz: Number.isFinite(freqKhz) ? freqKhz : null,
    // kHz -> Hz. Parse as float so fractional kHz from the API form works too.
    hz: Number.isFinite(freqKhz) ? Math.round(freqKhz * 1000) : null
  };
}

// ---------------------------------------------------------------------------
// The button
// ---------------------------------------------------------------------------
const GLYPH_TUNE = `<img class="psh-glyph" src="${GLYPH_URL.tune}" alt="" draggable="false">`;
const GLYPH_MUTE = `<img class="psh-glyph" src="${GLYPH_URL.mark}" alt="" draggable="false">`;

function makeButton(glyph, label, title) {
  const btn = document.createElement("button");
  btn.type = "button";
  // Spacing: `ms-0 me-2` — right margin only, 8px.
  //
  // NOT `ma-2`. Both buttons are siblings in the same slot, so `ma-2` on each
  // gave 8px + 8px = 16px between them — double the site's usual 8px gap, which
  // read as a double-wide space. Right-margin-only means each button contributes
  // its 8px once, and the gap to the next button is 8px like everywhere else.
  //
  // Measured in a faithful harness (real markup, real CSS):
  //   ma-2        ours->ours = 16px   ours->next = 8px
  //   ms-0 me-2   ours->ours =  8px   ours->next = 8px   <- this
  btn.className =
    "v-btn v-btn--icon v-theme--light v-btn--density-default " +
    "v-btn--size-x-small v-btn--variant-text ms-0 me-2";
  // ...with our own class as the moderate differentiator.
  btn.classList.add("psh-btn");
  btn.setAttribute("aria-label", label);
  btn.setAttribute("title", title);
  btn.innerHTML =
    '<span class="v-btn__overlay"></span>' +
    '<span class="v-btn__underlay"></span>' +
    '<span class="v-btn__content" data-no-activator="">' +
    '<span class="psh-chip">' +
    glyph +
    "</span></span>";
  return btn;
}

function makeTuneButton() {
  const btn = makeButton(
    GLYPH_TUNE,
    "Tune radio to this spot",
    "POTA Spot Helper — tune the rig to this spot"
  );
  btn.classList.add("psh-tune");
  // Mark the dry-run state on every button, so "nothing happened" is never a
  // mystery: with dry run on the buttons look different on purpose.
  btn.classList.toggle("psh-dryrun", !!settings.dryRun);
  if (settings.dryRun) {
    btn.setAttribute("title", "POTA Spot Helper — DRY RUN, will not move the rig");
  }
  return btn;
}

function makeMarkButton() {
  const btn = makeButton(
    GLYPH_MUTE,
    "Mark this spot as can't hear",
    "POTA Spot Helper — mark as can't hear (visual only, stored on this machine)"
  );
  btn.classList.add("psh-mark");
  return btn;
}

/** Reflect a spot's mark on its mark button. */
function applyMarkState(spotEl, marked) {
  const btn = spotEl.querySelector("button.psh-mark");
  if (!btn) return;
  btn.classList.toggle("psh-on", marked);
  btn.setAttribute("aria-pressed", marked ? "true" : "false");
  btn.setAttribute(
    "title",
    marked
      ? "POTA Spot Helper — marked as can't hear (click to clear)"
      : "POTA Spot Helper — mark as can't hear (visual only, stored on this machine)"
  );
}

function decorate(spot) {
  if (!settings.enabled) return;
  if (spot.hasAttribute(MARKER)) return;
  const slot = spot.querySelector(SLOT_SELECTOR);
  if (!slot) return; // not something we understand — leave it alone
  slot.appendChild(makeTuneButton());
  slot.appendChild(makeMarkButton());
  spot.setAttribute(MARKER, "1");
  // Reflect any existing mark immediately, so a re-render does not lose the
  // visual state.
  applyMarkState(spot, isMarked(readSpot(spot)));
  applyCapabilityLook();
}

function applyDryRunLook() {
  document.querySelectorAll("button.psh-btn").forEach((btn) => {
    btn.classList.toggle("psh-dryrun", !!settings.dryRun);
    if (settings.dryRun) {
      btn.setAttribute("title", "POTA Spot Helper — DRY RUN, will not move the rig");
    } else if (btn.getAttribute("title")?.includes("DRY RUN")) {
      btn.setAttribute("title", "POTA Spot Helper — tune the rig to this spot");
    }
  });
}

function undecorate() {
  document.querySelectorAll("button.psh-btn").forEach((b) => b.remove());
  document.querySelectorAll(`[${MARKER}]`).forEach((el) => el.removeAttribute(MARKER));
  document
    .querySelectorAll(".psh-muted")
    .forEach((el) => el.classList.remove("psh-muted"));
}

/**
 * Apply the visual mark to a spot element: dim it and strike the callsign, so a
 * marked spot reads as "not this one" at a glance in a busy list.
 */
function applySpotVisual(spotEl, marked) {
  spotEl.classList.toggle("psh-muted", marked);
  applyMarkState(spotEl, marked);
}

/**
 * The site publishes a hooks version on <html>. If it ever moves past the one we
 * were written against, say so once rather than failing quietly.
 */
let hooksWarned = false;
function warnOnHookVersionDrift() {
  if (hooksWarned) return;
  const v = document.documentElement.getAttribute("ext-hooks");
  if (v && v !== HOOKS_VERSION) {
    hooksWarned = true;
    console.warn(
      `[POTA Spot Helper] pota.app reports extension hooks v${v}, this build expects ` +
        `v${HOOKS_VERSION}. It may still work, but something has changed.`
    );
  }
}

// ---------------------------------------------------------------------------
// Click handling — one delegated listener, no per-button closures.
// ---------------------------------------------------------------------------
async function onClick(ev) {
  const btn = ev.target.closest("button.psh-btn");
  if (!btn) return;

  const el = btn.closest(SPOT_SELECTOR);
  if (!el) return;

  // --- the mark button: local, visual, no rig involved -------------------
  if (btn.classList.contains("psh-mark")) {
    ev.preventDefault();
    ev.stopPropagation();
    const spot = readSpot(el);
    const nowMarked = await toggleMark(spot);
    applySpotVisual(el, nowMarked);
    trace("mark", {
      callsign: spot.callsign,
      band: spot.band,
      ref: spot.ref,
      marked: nowMarked
    });
    return;
  }

  // --- the tune button ---------------------------------------------------
  if (!btn.classList.contains("psh-tune")) return;

  // Read at click time. This is the whole reason the wrong-row bug cannot happen.
  const spot = readSpot(el);
  let mode = mapMode(spot.potaMode, spot.hz);

  // Digital-mode policy: FT8/FT4 normally select PKTUSB, but if the operator
  // says another program owns the rig, retune only and leave the mode alone.
  const DIGITAL = new Set(["FT8", "FT4"]);
  const potaMode = (spot.potaMode || "").toUpperCase();
  const frequencyOnly =
    settings.digitalModePolicy === "frequency" && DIGITAL.has(potaMode);
  if (frequencyOnly) mode = null;

  // Log what we read, not just what we send. If a spot re-renders mid-click this
  // is the line that shows which row was actually read.
  trace("click", {
    callsign: spot.callsign,
    ref: spot.ref,
    band: spot.band,
    freqKhz: spot.freqKhz,
    potaMode: spot.potaMode,
    hamlibMode: mode,
    frequencyOnly,
    extHooks: document.documentElement.getAttribute("ext-hooks")
  });

  if (spot.hz === null) {
    trace("abort", { why: "no frequency on this row", callsign: spot.callsign });
    flash(btn, "err", "no frequency on this row");
    return;
  }
  if (mode === null && !frequencyOnly) {
    trace("abort", { why: "unknown mode", potaMode: spot.potaMode });
    flash(btn, "err", `unknown mode "${spot.potaMode}" — not guessing`);
    return;
  }

  // Known-unsupported: refuse before sending. The bridge checks this too, but
  // catching it here means nothing leaves the browser at all.
  if (mode !== null && modeKnownSupported(mode) === false) {
    trace("abort", { why: "mode not supported by rig", mode, potaMode: spot.potaMode });
    flash(btn, "err", `this rig does not support ${mode}`);
    return;
  }

  btn.disabled = true;
  try {
    const reply = await chrome.runtime.sendMessage({
      type: "tune",
      hz: spot.hz,
      mode,
      band: spot.band,
      callsign: spot.callsign,
      ref: spot.ref,
      spotId: spot.spotId
    });

    if (!reply) {
      flash(btn, "err", "no reply from the extension");
    } else if (reply.dryRun) {
      flash(btn, "dry", `dry run: ${spot.hz} Hz ${mode || "(mode untouched)"}`);
      console.log("[POTA Spot Helper] dry run", spot, mode);
    } else if (reply.ok) {
      flash(btn, "ok", `${spot.callsign} ${spot.freqKhz} kHz ${mode || "(mode untouched)"}`);
    } else {
      flash(btn, "err", reply.error || reply.hint || `failed (${reply.status || "?"})`);
    }
  } finally {
    btn.disabled = false;
  }
}

function flash(btn, kind, text) {
  const label = `${kind === "ok" ? "✓" : kind === "dry" ? "·" : "✗"} ${text}`;
  btn.setAttribute("title", "POTA Spot Helper — " + label);
  console.log("[POTA Spot Helper]", label);
  // Brief visual acknowledgement, then back to normal.
  btn.classList.remove("psh-ok", "psh-err", "psh-dry");
  if (kind !== "ok") btn.classList.add("psh-" + kind);
  setTimeout(() => {
    btn.classList.remove("psh-ok", "psh-err", "psh-dry");
  }, 2500);
}

/**
 * Mask a callsign for the debug log.
 *
 * Keeps the first character and the length so the line still reads as a callsign
 * (and a report stays legible), and drops the rest. Correlation between events
 * does not depend on it: band + park + frequency identify the spot, and those are
 * kept in full.
 */
function redact(callsign) {
  const c = String(callsign || "");
  if (!settings.redactCallsigns) return c;
  if (!c) return c;
  return c[0] + "\u2022".repeat(Math.max(c.length - 1, 2));
}

/** Redact the callsign-shaped fields of a trace payload. */
function redactDetail(detail) {
  if (!detail || typeof detail !== "object") return detail;
  const out = { ...detail };
  for (const k of ["callsign", "spotter"]) {
    if (k in out) out[k] = redact(out[k]);
  }
  // Never log the mark key: it embeds the callsign.
  delete out.key;
  return out;
}

/**
 * Send a line to the debug ring buffer in the service worker. Fire and forget —
 * never awaited, never allowed to affect a tune.
 */
function trace(kind, detail) {
  try {
    chrome.runtime.sendMessage({
      type: "log",
      kind,
      detail: redactDetail(detail)
    });
  } catch (err) {
    // The extension context can be gone (e.g. reloaded mid-page). Not our problem.
  }
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
// `enabled` is read here, not just in the popup. The popup sets it; without
// this the arm/disarm switch would look like it worked and do nothing.
let settings = {
  enabled: true,
  dryRun: true,
  // Redact callsigns before they reach the debug log. ON by default: a callsign
  // belongs to the activator/spotter, not to us, and the log is designed to be
  // pasted into a public report. Frequencies, bands and park references are kept
  // — they are what makes a report debuggable.
  redactCallsigns: true,
  // What to do about FT8/FT4. "set" (default) tunes AND selects PKTUSB, which is
  // right when this is the only thing driving the rig. "frequency" retunes and
  // leaves the mode alone, which is right when WSJT-X already owns the rig —
  // two clients both setting mode is a conflict.
  digitalModePolicy: "set"
};

async function loadSettings() {
  try {
    settings = await chrome.storage.sync.get({
      enabled: true,
      dryRun: true,
      redactCallsigns: true,
      digitalModePolicy: "set"
    });
  } catch (err) {
    console.warn("[POTA Spot Helper] could not read settings, assuming enabled:", err);
  }
}

function sweep(root = document) {
  if (!settings.enabled) return;
  warnOnHookVersionDrift();
  root.querySelectorAll(SPOT_SELECTOR).forEach(decorate);
}

function start() {
  const observer = new MutationObserver((mutations) => {
    if (!settings.enabled) return;
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.(SPOT_SELECTOR)) decorate(node);
        node.querySelectorAll?.(SPOT_SELECTOR).forEach(decorate);
      }
    }
  });
  // Attributes too: switching table <-> card view can reuse a node and re-render
  // it rather than replacing it, and the site moves its own slots around.
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["ext-spot", "ext-slot"]
  });

  // Delegated click listener on the document — survives re-renders.
  document.addEventListener("click", onClick, true);

  // React to settings changes without needing a page reload.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    if (changes.enabled) {
      settings.enabled = changes.enabled.newValue !== false;
      if (settings.enabled) sweep();
      else undecorate();
    }
    if (changes.dryRun) {
      settings.dryRun = changes.dryRun.newValue;
      applyDryRunLook();
    }
    if (changes.redactCallsigns) {
      settings.redactCallsigns = changes.redactCallsigns.newValue !== false;
    }
    if (changes.digitalModePolicy) {
      settings.digitalModePolicy = changes.digitalModePolicy.newValue || "set";
    }
    console.log("[POTA Spot Helper] settings now:", settings);
  });

  applyDryRunLook();

  sweep();

  // The contract check: if the page has spots we cannot see, say so loudly
  // rather than silently doing nothing.
  setTimeout(() => {
    const spots = document.querySelectorAll(SPOT_SELECTOR).length;
    const ours = document.querySelectorAll("button.psh-btn").length;
    trace("sweep", {
      spots,
      injected: ours,
      extHooks: document.documentElement.getAttribute("ext-hooks"),
      view: document.querySelector("div.v-col[ext-spot]") ? "card" : "table/list"
    });
    if (spots === 0) {
      console.warn(
        "[POTA Spot Helper] no [ext-spot] elements found. Either no spots are on " +
          "screen, or the pota.app extension-hooks contract has changed."
      );
    } else if (ours === 0) {
      console.warn(
        `[POTA Spot Helper] found ${spots} spot(s) but injected nothing — the ` +
          "'btn-acts' slot may have moved. That is a bug, not an empty page."
      );
    }
  }, 5000);
}

(async () => {
  await loadSettings();
  await loadMarks();
  await loadRigCapabilities();
  trace("startup", {
    enabled: settings.enabled,
    dryRun: settings.dryRun,
    redactCallsigns: settings.redactCallsigns,
    digitalModePolicy: settings.digitalModePolicy,
    hooks: document.documentElement.getAttribute("ext-hooks"),
    expectedHooks: HOOKS_VERSION,
    marks: Object.keys(marks).length,
    rigModes: rigSupportedModes ? rigSupportedModes.length : null,
    url: location.href
  });
  console.log(
    "[POTA Spot Helper] loaded — enabled=%s dryRun=%s. " +
      "With dryRun on, a click logs the command and does NOT move the rig.",
    settings.enabled,
    settings.dryRun
  );
  start();
})();
