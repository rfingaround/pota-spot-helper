/*
 * respot.js — the re-spot template, and posting a spot to pota.app.
 *
 * WHY THIS IS SEPARATE FROM logform.js
 *
 * Logging a QSO and re-spotting are different acts with different destinations.
 * Logging goes to the local bridge and then a logger on this machine; re-spotting
 * posts to pota.app over the network, publicly, as the operator. Keeping them in
 * one file would invite treating them as one action, which they are not — either
 * can be done without the other.
 */

// ---------------------------------------------------------------------------
// The template
// ---------------------------------------------------------------------------

/**
 * Expand a re-spot template.
 *
 * Parameters are {UPPER_CASE} names. One construct beyond substitution:
 *
 *   {IFCOMMENT - {COMMENT}}
 *
 * which vanishes entirely when {COMMENT} is empty. Without it the default
 * template produces a dangling " - " on every QSO with no comment, which is the
 * common case.
 *
 * Unrecognised {NAMES} are left alone rather than blanked — a typo in a template
 * should be visible in the output, not silently produce a gap.
 */
function expandTemplate(tpl, params) {
  if (!tpl) return "";

  // The conditional first, before general substitution. It is the only structure
  // in the template, and it has to be resolved while the braces are still there.
  let out = tpl.replace(/\{IFCOMMENT\s+([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/gi, (_m, inner) => {
    const comment = String(params.COMMENT || "").trim();
    if (!comment) return "";
    // Expand the inner text, which may itself contain {COMMENT}.
    return expandTemplate(inner, params);
  });

  out = out.replace(/\{([A-Z_]+)\}/g, (m, name) => {
    const v = params[name];
    return v === undefined || v === null ? m : String(v);
  });

  // Collapse the whitespace the conditional can leave behind. "  - " with an
  // empty comment becomes " - ", and a run of spaces before a bracket looks like
  // a bug even when it is not.
  return out.replace(/\s+/g, " ").trim();
}

/** The marker appended to every re-spot. Not a template parameter, by design. */
const RESPOT_SUFFIX = "[via RF-PSH]";

/**
 * The comment string to post for a re-spot.
 *
 * The suffix is appended here, not in the template, and there is no setting for
 * it. A provenance marker that can be removed by editing a preference is not a
 * marker.
 */
function buildRespotComment(qso, settings) {
  const params = {
    RST_SENT: qso.rstSent,
    RST_RCVD: qso.rstRcvd,
    CALL: qso.callsign,
    PARK: qso.ref,
    BAND: qso.band,
    MODE: qso.mode,
    FREQ: qso.freqKhz,
    COMMENT: qso.comment,
    MY_CALLSIGN: settings.myCall || "",
    MY_GRIDSQUARE: settings.myGridsquare || "",
    MY_LOCATION: settings.myLocation || ""
  };

  const tpl =
    settings.respotTemplate ||
    "{RST_SENT} from {MY_GRIDSQUARE} ({MY_LOCATION}) {IFCOMMENT - {COMMENT}}";

  const body = expandTemplate(tpl, params);
  return body ? `${body} ${RESPOT_SUFFIX}` : RESPOT_SUFFIX;
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

/**
 * Post a re-spot to pota.app.
 *
 * Done from the PAGE's context, not the worker's: pota.app authenticates with
 * Cognito, and the session lives in the page's own storage. A fetch from the
 * service worker would carry the extension's origin and no cookies, and would be
 * rejected. From the page, the request is same-site and carries whatever the
 * operator's session has.
 *
 * Note this means the request is subject to the page's CSP rather than the
 * extension's — which is the point, and the reason it works.
 */
async function postRespot(qso, comment) {
  const payload = {
    activator: qso.callsign,
    spotter: qso.myCall,
    frequency: String(qso.freqKhz),
    reference: qso.ref,
    mode: qso.mode,
    // Claim to be the web client, because that is what this is: a request made
    // from pota.app's own page by a signed-in operator. The provenance marker
    // goes in the comment, where it is visible, rather than in a field that
    // would be a lie.
    source: "Web",
    comments: comment
  };

  const res = await fetch("https://api.pota.app/spot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload)
  });

  let detail = "";
  try {
    const body = await res.json();
    if (typeof body === "string") detail = body;
    else if (body && body.message) detail = body.message;
  } catch (err) {
    // No body worth reading is the normal case on success.
  }

  return { ok: res.ok, status: res.status, detail };
}
