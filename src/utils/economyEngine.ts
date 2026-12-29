import type {
  FleaMarketConfig,
  GameDataBundle,
  HideoutCraft,
  PlayerProfile,
  TarkovItem,
  TraderBarter,
} from '../types/tarkov';
import { calculateFleaFee, findOptimalFleaPrice, type FleaFeeOptions } from './fleaFee';

export type LootTier = 'S' | 'A' | 'B' | 'C' | 'D';

export interface ItemEconomyEvaluation {
  item: TarkovItem;
  slots: number;
  bestTraderId: string | null;
  bestTraderPriceRUB: number;
  canSellOnFlea: boolean;
  fleaPrice: number;
  fleaFee: number;
  fleaNet: number;
  optimalFleaPrice: number;
  optimalFleaFee: number;
  optimalFleaNet: number;
  recommendedAction: 'FLEA' | 'TRADER';
  netAdvantage: number;
  effectiveSellValue: number;
  effectivePerSlot: number;
  lootTier: LootTier;
}

export interface DemandSourceTask {
  taskId: string;
  taskName: string;
  traderId: string;
  count: number;
  foundInRaid: boolean;
  kappaRequired: boolean;
  lightkeeperRequired: boolean;
  objectiveType: string;
  isFlexible: boolean;
  optionCount: number;
}

export interface DemandSourceHideout {
  stationId: string;
  stationName: string;
  level: number;
  count: number;
  foundInRaid: boolean;
}

export type KeepOrSellVerdict = 'KEEP_FIR' | 'KEEP' | 'FLEXIBLE_OPTION' | 'SELL';

export interface ItemDemandEntry {
  itemId: string;
  questStrictTotal: number;
  questFirTotal: number;
  kappaTotal: number;
  lightkeeperTotal: number;
  hideoutTotal: number;
  hideoutFirTotal: number;
  strictTotalNeeded: number;
  firTotalNeeded: number;
  stashedCount: number;
  remainingNeeded: number;
  flexibleOptionCount: number;
  taskSources: DemandSourceTask[];
  hideoutSources: DemandSourceHideout[];
  verdict: KeepOrSellVerdict;
}

export interface EvaluatedCraft {
  craft: HideoutCraft;
  stationName: string;
  productItem: TarkovItem;
  productCount: number;
  inputs: Array<{ item: TarkovItem; count: number; unitCost: number; sourceLabel: string; totalCost: number }>;
  totalInputCost: number;
  outputSellValue: number;
  outputSellSource: string;
  outputBuyValue: number;
  fleaFee: number;
  netProfitSell: number;
  profitPerHour: number;
  netSavingsIfUsed: number;
  unlocked: boolean;
  missingInputPrice: boolean;
}

export interface EvaluatedBarter {
  barter: TraderBarter;
  traderName: string;
  offeredItem: TarkovItem;
  offeredCount: number;
  inputs: Array<{ item: TarkovItem; count: number; unitCost: number; sourceLabel: string; totalCost: number }>;
  totalInputCost: number;
  outputSellValue: number;
  outputSellSource: string;
  outputBuyValue: number;
  fleaFee: number;
  netProfitSell: number;
  netSavingsIfUsed: number;
  unlocked: boolean;
  missingInputPrice: boolean;
}

export function getFeeOptionsFromProfile(
  bundle: Pick<GameDataBundle, 'fleaMarket' | 'hideoutStations'>,
  profile: Pick<PlayerProfile, 'hideoutLevels' | 'hideoutManagementLevel'>
): FleaFeeOptions {
  const icStation = bundle.hideoutStations.find((s) => s.normalizedName === 'intelligence-center');
  const icLevel = icStation ? profile.hideoutLevels[icStation.id] ?? 0 : 0;
  return {
    Ti: bundle.fleaMarket.sellOfferFeeRate ?? 0.05,
    Tr: bundle.fleaMarket.sellRequirementFeeRate ?? 0.05,
    intelligenceCenterLevel: icLevel,
    hideoutManagementLevel: profile.hideoutManagementLevel ?? 0,
  };
}

export function getLootTier(perSlotRUB: number): LootTier {
  if (perSlotRUB >= 45000) return 'S';
  if (perSlotRUB >= 25000) return 'A';
  if (perSlotRUB >= 15000) return 'B';
  if (perSlotRUB >= 8000) return 'C';
  return 'D';
}

