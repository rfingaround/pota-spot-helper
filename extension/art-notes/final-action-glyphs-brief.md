# POTA Pal — Final Radio Action Button Glyphs

## Purpose

These two glyphs are functional controls for the POTA Pal Chrome extension:

1. **Change frequency + mode** — sends the selected POTA spot's frequency and mode to the radio.
2. **Mark not heard** — marks a spot as not heard.

They are icon glyphs only. The extension's CSS supplies button background, border, radius,
hover, focus, disabled, and pressed states.

## Shared visual language

- Transparent background; no button tile, border, frame, or surrounding shape.
- Compact, flat vector artwork with bold, clean geometry.
- Designed for legibility at 20×20 px, not merely scaled down from a large illustration.
- Rounded caps and joins; consistent visual weight between the two glyphs.
- No labels, text, digits, gradients, drop shadows, or ornamental detail.
- Use the POTA Pal brand palette:
  - Charcoal `#101214`
  - Deep black `#050607`
  - Silver `#AEB4BC`
  - Light silver `#D9DDE2`
  - Warm white `#F7F8FA`
  - Signal yellow `#FFD21A`
  - Amber `#F5A900`
- Signal yellow is reserved for the action cue.

## Glyph 1 — Change frequency + mode

A minimal **radio tuning meter**, deliberately distinct from a volume or signal-strength
indicator.

- A thin silver/white semicircular frequency arc.
- Exactly three simple graduated tick marks along the arc.
- One prominent yellow needle pointing from a round lower pivot to a position on the arc.
- Silver pivot with a dark center.
- No speaker, radio chassis, frequency text, mode label, arrows, enclosing gauge housing,
  background tile, or decorative border.

The defining visual is the yellow needle pointing to a position on a frequency scale.
Avoid the familiar volume-meter appearance: do not use stacked bars, multiple filled
segments, or a large filled semicircular gauge face.

At 20×20 px, preserve only the arc, three ticks, needle, and pivot. Keep the needle
visually dominant and the arc light enough not to compete with it.

## Glyph 2 — Mark not heard

Use the conventional **speaker with sound waves crossed by a diagonal slash**.

- Simple white/silver speaker silhouette.
- Two curved sound-wave marks to establish the speaker.
- One bold diagonal signal-yellow slash.
- No enclosing circle, text, button border, or background tile.

At 20×20 px, prioritize the speaker silhouette and slash. Keep sound-wave strokes thick
enough to survive rasterization.

## Reproduction prompt

Create two matching transparent-background vector UI glyphs for the POTA Pal Chrome
extension. These are functional button icons, not standalone app icons. Do not draw any
button background, rounded-square tile, border, frame, label, text, digits, gradient, or
shadow. Use a compact flat-vector style with clean rounded strokes and the POTA Pal palette:
charcoal `#101214`, deep black `#050607`, silver `#AEB4BC`, light silver `#D9DDE2`,
warm white `#F7F8FA`, and signal yellow `#FFD21A`.

For the **change frequency + mode** glyph, draw a minimal silver semicircular radio
frequency scale with exactly three graduated tick marks. Add a bold signal-yellow needle
that points from a round silver pivot at the bottom toward one position on the arc. Keep
the arc thin and the needle dominant. It must read as tuning to a frequency position,
not as a volume control or signal-strength meter. Do not add bars, filled meter segments,
speaker shapes, labels, arrows, radio chassis, or an enclosing gauge housing.

For the **mark not heard** glyph, draw a conventional white/silver speaker silhouette with
two curved sound-wave marks, crossed by one bold diagonal signal-yellow slash. Do not
enclose it in a circle or button frame.

Both icons must remain clearly recognizable at 20×20 pixels. Provide transparent SVG
masters and exact-size PNG exports.

## Included files

For each glyph:
- Editable/scalable SVG master.
- PNG exports at 20, 32, 40, 64, and 128 pixels.

Use the SVG master in the extension where possible. Use the exact-size 20px PNG only when
a raster asset is required. For high-density displays, use SVG or a 2× raster export.
