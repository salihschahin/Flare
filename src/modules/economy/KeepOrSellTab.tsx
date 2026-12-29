import { useMemo, useState } from 'react';
import { Minus, Plus, Search } from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';

type VerdictFilter = 'NEEDED' | 'FIR' | 'KAPPA' | 'QUEST' | 'HIDEOUT' | 'FLEXIBLE' | 'ALL';

export function KeepOrSellTab({ focusItemId }: { focusItemId: string | null }) {
  const { bundle, keepOrSellIndex, adjustCollectedItem, feeOptions, navigateToQuest } = useApp();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<VerdictFilter>('NEEDED');

  const rows = useMemo(() => {
    if (!bundle) return [];
    const q = query.trim().toLowerCase();

    return Object.values(keepOrSellIndex)
      .filter((entry) => {
        const item = bundle.items[entry.itemId];
        if (!item) return false;
        if (q && !item.name.toLowerCase().includes(q) && !item.shortName.toLowerCase().includes(q)) {
          return false;
        }
        if (focusItemId && !q && entry.itemId === focusItemId) return true;
        if (filter === 'NEEDED') return entry.remainingNeeded > 0;
        if (filter === 'FIR') return entry.verdict === 'KEEP_FIR';
        if (filter === 'KAPPA') return entry.kappaTotal > 0 && entry.remainingNeeded > 0;
        if (filter === 'QUEST') return entry.questStrictTotal > 0 && entry.remainingNeeded > 0;
        if (filter === 'HIDEOUT') return entry.hideoutTotal > 0 && entry.remainingNeeded > 0;
        if (filter === 'FLEXIBLE') return entry.flexibleOptionCount > 0;
        return true;
      })
      .sort((a, b) => {
        if (focusItemId && a.itemId === focusItemId) return -1;
        if (focusItemId && b.itemId === focusItemId) return 1;
        return b.remainingNeeded - a.remainingNeeded || b.firTotalNeeded - a.firTotalNeeded;
      })
      .slice(0, 150)
      .map((entry) => ({
        entry,
        item: bundle.items[entry.itemId],
        econ: evaluateItemEconomy(bundle.items[entry.itemId], bundle.fleaMarket, feeOptions),
      }));
  }, [bundle, keepOrSellIndex, query, filter, focusItemId, feeOptions]);

  if (!bundle) return null;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="shrink-0 p-3 border-b border-[#1d232c] bg-[#0e1116] flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[220px] flex items-center gap-2 h-9 px-3 rounded bg-[#13171d] border border-[#2d3542]">
          <Search className="w-3.5 h-3.5 text-[#d2af78]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Check if you need to keep an item for Quests / Kappa / Hideout..."
            className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
          />
        </div>

        {(
          [
            ['NEEDED', 'Still Needed'],
            ['FIR', 'FIR Required'],
            ['KAPPA', 'Kappa'],
            ['QUEST', 'Quests'],
            ['HIDEOUT', 'Hideout'],
            ['FLEXIBLE', 'Flexible Turn-ins'],
            ['ALL', 'All Tracked'],
          ] as Array<[VerdictFilter, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            className={`h-8 px-2.5 rounded text-[11px] font-semibold border transition-colors ${
              filter === id
                ? 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1] hover:text-[#e6e2d6]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-start">
        {rows.map(({ entry, item, econ }) => {
          const strictTasks = entry.taskSources.filter((t) => !t.isFlexible);
          const flexTasks = entry.taskSources.filter((t) => t.isFlexible);
          return (
            <div
              key={item.id}
              className={`rounded-lg bg-[#13171d] border p-3.5 space-y-2.5 ${
                entry.verdict === 'KEEP_FIR'
                  ? 'border-amber-500/40'
                  : entry.verdict === 'KEEP'
                    ? 'border-sky-500/35'
                    : 'border-[#1d232c]'
              }`}
            >
              <div className="flex items-start gap-3">
                <ItemTile
                  item={item}
                  size="lg"
                  showDimensions
                  firBadge={entry.verdict === 'KEEP_FIR'}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-[#e6e2d6] leading-snug">{item.name}</div>
                  <div className="text-[10px] text-[#9aa2b1] mt-0.5 flex flex-wrap gap-1.5 items-center">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold text-[9px] ${
                        entry.verdict === 'KEEP_FIR'
                          ? 'bg-amber-500/20 text-amber-300'
                          : entry.verdict === 'KEEP'
                            ? 'bg-sky-500/20 text-sky-300'
                            : entry.verdict === 'FLEXIBLE_OPTION'
                              ? 'bg-violet-500/20 text-violet-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {entry.verdict === 'KEEP_FIR'
                        ? 'KEEP (FIR)'
                        : entry.verdict === 'KEEP'
                          ? 'KEEP'
                          : entry.verdict === 'FLEXIBLE_OPTION'
                            ? 'FLEXIBLE'
                            : 'SAFE TO SELL'}
                    </span>
                    <span className="font-mono-num">{formatRubles(econ.effectiveSellValue)}</span>
                  </div>
                </div>

                {/* Stashed Counter */}
                <div className="flex flex-col items-end shrink-0">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => adjustCollectedItem(item.id, -1)}
                      className="w-6 h-6 rounded bg-[#0b0d10] border border-[#2d3542] flex items-center justify-center hover:border-[#d2af78]"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-10 text-center font-mono-num text-[11px] font-bold text-[#e6e2d6]">
                      {entry.stashedCount}/{entry.strictTotalNeeded}
                    </span>
                    <button
                      onClick={() => adjustCollectedItem(item.id, 1)}
                      className="w-6 h-6 rounded bg-[#0b0d10] border border-[#2d3542] flex items-center justify-center hover:border-[#d2af78]"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                  <span className="text-[9px] text-[#656e7d] mt-0.5">stashed</span>
                </div>
              </div>

              {/* Quest & Hideout Breakdown */}
              <div className="space-y-1 text-[11px]">
                {strictTasks.map((src, i) => (
                  <button
                    key={`${src.taskId}-${i}`}
                    onClick={() => navigateToQuest(src.taskId)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded bg-[#0b0d10]/80 hover:bg-[#1a2029] text-left"
                  >
                    <span className="truncate text-[#e6e2d6] pr-2">
                      {src.taskName}
                      {src.kappaRequired && <span className="ml-1 text-[#d2af78] text-[9px] font-bold">K</span>}
                    </span>
                    <span className="font-mono-num text-[10px] shrink-0 text-[#9aa2b1]">
                      ×{src.count} {src.foundInRaid && <span className="text-amber-300 font-bold">FIR</span>}
                    </span>
                  </button>
                ))}
                {entry.hideoutSources.map((hs, i) => (
                  <div
                    key={`${hs.stationId}-${hs.level}-${i}`}
                    className="flex items-center justify-between px-2 py-1 rounded bg-[#0b0d10]/50 text-[#9aa2b1]"
                  >
                    <span className="truncate">
                      Hideout: {hs.stationName} Lvl {hs.level}
                    </span>
                    <span className="font-mono-num text-[10px] shrink-0">
                      ×{hs.count} {hs.foundInRaid && <span className="text-amber-300 font-bold">FIR</span>}
                    </span>
                  </div>
                ))}
                {flexTasks.map((ft, i) => (
                  <div
                    key={`${ft.taskId}-flex-${i}`}
                    className="px-2 py-1 rounded bg-violet-500/10 text-[10px] text-violet-300"
                  >
                    Accepted as 1 of {ft.optionCount} options for {ft.taskName} (×{ft.count})
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="col-span-full py-16 text-center text-xs text-[#656e7d]">
            No items match this filter.
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
