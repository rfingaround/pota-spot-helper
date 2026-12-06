/*
 * logform.js — the Log QSO dialog.
 *
 * WHY A FORM AT ALL
 *
 * A Log click used to send whatever the spot happened to carry: every QSO went
 * into a permanent log with RST 59 and no note, and the operator never saw what
 * was being recorded. A form makes the QSO reviewable before it is sent.
 *
 * EVERY FIELD IS EDITABLE. An earlier version showed the spot's facts read-only
 * on the grounds that "they came from the site". That was wrong: the operator is
 * the authority on what they worked, spots go stale, and a spot can be mistyped.
 * Everything is pre-filled from the spot and everything can be changed.
 *
 * TWO ACTIONS, NOT ONE
 *
 *   Log it   — records the QSO locally, via the bridge, to an external logger.
 *   Re-spot  — posts a spot to pota.app. Only shown when the operator is signed
 *              in there, because it posts publicly as them.
 *
 * They are independent. Either can be done without the other, and neither implies
 * the other has happened.
 */

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

let dialogEl = null;

/** Default RST for a mode, since a spot never carries one. */
function defaultRST(potaMode) {
  const m = String(potaMode || "").toUpperCase();
  return m === "CW" || m === "CWR" ? "599" : "59";
}

function closeLogDialog() {
  if (dialogEl) {
    dialogEl.remove();
    dialogEl = null;
  }
  document.removeEventListener("keydown", onDialogKey, true);
}

function onDialogKey(ev) {
  if (!dialogEl) return;
  if (ev.key === "Escape") {
    ev.stopPropagation();
    closeLogDialog();
    return;
  }
  // Keep the site from acting on keystrokes meant for the form. pota.app binds
  // single keys (arrows move spots, space selects) — typing a comment must not
  // also move the spot list.
  if (ev.target.closest && ev.target.closest(".psh-dialog")) {
    ev.stopPropagation();
  }
}

/**
 * Show the Log dialog for a spot. Resolves with:
 *   null                      cancelled
 *   { action: "log",    fields }  submit the QSO to the logger
 *   { action: "respot", fields }  post a re-spot to pota.app
 */
