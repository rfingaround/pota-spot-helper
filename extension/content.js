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

// Whether the bridge has a log target configured. null = not known yet.
/**
 * Is the operator signed in to pota.app?
 *
 * The only signal a content script can see. pota.app authenticates with Cognito
 * and keeps the session in the page's sessionStorage, which an isolated world
 * cannot read — so this infers it from the DOM instead.
 *
 * The marker is the Re-Spot button, and the choice matters. Signed out, a row's
 * action cell contains exactly: Tune, Log, Mark, Hide this spot, Copy spot info.
 * Re-Spot, Spot history, Spot worked and Remove spot are gated on isAuthenticated
 * in the site's own renderer; Remove spot additionally on isSpotAdmin. Hide and
 * Copy are NOT gated, so gating on either would have offered the re-spot button
 * to everyone.
 *
 * Fails CLOSED: if pota.app stops rendering that button the re-spot button is not
 * offered. For something that posts publicly as the operator, a false negative is
 * far cheaper than a false positive.
 */
function isSignedIn() {
  return !!document.querySelector('[aria-label="Re-Spot"]');
}

// The Log button only appears when BOTH this and the operator's loggingEnabled
// setting are true — otherwise it would offer something that cannot work.
let bridgeLoggingConfigured = null;

async function loadRigCapabilities() {
  try {
    // Via the service worker, NOT directly. A content script cannot fetch the
    // bridge: pota.app is HTTPS and the bridge is HTTP, so the request is blocked
    // as mixed content. The worker has the extension's origin and
    // host_permissions, so it can.
    const reply = await chrome.runtime.sendMessage({ type: "health" });
    const h = reply && reply.health;
    if (!h) {
      rigSupportedModes = null;
      bridgeLoggingConfigured = null;
      // Say WHY, and make it visible in the debug log too. A silent null here
      // hides the Log button and looks like the feature was never built — which
      // is exactly how the mixed-content bug hid for a release.
      console.warn(
        "[POTA Spot Helper] no health from the worker — the Log button will be " +
          "hidden and unsupported modes cannot be detected. Reply was:",
        reply,
        "lastError:",
        chrome.runtime.lastError && chrome.runtime.lastError.message
      );
      trace("health.failed", {
        reply: reply === undefined ? "undefined" : JSON.stringify(reply),
        lastError: (chrome.runtime.lastError && chrome.runtime.lastError.message) || null
      });
      applyCapabilityLook();
      return;
    }

    if (Array.isArray(h.supported_modes) && h.supported_modes.length) {
      rigSupportedModes = h.supported_modes.map((m) => String(m).toUpperCase());
      console.log("[POTA Spot Helper] rig supports:", rigSupportedModes.join(" "));
    } else {
      rigSupportedModes = null;
    }

    bridgeLoggingConfigured = !!(h.logging && h.logging.configured);
    if (bridgeLoggingConfigured) {
      console.log(
        "[POTA Spot Helper] QSO logging configured:",
        h.logging.target,
        "->",
        h.logging.address
      );
    }
  } catch (err) {
    // Worker gone, or an older bridge without the fields. Unknown, not fatal.
    rigSupportedModes = null;
    bridgeLoggingConfigured = null;
    console.warn("[POTA Spot Helper] capability query failed:", err);
  }
  applyCapabilityLook();
}

/** true = supported, false = not, null = unknown (proceed and let it fail visibly). */
function modeKnownSupported(tok) {
  if (!rigSupportedModes || !tok) return null;
  return rigSupportedModes.includes(tok.toUpperCase());
}

/**
 * Reflect what the bridge can do: grey out a Tune button for a mode the rig
 * cannot do, and add or remove the Log button as logging becomes available.
 *
 * Runs after /health, and after a settings change, so the button set is correct
 * without a page reload.
 */
