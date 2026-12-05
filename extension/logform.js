/*
 * logform.js — the Log QSO dialog.
 *
 * WHY A FORM AT ALL
 *
 * A Log click used to send whatever the spot happened to carry. That meant every
 * QSO went out with RST 59 and no comment, and the operator never saw what was
 * about to be recorded — for a contact that goes into a permanent log, that is
 * the wrong default. A form makes the QSO reviewable before it is sent, which is
 * the whole point: you should know what is being logged.
 *
 * WHAT IS EDITABLE AND WHAT IS NOT
 *
 * The spot's own facts — callsign, park, band, frequency, mode — are shown but
 * not editable. They came from the site and they are what the click was about;
 * letting them be edited would mean logging something the spot never said. RST
 * and comment are the operator's, so they are inputs.
 *
 * The dialog is ours, not the site's. It is built with psh- classes and its own
 * CSS rather than borrowing Vuetify's dialog markup — a site update cannot break
 * it, and it cannot be mistaken for the site's own UI.
 */

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

let dialogEl = null;
let dialogSubmit = null;

/** Default RST for a mode, since the spot never carries one. */
function defaultRST(potaMode) {
  const m = String(potaMode || "").toUpperCase();
  // CW is always three digits; phone is two. Digital modes conventionally log
  // the signal report rather than a number, but a sensible starting point beats
  // an empty box.
  return m === "CW" || m === "CWR" ? "599" : "59";
}

function closeLogDialog() {
  if (dialogEl) {
    dialogEl.remove();
    dialogEl = null;
    dialogSubmit = null;
  }
  document.removeEventListener("keydown", onDialogKey, true);
}

function onDialogKey(ev) {
  if (!dialogEl) return;
  if (ev.key === "Escape") {
    ev.stopPropagation();
    closeLogDialog();
  }
  // Keep the site from acting on keystrokes meant for the form. pota.app binds
  // single keys (arrows to move spots, space to select) — typing a comment must
  // not also move the spot list.
  if (ev.target.closest && ev.target.closest(".psh-dialog")) {
    ev.stopPropagation();
  }
}

/**
 * Show the Log dialog for a spot, and resolve with the QSO to log — or null if
 * the operator cancelled.
 */
function askForQSO(spot, mode) {
  closeLogDialog();

  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "psh-dialog-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Log this QSO");

    const rst = defaultRST(spot.potaMode);
    const freq = spot.freqKhz === null ? "?" : `${spot.freqKhz} kHz`;

    wrap.innerHTML = `
      <div class="psh-dialog">
        <div class="psh-dialog-head">
          <span class="psh-dialog-title">Log this QSO</span>
          <button type="button" class="psh-dialog-x" aria-label="Cancel">×</button>
        </div>

        <div class="psh-dialog-body">
          <dl class="psh-summary">
            <div><dt>Call</dt><dd class="psh-mono" data-f="call"></dd></div>
            <div><dt>Park</dt><dd class="psh-mono" data-f="ref"></dd></div>
            <div><dt>Band</dt><dd data-f="band"></dd></div>
            <div><dt>Freq</dt><dd data-f="freq"></dd></div>
            <div><dt>Mode</dt><dd data-f="mode"></dd></div>
          </dl>

          <p class="psh-dialog-note">
            These come from the spot and are sent as-is. The two below are yours.
          </p>

          <div class="psh-field-row">
            <label class="psh-field">
              <span>RST sent</span>
              <input type="text" id="psh-rst-sent" maxlength="6" autocomplete="off" spellcheck="false">
            </label>
            <label class="psh-field">
              <span>RST received</span>
              <input type="text" id="psh-rst-rcvd" maxlength="6" autocomplete="off" spellcheck="false">
            </label>
          </div>

          <label class="psh-field">
            <span>Comment</span>
            <input type="text" id="psh-comment" maxlength="120" autocomplete="off"
                   placeholder="optional">
          </label>

          <div class="psh-dialog-status" id="psh-status" role="status"></div>
        </div>

        <div class="psh-dialog-foot">
          <button type="button" class="psh-btn-text" id="psh-cancel">Cancel</button>
          <button type="button" class="psh-btn-primary" id="psh-submit">Log it</button>
        </div>
      </div>
    `;

    // Fill the read-only summary from the spot, not from anything the caller
    // passed separately — one source, so the two cannot disagree.
    const set = (f, v) => {
      const el = wrap.querySelector(`[data-f="${f}"]`);
      if (el) el.textContent = v || "—";
    };
    set("call", spot.callsign);
    set("ref", spot.ref);
    set("band", spot.band);
    set("freq", freq);
    set("mode", spot.potaMode);

    const rstSent = wrap.querySelector("#psh-rst-sent");
    const rstRcvd = wrap.querySelector("#psh-rst-rcvd");
    const comment = wrap.querySelector("#psh-comment");
    rstSent.value = rst;
    rstRcvd.value = rst;

    const status = wrap.querySelector("#psh-status");
    const submit = wrap.querySelector("#psh-submit");

    const finish = (result) => {
      closeLogDialog();
      resolve(result);
    };

    wrap.querySelector("#psh-cancel").addEventListener("click", () => finish(null));
    wrap.querySelector(".psh-dialog-x").addEventListener("click", () => finish(null));
    // Clicking the backdrop cancels; clicking inside the dialog must not.
    wrap.addEventListener("mousedown", (ev) => {
      if (ev.target === wrap) finish(null);
    });

    submit.addEventListener("click", () => {
      finish({
        rstSent: rstSent.value.trim(),
        rstRcvd: rstRcvd.value.trim(),
        comment: comment.value.trim()
      });
    });

    // Enter submits, from any field. Escape is handled on the document.
    wrap.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        submit.click();
      }
    });

    document.body.appendChild(wrap);
    dialogEl = wrap;
    dialogSubmit = submit;

    // Focus the first thing the operator is likely to change, not the dialog.
    rstSent.focus();
    rstSent.select();
  });
}

/** Replace the dialog's status line. Used while submitting, and on failure. */
function setDialogStatus(text, kind) {
  const el = dialogEl && dialogEl.querySelector("#psh-status");
  if (!el) return;
  el.textContent = text;
  el.className = "psh-dialog-status" + (kind ? " psh-" + kind : "");
}

function setDialogBusy(busy) {
  const el = dialogEl && dialogEl.querySelector("#psh-submit");
  if (el) el.disabled = !!busy;
}
