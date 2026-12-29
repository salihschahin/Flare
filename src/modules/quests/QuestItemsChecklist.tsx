import { useMemo, useState } from 'react';
import { KeyRound, Minus, Package, Plus, Search } from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';
import { aggregateQuestItemsAndKeys } from '../../utils/questEngine';

export function QuestItemsChecklist({ onSelectTask }: { onSelectTask: (taskId: string) => void }) {
  const {
    bundle,
    profile,
    taskStatuses,
    feeOptions,
    adjustCollectedItem,
    toggleOwnedKey,
  } = useApp();

  const activeInGameCount = useMemo(() => {
    if (!bundle) return 0;
    const activeSet = new Set(profile.activeTaskIds);
    let count = 0;
    for (const t of bundle.tasks) {
      const st = taskStatuses[t.id];
      if (st === 'completed' || st === 'wrong_faction') continue;
      if (activeSet.has(t.id)) count += 1;
    }
    return count;
  }, [bundle, profile.activeTaskIds, taskStatuses]);

  const [scope, setScope] = useState<'active_ingame' | 'active' | 'pinned' | 'kappa' | 'all_remaining'>(
    () => (profile.activeTaskIds.length > 0 ? 'active_ingame' : 'active')
  );
  const [query, setQuery] = useState('');
  const [hideDone, setHideDone] = useState(false);

  const aggregated = useMemo(() => {
    if (!bundle) return { items: [], flexibleGroups: [], keys: [] };
    return aggregateQuestItemsAndKeys(bundle, profile, taskStatuses, scope);
  }, [bundle, profile, taskStatuses, scope]);

  const filteredItems = useMemo(() => {
    if (!bundle) return [];
    const q = query.trim().toLowerCase();
    return aggregated.items.filter((entry) => {
      const item = bundle.items[entry.itemId];
      if (!item) return false;
      const stashed = profile.collectedItems[entry.itemId] ?? 0;
      if (hideDone && stashed >= entry.totalCount) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortName.toLowerCase().includes(q) ||
        entry.tasks.some((t) => t.taskName.toLowerCase().includes(q))
      );
    });
  }, [bundle, aggregated.items, profile.collectedItems, query, hideDone]);

  const filteredKeys = useMemo(() => {
    if (!bundle) return [];
    const q = query.trim().toLowerCase();
    return aggregated.keys.filter((entry) => {
      const item = bundle.items[entry.keyId];
      if (!item) return false;
      const owned = profile.ownedKeyIds.includes(entry.keyId);
      if (hideDone && owned) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortName.toLowerCase().includes(q) ||
        entry.tasks.some((t) => t.taskName.toLowerCase().includes(q))
      );
    });
  }, [bundle, aggregated.keys, profile.ownedKeyIds, query, hideDone]);

  if (!bundle) return null;

  const mapsById = new Map(bundle.maps.map((m) => [m.id, m]));

  return (
    <div className="h-full min-h-0 flex flex-col overflow-hidden bg-[#090c12]">
      <div className="shrink-0 px-6 py-3.5 border-b border-[#1c2432] bg-[#0c1017] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['active_ingame', `Active (${activeInGameCount})`],
              ['active', 'All Unlocked'],
              ['pinned', 'Pinned'],
              ['kappa', 'Kappa'],
              ['all_remaining', 'All Remaining Quests'],
            ] as Array<[typeof scope, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setScope(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                scope === id
                  ? 'bg-[#e5a95c] border-[#e5a95c] text-[#090b10]'
                  : 'bg-[#121722] border-[#1e2636] text-[#98a2b3] hover:text-[#ebe7dc]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 h-8.5 px-3 rounded-lg bg-[#121722] border border-[#242e40] w-56">
            <Search className="w-3.5 h-3.5 text-[#e5a95c] shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter item, key, quest..."
              className="w-full bg-transparent text-xs text-[#ebe7dc] placeholder-[#667085] outline-none"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#98a2b3] cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={hideDone}
              onChange={(e) => setHideDone(e.target.checked)}
              className="accent-[#e5a95c]"
            />
            Hide Done / Owned
          </label>
        </div>
      </div>

      {/* Dedicated block scroll container wrapping the 2-column grid (prevents Chromium grid overflow-hidden clipping) */}
      <div
        data-testid="quest-items-scroll"
        className="flex-1 min-h-0 overflow-y-auto p-6"
      >
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          {/* Items Checklist */}
          <section className="rounded-xl bg-[#111622] border border-[#1e2636] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#1e2636] flex items-center justify-between rounded-t-xl">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#e5a95c] flex items-center gap-2">
                <Package className="w-4 h-4" /> Needed Quest Items ({filteredItems.length})
              </h3>
              <span className="text-[11px] text-[#667085]">Double-counting prevented</span>
            </div>
            <div className="divide-y divide-[#18202d]">
              {filteredItems.map((entry) => {
                const item = bundle.items[entry.itemId];
                if (!item) return null;
                const stashed = profile.collectedItems[entry.itemId] ?? 0;
                const complete = stashed >= entry.totalCount;
                return (
                  <div
                    key={entry.itemId}
                    className={`px-4 py-2.5 flex items-center gap-3 ${complete ? 'opacity-55' : ''}`}
                  >
                    <ItemTile item={item} size="md" firBadge={entry.firCount > 0} />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-[#e6e2d6] truncate flex items-center gap-1.5">
                        <span>{item.name}</span>
                        {entry.firCount > 0 && (
                          <span className="px-1 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                            {entry.firCount} FIR
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-0.5">
                        {entry.tasks.map((t, i) => (
                          <button
                            key={`${t.taskId}-${i}`}
                            onClick={() => onSelectTask(t.taskId)}
                            className="text-[10px] text-[#9aa2b1] hover:text-[#d2af78] underline decoration-dotted"
                          >
                            {t.taskName} (×{t.count})
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => adjustCollectedItem(entry.itemId, -1)}
                        className="w-6 h-6 rounded bg-[#0b0d10] border border-[#2d3542] flex items-center justify-center hover:border-[#d2af78]"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span
                        className={`w-12 text-center font-mono-num text-xs font-bold ${
                          complete ? 'text-emerald-400' : 'text-[#e6e2d6]'
                        }`}
                      >
                        {stashed}/{entry.totalCount}
                      </span>
                      <button
                        onClick={() => adjustCollectedItem(entry.itemId, 1)}
                        className="w-6 h-6 rounded bg-[#0b0d10] border border-[#2d3542] flex items-center justify-center hover:border-[#d2af78]"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredItems.length === 0 && (
                <div className="py-10 text-center text-xs text-[#656e7d]">
                  No strict quest items match this scope and filter.
                </div>
              )}
            </div>

            {aggregated.flexibleGroups.length > 0 && (
              <div className="p-3 border-t border-[#1d232c] bg-[#0f1318] rounded-b-lg space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-violet-300">
                  Flexible Multi-Choice Objectives ({aggregated.flexibleGroups.length})
                </div>
                {aggregated.flexibleGroups.map((fg, i) => (
                  <button
                    key={`${fg.taskId}-${i}`}
                    onClick={() => onSelectTask(fg.taskId)}
                    className="w-full text-left px-2.5 py-1.5 rounded bg-[#13171d] hover:bg-[#1a2029] text-[11px] flex items-center justify-between"
                  >
                    <span className="text-[#e6e2d6] truncate">{fg.taskName}</span>
                    <span className="text-violet-300 text-[10px] shrink-0">
                      Any {fg.count} of {fg.itemIds.length} items {fg.foundInRaid ? '(FIR)' : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Required Keys Checklist */}
          <section className="rounded-xl bg-[#111622] border border-[#1e2636] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#1e2636] flex items-center justify-between rounded-t-xl">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#e5a95c] flex items-center gap-2">
                <KeyRound className="w-4 h-4" /> Required Quest Keys ({filteredKeys.length})
              </h3>
              <span className="text-[11px] text-[#667085]">Check off keys you own</span>
            </div>
            <div className="divide-y divide-[#18202d]">
              {filteredKeys.map((entry) => {
                const item = bundle.items[entry.keyId];
                if (!item) return null;
                const owned = profile.ownedKeyIds.includes(entry.keyId);
                const econ = evaluateItemEconomy(item, bundle.fleaMarket, feeOptions);
                return (
                  <div
                    key={entry.keyId}
                    className={`px-4 py-2.5 flex items-center gap-3 ${owned ? 'bg-emerald-500/5' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={owned}
                      onChange={() => toggleOwnedKey(entry.keyId)}
                      className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
                    />
                    <ItemTile item={item} size="md" />
                    <div className="flex-1 min-w-0">
                      <div
                        className={`text-xs font-semibold truncate ${
                          owned ? 'text-emerald-300 line-through' : 'text-[#e6e2d6]'
                        }`}
                      >
                        {item.name}
                      </div>
                      <div className="text-[10px] text-[#656e7d] truncate">
                        {entry.mapIds.map((mid) => mapsById.get(mid)?.name ?? mid).join(', ')} ·{' '}
                        {entry.tasks.map((t) => t.taskName).join(', ')}
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className="text-xs text-[#d2af78] font-semibold">
                        {econ.fleaPrice > 0 ? formatRubles(econ.fleaPrice) : 'No Flea'}
                      </div>
                      <div className="text-[9px] text-[#656e7d]">{owned ? 'Owned' : 'Missing'}</div>
                    </div>
                  </div>
                );
              })}
              {filteredKeys.length === 0 && (
                <div className="py-10 text-center text-xs text-[#656e7d]">
                  No keys match this scope and filter.
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
