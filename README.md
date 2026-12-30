# VertiFactory

A vertical factory planner for Satisfactory. Pick a product and a rate, set your foundation footprint, and it lays out your factory floor by floor — machines to true scale, belts, pipes, splitters, mergers and conveyor lifts, ready to build in game.

Created by **ChefNaught**.

![Building shapes](screenshots/vf-shapes-motor5.png)

## Features

- **Vertical floors** — bottom-up towers: smelters and starting machines on the lower floors, each stage higher, final output at the top. Click any floor for a top-down build card.
- **True scale** — machines at game dimensions (Constructor 8×10 m, Refinery 10×22 m, …), 2 m belts (4 per foundation), 1.2 m pipes, 4×4 m splitters/mergers, 2×2 m lifts. Everything inside the walls.
- **Building shapes** — optional tick box: L, U, T, stepped and notched footprints instead of just big squares. Off by default; calculations are identical either way.
- **Single Floor mode** — no footprint to set; the platform auto-sizes however large it needs to be. Footprint input is Tower mode only.
- **Alternate recipes** — every base and alternate recipe, chosen up top in the RECIPES section. Your picks **save automatically** and carry into other builds.
- **Industrial Evolution** — optional Mk2/Mk3 machine tiers, selectable per step (mix vanilla and IE machines freely).
- **Auto Smelter** — optional Automatic Instant Smelters for ore-to-ingot, quartz and concrete, vanilla ratios. (Silica stays on Constructors, as in game.)
- **Overclocking & Somersloops** — per step, via the machine popover.
- **Honest logistics** — a splitter only where flow forks, a merger only where flows join; branch belts labelled with their actual flow; over-capacity flow splits into parallel belts/pipes/lifts within tier instead of just painting red; stacked conveyor poles only as a last resort, never more than two high, always marked with the items sharing the run.
- **Belt clipping & between-floors routing** — both optional tick boxes, on by default, for tight puzzle-fit layouts like compact blueprints. Turn them off for strict no-overlap routing on the machine floor.
- **Raw resources panel** — total ores/base materials coming in, with miner-input sliders; supply below need scales the plan to the scarcest resource.
- **Hover to trace** — hovering a belt lights only the connected line coming into and going out of it, producer to consumer.
- Export/import plans, download any floor as SVG.

![Flow conservation](screenshots/vf-flow-conservation.png)

![Computer 10/min, strict routing](screenshots/vf-computer10-25x35-strict.png)

## How to run

- **Online (GitHub Pages):** once Pages is enabled for this repo (Settings → Pages → Deploy from a branch → `main`, root), the planner is live at `https://<your-username>.github.io/<repo-name>/`.
- **Locally:** download `index.html` and open it in any browser. One file, runs fully offline, no install, no server.

## Build from source

```
cd src
python3 build.py
```

This inlines the CSS, recipe data and scripts into `index.html` at the repo root.

- `src/core.js` — recipe solver and floor layout (no DOM)
- `src/ui.js` — controls, floor cards, popovers
- `src/app.css`, `src/svg.css`, `src/index.template.html` — look and page shell
- `data/planner-data.js` — recipes, items and building sizes used by the app
- `tests/run-tests.js` — regression tests (`node tests/run-tests.js`)

## Disclaimer

VertiFactory is an **unofficial fan-made tool**. It is not affiliated with, endorsed by, or sponsored by Coffee Stain Studios. Satisfactory, FICSIT, and all related names, item/recipe data and game content are trademarks and property of **Coffee Stain Studios AB**. They are used here only to describe the game this tool plans for.

Recipe data adapted from the SatisfactoryTools project (MIT License) by greeny.

## Licence

MIT for the VertiFactory code — see [LICENSE](LICENSE). The MIT licence covers this project's code only; it does not grant any rights to Satisfactory game data, names or trademarks, which belong to Coffee Stain Studios AB.