function applyCapabilityLook() {
  document.querySelectorAll(SPOT_SELECTOR).forEach((spot) => {
    const has = !!spot.querySelector("button.psh-log");
    const want = loggingAvailable();
    if (want && !has) {
      const slot = spot.querySelector(SLOT_SELECTOR);
      const mark = spot.querySelector("button.psh-mark");
      if (slot && mark) slot.insertBefore(makeLogButton(), mark);
    } else if (!want && has) {
      spot.querySelectorAll("button.psh-log").forEach((b) => b.remove());
    }
  });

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
    // The park name is NOT an ext-* attribute — the site renders it as link
    // text in its own column. Read it from the park link, the only place it
    // exists. Empty is fine; it only goes in the log comment.
    // The park NAME, not the reference. A spot row has two links to /park/: the
    // first is the reference (class "pota-mono", text "US-6888"), the second is
    // the name. Taking the first picked up the reference, which then went into
    // the comment field as well as the SIG_INFO field — "US-1968 US-1968".
    // Prefer the link that is NOT the mono one, and fall back to the last.
    parkName: (() => {
      const links = el.querySelectorAll('a[href^="/park/"]');
      if (!links.length) return "";
      for (const a of links) {
        if (!a.classList.contains("pota-mono")) return (a.textContent || "").trim();
      }
      return (links[links.length - 1].textContent || "").trim();
    })(),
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

// Inline SVG rather than a shipped asset: it is a simple shape, and adding a
// third file to web_accessible_resources for one glyph is not worth it. Takes
// currentColor, so it inherits the chip's colour.
const GLYPH_LOG =
  // An <img> from a web-accessible SVG, like the other two glyphs. The
  // artwork carries its own palette and the chip supplies the dark background
  // it expects, so this is not a mask.
  `<img class="psh-glyph" src="${chrome.runtime.getURL("icons/glyph-log.svg")}" ` +
  'alt="" draggable="false">';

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

/**
 * Whether to draw the Log button.
 *
 * Gated on the operator's own switch ONLY — not on the bridge having a log
 * target. An earlier version required both, which meant that with no logger
 * configured the button never appeared and the dialog could not be seen at all.
 * That is the wrong trade: the dialog is where the callsign, grid, location and
 * template are exercised, and someone setting those up has no logger yet.
 *
 * The bridge's state is reported INSIDE the dialog instead, so the button is
 * always available to open and the dialog says plainly whether a submit will
 * work. A missing log target is a fact about the bridge, not a reason to hide a
 * button that also does re-spotting.
 */
function loggingAvailable() {
  return settings.loggingEnabled !== false;
}

function makeLogButton() {
  const btn = makeButton(
    GLYPH_LOG,
    "Log this contact to your logger",
    "POTA Spot Helper — log this QSO to your external logger"
  );
  btn.classList.add("psh-log");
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
  if (loggingAvailable()) slot.appendChild(makeLogButton());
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

  // --- the log button: records a QSO, and optionally re-spots it ----------
  if (btn.classList.contains("psh-log")) {
    ev.preventDefault();
    ev.stopPropagation();
    const spot = readSpot(el);
    if (!settings.myCall) {
      trace("log.abort", { why: "no callsign set" });
      flash(btn, "err", "set your callsign in Settings first");
      return;
    }

    // ONE dialog, submitted repeatedly.
    //
    // A failure is reported INTO the open dialog and the SAME dialog is re-armed
    // for the next attempt. It used to re-enter askForQSO on failure, which calls
    // closeLogDialog() as its first line — so the error message was written into a
    // dialog that was destroyed a moment later. The operator saw nothing happen at
    // all, which is exactly how this was reported.
    let choice = await askForQSO(spot, {
      canRespot: isSignedIn(),
      // Reported in the dialog, not used to hide the button. With no logger
      // configured the button still opens, and the dialog says so.
      loggingConfigured: bridgeLoggingConfigured,
      settings
    });

    if (!choice) {
      trace("log.cancelled", { callsign: spot.callsign });
      return;
    }

    while (choice) {
      const f = choice.fields;
      trace("log." + choice.action, {
        callsign: f.callsign,
        ref: f.ref,
        band: f.band,
        freqKhz: f.freqKhz,
        mode: f.mode,
        signedIn: isSignedIn()
      });

      if (choice.action === "log") {
          // Remember what the operator changed, so the next dialog opens with
          // it. TX power and RST carry over between QSOs; the call, park and
          // frequency come from the spot and must NOT be remembered. Saved
          // before the send, so a failed log still keeps the typing — they had
          // to enter it once either way.
          await rememberOperatorFields(f);

        const reply = await chrome.runtime.sendMessage({
          type: "log",
          callsign: f.callsign,
          band: f.band,
          // Hz, from the dialog's kHz field.
          hz: Math.round(f.freqKhz * 1000),
          // The SPOT's mode, not the Hamlib token. Tuning needs PKTUSB; a logger
          // needs FT8, and sending the Hamlib token logged every data-mode QSO as
          // "PKTUSB", which no logger recognises.
          mode: f.mode,
          ref: f.ref,
          parkName: spot.parkName,
          rstSent: f.rstSent,
          rstRcvd: f.rstRcvd,
          txPower: f.txPower,
          comment: f.comment
        });

        if (!reply) {
          choice = await rearmAndWait(btn, "no reply from the extension");
          continue;
        }
        if (!reply.ok) {
          choice = await rearmAndWait(
            btn,
            reply.error || `failed (${reply.status || "?"})`
          );
          continue;
        }
        closeLogDialog();
        flash(btn, "ok", `logged ${f.callsign}`);
        return;
      }

      // --- re-spot: posts publicly, as the operator -------------------------
      const comment = buildRespotComment(
        { ...f, callsign: f.callsign, ref: f.ref },
        settings
      );
      try {
        const r = await postRespot(
          { ...f, callsign: f.callsign, ref: f.ref, myCall: settings.myCall },
          comment
        );
        if (r.ok) {
          closeLogDialog();
          flash(btn, "ok", `re-spotted ${f.callsign}`);
          return;
        }
        choice = await rearmAndWait(
          btn,
          `re-spot failed (${r.status})${r.detail ? ": " + r.detail : ""}`
        );
      } catch (err) {
        choice = await rearmAndWait(btn, "re-spot failed: " + err);
      }
    }
  }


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
      // A tune that lands in CW moves where the transmitter actually is when CW
      // XIT is configured. Say so on the button: "+250 Hz" is the difference
      // between calling on the spot's frequency and 250 Hz away from it, and the
      // operator is about to call someone.
      const xit =
        reply.xit && !/^(off|not decided)/.test(reply.xit)
          ? `  XIT ${reply.xit.replace(/^on, /, "")}`
          : "";
      flash(
        btn,
        "ok",
        `${spot.callsign} ${spot.freqKhz} kHz ${mode || "(mode untouched)"}${xit}`
      );
    } else {
      flash(btn, "err", reply.error || reply.hint || `failed (${reply.status || "?"})`);
    }
  } finally {
    btn.disabled = false;
  }
}

