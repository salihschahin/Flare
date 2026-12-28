import type { LucideIcon } from 'lucide-react';
import {
  Coins,
  Crosshair,
  LayoutDashboard,
  Map as MapIcon,
  Radio,
  ScanSearch,
  ScrollText,
  Settings2,
  Shield,
  Timer,
  Wrench,
} from 'lucide-react';
import type { AppViewId } from '../types/tarkov';

export interface ActiveModuleDefinition {
  id: AppViewId;
  label: string;
  shortDesc: string;
  icon: LucideIcon;
}

export interface FutureModuleSlot {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  etaLabel: string;
}

export const CORE_MODULES: ActiveModuleDefinition[] = [
  {
    id: 'dashboard',
    label: 'Command',
    shortDesc: 'Tactical overview & quick intel',
    icon: LayoutDashboard,
  },
  {
    id: 'live',
    label: 'Live Raid',
    shortDesc: 'Live status, active quests & route line',
    icon: Radio,
  },
  {
    id: 'economy',
    label: 'Economy',
    shortDesc: 'Flea vs Trader, Keep/Sell, Crafts & Loot',
    icon: Coins,
  },
  {
    id: 'stash',
    label: 'Stash Scanner',
    shortDesc: 'Scan stash screenshot → Keep/Sell sheet',
    icon: ScanSearch,
  },
  {
    id: 'maps',
    label: 'Locations',
    shortDesc: 'Interactive maps, Raid Prep & Screenshot Pin',
    icon: MapIcon,
  },
  {
    id: 'quests',
    label: 'Quests',
    shortDesc: 'Tracker, chains, Kappa & item checklists',
    icon: ScrollText,
  },
  {
    id: 'settings',
    label: 'Hideout & Config',
    shortDesc: 'Hideout levels, watcher & backups',
    icon: Settings2,
  },
];

export const FUTURE_MODULE_SLOTS: FutureModuleSlot[] = [
  {
    id: 'ballistics',
    label: 'Ammo & Ballistics',
    description: 'Penetration vs Armor Class chart, damage drop-off & recoil stats.',
    icon: Crosshair,
    etaLabel: 'Planned Slot',
  },
  {
    id: 'gunsmith',
    label: 'Gunsmith Builder',
    description: 'Step-by-step cheapest mod lists built straight from live Flea prices.',
    icon: Wrench,
    etaLabel: 'Planned Slot',
  },
  {
    id: 'loadouts',
    label: 'Loadout Cost Calc',
    description: 'Preset kit budgeting, insurance ROI, and trader availability checks.',
    icon: Shield,
    etaLabel: 'Planned Slot',
  },
  {
    id: 'timers',
    label: 'Raid & Craft Timers',
    description: 'In-raid day/night clocks, scav cooldowns & Hideout completion alerts.',
    icon: Timer,
    etaLabel: 'Planned Slot',
  },
];