export function evaluateItemEconomy(
  item: TarkovItem,
  fleaConfig: FleaMarketConfig,
  feeOptions: FleaFeeOptions = {}
): ItemEconomyEvaluation {
  const slots = Math.max(1, (item.width || 1) * (item.height || 1));

  let bestTraderId: string | null = null;
  let bestTraderPriceRUB = 0;
  for (const offer of item.sellToTrader) {
    if (offer.priceRUB > bestTraderPriceRUB) {
      bestTraderPriceRUB = offer.priceRUB;
      bestTraderId = offer.traderId;
    }
  }

  const fleaPrice = item.lastLowPrice ?? item.avg24hPrice ?? 0;
  const canSellOnFlea = Boolean(
    fleaConfig.enabled && !item.types.includes('noFlea') && fleaPrice > 0
  );

  const fleaFee = canSellOnFlea ? calculateFleaFee(item.basePrice, fleaPrice, feeOptions) : 0;
  const fleaNet = canSellOnFlea ? fleaPrice - fleaFee : 0;

  let optimalFleaPrice = fleaPrice;
  let optimalFleaFee = fleaFee;
  let optimalFleaNet = fleaNet;
  if (canSellOnFlea && fleaPrice > item.basePrice * 2) {
    const opt = findOptimalFleaPrice(item.basePrice, fleaPrice, feeOptions);
    if (opt.optimalNet > fleaNet) {
      optimalFleaPrice = opt.optimalPrice;
      optimalFleaFee = opt.optimalFee;
      optimalFleaNet = opt.optimalNet;
    }
  }

  const bestFleaCompare = canSellOnFlea ? Math.max(fleaNet, optimalFleaNet) : 0;
  const recommendedAction: 'FLEA' | 'TRADER' =
    canSellOnFlea && bestFleaCompare > bestTraderPriceRUB ? 'FLEA' : 'TRADER';
  const netAdvantage = canSellOnFlea ? bestFleaCompare - bestTraderPriceRUB : -bestTraderPriceRUB;
  const effectiveSellValue = recommendedAction === 'FLEA' ? bestFleaCompare : bestTraderPriceRUB;
  const effectivePerSlot = Math.round(effectiveSellValue / slots);

  return {
    item,
    slots,
    bestTraderId,
    bestTraderPriceRUB,
    canSellOnFlea,
    fleaPrice,
    fleaFee,
    fleaNet,
    optimalFleaPrice,
    optimalFleaFee,
    optimalFleaNet,
    recommendedAction,
    netAdvantage,
    effectiveSellValue,
    effectivePerSlot,
    lootTier: getLootTier(effectivePerSlot),
  };
}

/**
 * Extracts item requirements for a single task while avoiding double-counting
 * paired `findItem` + `giveItem` objectives on the same quest.
 */
export function extractTaskItemRequirements(
  task: GameDataBundle['tasks'][number]
): Array<{
  itemIds: string[];
  count: number;
  foundInRaid: boolean;
  objectiveType: string;
  isFlexible: boolean;
}> {
  const results: Array<{
    itemIds: string[];
    count: number;
    foundInRaid: boolean;
    objectiveType: string;
    isFlexible: boolean;
  }> = [];

  const giveItemSignatures = new Set<string>();
  const makeSignature = (ids: string[]) => [...ids].sort().join('|');

  for (const obj of task.objectives) {
    if (obj.optional) continue;
    const ids = obj.itemIds.length > 0 ? obj.itemIds : obj.itemId ? [obj.itemId] : [];
    if (obj.type === 'giveItem' && ids.length > 0) {
      giveItemSignatures.add(makeSignature(ids));
      for (const id of ids) giveItemSignatures.add(id);
      results.push({
        itemIds: ids,
        count: Math.max(1, obj.count ?? 1),
        foundInRaid: Boolean(obj.foundInRaid),
        objectiveType: obj.type,
        isFlexible: ids.length > 1,
      });
    } else if (obj.type === 'plantItem' && ids.length > 0) {
      results.push({
        itemIds: ids,
        count: Math.max(1, obj.count ?? 1),
        foundInRaid: false,
        objectiveType: obj.type,
        isFlexible: ids.length > 1,
      });
    } else if (obj.type === 'mark' && obj.markerItemId) {
      results.push({
        itemIds: [obj.markerItemId],
        count: 1,
        foundInRaid: false,
        objectiveType: obj.type,
        isFlexible: false,
      });
    }
  }

  // Only include findItem if this same task does NOT already have a giveItem covering those items
  for (const obj of task.objectives) {
    if (obj.optional || obj.type !== 'findItem') continue;
    const ids = obj.itemIds.length > 0 ? obj.itemIds : obj.itemId ? [obj.itemId] : [];
    if (ids.length === 0) continue;
    const coveredByGive =
      giveItemSignatures.has(makeSignature(ids)) || ids.some((id) => giveItemSignatures.has(id));
    if (!coveredByGive) {
      results.push({
        itemIds: ids,
        count: Math.max(1, obj.count ?? 1),
        foundInRaid: Boolean(obj.foundInRaid),
        objectiveType: obj.type,
        isFlexible: ids.length > 1,
      });
    }
  }

  return results;
}

