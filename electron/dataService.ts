import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { JSONPath } from 'jsonpath-plus';
import type {
  GameDataBundle,
  GameMode,
  HideoutCraft,
  HideoutStation,
  PriceStats,
  PriceUpdatePayload,
  TarkovItem,
  TarkovMap,
  TarkovTask,
  TarkovTrader,
  TraderBarter,
  Vec3,
} from '../src/types/tarkov';

const API_BASE = 'https://json.tarkov.dev';
const SCHEMA_VERSION = 1;
const CACHE_TTL_MS = 15 * 60 * 1000;
const PRICES_STALE_MS = 5 * 60 * 1000;

interface JsonEnvelope<T = any> {
  data: T;
  translations?: string[];
}

function getCacheFilePath(gameMode: GameMode): string {
  return path.join(app.getPath('userData'), 'data-cache', `${gameMode}-bundle-v${SCHEMA_VERSION}.json`);
}

async function fetchJson<T = any>(endpointPath: string): Promise<JsonEnvelope<T>> {
  const url = `${API_BASE}/${endpointPath}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}: ${res.statusText}`);
  }
  return (await res.json()) as JsonEnvelope<T>;
}

/**
 * Fetches an endpoint and its `_en` translation dictionary, then merges
 * ONLY the JSONPaths declared in `response.translations` so IDs (like `objective.id`)
 * are never overwritten.
 */
async function fetchTranslated<T = any>(endpointPath: string): Promise<T> {
  const [payload, enPayload] = await Promise.all([
    fetchJson<T>(endpointPath),
    fetchJson<Record<string, string>>(`${endpointPath}_en`),
  ]);

  const dict = enPayload.data ?? {};
  const paths = payload.translations ?? [];

  for (const jPath of paths) {
    try {
      JSONPath({
        path: jPath,
        json: payload,
        resultType: 'all',
        callback: (result: { value: unknown; parent: Record<string | number, unknown>; parentProperty: string | number }) => {
          const val = result.value;
          if (typeof val === 'string' && Object.prototype.hasOwnProperty.call(dict, val)) {
            result.parent[result.parentProperty] = dict[val];
          }
        },
      });
    } catch (err) {
      console.warn(`[dataService] JSONPath warning for ${endpointPath} (${jPath}):`, err);
    }
  }

  return payload.data;
}

function toVec3(raw: any): Vec3 {
  return {
    x: Number(raw?.x ?? 0),
    y: Number(raw?.y ?? 0),
    z: Number(raw?.z ?? 0),
  };
}

function applyPricesToItems(
  items: Record<string, TarkovItem>,
  pricesMap: Record<string, { RUB?: PriceStats }>
): void {
  for (const item of Object.values(items)) {
    const rub = pricesMap[item.id]?.RUB;
    if (rub) {
      item.lastLowPrice = rub.lastLowPrice ?? null;
      item.avg24hPrice = rub.avg24hPrice ?? null;
      item.low24hPrice = rub.low24hPrice ?? null;
      item.high24hPrice = rub.high24hPrice ?? null;
      item.changeLast48h = rub.changeLast48h ?? null;
      item.changeLast48hPercent = rub.changeLast48hPercent ?? null;
      item.lastOfferCount = rub.lastOfferCount ?? null;
      item.lastScan = rub.lastScan ?? null;
    }
  }
}

