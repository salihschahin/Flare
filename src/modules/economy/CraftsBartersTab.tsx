import { useMemo, useState } from 'react';
import { Clock, Lock, Search, Unlock } from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import { evaluateBarters, evaluateCrafts, formatRubles } from '../../utils/economyEngine';

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function CraftsBartersTab() {
  const { bundle, profile, feeOptions, navigateToEconomy } = useApp();
  const [subMode, setSubMode] = useState<'crafts' | 'barters'>('crafts');
  const [query, setQuery] = useState('');
  const [unlockedOnly, setUnlockedOnly] = useState(false);
  const [stationFilter, setStationFilter] = useState('ALL');
  const [traderFilter, setTraderFilter] = useState('ALL');
  const [sortCraft, setSortCraft] = useState<'profitPerHour' | 'netProfitSell' | 'netSavingsIfUsed'>('profitPerHour');
  const [sortBarter, setSortBarter] = useState<'netProfitSell' | 'netSavingsIfUsed'>('netProfitSell');

  const evaluatedCrafts = useMemo(() => {
    if (!bundle || subMode !== 'crafts') return [];
    const q = query.trim().toLowerCase();
    return evaluateCrafts(bundle, profile, feeOptions)
      .filter((c) => !c.missingInputPrice)
      .filter((c) => !unlockedOnly || c.unlocked)
      .filter((c) => stationFilter === 'ALL' || c.craft.stationId === stationFilter)
      .filter(
        (c) =>
          !q ||
          c.productItem.name.toLowerCase().includes(q) ||
          c.productItem.shortName.toLowerCase().includes(q) ||
          c.inputs.some((i) => i.item.name.toLowerCase().includes(q))
      )
      .sort((a, b) => b[sortCraft] - a[sortCraft])
      .slice(0, 120);
  }, [bundle, profile, feeOptions, subMode, query, unlockedOnly, stationFilter, sortCraft]);

  const evaluatedBarters = useMemo(() => {
    if (!bundle || subMode !== 'barters') return [];
    const q = query.trim().toLowerCase();
    return evaluateBarters(bundle, profile, feeOptions)
      .filter((b) => !b.missingInputPrice)
      .filter((b) => !unlockedOnly || b.unlocked)
      .filter((b) => traderFilter === 'ALL' || b.barter.traderId === traderFilter)
      .filter(
        (b) =>
          !q ||
          b.offeredItem.name.toLowerCase().includes(q) ||
          b.offeredItem.shortName.toLowerCase().includes(q) ||
          b.inputs.some((i) => i.item.name.toLowerCase().includes(q))
      )
      .sort((a, b) => b[sortBarter] - a[sortBarter])
      .slice(0, 120);
  }, [bundle, profile, feeOptions, subMode, query, unlockedOnly, traderFilter, sortBarter]);

  if (!bundle) return null;

  const craftStations = bundle.hideoutStations.filter((s) =>
    bundle.crafts.some((c) => c.stationId === s.id)
  );
  const barterTraders = Object.values(bundle.traders).filter((t) =>
    bundle.barters.some((b) => b.traderId === t.id)
  );

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="shrink-0 p-3 border-b border-[#1d232c] bg-[#0e1116] flex flex-wrap items-center gap-2">
        <div className="flex p-0.5 rounded bg-[#0b0d10] border border-[#1d232c]">
          <button
            onClick={() => setSubMode('crafts')}
            className={`px-3 py-1 rounded text-xs font-semibold ${
              subMode === 'crafts' ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1]'
            }`}
          >
            Hideout Crafts
          </button>
          <button
            onClick={() => setSubMode('barters')}
            className={`px-3 py-1 rounded text-xs font-semibold ${
              subMode === 'barters' ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1]'
            }`}
          >
            Trader Barters
          </button>
        </div>

        <div className="flex-1 min-w-[180px] flex items-center gap-2 h-8 px-2.5 rounded bg-[#13171d] border border-[#2d3542]">
          <Search className="w-3.5 h-3.5 text-[#d2af78]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search output or ingredient..."
            className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
          />
        </div>

        {subMode === 'crafts' ? (
          <>
            <select
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
              className="h-8 px-2 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
            >
              <option value="ALL">All Stations</option>
              {craftStations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={sortCraft}
              onChange={(e) => setSortCraft(e.target.value as typeof sortCraft)}
              className="h-8 px-2 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
            >
              <option value="profitPerHour">Sort: ₽ / Hour</option>
              <option value="netProfitSell">Sort: Total Flip Profit</option>
              <option value="netSavingsIfUsed">Sort: Savings If Kept</option>
            </select>
          </>
        ) : (
          <>
            <select
              value={traderFilter}
              onChange={(e) => setTraderFilter(e.target.value)}
              className="h-8 px-2 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
            >
              <option value="ALL">All Traders</option>
              {barterTraders.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <select
              value={sortBarter}
              onChange={(e) => setSortBarter(e.target.value as typeof sortBarter)}
              className="h-8 px-2 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
            >
              <option value="netProfitSell">Sort: Flip Profit</option>
              <option value="netSavingsIfUsed">Sort: Savings If Used</option>
            </select>
          </>
        )}

        <button
          onClick={() => setUnlockedOnly((u) => !u)}
          className={`h-8 px-2.5 rounded text-xs font-semibold border flex items-center gap-1.5 ${
            unlockedOnly
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-[#13171d] border-[#2d3542] text-[#9aa2b1]'
          }`}
        >
          {unlockedOnly ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          Unlocked Only
        </button>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-y-auto">
        {subMode === 'crafts' ? (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#13171d] border-b border-[#1d232c] text-[10px] uppercase tracking-wider text-[#656e7d]">
              <tr>
                <th className="py-2 px-3">Product</th>
                <th className="py-2 px-2">Station</th>
                <th className="py-2 px-2">Inputs</th>
                <th className="py-2 px-2 text-right">Duration</th>
                <th className="py-2 px-2 text-right">Cost</th>
                <th className="py-2 px-2 text-right">Sell Value</th>
                <th className="py-2 px-2 text-right">Net Profit</th>
                <th className="py-2 px-3 text-right">₽ / Hr</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1d232c]/60">
              {evaluatedCrafts.map((c) => (
                <tr key={c.craft.id} className="hover:bg-[#13171d]">
                  <td className="py-2.5 px-3">
                    <button
                      onClick={() => navigateToEconomy({ itemId: c.productItem.id, tab: 'compare' })}
                      className="flex items-center gap-2.5 text-left"
                    >
                      <ItemTile item={c.productItem} size="md" />
                      <div>
                        <div className="text-xs font-semibold text-[#e6e2d6] hover:text-[#d2af78]">
                          {c.productItem.name}{' '}
                          {c.productCount > 1 && <span className="text-[#d2af78]">×{c.productCount}</span>}
                        </div>
                        <div className="text-[10px] text-[#656e7d]">
                          {c.unlocked ? (
                            <span className="text-emerald-400">Unlocked</span>
                          ) : (
                            <span className="text-[#656e7d]">Locked</span>
                          )}
                          {' · '}Save {formatRubles(c.netSavingsIfUsed, true)} if kept
                        </div>
                      </div>
                    </button>
                  </td>
                  <td className="py-2.5 px-2 text-xs text-[#9aa2b1]">
                    {c.stationName} <span className="text-[#656e7d]">L{c.craft.level}</span>
                  </td>
                  <td className="py-2.5 px-2">
                    <div className="flex flex-wrap gap-1.5">
                      {c.inputs.map((inp, idx) => (
                        <div
                          key={`${inp.item.id}-${idx}`}
                          title={`${inp.item.name} ×${inp.count} (${formatRubles(inp.totalCost)} via ${inp.sourceLabel})`}
                          className="flex items-center gap-1 pr-1.5 rounded bg-[#0b0d10] border border-[#1d232c] text-[10px]"
                        >
                          <ItemTile item={inp.item} size="xs" />
                          <span className="font-mono-num text-[#e6e2d6]">×{inp.count}</span>
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-num text-xs text-[#9aa2b1]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#656e7d]" />
                      {formatDuration(c.craft.duration)}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-num text-xs text-[#e6e2d6]">
                    {formatRubles(c.totalInputCost)}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-num text-xs text-[#e6e2d6]">
                    <div>{formatRubles(c.outputSellValue)}</div>
                    <div className="text-[9px] text-[#656e7d]">{c.outputSellSource}</div>
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono-num text-xs font-bold ${
                      c.netProfitSell >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatRubles(c.netProfitSell, true)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono-num text-xs font-bold ${
                      c.profitPerHour >= 0 ? 'text-[#d2af78]' : 'text-rose-400'
                    }`}
                  >
                    {formatRubles(c.profitPerHour)}/h
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#13171d] border-b border-[#1d232c] text-[10px] uppercase tracking-wider text-[#656e7d]">
              <tr>
                <th className="py-2 px-3">Offered Item</th>
                <th className="py-2 px-2">Trader</th>
                <th className="py-2 px-2">Required Items</th>
                <th className="py-2 px-2 text-right">Barter Cost</th>
                <th className="py-2 px-2 text-right">Sell Value</th>
                <th className="py-2 px-2 text-right">Flip Profit</th>
                <th className="py-2 px-3 text-right">Keep Savings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1d232c]/60">
              {evaluatedBarters.map((b) => (
                <tr key={b.barter.id} className="hover:bg-[#13171d]">
                  <td className="py-2.5 px-3">
                    <button
                      onClick={() => navigateToEconomy({ itemId: b.offeredItem.id, tab: 'compare' })}
                      className="flex items-center gap-2.5 text-left"
                    >
                      <ItemTile item={b.offeredItem} size="md" />
                      <div>
                        <div className="text-xs font-semibold text-[#e6e2d6] hover:text-[#d2af78]">
                          {b.offeredItem.name}{' '}
                          {b.offeredCount > 1 && <span className="text-[#d2af78]">×{b.offeredCount}</span>}
                        </div>
                        <div className="text-[10px] text-[#656e7d]">
                          {b.unlocked ? (
                            <span className="text-emerald-400">Unlocked</span>
                          ) : (
                            <span>Locked (LL/Quest)</span>
                          )}
                        </div>
                      </div>
                    </button>
                  </td>
                  <td className="py-2.5 px-2 text-xs text-[#9aa2b1]">
                    {b.traderName} <span className="text-[#656e7d]">LL{b.barter.minTraderLevel}</span>
                  </td>
                  <td className="py-2.5 px-2">
                    <div className="flex flex-wrap gap-1.5">
                      {b.inputs.map((inp, idx) => (
                        <div
                          key={`${inp.item.id}-${idx}`}
                          title={`${inp.item.name} ×${inp.count} (${formatRubles(inp.totalCost)} via ${inp.sourceLabel})`}
                          className="flex items-center gap-1 pr-1.5 rounded bg-[#0b0d10] border border-[#1d232c] text-[10px]"
                        >
                          <ItemTile item={inp.item} size="xs" />
                          <span className="font-mono-num text-[#e6e2d6]">×{inp.count}</span>
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-num text-xs text-[#e6e2d6]">
                    {formatRubles(b.totalInputCost)}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono-num text-xs text-[#e6e2d6]">
                    <div>{formatRubles(b.outputSellValue)}</div>
                    <div className="text-[9px] text-[#656e7d]">{b.outputSellSource}</div>
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono-num text-xs font-bold ${
                      b.netProfitSell >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatRubles(b.netProfitSell, true)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono-num text-xs font-bold ${
                      b.netSavingsIfUsed >= 0 ? 'text-[#d2af78]' : 'text-rose-400'
                    }`}
                  >
                    {formatRubles(b.netSavingsIfUsed, true)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