export function buildKeepOrSellIndex(
  bundle: Pick<GameDataBundle, 'tasks' | 'hideoutStations' | 'items'>,
  profile: Pick<PlayerProfile, 'completedTaskIds' | 'hideoutLevels' | 'collectedItems' | 'faction'>
): Record<string, ItemDemandEntry> {
  const completedSet = new Set(profile.completedTaskIds);
  const index: Record<string, ItemDemandEntry> = {};

  const ensureEntry = (itemId: string): ItemDemandEntry => {
    let existing = index[itemId];
    if (!existing) {
      existing = {
        itemId,
        questStrictTotal: 0,
        questFirTotal: 0,
        kappaTotal: 0,
        lightkeeperTotal: 0,
        hideoutTotal: 0,
        hideoutFirTotal: 0,
        strictTotalNeeded: 0,
        firTotalNeeded: 0,
        stashedCount: profile.collectedItems[itemId] ?? 0,
        remainingNeeded: 0,
        flexibleOptionCount: 0,
        taskSources: [],
        hideoutSources: [],
        verdict: 'SELL',
      };
      index[itemId] = existing;
    }
    return existing;
  };

  for (const task of bundle.tasks) {
    if (completedSet.has(task.id)) continue;
    if (task.factionName !== 'Any' && task.factionName !== profile.faction) continue;

    const reqs = extractTaskItemRequirements(task);
    for (const req of reqs) {
      for (const itemId of req.itemIds) {
        if (!bundle.items[itemId]) continue;
        const entry = ensureEntry(itemId);
        entry.taskSources.push({
          taskId: task.id,
          taskName: task.name,
          traderId: task.traderId,
          count: req.count,
          foundInRaid: req.foundInRaid,
          kappaRequired: task.kappaRequired,
          lightkeeperRequired: task.lightkeeperRequired,
          objectiveType: req.objectiveType,
          isFlexible: req.isFlexible,
          optionCount: req.itemIds.length,
        });
        if (req.isFlexible) {
          entry.flexibleOptionCount += 1;
        } else {
          entry.questStrictTotal += req.count;
          if (req.foundInRaid) entry.questFirTotal += req.count;
          if (task.kappaRequired) entry.kappaTotal += req.count;
          if (task.lightkeeperRequired) entry.lightkeeperTotal += req.count;
        }
      }
    }
  }

  for (const station of bundle.hideoutStations) {
    const builtLevel = profile.hideoutLevels[station.id] ?? 0;
    for (const levelData of station.levels) {
      if (levelData.level <= builtLevel) continue;
      for (const req of levelData.itemRequirements) {
        if (!bundle.items[req.itemId]) continue;
        // Skip raw currencies from Keep-or-Sell hoarding index
        if (['5449016a4bdc2d6f028b456f', '5696686a4bdc2da3298b456a', '569668774bdc2da2298b4568'].includes(req.itemId)) {
          continue;
        }
        const entry = ensureEntry(req.itemId);
        entry.hideoutTotal += req.count;
        if (req.foundInRaid) entry.hideoutFirTotal += req.count;
        entry.hideoutSources.push({
          stationId: station.id,
          stationName: station.name,
          level: levelData.level,
          count: req.count,
          foundInRaid: Boolean(req.foundInRaid),
        });
      }
    }
  }

  for (const entry of Object.values(index)) {
    entry.strictTotalNeeded = entry.questStrictTotal + entry.hideoutTotal;
    entry.firTotalNeeded = entry.questFirTotal + entry.hideoutFirTotal;
    entry.remainingNeeded = Math.max(0, entry.strictTotalNeeded - entry.stashedCount);

    if (entry.remainingNeeded > 0 && entry.firTotalNeeded > entry.stashedCount) {
      entry.verdict = 'KEEP_FIR';
    } else if (entry.remainingNeeded > 0) {
      entry.verdict = 'KEEP';
    } else if (entry.flexibleOptionCount > 0) {
      entry.verdict = 'FLEXIBLE_OPTION';
    } else {
      entry.verdict = 'SELL';
    }
  }

  return index;
}