function askForQSO(spot, opts) {
  closeLogDialog();
  const canRespot = !!(opts && opts.canRespot);
  // Whether the bridge has a logger configured. Reported, not gated on: the
  // dialog is still worth opening to check the fields, set a template, or
  // re-spot — and a button that cannot be opened is a button that cannot be
  // debugged.
  const canLog = !(opts && opts.loggingConfigured === false);

  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "psh-dialog-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Log this QSO");

    // RST: the operator's last values if they have used them, otherwise the mode
    // default. Remembered values win, because an operator who logs 599 in CW is
    // stating a habit, not accepting a guess — and retyping it every QSO is the
    // thing this avoids.
    const rstDefault = defaultRST(spot.potaMode);
    const s0 = opts.settings || {};
    const rstSent = s0.lastRstSent || rstDefault;
    const rstRcvd = s0.lastRstRcvd || rstDefault;
    // The operator's usual power, from Settings. Pre-filled so it is not retyped
    // every QSO, and editable because it is not always the same — a QRP
    // activation and a 100 W one are the same station.
    const txPower = s0.txPower || "";

    // Every field is an input. The spot's values are the starting point, not a
    // fixed record.
    const field = (id, label, value, opts2 = {}) => `
      <label class="psh-field ${opts2.wide ? "psh-wide" : ""}">
        <span>${label}</span>
        <input type="text" id="psh-${id}" value="${escapeAttr(value)}"
               ${opts2.mono ? 'class="psh-mono"' : ""}
               maxlength="${opts2.max || 120}" autocomplete="off" spellcheck="false">
      </label>`;

    wrap.innerHTML = `
      <div class="psh-dialog">
        <div class="psh-dialog-head">
          <span class="psh-dialog-title">Log this QSO</span>
          <button type="button" class="psh-dialog-x" aria-label="Cancel">×</button>
        </div>

        <div class="psh-dialog-body">
          ${
            canLog
              ? ""
              : `<div class="psh-dialog-warn">
                   No logger is configured on the bridge, so <strong>Log it</strong>
                   will fail. Start the bridge with <code>-log-target</code> and
                   <code>-log-addr</code> to enable it. The fields below still work,
                   and re-spotting is unaffected.
                 </div>`
          }
          <div class="psh-grid">
            ${field("call", "Call", spot.callsign, { mono: true, max: 20 })}
            ${field("ref", "Park", spot.ref, { mono: true, max: 20 })}
            ${field("band", "Band", spot.band, { max: 10 })}
            ${field("freq", "Freq (kHz)", spot.freqKhz === null ? "" : spot.freqKhz, { max: 12 })}
            ${field("mode", "Mode", spot.potaMode, { max: 12 })}
            ${field("rst-sent", "RST sent", rstSent, { max: 6 })}
            ${field("rst-rcvd", "RST received", rstRcvd, { max: 6 })}
            ${field("tx-power", "TX power (W)", txPower, { max: 10 })}
          </div>
          ${field("comment", "Comment", "", { wide: true })}

          <div class="psh-dialog-status" id="psh-status" role="status"></div>

          ${
            canRespot
              ? `<div class="psh-respot-preview">
                   <span class="psh-respot-label">Re-spot comment</span>
                   <span class="psh-mono" id="psh-respot-text"></span>
                 </div>`
              : ""
          }
        </div>

        <div class="psh-dialog-foot">
          <button type="button" class="psh-btn-text" id="psh-cancel">Cancel</button>
          ${
            canRespot
              ? `<button type="button" class="psh-btn-secondary" id="psh-respot">Re-spot</button>`
              : ""
          }
          <button type="button" class="psh-btn-primary" id="psh-log"
                  ${canLog ? "" : 'title="no logger configured on the bridge"'}>Log it</button>
        </div>
      </div>
    `;

    const val = (id) => (wrap.querySelector(`#psh-${id}`) || {}).value || "";
    const status = (text, kind) => {
      const el = wrap.querySelector("#psh-status");
      if (!el) return;
      el.textContent = text;
      el.className = "psh-dialog-status" + (kind ? " psh-" + kind : "");
    };

    const readFields = () => ({
      callsign: val("call").trim().toUpperCase(),
      ref: val("ref").trim().toUpperCase(),
      band: val("band").trim(),
      freqKhz: parseFloat(val("freq")),
      mode: val("mode").trim().toUpperCase(),
      rstSent: val("rst-sent").trim(),
      rstRcvd: val("rst-rcvd").trim(),
      txPower: val("tx-power").trim(),
      comment: val("comment").trim()
    });

    const finish = (result) => {
      closeLogDialog();
      resolve(result);
    };

    // Expose the dialog's own status setter and a re-enable, so the CALLER can
    // report into this dialog rather than building a new one. Rebuilding was a
    // real bug: a failed log called askForQSO again, which stacked a second
    // dialog over the first and left the error underneath it — so the operator
    // saw nothing happen at all.

    wrap.querySelector("#psh-cancel").addEventListener("click", () => finish(null));
    wrap.querySelector(".psh-dialog-x").addEventListener("click", () => finish(null));
    wrap.addEventListener("mousedown", (ev) => {
      if (ev.target === wrap) finish(null);
    });

    const busy = (on, which) => {
      for (const id of ["psh-log", "psh-respot", "psh-cancel"]) {
        const b = wrap.querySelector("#" + id);
        if (b) b.disabled = !!on;
      }
      if (on && which) status(which + "…");
    };

    wrap.querySelector("#psh-log").addEventListener("click", () => {
      const f = readFields();
      if (!f.callsign) return status("a callsign is required", "err");
      if (!Number.isFinite(f.freqKhz) || f.freqKhz <= 0) {
        return status("a frequency is required", "err");
      }
      busy(true, "sending");
      // The caller does the sending, so the dialog can report the outcome and
      // stay open on failure with the operator's text intact.
      resolve({ action: "log", fields: f, stayOpen: true });
    });

    const respotBtn = wrap.querySelector("#psh-respot");
    if (respotBtn) {
      respotBtn.addEventListener("click", () => {
        const f = readFields();
        if (!f.callsign) return status("a callsign is required", "err");
        if (!f.ref) return status("a park reference is required to re-spot", "err");
        if (!Number.isFinite(f.freqKhz) || f.freqKhz <= 0) {
          return status("a frequency is required to re-spot", "err");
        }
        busy(true, "posting");
        resolve({ action: "respot", fields: f, stayOpen: true });
      });
    }

    // Live preview of the re-spot comment, so the operator can see what will be
    // posted publicly before posting it.
    const preview = wrap.querySelector("#psh-respot-text");
    if (preview) {
      const update = () => {
        preview.textContent = buildRespotComment(
          { ...readFields(), callsign: val("call"), ref: val("ref") },
          opts.settings
        );
      };
      update();
      for (const id of ["psh-rst-sent", "psh-comment", "psh-call", "psh-ref"]) {
        const el = wrap.querySelector("#" + id);
        if (el) el.addEventListener("input", update);
      }
    }

    wrap.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        wrap.querySelector("#psh-log").click();
      }
    });

    document.body.appendChild(wrap);
    dialogEl = wrap;

    // Expose the dialog's own status setter and re-enable, so the CALLER can
    // report into THIS dialog rather than building a new one. Rebuilding was the
    // bug: a failed log re-entered askForQSO, which stacked a second dialog over
    // the first and left the error underneath — the operator saw nothing happen.
    // Attached here, after dialogEl exists.
    wrap.report = status;
    wrap.reEnable = () => {
      for (const id of ["psh-log", "psh-respot", "psh-cancel"]) {
        const b = wrap.querySelector("#" + id);
        if (b) b.disabled = false;
      }
    };
    // Re-arm the same dialog for another submit. The caller uses this instead of
    // calling askForQSO again — calling it again ran closeLogDialog() as its first
    // line, which destroyed the dialog and the error message just written into it.
    wrap.rearm = (resolveNext) => {
      const arm = () => {
        const f = readFields();
        if (!f.callsign) return status("a callsign is required", "err");
        if (!Number.isFinite(f.freqKhz) || f.freqKhz <= 0) {
          return status("a frequency is required", "err");
        }
        busy(true, "sending");
        resolveNext({ action: "log", fields: f, stayOpen: true });
      };
      wrap.querySelector("#psh-log").onclick = arm;
      const rb = wrap.querySelector("#psh-respot");
      if (rb) {
        rb.onclick = () => {
          const f = readFields();
          if (!f.callsign) return status("a callsign is required", "err");
          if (!f.ref) return status("a park reference is required to re-spot", "err");
          if (!Number.isFinite(f.freqKhz) || f.freqKhz <= 0) {
            return status("a frequency is required to re-spot", "err");
          }
          busy(true, "posting");
          resolveNext({ action: "respot", fields: f, stayOpen: true });
        };
      }
      wrap.reEnable();
    };
    document.addEventListener("keydown", onDialogKey, true);

    const first = wrap.querySelector("#psh-call");
    if (first) {
      first.focus();
      first.select();
    }
  });
}

/** Re-enable the dialog's buttons and report a message. */
function setDialogStatus(text, kind) {
  const el = dialogEl && dialogEl.querySelector("#psh-status");
  if (!el) return;
  el.textContent = text;
  el.className = "psh-dialog-status" + (kind ? " psh-" + kind : "");
  for (const id of ["psh-log", "psh-respot", "psh-cancel"]) {
    const b = dialogEl.querySelector("#" + id);
    if (b) b.disabled = false;
  }
}

function escapeAttr(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
