/*
 * about.js — fills in the About block's dynamic bits.
 *
 * Everything here is either read from the manifest (so it cannot drift from the
 * real version) or a single URL constant (so the links move in one place).
 */

// ---------------------------------------------------------------------------
// ONE PLACE for the project's URLs. Change these and every link follows.
// ---------------------------------------------------------------------------
const LINKS = {
  // The website.
  site: "https://rfingaround.com/pota-spot-helper/",
  repo: "https://github.com/rfingaround/pota-spot-helper",
  issues: "https://github.com/rfingaround/pota-spot-helper/issues",
  license: "https://github.com/rfingaround/pota-spot-helper/blob/main/LICENSE"
};

const manifest = chrome.runtime.getManifest();

document.getElementById("aboutVersion").textContent = "v" + manifest.version;

// The title attribute carries the URL too, so it is readable on hover even
// before the site exists.
for (const [id, url] of [
  ["aboutSite", LINKS.site],
  ["aboutRepo", LINKS.repo],
  ["aboutIssues", LINKS.issues],
  ["aboutLicense", LINKS.license]
]) {
  const el = document.getElementById(id);
  if (!el) continue;
  el.href = url;
  el.title = url;
}
