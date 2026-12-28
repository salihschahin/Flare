import { useMemo, useState } from 'react';
import { KeyRound, Minus, Package, Plus } from 'lucide-react';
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
  const [scope, setScope] = useState<'active' | 'pinned' | 'kappa' | 'all_remaining'>('active');

  const aggregated = useMemo(() => {
    if (!bundle) return { items: [], flexibleGroups: [], keys: [] };
    return aggregateQuestItemsAndKeys(bundle, profile, taskStatuses, scope);
  }, [bundle, profile, taskStatuses, scope]);

  if (!bundle) return null;

  const mapsById = new Map(bundle.maps.map((m) => [m.id, m]));

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="shrink-0 px-4 py-2.5 border-b border-[#1d232c] bg-[#0e1116] flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#656e7d] mr-1">
          Scope:
        </span>
        {(
          [
            ['active', 'Active Quests'],
            ['pinned', 'Pinned Raid Quests'],
            ['kappa', 'Kappa Remaining'],
            ['all_remaining', 'All Remaining Quests'],
          ] as Array<[typeof scope, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setScope(id)}
            className={`px-2.5 py-1 rounded text-xs font-semibold border transition-colors ${
              scope === id
                ? 'bg-[#d2af78] border-[#d2af78] text-[#0b0d10]'
                : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1] hover:text-[#e6e2d6]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 xl:grid-cols-2 gap-4 content-start">
        {/* Items Checklist */}
        <section className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1d232c] flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-1.5">
              <Package className="w-4 h-4" /> Needed Quest Items ({aggregated.items.length})
            </h3>
            <span className="text-[10px] text-[#656e7d]">Double-counting prevented</span>
          </div>
          <div className="divide-y divide-[#1d232c]/70">
            {aggregated.items.map((entry) => {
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
            {aggregated.items.length === 0 && (
              <div className="py-10 text-center text-xs text-[#656e7d]">
                No strict quest items required in this scope.
              </div>
            )}
          </div>

          {aggregated.flexibleGroups.length > 0 && (
            <div className="p-3 border-t border-[#1d232c] bg-[#0f1318] space-y-1.5">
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
        <section className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1d232c] flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-1.5">
              <KeyRound className="w-4 h-4" /> Required Quest Keys ({aggregated.keys.length})
            </h3>
            <span className="text-[10px] text-[#656e7d]">Check off keys you own</span>
          </div>
          <div className="divide-y divide-[#1d232c]/70">
            {aggregated.keys.map((entry) => {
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
            {aggregated.keys.length === 0 && (
              <div className="py-10 text-center text-xs text-[#656e7d]">
                No keys required in this scope.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
