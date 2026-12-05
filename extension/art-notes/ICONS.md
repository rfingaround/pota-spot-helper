# Regenerating the app icon set

The icon set is generated from the **vector master**, not hand-drawn. Keep it that
way: an SVG can be re-rendered at any size, a PNG cannot be scaled up.

```
art-notes/robot-master.svg     the master (817x792 — NOT square)
icons/icon-16.png
icons/icon-20.png
icons/icon-32.png
icons/icon-48.png
icons/icon-128.png
icons/icon-master-512.png      a 512 raster of the same art
```

## Why the master is not square

The artwork is **817×792** — ratio 1.0316, about 3% wider than tall. Chrome
extension icons must be square. Stretching it would make the rounded corners
elliptical and the robot subtly fat, so the script **scales uniformly and
centre-crops** the 3% overflow instead. Nothing is distorted.

## The script

```sh
./make-icons.sh
```

It renders the SVG through Chrome at 1634×1584, crops to a square, and Lanczos-
downsamples to each size. Chrome is used because it is the one SVG rasteriser
guaranteed present and it honours the gradients and filters in this file.

## Known compromise: 16px

**The 16px is the weakest of the set.** The visor is the largest single shape in
the artwork and at 16px it dominates, squeezing the grille into a band. A
hand-tuned 16px would be better — a simplified robot, or just the antenna and
arcs — but it would be a second piece of artwork to maintain, and 16px only
appears in a browser tab strip.

Regenerate from the master and accept it, or draw a 16px variant and change this
script to use it for that one size.

## Editing the master

The SVG has `role="img"` and `<title>`/`<desc>`, and uses `<defs>` gradients plus
one Gaussian-blur filter for the antenna's shadow. If a rasteriser other than
Chrome is used later, check that filter — some drop it silently.
