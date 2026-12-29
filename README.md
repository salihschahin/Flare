# Flare

A Windows desktop companion app for *Escape from Tarkov* built with Electron, React, TypeScript, Vite, Tailwind CSS, and Leaflet. Supports both **PvP** and **PvE** modes with separate profiles and cached market data from `json.tarkov.dev`.

## Features

- **Live Raid** — Monitors local Escape from Tarkov session logs (read-only) to show live raid status, detected map, PvP/PvE mode, raid timer, 7:00 Run-Through survival progress, active-only quests, and an optimal raid route (`Start -> Objectives -> Extract`). Includes a **Simulate Raid** mode for planning routes outside a raid.
- **Economy Hub** — Live Flea vs. Trader sell comparison with Flea fee calculation (including Intelligence Center & Hideout Management discounts), **Keep or Sell?** progression checker, Hideout Crafts (`₽` & `₽/hr`), Trader Barters, and `₽/slot` Loot Tier List.
- **Stash Scanner** — 100% local hybrid OCR (bundled Electron worker pool) and disk-cached visual icon matcher with main-stash and open-container detection (junk boxes, rigs, backpacks), border-graph multi-slot tile segmentation, stack count parsing, auto-detection, clipboard paste (`Ctrl+V`), file upload, grid calibration, interactive bounding boxes, and a Keep/Sell valuation sheet with CSV export.
- **Interactive Maps** — Satellite and Vector map layers, floor switching with blurred base context, deduplicated & clustered quest markers, boss spawn badges, categorized extract icons & legend, transits, Raid Prep panel, and in-game screenshot coordinate pin watcher.
- **Quest Helper** — Side Quests unlock graph with quick completion & prerequisite catch-up, **Story Chapters** tracker, **Daily / Weekly Operational Tasks** with live countdown timers, local **Tasks Screenshot OCR Scanner** (supporting Character Tasks and Trader Tasks blue/orange status detection), EFT historical log sync, and a searchable **Items & Keys** checklist.
- **Hideout & Settings** — Station level tracker, trader loyalty levels, Screenshots/Logs folder pickers, and JSON backup import/export.

## Recommended EFT Setup

Windows often intercepts the default `PrintScreen` key for Snipping Tool. In Escape from Tarkov, open **Settings → Controls → Make Screenshot** and rebind it to a non-conflicting key (such as `F12` or `Scroll Lock`) so in-game screenshots save cleanly for live map pins, the Stash Scanner, and the Tasks Scanner.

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

Outputs the packaged application to `release/Flare-win32-x64/Flare.exe` and creates a `Flare.lnk` shortcut in the project root.