async function readDiskCache(gameMode: GameMode): Promise<GameDataBundle | null> {
  try {
    const file = getCacheFilePath(gameMode);
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as GameDataBundle;
    if (parsed && parsed.schemaVersion === SCHEMA_VERSION && parsed.gameMode === gameMode) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function writeDiskCache(bundle: GameDataBundle): Promise<void> {
  const file = getCacheFilePath(bundle.gameMode);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmpFile = `${file}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(bundle), 'utf8');
  await fs.rename(tmpFile, file);
}

const memoryCache = new Map<GameMode, GameDataBundle>();

export async function fetchFreshGameBundle(gameMode: GameMode): Promise<GameDataBundle> {
  const [tradersRaw, itemsRaw, tasksRaw, mapsRaw, hideoutRaw, pricesEnv, craftsEnv, bartersEnv] =
    await Promise.all([
      fetchTranslated<Record<string, any>>(`${gameMode}/traders`),
      fetchTranslated<any>(`${gameMode}/items`),
      fetchTranslated<any>(`${gameMode}/tasks`),
      fetchTranslated<any>(`${gameMode}/maps`),
      fetchTranslated<Record<string, any>>(`${gameMode}/hideout`),
      fetchJson<{ currencies?: Record<string, string>; prices?: Record<string, { RUB?: PriceStats }> }>(
        `${gameMode}/prices`
      ),
      fetchJson<any[]>(`${gameMode}/crafts`),
      fetchJson<any[]>(`${gameMode}/barters`),
    ]);

  const now = Date.now();

  // Categories map
  const categories: Record<string, string> = {};
  for (const [id, cat] of Object.entries<any>(itemsRaw.itemCategories ?? {})) {
    categories[id] = cat?.name ?? id;
  }

  // Traders
  const traders: Record<string, TarkovTrader> = {};
  for (const [id, t] of Object.entries<any>(tradersRaw ?? {})) {
    traders[id] = {
      id: t.id ?? id,
      name: t.name ?? id,
      description: t.description ?? '',
      normalizedName: t.normalizedName ?? id,
      currency: t.currency ?? 'RUB',
      resetTime: t.resetTime,
      discount: t.discount,
      imageLink: t.imageLink,
      levels: Array.isArray(t.levels)
        ? t.levels.map((l: any) => ({
            id: l.id ?? `${id}-${l.level}`,
            level: Number(l.level ?? 1),
            requiredPlayerLevel: Number(l.requiredPlayerLevel ?? 0),
            requiredReputation: Number(l.requiredReputation ?? 0),
            requiredCommerce: Number(l.requiredCommerce ?? 0),
            payRate: Number(l.payRate ?? 0),
          }))
        : [],
    };
  }

  // Items
  const items: Record<string, TarkovItem> = {};
  for (const [id, it] of Object.entries<any>(itemsRaw.items ?? {})) {
    const catIds: string[] = Array.isArray(it.categories) ? it.categories : [];
    items[id] = {
      id: it.id ?? id,
      name: it.name ?? id,
      shortName: it.shortName ?? it.name ?? id,
      normalizedName: it.normalizedName ?? id,
      description: it.description ?? '',
      width: Number(it.width ?? 1),
      height: Number(it.height ?? 1),
      weight: Number(it.weight ?? 0),
      basePrice: Number(it.basePrice ?? 0),
      types: Array.isArray(it.types) ? it.types : [],
      categories: catIds,
      categoryNames: catIds.map((cid) => categories[cid]).filter(Boolean),
      wikiLink: it.wikiLink,
      link: it.link,
      iconLink: it.iconLink,
      gridImageLink: it.gridImageLink,
      baseImageLink: it.baseImageLink,
      inspectImageLink: it.inspectImageLink,
      image512pxLink: it.image512pxLink,
      backgroundColor: it.backgroundColor,
      minLevelForFlea: it.minLevelForFlea,
      lastLowPrice: it.lastLowPrice ?? null,
      avg24hPrice: it.avg24hPrice ?? null,
      low24hPrice: null,
      high24hPrice: it.high24hPrice ?? null,
      changeLast48h: it.changeLast48h ?? null,
      changeLast48hPercent: it.changeLast48hPercent ?? null,
      lastOfferCount: it.lastOfferCount ?? null,
      lastScan: it.lastScan ?? null,
      sellToTrader: Array.isArray(it.sellToTrader)
        ? it.sellToTrader.map((s: any) => ({
            traderId: s.trader,
            price: Number(s.price ?? 0),
            priceRUB: Number(s.priceRUB ?? 0),
            currency: s.currency ?? 'RUB',
            currencyItem: s.currencyItem,
          }))
        : [],
      buyFromTrader: Array.isArray(it.buyFromTrader)
        ? it.buyFromTrader.map((b: any) => ({
            traderId: b.trader,
            price: Number(b.price ?? 0),
            priceRUB: Number(b.priceRUB ?? 0),
            currency: b.currency ?? 'RUB',
            minTraderLevel: Number(b.minTraderLevel ?? 1),
            taskUnlock: b.taskUnlock ?? null,
            buyLimit: b.buyLimit ?? null,
          }))
        : [],
    };
  }

  // Overlay latest live prices
  const pricesDict = pricesEnv.data?.prices ?? {};
  applyPricesToItems(items, pricesDict);

  // Tasks
  const questItemsDict: Record<string, any> = tasksRaw.questItems ?? {};
  const tasks: TarkovTask[] = Object.values<any>(tasksRaw.tasks ?? {}).map((t) => ({
    id: t.id,
    name: t.name ?? t.id,
    normalizedName: t.normalizedName ?? t.id,
    traderId: t.trader,
    mapId: t.map ?? null,
    wikiLink: t.wikiLink,
    taskImageLink: t.taskImageLink,
    minPlayerLevel: Number(t.minPlayerLevel ?? 1),
    experience: Number(t.experience ?? 0),
    factionName: t.factionName ?? 'Any',
    kappaRequired: Boolean(t.kappaRequired),
    lightkeeperRequired: Boolean(t.lightkeeperRequired),
    restartable: Boolean(t.restartable),
    taskRequirements: Array.isArray(t.taskRequirements)
      ? t.taskRequirements.map((r: any) => ({
          taskId: r.task,
          status: Array.isArray(r.status) ? r.status : ['complete'],
        }))
      : [],
    traderRequirements: Array.isArray(t.traderRequirements)
      ? t.traderRequirements.map((r: any) => ({
          id: r.id,
          requirementType: r.requirementType ?? 'level',
          compareMethod: r.compareMethod,
          value: Number(r.value ?? 0),
          traderId: r.trader,
        }))
      : [],
    objectives: Array.isArray(t.objectives)
      ? t.objectives.map((o: any) => {
          const qItem = o.questItem ? questItemsDict[o.questItem] : undefined;
          return {
            id: o.id,
            description: o.description ?? o.id,
            type: o.type ?? 'other',
            optional: Boolean(o.optional),
            count: o.count !== undefined ? Number(o.count) : undefined,
            foundInRaid: Boolean(o.foundInRaid),
            mapIds: Array.isArray(o.maps) ? o.maps : [],
            zones: Array.isArray(o.zones)
              ? o.zones.map((z: any) => ({
                  id: z.id ?? '',
                  name: z.name,
                  mapId: z.map ?? '',
                  position: toVec3(z.position),
                  outline: Array.isArray(z.outline) ? z.outline.map(toVec3) : undefined,
                  top: z.top !== undefined ? Number(z.top) : undefined,
                  bottom: z.bottom !== undefined ? Number(z.bottom) : undefined,
                }))
              : [],
            itemId: typeof o.item === 'string' ? o.item : undefined,
            itemIds: Array.isArray(o.items) ? o.items.filter((x: unknown): x is string => typeof x === 'string') : [],
            markerItemId: typeof o.markerItem === 'string' ? o.markerItem : undefined,
            questItemId: typeof o.questItem === 'string' ? o.questItem : undefined,
            questItemName: qItem?.name,
            questItemIcon: qItem?.iconLink ?? qItem?.baseImageLink,
          };
        })
      : [],
    neededKeys: Array.isArray(t.neededKeys)
      ? t.neededKeys.map((nk: any) => ({
          mapId: nk.map ?? '',
          keyIds: Array.isArray(nk.keys) ? nk.keys : [],
        }))
      : [],
    finishRewards: {
      traderStanding: Array.isArray(t.finishRewards?.traderStanding)
        ? t.finishRewards.traderStanding.map((s: any) => ({
            traderId: s.trader,
            standing: Number(s.standing ?? 0),
          }))
        : [],
      items: Array.isArray(t.finishRewards?.items)
        ? t.finishRewards.items.map((ri: any) => ({
            itemId: ri.item,
            count: Number(ri.count ?? 1),
          }))
        : [],
      offerUnlock: Array.isArray(t.finishRewards?.offerUnlock)
        ? t.finishRewards.offerUnlock.map((ou: any) => ({
            traderId: ou.trader,
            itemId: ou.item,
            level: ou.level !== undefined ? Number(ou.level) : undefined,
          }))
        : [],
      craftUnlock: Array.isArray(t.finishRewards?.craftUnlock)
        ? t.finishRewards.craftUnlock.map((cu: any) => ({
            stationId: cu.station,
            level: cu.level !== undefined ? Number(cu.level) : undefined,
            itemId: cu.item,
            count: Number(cu.count ?? 1),
          }))
        : [],
      traderUnlock: Array.isArray(t.finishRewards?.traderUnlock) ? t.finishRewards.traderUnlock : [],
    },
  }));

  // Maps
  const mobsDict: Record<string, any> = mapsRaw.mobs ?? {};
  const maps: TarkovMap[] = Object.values<any>(mapsRaw.maps ?? {}).map((m) => {
    const switches = Array.isArray(m.switches) ? m.switches : [];
    const extractsList = Array.isArray(m.extracts) ? m.extracts : [];
    return {
      id: m.id,
      name: m.name ?? m.id,
      normalizedName: m.normalizedName ?? m.id,
      nameId: m.nameId ?? '',
      description: m.description ?? '',
      wiki: m.wiki,
      enemies: Array.isArray(m.enemies) ? m.enemies : [],
      raidDuration: m.raidDuration !== undefined ? Number(m.raidDuration) : undefined,
      players: m.players,
      minPlayerLevel: m.minPlayerLevel !== undefined ? Number(m.minPlayerLevel) : undefined,
      maxPlayerLevel: m.maxPlayerLevel !== undefined ? Number(m.maxPlayerLevel) : undefined,
      coordinateToCardinalRotation:
        m.coordinateToCardinalRotation !== undefined ? Number(m.coordinateToCardinalRotation) : undefined,
      extracts: extractsList.map((e: any) => ({
        id: e.id,
        name: e.name ?? 'Extract',
        faction: e.faction ?? 'shared',
        switchRequired: Boolean(e.switch),
        switchIds: Array.isArray(e.switches) ? e.switches : [],
        position: toVec3(e.position),
        outline: Array.isArray(e.outline) ? e.outline.map(toVec3) : undefined,
        top: e.top !== undefined ? Number(e.top) : undefined,
        bottom: e.bottom !== undefined ? Number(e.bottom) : undefined,
        transferItemId: e.transferItem?.item ?? null,
        transferItemCount: e.transferItem?.count ?? null,
      })),
      transits: Array.isArray(m.transits)
        ? m.transits.map((tr: any) => ({
            id: String(tr.id ?? ''),
            description: tr.description ?? 'Transit',
            targetMapId: tr.map ?? '',
            position: toVec3(tr.position),
            outline: Array.isArray(tr.outline) ? tr.outline.map(toVec3) : undefined,
            top: tr.top !== undefined ? Number(tr.top) : undefined,
            bottom: tr.bottom !== undefined ? Number(tr.bottom) : undefined,
          }))
        : [],
      locks: Array.isArray(m.locks)
        ? m.locks
            .filter((lk: any) => lk?.position && lk?.key)
            .map((lk: any) => ({
              id: lk.id ?? `${lk.key}-${lk.position?.x}`,
              lockType: lk.lockType ?? 'door',
              keyId: lk.key,
              needsPower: Boolean(lk.needsPower),
              position: toVec3(lk.position),
            }))
        : [],
      spawns: Array.isArray(m.spawns)
        ? m.spawns.map((sp: any) => ({
            position: toVec3(sp.position),
            sides: Array.isArray(sp.sides) ? sp.sides : [],
            categories: Array.isArray(sp.categories) ? sp.categories : [],
            zoneName: sp.zoneName,
          }))
        : [],
      bosses: Array.isArray(m.bosses)
        ? m.bosses.map((b: any) => {
            const mob = mobsDict[b.mob] ?? {};
            return {
              mobId: b.mob,
              mobName: mob.name ?? b.mob,
              normalizedName: mob.normalizedName ?? b.mob,
              imagePortraitLink: mob.imagePortraitLink,
              spawnChance: Number(b.spawnChance ?? 0),
              spawnLocations: Array.isArray(b.spawnLocations)
                ? b.spawnLocations.map((loc: any) => ({
                    name: loc.name ?? 'Zone',
                    chance: Number(loc.chance ?? 0),
                    spawnKey: loc.spawnKey,
                    positions: Array.isArray(loc.positions) ? loc.positions.map(toVec3) : [],
                  }))
                : [],
              escorts: Array.isArray(b.escorts)
                ? b.escorts.map((esc: any) => ({
                    mobId: esc.mob,
                    mobName: mobsDict[esc.mob]?.name ?? esc.mob,
                    amount: esc.amount,
                  }))
                : [],
            };
          })
        : [],
      switches: switches.map((sw: any) => ({
        id: sw.id,
        name: sw.name ?? 'Switch',
        position: toVec3(sw.position),
        activates: Array.isArray(sw.activates)
          ? sw.activates.map((act: any) => {
              if (act.extract) {
                const ex = extractsList.find((e: any) => e.id === act.extract);
                return { targetName: ex?.name ?? 'Extract', kind: 'extract' as const };
              }
              if (act.switch) {
                const other = switches.find((s: any) => s.id === act.switch);
                return { targetName: other?.name ?? 'Switch', kind: 'switch' as const };
              }
              return { kind: 'other' as const };
            })
          : [],
      })),
    };
  });

  // Hideout stations
  const hideoutStations: HideoutStation[] = Object.values<any>(hideoutRaw ?? {})
    .map((s) => ({
      id: s.id,
      name: s.name ?? s.id,
      normalizedName: s.normalizedName ?? s.id,
      areaType: Number(s.areaType ?? 0),
      imageLink: s.imageLink,
      levels: Array.isArray(s.levels)
        ? s.levels
            .map((l: any) => ({
              id: l.id ?? `${s.id}-${l.level}`,
              level: Number(l.level ?? 1),
              constructionTime: Number(l.constructionTime ?? 0),
              description: l.description,
              itemRequirements: Array.isArray(l.itemRequirements)
                ? l.itemRequirements.map((ir: any) => ({
                    id: ir.id ?? `${l.id}-${ir.item}`,
                    itemId: ir.item,
                    count: Number(ir.count ?? 1),
                    foundInRaid: Boolean(ir.attributes?.foundInRaid),
                  }))
                : [],
              stationLevelRequirements: Array.isArray(l.stationLevelRequirements)
                ? l.stationLevelRequirements.map((sr: any) => ({
                    id: sr.id ?? `${l.id}-${sr.station}`,
                    stationId: sr.station,
                    level: Number(sr.level ?? 1),
                  }))
                : [],
              traderRequirements: Array.isArray(l.traderRequirements)
                ? l.traderRequirements.map((tr: any) => ({
                    id: tr.id ?? `${l.id}-${tr.trader}`,
                    traderId: tr.trader,
                    level: Number(tr.value ?? tr.level ?? 1),
                  }))
                : [],
            }))
            .sort((a: any, b: any) => a.level - b.level)
        : [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Crafts
  const crafts: HideoutCraft[] = Array.isArray(craftsEnv.data)
    ? craftsEnv.data
        .filter((c: any) => c?.productItem?.item)
        .map((c: any) => ({
          id: c.id,
          stationId: c.station,
          level: Number(c.level ?? 1),
          duration: Number(c.duration ?? 0),
          taskUnlock: c.taskUnlock ?? null,
          requiredItems: Array.isArray(c.requiredItems)
            ? c.requiredItems
                .filter((r: any) => r?.item)
                .map((r: any) => ({ itemId: r.item, count: Number(r.count ?? 1) }))
            : [],
          productItem: {
            itemId: c.productItem.item,
            count: Number(c.productItem.count ?? 1),
          },
        }))
    : [];

  // Barters
  const barters: TraderBarter[] = Array.isArray(bartersEnv.data)
    ? bartersEnv.data
        .filter((b: any) => b?.offeredItem?.item)
        .map((b: any) => ({
          id: b.id,
          traderId: b.trader,
          minTraderLevel: Number(b.minTraderLevel ?? 1),
          taskUnlock: b.taskUnlock ?? null,
          buyLimit: b.buyLimit !== undefined ? Number(b.buyLimit) : null,
          restockAmount: b.restockAmount !== undefined ? Number(b.restockAmount) : null,
          requiredItems: Array.isArray(b.requiredItems)
            ? b.requiredItems
                .filter((r: any) => r?.item)
                .map((r: any) => ({ itemId: r.item, count: Number(r.count ?? 1) }))
            : [],
          offeredItem: {
            itemId: b.offeredItem.item,
            count: Number(b.offeredItem.count ?? 1),
          },
        }))
    : [];

  const flea = itemsRaw.fleaMarket ?? {};

  const bundle: GameDataBundle = {
    schemaVersion: SCHEMA_VERSION,
    gameMode,
    fetchedAt: now,
    pricesUpdatedAt: now,
    fromCache: false,
    staleOffline: false,
    fleaMarket: {
      name: flea.name ?? 'Flea Market',
      enabled: flea.enabled !== false,
      minPlayerLevel: Number(flea.minPlayerLevel ?? 15),
      sellOfferFeeRate: Number(flea.sellOfferFeeRate ?? 0.05),
      sellRequirementFeeRate: Number(flea.sellRequirementFeeRate ?? 0.05),
      foundInRaidRequired: Boolean(flea.foundInRaidRequired),
    },
    items,
    traders,
    tasks,
    maps,
    hideoutStations,
    crafts,
    barters,
    categories,
  };

  memoryCache.set(gameMode, bundle);
  await writeDiskCache(bundle).catch((err) => console.warn('[dataService] Cache write failed:', err));
  return bundle;
}

export async function getGameBundle(
  gameMode: GameMode,
  forceRefresh = false
): Promise<GameDataBundle> {
  if (!forceRefresh) {
    let cached = memoryCache.get(gameMode) ?? null;
    if (!cached) {
      cached = await readDiskCache(gameMode);
      if (cached) {
        memoryCache.set(gameMode, cached);
      }
    }

    if (cached) {
      const age = Date.now() - cached.fetchedAt;
      if (age < CACHE_TTL_MS) {
        // Refresh prices quickly if older than 5 minutes
        if (Date.now() - cached.pricesUpdatedAt > PRICES_STALE_MS) {
          try {
            const pUpdate = await refreshPricesOnly(gameMode);
            for (const [id, rub] of Object.entries(pUpdate.prices)) {
              const item = cached.items[id];
              if (item) {
                item.lastLowPrice = rub.lastLowPrice ?? null;
                item.avg24hPrice = rub.avg24hPrice ?? null;
                item.low24hPrice = rub.low24hPrice ?? null;
                item.high24hPrice = rub.high24hPrice ?? null;
                item.changeLast48h = rub.changeLast48h ?? null;
                item.changeLast48hPercent = rub.changeLast48hPercent ?? null;
                item.lastOfferCount = rub.lastOfferCount ?? null;
                item.lastScan = rub.lastScan ?? null;
              }
            }
            cached.pricesUpdatedAt = pUpdate.pricesUpdatedAt;
          } catch {
            // Keep cached prices gracefully
          }
        }
        return { ...cached, fromCache: true };
      }
    }
  }

  try {
    return await fetchFreshGameBundle(gameMode);
  } catch (err) {
    const fallback = memoryCache.get(gameMode) ?? (await readDiskCache(gameMode));
    if (fallback) {
      console.warn('[dataService] Online fetch failed, serving stale cache:', err);
      return { ...fallback, fromCache: true, staleOffline: true };
    }
    throw err;
  }
}

export async function refreshPricesOnly(gameMode: GameMode): Promise<PriceUpdatePayload> {
  const pricesEnv = await fetchJson<{ prices?: Record<string, { RUB?: PriceStats }> }>(
    `${gameMode}/prices`
  );
  const rawPrices = pricesEnv.data?.prices ?? {};
  const prices: Record<string, PriceStats> = {};
  for (const [itemId, cur] of Object.entries(rawPrices)) {
    if (cur?.RUB) {
      prices[itemId] = cur.RUB;
    }
  }

  const now = Date.now();
  const cached = memoryCache.get(gameMode) ?? (await readDiskCache(gameMode));
  if (cached) {
    applyPricesToItems(cached.items, rawPrices);
    cached.pricesUpdatedAt = now;
    memoryCache.set(gameMode, cached);
    writeDiskCache(cached).catch(() => {});
  }

  return { gameMode, pricesUpdatedAt: now, prices };
}
