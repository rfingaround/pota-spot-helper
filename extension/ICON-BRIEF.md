# POTA Spot Helper — Icon Reproduction Notes

## Identity

POTA Spot Helper is a small browser extension for amateur-radio operators. It reads a selected
Parks on the Air (POTA) spot and sends the spot frequency to the operator's radio.
The icon represents a compact, friendly radio/communications robot — not a park,
tree, landscape, or full application interface.

## Approved visual direction

Create a centered, front-facing robot head as a compact app/extension icon.

- **Silhouette:** rounded-square charcoal tile with a friendly, compact silver robot head.
- **Head:** smooth white/silver helmet shell, symmetrical left-to-right, with small rounded
  side pods/ear pieces.
- **Antenna:** short mast centered on top of the head, ending in a small round yellow/amber
  element. Two clean broadcast arcs on each side of the antenna indicate radio activity.
- **Visor:** one wide, glossy, near-black horizontal oval/rounded capsule. It is completely
  blank: **no eyes, eyebrows, cheeks, mouth, or facial marks inside the visor**.
- **Lower grille:** a horizontal rounded black inset below the visor, with a small set of
  evenly spaced vertical white/silver bars and one taller yellow center bar.
- **Proportions:** visor is slightly wider than the grille. Keep the grille modest in size;
  it should be clearly smaller than the visor, not equal width and not oversized. Preserve
  the compact relationship established in the approved icon.
- **Expression/personality:** friendly through the rounded industrial design and proportions,
  not through a cartoon face.
- **Rendering:** clean, high-contrast vector-style artwork with restrained metallic shading
  and crisp outlines. Avoid excessive gloss, tiny mechanical details, gradients that muddy
  the silhouette, or thin strokes that disappear at toolbar scale.

## Color palette

These are practical reproduction values matched to the approved artwork; treat them as
the palette specification rather than claiming they are exact source-pixel samples.

| Role | Hex | Usage |
|---|---|---|
| Charcoal tile | `#101214` | Rounded-square background |
| Deep black | `#050607` | Visor, grille, dark outlines |
| Silver midtone | `#AEB4BC` | Helmet shading and side pods |
| Light silver | `#D9DDE2` | Metallic shell highlights |
| Warm white | `#F7F8FA` | Main shell and grille bars |
| Signal yellow | `#FFD21A` | Broadcast arcs and center grille bar |
| Amber highlight | `#F5A900` | Antenna tip and warm yellow shading |

Use yellow as the only strong accent. Do not introduce green, blue, or orange as a
separate accent color. The antenna may use a subtle amber-to-yellow highlight.

## Composition and small-size rules

- Square 1:1 composition; robot centered and occupying most of the tile.
- Keep the antenna tip and all broadcast arcs inside the safe area.
- Preserve a strong dark/light separation between visor, shell, and background.
- Avoid text, wordmarks, waveform decorations, borders outside the rounded-square tile,
  scenery, trees, and extra symbols.
- The icon must remain recognizable at **16×16 and 20×20 px**.
- At small sizes, simplify metallic highlights and retain only the defining shapes:
  antenna + broadcast arcs, silver head, wide blank visor, smaller grille, yellow center bar.
- Do not add eyes to make the robot friendlier. Its approved design is intentionally eyeless.

## Reproduction prompt

> Design a compact, polished vector-style Chrome extension icon for **POTA Spot Helper**, an
> amateur-radio POTA spot-to-radio tuning helper. Show a centered, front-facing friendly
> radio robot head on a rounded-square charcoal tile. The robot has a smooth symmetrical
> white and silver helmet shell, small rounded side pods, a short centered antenna with a
> glowing round yellow/amber tip, and two simple yellow broadcast arcs on each side of the
> antenna. Its face is a single wide, glossy, completely blank black visor — absolutely no
> eyes, eyebrows, cheeks, or facial features. Beneath the visor is a smaller horizontal
> rounded black grille containing a few evenly spaced vertical white bars and one taller
> yellow center bar. The visor must be slightly wider than the grille. Keep the grille
> modestly sized, clearly smaller than the visor. Use charcoal `#101214`, deep black
> `#050607`, silver `#AEB4BC` and `#D9DDE2`, warm white `#F7F8FA`, signal yellow `#FFD21A`,
> and amber `#F5A900`. Use crisp outlines, restrained metallic highlights, strong
> silhouette, balanced symmetry, and simple geometry that remains legible at 16–20 pixels.
> No text, no wordmark, no landscape, no trees, no extra interface elements.

## Deliverables

Recommended Chrome extension icon files:

- `icon-16.png`
- `icon-20.png`
- `icon-32.png`
- `icon-48.png`
- `icon-128.png`

The package also includes `icon-master-512.png` as a larger raster master.

## Notes

The included PNGs are derived from the approved concept sheet and resized with high-quality
Lanczos resampling. They are raster assets, not editable vector artwork. For production
work, use the reproduction prompt above as a design brief and create a clean vector master
(SVG) before exporting final PNGs. Review the 16 px and 20 px versions at actual size;
automatically downscaled artwork may need hand-tuned pixel-level simplification.