function getCheapestBuyCost(
  item: TarkovItem,
  profile: PlayerProfile,
  completedTasksSet: Set<string>,
  traders: GameDataBundle['traders']
): { cost: number; label: string } {
  let bestCost = Infinity;
  let label = 'N/A';

  const fleaBuy = item.avg24hPrice ?? item.lastLowPrice;
  if (fleaBuy && fleaBuy > 0) {
    bestCost = fleaBuy;
    label = 'Flea';
  }

  for (const offer of item.buyFromTrader) {
    const traderLvl = profile.traderLevels[offer.traderId] ?? 1;
    const lvlOk = traderLvl >= offer.minTraderLevel;
    const taskOk = !offer.taskUnlock || completedTasksSet.has(offer.taskUnlock);
    if (lvlOk && taskOk && offer.priceRUB > 0 && offer.priceRUB < bestCost) {
      bestCost = offer.priceRUB;
      label = `${traders[offer.traderId]?.name ?? 'Trader'} LL${offer.minTraderLevel}`;
    }
  }

  return { cost: Number.isFinite(bestCost) ? bestCost : 0, label };
}

export function evaluateCrafts(
  bundle: GameDataBundle,
  profile: PlayerProfile,
  feeOptions: FleaFeeOptions
): EvaluatedCraft[] {
  const completedSet = new Set(profile.completedTaskIds);
  const stationMap = new Map(bundle.hideoutStations.map((s) => [s.id, s]));
  const results: EvaluatedCraft[] = [];

  for (const craft of bundle.crafts) {
    const productItem = bundle.items[craft.productItem.itemId];
    if (!productItem) continue;
    const station = stationMap.get(craft.stationId);
    const builtLevel = profile.hideoutLevels[craft.stationId] ?? 0;
    const unlocked = builtLevel >= craft.level && (!craft.taskUnlock || completedSet.has(craft.taskUnlock));

    let totalInputCost = 0;
    let missingInputPrice = false;
    const inputs: EvaluatedCraft['inputs'] = [];

    for (const req of craft.requiredItems) {
      const reqItem = bundle.items[req.itemId];
      if (!reqItem) continue;
      const buy = getCheapestBuyCost(reqItem, profile, completedSet, bundle.traders);
      if (buy.cost <= 0) missingInputPrice = true;
      const totalCost = buy.cost * req.count;
      totalInputCost += totalCost;
      inputs.push({ item: reqItem, count: req.count, unitCost: buy.cost, sourceLabel: buy.label, totalCost });
    }

    const evalOut = evaluateItemEconomy(productItem, bundle.fleaMarket, feeOptions);
    const count = Math.max(1, craft.productItem.count);
    const effectiveFleaPrice =
      evalOut.optimalFleaNet > evalOut.fleaNet ? evalOut.optimalFleaPrice : evalOut.fleaPrice;
    const outputFee =
      evalOut.recommendedAction === 'FLEA'
        ? calculateFleaFee(productItem.basePrice, effectiveFleaPrice, { ...feeOptions, count })
        : 0;
    const outputSellValue =
      evalOut.recommendedAction === 'FLEA'
        ? effectiveFleaPrice * count - outputFee
        : evalOut.bestTraderPriceRUB * count;
    const outputSellSource =
      evalOut.recommendedAction === 'FLEA'
        ? 'Flea (after fee)'
        : bundle.traders[evalOut.bestTraderId ?? '']?.name ?? 'Trader';

    const buyBack = getCheapestBuyCost(productItem, profile, completedSet, bundle.traders);
    const outputBuyValue = buyBack.cost > 0 ? buyBack.cost * count : outputSellValue;

    const netProfitSell = Math.round(outputSellValue - totalInputCost);
    const durationHours = Math.max(craft.duration, 60) / 3600;
    const profitPerHour = Math.round(netProfitSell / durationHours);
    const netSavingsIfUsed = Math.round(outputBuyValue - totalInputCost);

    results.push({
      craft,
      stationName: station?.name ?? 'Hideout',
      productItem,
      productCount: count,
      inputs,
      totalInputCost,
      outputSellValue: Math.round(outputSellValue),
      outputSellSource,
      outputBuyValue: Math.round(outputBuyValue),
      fleaFee: outputFee,
      netProfitSell,
      profitPerHour,
      netSavingsIfUsed,
      unlocked,
      missingInputPrice,
    });
  }

  return results;
}

