# Visual check list

A person runs this list against the running Village. It is not automated.
Requirements: 6.4 (ink-outline style), 6.5 (30 fps with 300 files).

## Setup

1. `npm run build`, then `node dist/cli.js start --no-open` in a project (this repo works). Open the printed URL.
2. Use Settings (top right), then "Preview: Cozy / Cursed", for the view. A Kiro prompt (hook) or the first edit to a tracked file starts the JINX sequence.
3. Open each reference image in `reference/screenshots/` next to the browser and compare the elements below.
4. Open the browser console. It must show no errors or warnings from the scene.

## Look targets (both views)

- [ ] **District clustering.** Each folder is a tight cluster of houses. Gaps between houses in one district are 1 to 2 tiles. Gaps between districts are also 1 to 2 tiles, with no large empty field.
- [ ] **Island size.** The island radius equals the farthest house distance from the centre plus 2 tiles. No big empty ground ring, and no house on the edge or off the island.
- [ ] **Camera.** On load the camera looks down at about 50 degrees and the whole island fits in view. Adding files (island grows) re-fits the camera. Zoom in and zoom out buttons work.
- [ ] **Faces.** Faces are small and bubbly, next to the door (not on the roof or wall centre), and have a soft shadow under them. Eyes and mouth stay readable at the default zoom.
- [ ] **Lighting.** Warm sun, soft shadows, hemisphere light (sky tint above, ground tint below), a sky gradient, and light fog that fades the far water without hiding the island.
- [ ] **Outline.** Houses and props have an ink outline (6.4).

## `v4-cozy.png` (Cozy view)

- [ ] Bright daylight island, saturated colours.
- [ ] Soft white clouds drift above the island.
- [ ] Water ring around the island, edge visible against the sky.
- [ ] Every house and citizen looks happy. No red tint, no gravestones, no broken or dark houses, no bats, no orb, no scaffold, no tombstones, no lanterns.
- [ ] Welcome title "Welcome to <project name>" on the intro overlay.
- [ ] Switching to Cozy while real problems exist hides them (presentation only; MCP tools still report the real state).

## `v4-cursed.png` (Cursed view)

- [ ] Night lighting: dark blue sky, dim sun, moon or cold light, dark clouds.
- [ ] Sick districts glow red (ground glow and tinted houses). Dark districts (unticked tasks) look dim, not red. Dark and sick are visibly different.
- [ ] Freed districts (all tasks ticked, none sick, no gravestones) have warm lanterns.
- [ ] The castle shows the red-eyed orb above it. Tasks naming no path darken the castle.
- [ ] Broken houses are tinted red and show their faces: dead-eyed (sick), scared, and neutral (healthy neighbours).
- [ ] Gravestones stand in the yard of files with secrets. Tombstones mark deleted files.
- [ ] Bats fly around the castle.
- [ ] Title "Nevermerge" after the curse.

## Story sequence (`intro-welcome.png`, `intro-jinx.png`, `intro-reveal.png`)

- [ ] Welcome: cozy village, welcome title, intro line.
- [ ] JINX: flash, the word JINX, then the switch to Cursed (title "Nevermerge").
- [ ] Reveal: the real state appears at once, without replaying history.
- [ ] Reduced motion (OS setting): flash and fast motion become fades and cuts.

## Film shots (`film-orbit.png`, `film-outbreak.png`, `film-throne.png`)

- [ ] Orbit: the camera circles the island with the full cluster in view.
- [ ] Outbreak: red sickness spreads from the sick source to the files that import it, house by house.
- [ ] Throne: the castle and the red-eyed orb framed close, with the village behind.

## Quality tiers

Open the Village with each URL, or use the Quality selector. Each lower tier must still render a complete village, with fewer effects.

- [ ] `?quality=high`: postprocessing outline, SSAO, bloom, tilt-shift, grain, vignette.
- [ ] `?quality=medium`: fewer effects than high.
- [ ] `?quality=low`: no heavy effects, outline by inverted hulls. Starts here automatically above 150 files.
- [ ] `?quality=off`: plain render, no postprocessing, no outline effects.
- [ ] An invalid value (`?quality=ultra`) is ignored and falls back to `high`.
- [ ] The tier drops by itself when the frame rate stays under 30 fps, and the Quality selector shows the new tier.

## 300-file frame rate (6.5)

- [ ] Make a project with 300 source files (for example `mkdir big && cd big && for i in $(seq 1 300); do echo "export const a$i = $i;" > f$i.ts; done`).
- [ ] Start the Village there on a laptop with integrated graphics.
- [ ] Orbit and zoom for 30 seconds in Cozy, then in Cursed. The frame rate (browser dev tools performance monitor) stays at 30 fps or more, possibly after the tier drops automatically.
- [ ] Record the machine, browser, final tier, and measured fps here: ______
