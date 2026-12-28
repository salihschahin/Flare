import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import {
  evaluateItemEconomy,
  formatRubles,
  type ItemEconomyEvaluation,
  type LootTier,
} from '../../utils/economyEngine';

const TIER_META: Record<LootTier, { label: string; badge: string; border: string; threshold: string }> = {
  S: {
    label: 'S Tier',
    badge: 'bg-amber-500 text-[#0b0d10]',
    border: 'border-amber-500/40',
    threshold: '≥ ₽45,000 / slot',
  },
  A: {
    label: 'A Tier',
    badge: 'bg-emerald-500 text-[#0b0d10]',
    border: 'border-emerald-500/40',
    threshold: '₽25k – 45k / slot',
  },
  B: {
    label: 'B Tier',
    badge: 'bg-sky-500 text-[#0b0d10]',
    border: 'border-sky-500/35',
    threshold: '₽15k – 25k / slot',
  },
  C: {
    label: 'C Tier',
    badge: 'bg-slate-400 text-[#0b0d10]',
    border: 'border-[#2d3542]',
    threshold: '₽8k – 15k / slot',
  },
  D: {
    label: 'D Tier',
    badge: 'bg-zinc-700 text-[#e6e2d6]',
    border: 'border-[#1d232c]',
    threshold: '< ₽8,000 / slot',
  },
};

export function LootTiersTab() {
  const { bundle, feeOptions, keepOrSellIndex, navigateToEconomy } = useApp();
  const [query, setQuery] = useState('');
  const [sizeFilter, setSizeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [neededOnly, setNeededOnly] = useState(false);

  const categories = useMemo(() => {
    if (!bundle) return [];
    const set = new Set<string>();
    for (const it of Object.values(bundle.items)) {
      if (it.types.includes('barter') || it.types.includes('keys') || it.types.includes('meds')) {
        for (const cn of it.categoryNames) set.add(cn);
      }
    }
    return Array.from(set).sort().slice(0, 25);
  }, [bundle]);

  const tiered = useMemo(() => {
    if (!bundle) return { S: [], A: [], B: [], C: [], D: [] } as Record<LootTier, ItemEconomyEvaluation[]>;
    const q = query.trim().toLowerCase();
    const groups: Record<LootTier, ItemEconomyEvaluation[]> = { S: [], A: [], B: [], C: [], D: [] };

    for (const it of Object.values(bundle.items)) {
      // Focus loot tiers on barter, keys, provisions, meds, valuables, info, or searched items
      if (!q && !it.types.some((t) => ['barter', 'keys', 'provisions', 'meds'].includes(t))) {
        continue;
      }
      if (q && !it.name.toLowerCase().includes(q) && !it.shortName.toLowerCase().includes(q)) continue;
      if (categoryFilter !== 'ALL' && !it.categoryNames.includes(categoryFilter)) continue;
      const sizeStr = `${it.width}x${it.height}`;
      if (sizeFilter !== 'ALL' && sizeStr !== sizeFilter) continue;
      if (neededOnly && (keepOrSellIndex[it.id]?.remainingNeeded ?? 0) <= 0) continue;

      const ev = evaluateItemEconomy(it, bundle.fleaMarket, feeOptions);
      if (ev.effectiveSellValue <= 0) continue;
      groups[ev.lootTier].push(ev);
    }

    for (const key of ['S', 'A', 'B', 'C', 'D'] as LootTier[]) {
      groups[key].sort((a, b) => b.effectivePerSlot - a.effectivePerSlot);
      groups[key] = groups[key].slice(0, 48);
    }
    return groups;
  }, [bundle, query, sizeFilter, categoryFilter, neededOnly, keepOrSellIndex, feeOptions]);

  if (!bundle) return null;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="shrink-0 p-3 border-b border-[#1d232c] bg-[#0e1116] flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[200px] flex items-center gap-2 h-8 px-2.5 rounded bg-[#13171d] border border-[#2d3542]">
          <Search className="w-3.5 h-3.5 text-[#d2af78]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter loot items..."
            className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
          />
        </div>
        <select
          value={sizeFilter}
          onChange={(e) => setSizeFilter(e.target.value)}
          className="h-8 px-2 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
        >
          <option value="ALL">All Sizes</option>
          <option value="1x1">1×1</option>
          <option value="1x2">1×2</option>
          <option value="2x1">2×1</option>
          <option value="2x2">2×2</option>
          <option value="3x2">3×2</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-8 px-2 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
        >
          <option value="ALL">All Loot Types</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          onClick={() => setNeededOnly((n) => !n)}
          className={`h-8 px-2.5 rounded text-xs font-semibold border ${
            neededOnly
              ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
              : 'bg-[#13171d] border-[#2d3542] text-[#9aa2b1]'
          }`}
        >
          Needed for Progression Only
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {(['S', 'A', 'B', 'C', 'D'] as LootTier[]).map((tier) => {
          const items = tiered[tier];
          if (items.length === 0) return null;
          const meta = TIER_META[tier];
          return (
            <div key={tier} className={`rounded-lg bg-[#13171d] border ${meta.border} overflow-hidden`}>
              <div className="px-3.5 py-2 border-b border-[#1d232c] flex items-center justify-between bg-[#0f1318]">
                <div className="flex items-center gap-2.5">
                  <span className={`px-2 py-0.5 rounded text-xs font-black ${meta.badge}`}>{meta.label}</span>
                  <span className="text-[11px] text-[#9aa2b1] font-mono-num">{meta.threshold}</span>
                </div>
                <span className="text-[10px] text-[#656e7d]">{items.length} shown</span>
              </div>
              <div className="p-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-2">
                {items.map((ev) => {
                  const needed = keepOrSellIndex[ev.item.id]?.remainingNeeded ?? 0;
                  return (
                      <button
                        key={ev.item.id}
                        onClick={() => navigateToEconomy({ itemId: ev.item.id, tab: 'compare' })}
                        className="relative rounded-md bg-[#0d1015] hover:bg-[#1a202b] border border-[#1f2632] hover:border-[#d2af78]/60 p-2 flex flex-col items-center text-center transition-all"
                      >
                        {needed > 0 && (
                          <span className="absolute top-1 right-1 z-10 px-1 rounded bg-amber-500/25 text-amber-300 text-[9px] font-bold">
                            ×{needed}
                          </span>
                        )}
                        <ItemTile
                          item={ev.item}
                          size="lg"
                          showDimensions
                          firBadge={keepOrSellIndex[ev.item.id]?.verdict === 'KEEP_FIR'}
                          className="mb-1.5"
                        />
                        <div className="text-[11px] font-semibold text-[#e6e2d6] line-clamp-1 w-full">
                          {ev.item.shortName}
                        </div>
                        <div className="text-[10px] font-mono-num font-bold text-[#d2af78]">
                          {formatRubles(ev.effectivePerSlot)}/s
                        </div>
                        <div className="text-[9px] font-mono-num text-[#656e7d]">
                          {ev.recommendedAction} {formatRubles(ev.effectiveSellValue)}
                        </div>
                      </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
