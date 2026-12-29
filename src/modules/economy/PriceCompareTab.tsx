import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Minus, Plus, Search, TrendingDown, TrendingUp } from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import { getBridge } from '../../services/bridge';
import {
  evaluateItemEconomy,
  formatRubles,
  type ItemEconomyEvaluation,
} from '../../utils/economyEngine';
import { calculateFleaFee, findOptimalFleaPrice } from '../../utils/fleaFee';

export function PriceCompareTab({ focusItemId }: { focusItemId: string | null }) {
  const { bundle, gameMode, feeOptions, keepOrSellIndex, adjustCollectedItem, icLevel } = useApp();
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'value' | 'perSlot' | 'advantage' | 'change'>('value');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [customPrice, setCustomPrice] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);

  useEffect(() => {
    if (focusItemId && bundle?.items[focusItemId]) {
      setSelectedId(focusItemId);
    }
  }, [focusItemId, bundle]);

  const categories = useMemo(() => {
    if (!bundle) return [];
    const counts = new Map<string, number>();
    for (const it of Object.values(bundle.items)) {
      for (const cn of it.categoryNames) {
        counts.set(cn, (counts.get(cn) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 28)
      .map(([name]) => name);
  }, [bundle]);

  const evaluatedList = useMemo<ItemEconomyEvaluation[]>(() => {
    if (!bundle) return [];
    const q = query.trim().toLowerCase();
    const list: ItemEconomyEvaluation[] = [];

    for (const it of Object.values(bundle.items)) {
      if (q && !it.name.toLowerCase().includes(q) && !it.shortName.toLowerCase().includes(q)) {
        continue;
      }
      if (categoryFilter !== 'ALL' && !it.categoryNames.includes(categoryFilter)) {
        continue;
      }
      if (!q && categoryFilter === 'ALL' && !it.avg24hPrice && !it.lastLowPrice && it.sellToTrader.length === 0) {
        continue;
      }
      list.push(evaluateItemEconomy(it, bundle.fleaMarket, feeOptions));
    }

    list.sort((a, b) => {
      if (sortBy === 'perSlot') return b.effectivePerSlot - a.effectivePerSlot;
      if (sortBy === 'advantage') return b.netAdvantage - a.netAdvantage;
      if (sortBy === 'change') return (b.item.changeLast48hPercent ?? -999) - (a.item.changeLast48hPercent ?? -999);
      return b.effectiveSellValue - a.effectiveSellValue;
    });

    return list.slice(0, 120);
  }, [bundle, query, categoryFilter, sortBy, feeOptions]);

  const selectedEval = useMemo(() => {
    if (!bundle) return null;
    const id = selectedId ?? evaluatedList[0]?.item.id;
    if (!id || !bundle.items[id]) return null;
    return evaluateItemEconomy(bundle.items[id], bundle.fleaMarket, feeOptions);
  }, [bundle, selectedId, evaluatedList, feeOptions]);

  useEffect(() => {
    if (selectedEval) {
      setCustomPrice(
        String(
          selectedEval.canSellOnFlea
            ? selectedEval.fleaPrice || selectedEval.bestTraderPriceRUB || selectedEval.item.basePrice
            : 0
        )
      );
      setQuantity(1);
    }
  }, [selectedEval?.item.id, selectedEval?.fleaPrice, selectedEval?.canSellOnFlea, gameMode]);

  if (!bundle) return null;

  const parsedCustomPrice = Math.max(0, Number.parseInt(customPrice, 10) || 0);
  const customFee = selectedEval
    ? calculateFleaFee(selectedEval.item.basePrice, parsedCustomPrice, { ...feeOptions, count: quantity })
    : 0;
  const customGross = parsedCustomPrice * quantity;
  const customNet = customGross - customFee;
  const customBestTraderGross = selectedEval ? selectedEval.bestTraderPriceRUB * quantity : 0;
  const optimalSingle = selectedEval && parsedCustomPrice > 0
    ? findOptimalFleaPrice(selectedEval.item.basePrice, Math.max(parsedCustomPrice, selectedEval.fleaPrice), feeOptions)
    : null;
  const demand = selectedEval ? keepOrSellIndex[selectedEval.item.id] : undefined;

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
      {/* Left: Searchable Item List */}
      <div className="lg:col-span-7 border-r border-[#1d232c] flex flex-col overflow-hidden">
        <div className="shrink-0 p-3 border-b border-[#1d232c] bg-[#0e1116] flex flex-wrap gap-2">
          <div className="flex-1 min-w-[200px] flex items-center gap-2 h-9 px-3 rounded bg-[#13171d] border border-[#2d3542]">
            <Search className="w-3.5 h-3.5 text-[#d2af78]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search items (name or short name)..."
              className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 px-2.5 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6] outline-none"
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="h-9 px-2.5 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6] outline-none"
          >
            <option value="value">Sort: Highest Value</option>
            <option value="perSlot">Sort: ₽ / Slot</option>
            <option value="advantage">Sort: Best Flea Edge</option>
            <option value="change">Sort: 48h Trend %</option>
          </select>
        </div>

        <div className="flex-1 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#13171d] border-b border-[#1d232c] text-[10px] uppercase tracking-wider text-[#656e7d]">
              <tr>
                <th className="py-2 px-3">Item</th>
                <th className="py-2 px-2 text-right">Flea Net</th>
                <th className="py-2 px-2 text-right">Trader Best</th>
                <th className="py-2 px-2 text-right">₽/Slot</th>
                <th className="py-2 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1d232c]/60">
              {evaluatedList.map((ev) => {
                const isSelected = selectedEval?.item.id === ev.item.id;
                const d = keepOrSellIndex[ev.item.id];
                return (
                  <tr
                    key={ev.item.id}
                    onClick={() => setSelectedId(ev.item.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#d2af78]/12' : 'hover:bg-[#13171d]'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-2.5">
                        <ItemTile item={ev.item} size="sm" firBadge={d?.verdict === 'KEEP_FIR'} />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#e6e2d6] truncate max-w-[230px]">
                            {ev.item.name}
                          </div>
                          <div className="text-[10px] text-[#656e7d] flex items-center gap-1.5">
                            <span>
                              {ev.item.width}×{ev.item.height}
                            </span>
                            {d && d.remainingNeeded > 0 && (
                              <span
                                className={`px-1 rounded text-[9px] font-bold ${
                                  d.verdict === 'KEEP_FIR'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-sky-500/20 text-sky-300'
                                }`}
                              >
                                {d.verdict === 'KEEP_FIR' ? 'FIR' : 'KEEP'}×{d.remainingNeeded}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num text-xs text-[#e6e2d6]">
                      {ev.canSellOnFlea ? (
                        formatRubles(Math.max(ev.fleaNet, ev.optimalFleaNet))
                      ) : (
                        <span className="text-[#656e7d]">No Flea</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num text-xs text-[#9aa2b1]">
                      {formatRubles(ev.bestTraderPriceRUB)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num text-xs text-[#d2af78]">
                      {formatRubles(ev.effectivePerSlot)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                          ev.recommendedAction === 'FLEA'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-sky-500/15 text-sky-300'
                        }`}
                      >
                        {ev.recommendedAction}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {evaluatedList.length === 0 && (
            <div className="py-16 text-center text-xs text-[#656e7d]">No matching items found.</div>
          )}
        </div>
      </div>

      {/* Right: Interactive Detail & Fee Calculator */}
      <div className="lg:col-span-5 overflow-y-auto p-5 space-y-4 bg-[#0b0d10]">
        {selectedEval ? (
          <>
            {/* Item Header */}
            <div className="tactical-card rounded-lg border border-[#1f2632] p-4 flex items-start gap-4">
              <ItemTile
                item={selectedEval.item}
                size="xl"
                useBaseImage
                showDimensions
                firBadge={demand?.verdict === 'KEEP_FIR'}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-bold text-[#e6e2d6] leading-snug">
                    {selectedEval.item.name}
                  </h2>
                  {selectedEval.item.wikiLink && (
                    <button
                      onClick={() => getBridge().openExternal(selectedEval.item.wikiLink!)}
                      className="p-1.5 rounded bg-[#1a2029] hover:bg-[#242c38] text-[#9aa2b1] hover:text-[#d2af78] shrink-0"
                      title="Open Wiki"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-[#9aa2b1]">
                  <span>
                    Size: {selectedEval.item.width}×{selectedEval.item.height} ({selectedEval.slots} slots)
                  </span>
                  <span>·</span>
                  <span>Base: {formatRubles(selectedEval.item.basePrice)}</span>
                  <span>·</span>
                  <span className="text-[#d2af78] font-semibold">Tier {selectedEval.lootTier}</span>
                </div>
                {selectedEval.item.changeLast48hPercent !== null && (
                  <div
                    className={`mt-2 inline-flex items-center gap-1 text-[11px] font-mono-num font-semibold ${
                      selectedEval.item.changeLast48hPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {selectedEval.item.changeLast48hPercent >= 0 ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5" />
                    )}
                    {selectedEval.item.changeLast48hPercent >= 0 ? '+' : ''}
                    {selectedEval.item.changeLast48hPercent.toFixed(1)}% (48h)
                  </div>
                )}
              </div>
            </div>

            {/* Keep or Sell Banner */}
            {demand && (demand.strictTotalNeeded > 0 || demand.flexibleOptionCount > 0) && (
              <div
                className={`rounded-lg border p-3.5 flex items-center justify-between gap-3 ${
                  demand.verdict === 'KEEP_FIR'
                    ? 'bg-amber-500/10 border-amber-500/40'
                    : demand.verdict === 'KEEP'
                      ? 'bg-sky-500/10 border-sky-500/40'
                      : 'bg-[#13171d] border-[#2d3542]'
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-[#e6e2d6]">
                    {demand.verdict === 'KEEP_FIR'
                      ? `KEEP (Found in Raid) — ${demand.remainingNeeded} still needed`
                      : demand.verdict === 'KEEP'
                        ? `KEEP — ${demand.remainingNeeded} still needed`
                        : demand.verdict === 'FLEXIBLE_OPTION'
                          ? `Optional turn-in item (${demand.flexibleOptionCount} flexible quest req)`
                          : `You already stashed enough (${demand.stashedCount}/${demand.strictTotalNeeded})`}
                  </div>
                  <div className="text-[11px] text-[#9aa2b1] mt-0.5">
                    Quests: {demand.questStrictTotal} ({demand.questFirTotal} FIR) · Hideout: {demand.hideoutTotal}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => adjustCollectedItem(selectedEval.item.id, -1)}
                    className="w-7 h-7 rounded bg-[#0b0d10] border border-[#2d3542] flex items-center justify-center hover:border-[#d2af78]"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-8 text-center font-mono-num text-xs font-bold">{demand.stashedCount}</span>
                  <button
                    onClick={() => adjustCollectedItem(selectedEval.item.id, 1)}
                    className="w-7 h-7 rounded bg-[#0b0d10] border border-[#2d3542] flex items-center justify-center hover:border-[#d2af78]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Live Flea Fee Calculator */}
            <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78]">
                  Flea Market Fee Calculator
                </h3>
                {selectedEval.canSellOnFlea ? (
                  <span className="text-[10px] text-[#656e7d]">
                    {icLevel >= 3 ? `IC3 active (-30% fee)` : `Standard fee (Ti ${((feeOptions.Ti ?? 0.05) * 100).toFixed(0)}%)`}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-[10px] font-bold text-rose-300">
                    Flea Banned
                  </span>
                )}
              </div>

              {!selectedEval.canSellOnFlea ? (
                <div className="rounded bg-[#0b0d10] border border-[#1d232c] p-3 text-xs text-[#9aa2b1]">
                  This item cannot be listed on the Flea Market. Best trader payout:{' '}
                  <span className="font-mono-num font-bold text-[#e6e2d6]">
                    {formatRubles(selectedEval.bestTraderPriceRUB)}
                  </span>{' '}
                  ({bundle.traders[selectedEval.bestTraderId ?? '']?.name ?? 'Trader'}).
                </div>
              ) : (
              <>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block text-[10px] uppercase tracking-wider text-[#656e7d] mb-1">
                    Listing Price (₽ each)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={customPrice}
                    onChange={(e) => setCustomPrice(e.target.value)}
                    className="w-full h-9 px-3 rounded bg-[#0b0d10] border border-[#2d3542] focus:border-[#d2af78] font-mono-num text-sm text-[#e6e2d6] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase tracking-wider text-[#656e7d] mb-1">
                    Quantity
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
                    className="w-full h-9 px-3 rounded bg-[#0b0d10] border border-[#2d3542] focus:border-[#d2af78] font-mono-num text-sm text-[#e6e2d6] outline-none"
                  />
                </div>
              </div>

              {/* Quick Price Presets */}
              <div className="flex flex-wrap gap-1.5">
                {selectedEval.item.lastLowPrice && (
                  <button
                    onClick={() => setCustomPrice(String(selectedEval.item.lastLowPrice))}
                    className="px-2 py-1 rounded text-[10px] bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#e6e2d6]"
                  >
                    Last Low: {formatRubles(selectedEval.item.lastLowPrice)}
                  </button>
                )}
                {selectedEval.item.avg24hPrice && (
                  <button
                    onClick={() => setCustomPrice(String(selectedEval.item.avg24hPrice))}
                    className="px-2 py-1 rounded text-[10px] bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#e6e2d6]"
                  >
                    24h Avg: {formatRubles(selectedEval.item.avg24hPrice)}
                  </button>
                )}
                {optimalSingle && optimalSingle.optimalPrice > 0 && optimalSingle.optimalPrice !== parsedCustomPrice && (
                  <button
                    onClick={() => setCustomPrice(String(optimalSingle.optimalPrice))}
                    className="px-2 py-1 rounded text-[10px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300"
                  >
                    Optimal: {formatRubles(optimalSingle.optimalPrice)}
                  </button>
                )}
              </div>

              <div className="rounded bg-[#0b0d10] border border-[#1d232c] p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-[#9aa2b1]">
                  <span>Gross Revenue</span>
                  <span className="font-mono-num text-[#e6e2d6]">{formatRubles(customGross)}</span>
                </div>
                <div className="flex justify-between text-[#9aa2b1]">
                  <span>Flea Listing Fee</span>
                  <span className="font-mono-num text-rose-400">-{formatRubles(customFee)}</span>
                </div>
                <div className="pt-1.5 border-t border-[#1d232c] flex justify-between font-bold">
                  <span className="text-[#e6e2d6]">Net Flea Profit</span>
                  <span className="font-mono-num text-emerald-400">{formatRubles(customNet)}</span>
                </div>
                <div className="flex justify-between text-[11px] text-[#9aa2b1]">
                  <span>vs Best Trader ({bundle.traders[selectedEval.bestTraderId ?? '']?.name ?? 'Trader'})</span>
                  <span
                    className={`font-mono-num font-semibold ${
                      customNet >= customBestTraderGross ? 'text-emerald-400' : 'text-sky-400'
                    }`}
                  >
                    {customNet >= customBestTraderGross
                      ? `Flea +${formatRubles(customNet - customBestTraderGross)}`
                      : `Trader +${formatRubles(customBestTraderGross - customNet)}`}
                  </span>
                </div>
              </div>
              </>
              )}
            </div>

            {/* All Trader Sell Offers */}
            <div className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1d232c] text-xs font-bold uppercase tracking-wider text-[#e6e2d6]">
                Trader Sell Offers
              </div>
              <div className="divide-y divide-[#1d232c]/70">
                {[...selectedEval.item.sellToTrader]
                  .sort((a, b) => b.priceRUB - a.priceRUB)
                  .map((offer, idx) => {
                    const trader = bundle.traders[offer.traderId];
                    return (
                      <div key={offer.traderId} className="px-4 py-2.5 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2.5">
                          {trader?.imageLink && (
                            <img src={trader.imageLink} alt="" className="w-7 h-7 rounded-full object-cover bg-[#0b0d10]" />
                          )}
                          <span className="font-medium text-[#e6e2d6]">
                            {trader?.name ?? offer.traderId}
                            {idx === 0 && (
                              <span className="ml-2 px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#d2af78]/20 text-[#d2af78]">
                                BEST
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="text-right font-mono-num">
                          <div className="text-[#e6e2d6] font-semibold">{formatRubles(offer.priceRUB)}</div>
                          {offer.currency !== 'RUB' && (
                            <div className="text-[10px] text-[#656e7d]">
                              {offer.price.toLocaleString()} {offer.currency}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                {selectedEval.item.sellToTrader.length === 0 && (
                  <div className="px-4 py-6 text-center text-xs text-[#656e7d]">
                    Cannot be sold to traders.
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-[#656e7d]">
            Select an item to inspect Trader vs Flea profitability.
          </div>
        )}
      </div>
    </div>
  );
}
