import type { MapExtract, MapSwitch } from '../types/tarkov';

export type ExtractKind =
  | 'pmc'
  | 'scav'
  | 'coop'
  | 'vehicle'
  | 'flare'
  | 'secret'
  | 'power'
  | 'special';

export interface ExtractVisualMeta {
  kind: ExtractKind;
  label: string;
  color: string;
  bg: string;
  border: string;
  svg: string;
}

const RUBLES_ID = '5449016a4bdc2d6f028b456f';

const META_BY_KIND: Record<ExtractKind, ExtractVisualMeta> = {
  pmc: {
    kind: 'pmc',
    label: 'PMC Extract',
    color: '#10b981',
    bg: 'rgba(10, 26, 20, 0.94)',
    border: '#10b981',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  },
  scav: {
    kind: 'scav',
    label: 'Scav Extract',
    color: '#fb923c',
    bg: 'rgba(30, 17, 8, 0.94)',
    border: '#fb923c',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fb923c" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  },
  coop: {
    kind: 'coop',
    label: 'Co-op Extract',
    color: '#a78bfa',
    bg: 'rgba(20, 13, 34, 0.94)',
    border: '#a78bfa',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  },
  vehicle: {
    kind: 'vehicle',
    label: 'Vehicle (V-Ex)',
    color: '#f59e0b',
    bg: 'rgba(32, 22, 6, 0.94)',
    border: '#f59e0b',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2-4H8L6 10l-2.5 1.1C2.7 11.3 2 12.1 2 13v3c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg>`,
  },
  flare: {
    kind: 'flare',
    label: 'Signal Flare',
    color: '#4ade80',
    bg: 'rgba(10, 29, 15, 0.94)',
    border: '#4ade80',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
  },
  secret: {
    kind: 'secret',
    label: 'Secret / Code',
    color: '#38bdf8',
    bg: 'rgba(8, 22, 34, 0.94)',
    border: '#38bdf8',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`,
  },
  power: {
    kind: 'power',
    label: 'Power / Switch',
    color: '#facc15',
    bg: 'rgba(32, 26, 5, 0.94)',
    border: '#facc15',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#facc15" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  },
  special: {
    kind: 'special',
    label: 'Special / No Bag',
    color: '#2dd4bf',
    bg: 'rgba(8, 28, 26, 0.94)',
    border: '#2dd4bf',
    svg: `<svg style="display:block;flex-shrink:0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2dd4bf" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 3 4 8 5-5 5 15H2L8 3z"/></svg>`,
  },
};

export function getExtractVisualMeta(kind: ExtractKind): ExtractVisualMeta {
  return META_BY_KIND[kind];
}

export function classifyExtract(
  extract: Pick<MapExtract, 'name' | 'faction' | 'transferItemId' | 'switchIds'>,
  switches?: MapSwitch[]
): ExtractVisualMeta {
  const name = extract.name ?? '';

  if (extract.faction === 'shared' || /co-?op/i.test(name)) {
    return META_BY_KIND.coop;
  }
  if (/v-ex|vehicle|\bcar\b/i.test(name) || extract.transferItemId === RUBLES_ID) {
    return META_BY_KIND.vehicle;
  }
  if (/flare/i.test(name)) {
    return META_BY_KIND.flare;
  }
  if (
    (extract.transferItemId && extract.transferItemId !== RUBLES_ID) ||
    /smuggler|secret|minefield/i.test(name)
  ) {
    return META_BY_KIND.secret;
  }

  const explicitlyActivatedBySwitch =
    Array.isArray(switches) &&
    switches.some((sw) =>
      sw.activates.some(
        (act) => act.kind === 'extract' && act.targetName && act.targetName.toLowerCase() === name.toLowerCase()
      )
    );
  if (
    /zb-1013|d-2|hermetic|saferoom|elevator|parking gate|hangar gate|power/i.test(name) ||
    explicitlyActivatedBySwitch
  ) {
    return META_BY_KIND.power;
  }

  if (/cliff|mountain|hole in|sewer|manhole/i.test(name)) {
    return META_BY_KIND.special;
  }
  if (extract.faction === 'scav') {
    return META_BY_KIND.scav;
  }
  return META_BY_KIND.pmc;
}

export const BOSS_SKULL_SVG = `<svg style="display:block;flex-shrink:0" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff1f2" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="12" r="1.4" fill="#fb7185" stroke="none"/><circle cx="15" cy="12" r="1.4" fill="#fb7185" stroke="none"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/></svg>`;

export const EXTRACT_LEGEND_ITEMS: ExtractVisualMeta[] = [
  META_BY_KIND.pmc,
  META_BY_KIND.scav,
  META_BY_KIND.vehicle,
  META_BY_KIND.coop,
  META_BY_KIND.flare,
  META_BY_KIND.secret,
  META_BY_KIND.power,
  META_BY_KIND.special,
];
