# Tarkov Tactical Companion

A Windows desktop companion app for *Escape from Tarkov* built with Electron, React, TypeScript, Vite, Tailwind CSS, and Leaflet. Supports both **PvP** and **PvE** modes with separate profiles and cached market data from `json.tarkov.dev`.

## Features

- **Live Raid** — Monitors local Escape from Tarkov session logs (read-only) to show game status, detected map, PvP/PvE mode, raid timer, 7:00 Run-Through survival progress, active-only quests, and an optimal raid route line (`Start -> Objectives -> Extract`). Includes a **Simulate Raid** mode for testing routes outside a raid.
- **Economy Hub** — Live Flea vs. Trader sell comparison with Flea fee calculation (including Intelligence Center & Hideout Management discounts), **Keep or Sell?** progression checker, Hideout Crafts (`₽` & `₽/hr`), Trader Barters, and `₽/slot` Loot Tier List.
- **Stash Scanner** — 100% local hybrid OCR (bundled Electron worker pool) and disk-cached visual icon matcher with main-stash and open-container detection (junk boxes, rigs, backpacks), border-graph multi-slot tile segmentation, stack count parsing, auto-detection, clipboard paste (`Ctrl+V`), file upload, grid calibration, interactive bounding boxes, and a Keep/Sell valuation sheet with CSV export.
- **Locations (Interactive Maps)** — Satellite and Vector map layers, floor switching with blurred base context, deduplicated & clustered quest markers, boss spawn badges, categorized extract icons & legend, transits, Raid Prep panel, and `PrintScreen` coordinate pin watcher.
- **Quest Helper** — Status solver, unlock chain tree, Trader/Map/Level/Kappa/Lightkeeper filters, active in-game quest toggle, EFT log sync, and aggregated items/keys checklist.
- **Hideout & Config** — Station level tracker, trader loyalty levels, Screenshots/Logs folder pickers, and JSON backup import/export.

## Development

```bash
npm install
npm run dev
```

## Checks & Tests

```bash
npm run typecheck
npm test
npm run build
```

## Build Standalone Windows `.exe`

```bash
npm run build:exe
```

Outputs the packaged application to `release/Tarkov Tactical Companion-win32-x64/`.
