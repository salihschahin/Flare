<div align="center">

<img src="build/icon.png" width="96" height="96" alt="Flare logo" />

# Flare

**A fast, 100% local Windows desktop companion for *Escape from Tarkov*.**

Live Raid route solver · Economy & Flea fee analysis · Local Stash Screenshot Scanner · Interactive Maps · Quest Helper (Side, Story & Daily/Weekly)

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0f172a?style=flat-square&logo=windows&logoColor=e5a95c)](https://github.com/salihschahin/Flare)
[![Modes](https://img.shields.io/badge/Modes-PvP%20%26%20PvE-1e293b?style=flat-square&color=e5a95c&labelColor=0f172a)](#why-flare)
[![Compliance](https://img.shields.io/badge/100%25%20Local-Read--Only%20%26%20ToS--Safe-10b981?style=flat-square&labelColor=0f172a)](#why-flare)
[![Stack](https://img.shields.io/badge/Built%20With-Electron%20%C2%B7%20React%20%C2%B7%20TypeScript-334155?style=flat-square&labelColor=0f172a)](#tech-stack)
[![License](https://img.shields.io/badge/License-GPLv3-e5a95c?style=flat-square&labelColor=0f172a)](LICENSE)

[Features](#features) · [Recommended EFT Setup](#recommended-eft-setup) · [Quick Start & Build](#development--build) · [License](#license)

<br />

<img src="docs/screenshots/overview.png" alt="Flare Overview" width="100%" />

</div>

---

## Why Flare?

| | |
| :--- | :--- |
| **100% Local & Read-Only** | Reads only Escape from Tarkov's local session logs and screenshot folder. No memory reading, no DLL injection, no in-game overlays, and no account login required. |
| **Separate PvP & PvE Profiles** | Dedicated quest progress, Hideout levels, trader loyalty, and cached market prices for both **PvP** and **PvE** with one-click switching. |
| **Offline-Ready Market Data** | Syncs live prices, quests, crafts, barters, and maps from [`json.tarkov.dev`](https://tarkov.dev/) and caches everything locally for instant startup. |
| **Built for Second Monitors** | Frameless dark-mode Windows desktop client with Always-on-Top pinning, `Ctrl+K` global quick search, and JSON profile backup import/export. |

---

## Features

### Live Raid & Optimal Route Solver

Monitors local Escape from Tarkov session logs in real time to detect raid status (`Menus`, `Matching`, `Loading Map`, `In Raid`), map, PvP/PvE mode, live raid timer, and the **7:00 Run-Through** survival threshold. Displays only your active in-game quests and computes the shortest route (`Spawn → Objectives → Extract`). Includes **Simulate Raid** mode for planning routes before deploying.

<img src="docs/screenshots/live-raid.png" alt="Flare Live Raid and Optimal Route Solver" width="100%" />

---

### Local Stash Screenshot Scanner

100% local hybrid OCR (bundled Electron worker pool) + disk-cached icon matching. Detects both your **Main Stash** and open containers (**Scav Junk Boxes, cases, rigs, backpacks**), segments multi-slot items, parses ammo stack counts, draws clickable bounding boxes for one-click corrections, and generates a **Keep / Sell** valuation sheet cross-referenced with your active quests and Hideout progression — complete with **CSV export**, multi-page append mode, and `Ctrl+V` clipboard paste.

<img src="docs/screenshots/stash-scanner.png" alt="Flare Stash Screenshot Scanner" width="100%" />

---

### Interactive Maps & Position Pin

Switch between **Satellite** and **Vector** views with multi-floor switching (softly blurring the base map and off-floor markers for clarity), deduplicated & clustered quest markers, boss spawn badges, categorized extract icons (`PMC`, `V-Ex`, `Co-op`, `Flare`, `Power`, `Secret`, `Scav`), map-to-map transits, a **Raid Prep** checklist drawer, and automatic in-game screenshot coordinate pinning.

<img src="docs/screenshots/maps.png" alt="Flare Interactive Maps and Raid Prep" width="100%" />

---

### Quest Helper (Side, Story & Daily / Weekly)

Tracks your full quest progression across **Side Quests**, **Story Chapters**, **Daily / Weekly Operational Tasks** (with live expiry countdowns), and a searchable **Items & Keys** checklist. Syncs automatically from EFT historical logs or directly from screenshots of your in-game Tasks screens — including automatic **Trader Tasks** row status detection (blue completed vs. orange active rows) and prerequisite catch-up.

<img src="docs/screenshots/quests.png" alt="Flare Quest Helper" width="100%" />

---

### Economy Hub & Hideout

- **Trader vs. Flea**: Real-time net profit comparison with exact Flea Market fee calculation (including **Intelligence Center 3** `-30%` and **Hideout Management** discounts) and optimal listing price suggestions.
- **Keep or Sell?**: Instantly see whether an item is needed Found-in-Raid for upcoming quests or Hideout upgrades.
- **Crafts, Barters & Loot Tiers**: Sortable Hideout Crafts (`₽` & `₽/hr`), Trader Barters, and `₽/slot` Loot Tier List.
- **Hideout & Settings**: Station level tracker, trader loyalty levels, custom Logs/Screenshots folder pickers, configurable **Auto Screenshot Cleanup** (interval-based dumping with Recycle Bin or permanent delete), and JSON backup import/export.

---

## Recommended EFT Setup

> [!TIP]
> **Avoid Windows `PrintScreen` conflicts:** Windows 10/11 often intercepts `PrintScreen` for Snipping Tool, preventing Escape from Tarkov from saving screenshots cleanly.
>
> In Escape from Tarkov, open **Settings → Controls → Make Screenshot** and rebind it to a non-conflicting key (such as `F12` or `Scroll Lock`). Flare automatically watches your EFT Screenshots and Logs folders so live map pins, the Stash Scanner, and the Tasks Scanner work seamlessly.

---

## Development & Build

### Prerequisites
- Windows 10 / 11 (x64)
- [Node.js](https://nodejs.org/) 20+

### Run in Development

```bash
git clone https://github.com/salihschahin/Flare.git
cd Flare
npm install
npm run dev
```

### Typecheck, Tests & Production Build

```bash
npm run typecheck
npm test
npm run build
```

### Package Standalone Windows `.exe`

```bash
npm run build:exe
```

Outputs the standalone desktop build to `release/Flare-win32-x64/Flare.exe` and creates a `Flare.lnk` shortcut in the project root.

---

## Tech Stack

- **Desktop Runtime**: Electron
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Maps**: Leaflet
- **Local OCR**: Tesseract.js (bundled local worker pool + `eng.traineddata.gz`)
- **Game Data**: [`json.tarkov.dev`](https://tarkov.dev/)

---

## Disclaimer & License

*Flare is an independent community project and is not affiliated with, endorsed by, or connected to Battlestate Games. Escape from Tarkov is a trademark of Battlestate Games Limited.*

Released under the [GNU General Public License v3.0](LICENSE).