export function evaluateBarters(
  bundle: GameDataBundle,
  profile: PlayerProfile,
  feeOptions: FleaFeeOptions
): EvaluatedBarter[] {
  const completedSet = new Set(profile.completedTaskIds);
  const results: EvaluatedBarter[] = [];

  for (const barter of bundle.barters) {
    const offeredItem = bundle.items[barter.offeredItem.itemId];
    if (!offeredItem) continue;
    const trader = bundle.traders[barter.traderId];
    const traderLvl = profile.traderLevels[barter.traderId] ?? 1;
    const unlocked =
      traderLvl >= barter.minTraderLevel && (!barter.taskUnlock || completedSet.has(barter.taskUnlock));

    let totalInputCost = 0;
    let missingInputPrice = false;
    const inputs: EvaluatedBarter['inputs'] = [];

    for (const req of barter.requiredItems) {
      const reqItem = bundle.items[req.itemId];
      if (!reqItem) continue;
      const buy = getCheapestBuyCost(reqItem, profile, completedSet, bundle.traders);
      if (buy.cost <= 0) missingInputPrice = true;
      const totalCost = buy.cost * req.count;
      totalInputCost += totalCost;
      inputs.push({ item: reqItem, count: req.count, unitCost: buy.cost, sourceLabel: buy.label, totalCost });
    }

    const evalOut = evaluateItemEconomy(offeredItem, bundle.fleaMarket, feeOptions);
    const count = Math.max(1, barter.offeredItem.count);
    const effectiveFleaPrice =
      evalOut.optimalFleaNet > evalOut.fleaNet ? evalOut.optimalFleaPrice : evalOut.fleaPrice;
    const outputFee =
      evalOut.recommendedAction === 'FLEA'
        ? calculateFleaFee(offeredItem.basePrice, effectiveFleaPrice, { ...feeOptions, count })
        : 0;
    const outputSellValue =
      evalOut.recommendedAction === 'FLEA'
        ? effectiveFleaPrice * count - outputFee
        : evalOut.bestTraderPriceRUB * count;
    const outputSellSource =
      evalOut.recommendedAction === 'FLEA'
        ? 'Flea (after fee)'
        : bundle.traders[evalOut.bestTraderId ?? '']?.name ?? 'Trader';

    const buyBack = getCheapestBuyCost(offeredItem, profile, completedSet, bundle.traders);
    const outputBuyValue = buyBack.cost > 0 ? buyBack.cost * count : outputSellValue;

    results.push({
      barter,
      traderName: trader?.name ?? 'Trader',
      offeredItem,
      offeredCount: count,
      inputs,
      totalInputCost,
      outputSellValue: Math.round(outputSellValue),
      outputSellSource,
      outputBuyValue: Math.round(outputBuyValue),
      fleaFee: outputFee,
      netProfitSell: Math.round(outputSellValue - totalInputCost),
      netSavingsIfUsed: Math.round(outputBuyValue - totalInputCost),
      unlocked,
      missingInputPrice,
    });
  }

  return results;
}

export function formatRubles(amount: number | null | undefined, showSign = false): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  const rounded = Math.round(amount);
  const absFormatted = Math.abs(rounded).toLocaleString('en-US');
  if (rounded < 0) return `-₽${absFormatted}`;
  if (showSign && rounded > 0) return `+₽${absFormatted}`;
  return `₽${absFormatted}`;
}
