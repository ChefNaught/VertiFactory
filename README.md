# VERTIFACTORY

A vertical factory planner for Satisfactory. Pick a product and a rate, set your foundation footing, and it lays out your factory floor by floor: machines to scale, belts, splitters, mergers, and conveyor lifts.

Tool created by ChefNaught.

Live: https://vertifactory.orozcodroidx.workers.dev/

## Features
- Every base and alternate recipe, chosen per item
- Floor-by-floor build cards with machines drawn to true metre scale
- Overclock and somersloop settings per machine or per group
- Optional Industrial Evolution (MkPlus) machine tiers
- Max floors setting, with a suggested larger footing when a build won't fit
- Export and import plans, download any floor as SVG

## Use it
Open the live link, or download `index.html` and open it in any browser. It runs fully offline, one file, no install.

## Build from source
```
cd src
python3 build.py
```
This inlines the CSS, recipe data and scripts into `index.html` at the repo root.

- `src/core.js`: recipe solver and floor layout (no DOM)
- `src/ui.js`: controls, floor cards, popovers
- `src/app.css`, `src/svg.css`, `src/index.template.html`: look and page shell
- `data/planner-data.js`: recipes, items and building sizes used by the app

## Disclaimer
VERTIFACTORY is an unofficial fan-made tool. It is not affiliated with or endorsed by Coffee Stain Studios. Satisfactory and all related names and game data are trademarks and property of Coffee Stain Studios.

Recipe data adapted from the SatisfactoryTools project (MIT License) by greeny.

## License
MIT, see LICENSE.
