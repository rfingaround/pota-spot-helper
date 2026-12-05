#!/usr/bin/env python3
"""
shoot-views.py — capture the pota.app spots page in each view mode.

WHY THIS EXISTS
---------------
The extension claims to work in all three view modes (table, list, card), and
that claim is worth *showing* rather than asserting. But the view mode is a
**persisted account setting on pota.app** — it is not in localStorage and not in
the URL, so it cannot be pre-seeded by loading a different address. The dropdown
has to actually be operated.

Two things make that less obvious than it sounds:

1. **Synthetic `.click()` does not open it.** Vuetify's v-select opens on
   `mousedown`, so the element needs real mouse events. These are dispatched
   through the DevTools Protocol (`Input.dispatchMouseEvent`), not from JS.
2. **The menu renders in a detached overlay** under `.v-overlay-container`, not
   inside the select, so option elements are searched document-wide.

Run against elf, where Chromium and the extension are:

    chromium-browser --headless=new --remote-debugging-port=9222 \
        --load-extension=~/pota-spot-helper/extension ... &
    ./shoot-views.py --port 9222 --out ./shots

The extension must be loaded, or the buttons will not be in the screenshots.
"""
import argparse
import base64
import json
import sys
import time
import urllib.request

import websocket


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=60)
        self.n = 0

    def call(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})

    def js(self, expr):
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True)
        if "exceptionDetails" in r:
            raise RuntimeError(f"JS failed: {r['exceptionDetails']}")
        return r.get("result", {}).get("value")

    def js_fn(self, fn_src, *args):
        """Call a function expression with arguments.

        The whole call must be parenthesised — `(fn)(a)` evaluates fn in global
        scope where `arguments` is undefined.
        """
        call = "(" + fn_src + ")(" + ",".join(json.dumps(a) for a in args) + ")"
        return self.js(call)

    def mouse(self, kind, x, y, button="left", clicks=1):
        self.call(
            "Input.dispatchMouseEvent",
            type=kind,
            x=x,
            y=y,
            button=button,
            buttons=1 if kind in ("mousePressed", "mouseMoved") else 0,
            clickCount=clicks,
        )

    def click_at(self, x, y):
        """A real click: move, press, release. Vuetify needs the mousedown."""
        self.mouse("mouseMoved", x, y)
        time.sleep(0.05)
        self.mouse("mousePressed", x, y)
        time.sleep(0.08)
        self.mouse("mouseReleased", x, y)

    def shot(self, path):
        data = self.call("Page.captureScreenshot", format="png")["data"]
        with open(path, "wb") as fh:
            fh.write(base64.b64decode(data))
        return path


def target_ws(port, want="pota.app"):
    for _ in range(30):
        try:
            raw = urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=5).read()
        except Exception:
            time.sleep(1)
            continue
        for t in json.loads(raw):
            if t.get("type") == "page" and want in t.get("url", ""):
                return t["webSocketDebuggerUrl"]
        time.sleep(1)
    raise RuntimeError("no pota.app page target found")


# Centre point of the view select, in CSS pixels.
FIND_VIEW_SELECT = r"""
function (label) {
  const norm = (s) => (s || '').trim().toLowerCase();
  const want = norm(label);
  let sel = null;

  for (const el of document.querySelectorAll('.v-select')) {
    const name = el.getAttribute('aria-label') || '';
    if (name && norm(name).startsWith(want)) { sel = el; break; }
  }
  if (!sel) {
    for (const el of document.querySelectorAll('.v-select')) {
      if ((el.getAttribute('style') || '').includes('150px')) { sel = el; break; }
    }
  }
  if (!sel) return null;

  const r = sel.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: (sel.textContent || '').trim() };
}
"""

# Centre point of an option in the open overlay.
FIND_OPTION = r"""
function (label) {
  const norm = (s) => (s || '').trim().toLowerCase();
  const want = norm(label);
  const items = document.querySelectorAll('.v-overlay-container .v-list-item');
  for (const it of items) {
    const t = norm(it.textContent);
    if (t === want || t.startsWith(want)) {
      const r = it.getBoundingClientRect();
      if (r.width && r.height) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: it.textContent.trim() };
      }
    }
  }
  return { error: 'not found', saw: [...items].map((i) => i.textContent.trim()).slice(0, 10) };
}
"""


def set_view(cdp, mode):
    """Open the view select with real mouse events and pick an option."""
    box = cdp.js_fn(FIND_VIEW_SELECT, "View")
    if not box:
        return "no-view-select", False

    cdp.click_at(box["x"], box["y"])
    time.sleep(1.3)

    opt = cdp.js_fn(FIND_OPTION, mode)
    if not opt or "error" in opt:
        return f"no-option ({opt.get('saw') if opt else 'none'})", False

    cdp.click_at(opt["x"], opt["y"])
    return f"picked {opt['text']!r}", True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=9222)
    ap.add_argument("--out", default=".")
    ap.add_argument("--url", default="https://pota.app/#/")
    ap.add_argument("--settle", type=float, default=6.0)
    args = ap.parse_args()

    cdp = CDP(target_ws(args.port))
    cdp.call("Page.enable")
    cdp.call("Runtime.enable")

    print(f"page: {cdp.js('location.href')}")
    cdp.call("Page.navigate", url=args.url)
    time.sleep(20)

    spots = cdp.js("document.querySelectorAll('[ext-spot]').length")
    ours = cdp.js("document.querySelectorAll('button.psh-btn').length")
    print(f"spots: {spots}   injected buttons: {ours}")
    if not ours:
        print("WARNING: no injected buttons — is the extension loaded?", file=sys.stderr)

    for mode, fname in [("Table", "table"), ("List", "list"), ("Card", "card")]:
        print(f"\n--- {mode} ---")
        note, ok = set_view(cdp, mode)
        print(f"  {note}")
        if not ok:
            continue
        time.sleep(args.settle)

        spots = cdp.js("document.querySelectorAll('[ext-spot]').length")
        ours = cdp.js("document.querySelectorAll('button.psh-btn').length")
        card = cdp.js("!!document.querySelector('div.v-col[ext-spot]')")
        print(f"  spots={spots} buttons={ours} cardview={card}")

        path = f"{args.out}/{fname}.png"
        cdp.shot(path)
        print(f"  wrote {path}")

    cdp.ws.close()


if __name__ == "__main__":
    main()