/**
 * Report a failure into the dialog that is already open, and re-enable it.
 *
 * NOT a rebuild. The loop around askForQSO used to re-enter on failure, which
 * built a SECOND dialog on top of the first and left the message underneath it —
 * so a failed log looked like nothing happened at all, which is exactly how it
 * was reported. This reports into the existing dialog and waits for the operator
 * to submit again, with their text intact.
 */
  /**
   * Report a failure into the dialog that is already open, re-arm it, and wait
   * for the operator to submit again.
   *
   * NOT a rebuild. Re-entering askForQSO on failure called closeLogDialog() as
   * its first line, so the error was written into a dialog that was destroyed a
   * moment later — the operator saw nothing happen at all, which is exactly how
   * this was reported.
   */
  function rearmAndWait(btn, text) {
    trace("dialog.report", { text });
    if (!dialogEl || !dialogEl.report) {
      // No dialog (should not happen) — fall back to the button's own flash.
      flash(btn, "err", text);
      return Promise.resolve(null);
    }
    dialogEl.report(text, "err");
    return new Promise((resolve) => dialogEl.rearm(resolve));
  }

/**
 * Remember the fields the operator typed, for the next dialog.
 *
 * Only these three. The call, park, band, frequency and mode come from the SPOT,
 * so remembering them would be wrong — the next spot is a different one, and
 * carrying the previous call over would be a silent error in a permanent log.
 *
 * Written to sync storage, so it follows the operator to another machine: power
 * and RST are habits, not machine facts (unlike the mark, which is local).
 */
async function rememberOperatorFields(f) {
  try {
    await chrome.storage.sync.set({
      txPower: f.txPower || "",
      lastRstSent: f.rstSent || "",
      lastRstRcvd: f.rstRcvd || ""
    });
  } catch (err) {
    // Never let bookkeeping break a log.
    console.warn("[POTA Spot Helper] could not remember field values:", err);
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
    // type is "trace", NOT "log". "log" is the QSO-logging message, and using
    // the same name for both meant a QSO message was swallowed here as a debug
    // line with no kind — which looked exactly like "no reply from the
    // extension". Two different things, two names.
    chrome.runtime.sendMessage({
      type: "trace",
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
  // The operator's own callsign. Required for QSO logging and for nothing else —
  // a logger will not accept a record without STATION_CALLSIGN.
  myCall: "",
  // The operator's own grid square and location, for the re-spot template.
  myGridsquare: "",
  myLocation: "",
  // The operator's usual transmit power, pre-filled into the log dialog so it
  // is not retyped every QSO. Editable there — a QRP activation and a 100 W one
  // are the same station.
  txPower: "",
  // The re-spot comment template. Empty means the built-in default,
  // which Settings shows so the parameters are discoverable.
  respotTemplate: "",
  // Whether to offer the Log button. The bridge also has to have a log target
  // configured; both must be true or the button is hidden.
  loggingEnabled: true,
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
      digitalModePolicy: "set",
      myCall: "",
      // The operator's own grid square and location, for the re-spot template.
      myGridsquare: "",
      myLocation: "",
      txPower: "",
        // The last RST values used, so the next dialog opens with them. A new
        // operator starts at the mode default; one who works CW at 599 keeps 599.
        lastRstSent: "",
        lastRstRcvd: "",
      // The re-spot comment template. Empty means the built-in default,
      // which Settings shows so the parameters are discoverable.
      respotTemplate: "",
      loggingEnabled: true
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
    if (changes.myCall) {
      settings.myCall = (changes.myCall.newValue || "").trim().toUpperCase();
    }
    if (changes.loggingEnabled) {
      settings.loggingEnabled = changes.loggingEnabled.newValue !== false;
      applyCapabilityLook();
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
    loggingEnabled: settings.loggingEnabled,
    loggingConfigured: bridgeLoggingConfigured,
    myCallSet: !!settings.myCall,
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
