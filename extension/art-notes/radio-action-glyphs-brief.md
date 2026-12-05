# POTA Pal — Radio Action Button Glyphs

## Purpose

Two compact UI glyphs for the POTA Pal Chrome extension:
1. **Change frequency + mode** — tells the radio to retune to the selected POTA spot.
2. **Mark not heard** — marks a spot as not heard.

These are functional button glyphs, not standalone app icons. The host button CSS supplies
the background, border, radius, hover, focus, and pressed states.

## Shared visual language

- Transparent background.
- No button tile, outer border, frame, or enclosing shape.
- Flat, high-contrast vector geometry.
- Strong strokes and simple silhouettes that remain legible at 20×20 px.
- Use the POTA Pal brand palette:
  - Charcoal `#101214`
  - Deep black `#050607`
  - Silver `#AEB4BC`
  - Light silver `#D9DDE2`
  - White `#F7F8FA`
  - Signal yellow `#FFD21A`
  - Amber `#F5A900`
- Yellow is the action accent. White and silver form the radio/listening symbol.
- Avoid gradients, fine details, tiny labels, and text.

## Glyph 1 — Change frequency + mode

A simple, centered radio antenna with two nested broadcast arcs above it. A vertical mast
and small round antenna tip establish the radio identity. Two opposing horizontal yellow
arrows cross the lower mast to communicate changing/tuning frequency.

At 20 px:
- Preserve the antenna mast and radio-wave arcs.
- Keep the opposing arrows bold and visually distinct.
- Do not add a radio chassis, frequency readout, mode label, dial, or extra controls.
- The icon should read as **radio retune/change**, not volume or generic refresh.

## Glyph 2 — Mark not heard

A simplified white listening-ear contour crossed by a bold diagonal yellow slash.
The ear is the listening cue; the slash indicates that the spot was not heard.

At 20 px:
- Keep the ear contour broad and simple.
- Keep the yellow slash prominent.
- Avoid extra sound-wave marks or small details.

## Reproduction prompt

Create two matching, transparent-background vector UI glyphs for the POTA Pal Chrome
extension. Use only simple, bold geometry designed specifically for 20×20 pixel rendering.
Do not draw button backgrounds, rounded-square tiles, borders, frames, or text. Use the
brand palette: white `#F7F8FA`, light silver `#D9DDE2`, silver `#AEB4BC`, charcoal `#101214`,
deep black `#050607`, and signal yellow `#FFD21A`.

For the **change frequency + mode** glyph, draw a centered white/silver radio antenna mast
with a small round tip and two nested broadcast arcs above it. Add bold yellow opposing
horizontal arrows across the lower mast to mean retuning/changing frequency. Keep it
symmetrical, compact, and immediately readable at 20 px. No radio chassis, text, frequency
digits, mode labels, tuning knob, or decorative details.

For the **mark not heard** glyph, draw a simple white listening-ear contour with one bold
diagonal yellow slash crossing it. Keep the ear and slash thick enough to remain clear at
20 px. No enclosing circle, button border, text, or background.

Both glyphs should have consistent stroke weight, clean rounded caps and joins, and
transparent backgrounds. The host UI supplies button styling.

## Included exports

Each glyph is supplied as:
- Editable/scalable SVG master.
- PNG at 20, 32, 40, 64, and 128 px.

Use the SVG masters where possible. The 20 px PNGs are rasterized at exact dimensions;
for CSS, prefer SVG or a 2× raster source if the browser/device pixel ratio requires it.
