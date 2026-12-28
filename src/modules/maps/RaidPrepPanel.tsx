import { CheckCircle2, KeyRound, MapPin, Package, ShieldAlert, Star } from 'lucide-react';
import { useApp } from '../../state/AppContext';
import type { TarkovMap, TarkovTask, Vec3 } from '../../types/tarkov';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';
import { classifyExtract } from '../../utils/mapIcons';

interface RaidPrepPanelProps {
  mapEntity: TarkovMap;
  activeTasksOnMap: TarkovTask[];
  variantMapIds: Set<string>;
  onFocusPosition: (pos: Vec3, objectiveId?: string) => void;
}

export function RaidPrepPanel({
  mapEntity,
  activeTasksOnMap,
  variantMapIds,
  onFocusPosition,
}: RaidPrepPanelProps) {
  const {
    bundle,
    profile,
    feeOptions,
    toggleObjectiveComplete,
    toggleTaskComplete,
    togglePinTask,
    toggleOwnedKey,
    navigateToQuest,
  } = useApp();

  if (!bundle) return null;

  // Sort pinned tasks first
  const sortedTasks = [...activeTasksOnMap].sort(
    (a, b) => Number(profile.pinnedTaskIds.includes(b.id)) - Number(profile.pinnedTaskIds.includes(a.id))
  );

  // Required keys for active quests on this map
  const keyMap = new Map<string, string[]>();
  for (const task of sortedTasks) {
    for (const nk of task.neededKeys) {
      if (nk.mapId && !variantMapIds.has(nk.mapId)) continue;
      for (const kid of nk.keyIds) {
        if (!bundle.items[kid]) continue;
        const list = keyMap.get(kid) ?? [];
        if (!list.includes(task.name)) list.push(task.name);
        keyMap.set(kid, list);
      }
    }
  }

  // Items to bring into raid (markers, cameras, jammers, plant items)
  const bringItemsMap = new Map<string, { itemId: string; count: number; tasks: string[]; reason: string }>();
  for (const task of sortedTasks) {
    for (const obj of task.objectives) {
      if (obj.optional || profile.completedObjectiveIds.includes(obj.id)) continue;
      const onThisMap =
        obj.mapIds.length === 0 || obj.mapIds.some((id) => variantMapIds.has(id)) || obj.zones.some((z) => variantMapIds.has(z.mapId));
      if (!onThisMap) continue;
      if (obj.type === 'mark' && obj.markerItemId && bundle.items[obj.markerItemId]) {
        const cur = bringItemsMap.get(obj.markerItemId) ?? {
          itemId: obj.markerItemId,
          count: 0,
          tasks: [],
          reason: 'Mark',
        };
        cur.count += 1;
        if (!cur.tasks.includes(task.name)) cur.tasks.push(task.name);
        bringItemsMap.set(obj.markerItemId, cur);
      } else if (obj.type === 'plantItem') {
        const ids = obj.itemIds.length > 0 ? obj.itemIds : obj.itemId ? [obj.itemId] : [];
        for (const id of ids) {
          if (!bundle.items[id]) continue;
          const cur = bringItemsMap.get(id) ?? {
            itemId: id,
            count: 0,
            tasks: [],
            reason: 'Plant',
          };
          cur.count += Math.max(1, obj.count ?? 1);
          if (!cur.tasks.includes(task.name)) cur.tasks.push(task.name);
          bringItemsMap.set(id, cur);
        }
      }
    }
  }

  const pmcExtracts = mapEntity.extracts.filter((e) => e.faction === 'pmc' || e.faction === 'shared');

  return (
    <div className="w-[330px] shrink-0 h-full border-l border-[#1d232c] bg-[#0e1116] flex flex-col overflow-hidden">
      <div className="shrink-0 px-4 py-3 border-b border-[#1d232c] bg-[#13171d]">
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
          Raid Prep Briefing
        </div>
        <div className="text-sm font-bold text-[#e6e2d6] flex items-center justify-between">
          <span>{mapEntity.name}</span>
          <span className="text-[11px] font-mono-num text-[#9aa2b1]">
            {mapEntity.raidDuration ? `${mapEntity.raidDuration}m` : ''}
            {mapEntity.players ? ` · ${mapEntity.players} PMC` : ''}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Items to Bring */}
        {bringItemsMap.size > 0 && (
          <div className="rounded-md bg-amber-500/10 border border-amber-500/35 p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5" /> Bring Into Raid
            </div>
            <div className="space-y-1.5">
              {Array.from(bringItemsMap.values()).map((bi) => {
                const it = bundle.items[bi.itemId];
                return (
                  <div key={bi.itemId} className="flex items-center gap-2 text-xs">
                    {it?.iconLink && (
                      <img src={it.iconLink} alt="" className="w-7 h-7 object-contain rounded bg-[#0b0d10]" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-[#e6e2d6] truncate">
                        {it?.shortName ?? bi.itemId} <span className="text-amber-300 font-mono-num">×{bi.count}</span>
                      </div>
                      <div className="text-[10px] text-[#9aa2b1] truncate">{bi.tasks.join(', ')}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Required Keys */}
        {keyMap.size > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#9aa2b1] flex items-center gap-1.5 px-1">
              <KeyRound className="w-3.5 h-3.5 text-[#d2af78]" /> Required Quest Keys ({keyMap.size})
            </div>
            <div className="space-y-1.5">
              {Array.from(keyMap.entries()).map(([keyId, taskNames]) => {
                const item = bundle.items[keyId];
                const owned = profile.ownedKeyIds.includes(keyId);
                const econ = evaluateItemEconomy(item, bundle.fleaMarket, feeOptions);
                return (
                  <div
                    key={keyId}
                    className={`rounded-md border p-2 flex items-center gap-2.5 ${
                      owned ? 'bg-emerald-500/8 border-emerald-500/30' : 'bg-[#13171d] border-[#1d232c]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={owned}
                      onChange={() => toggleOwnedKey(keyId)}
                      className="accent-emerald-500 w-3.5 h-3.5 cursor-pointer"
                      title="Mark key as owned"
                    />
                    {item.iconLink && (
                      <img src={item.iconLink} alt="" className="w-7 h-7 object-contain rounded bg-[#0b0d10]" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className={`text-xs font-medium truncate ${owned ? 'text-emerald-300' : 'text-[#e6e2d6]'}`}>
                        {item.shortName}
                      </div>
                      <div className="text-[10px] text-[#656e7d] truncate">{taskNames.join(', ')}</div>
                    </div>
                    {!owned && econ.fleaPrice > 0 && (
                      <span className="text-[10px] font-mono-num text-[#d2af78] shrink-0">
                        {formatRubles(econ.fleaPrice)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Quests on Map */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#9aa2b1] flex items-center justify-between px-1">
            <span>Active Quests Here ({sortedTasks.length})</span>
          </div>
          {sortedTasks.length === 0 ? (
            <div className="rounded-md bg-[#13171d] border border-[#1d232c] p-4 text-center text-xs text-[#656e7d]">
              No active quests on {mapEntity.name} at Level {profile.playerLevel}.
            </div>
          ) : (
            <div className="space-y-2">
              {sortedTasks.map((task) => {
                const pinned = profile.pinnedTaskIds.includes(task.id);
                const mapObjectives = task.objectives.filter(
                  (o) =>
                    o.zones.some((z) => variantMapIds.has(z.mapId)) ||
                    o.mapIds.some((id) => variantMapIds.has(id)) ||
                    (o.mapIds.length === 0 && o.zones.length === 0)
                );
                return (
                  <div key={task.id} className="rounded-md bg-[#13171d] border border-[#1d232c] p-2.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        onClick={() => navigateToQuest(task.id)}
                        className="text-xs font-bold text-[#e6e2d6] hover:text-[#d2af78] text-left leading-snug"
                      >
                        {task.name}
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => togglePinTask(task.id)}
                          className={`p-1 rounded hover:bg-[#1a2029] ${pinned ? 'text-[#d2af78]' : 'text-[#656e7d]'}`}
                          title="Pin quest"
                        >
                          <Star className={`w-3.5 h-3.5 ${pinned ? 'fill-[#d2af78]' : ''}`} />
                        </button>
                        <button
                          onClick={() => toggleTaskComplete(task.id)}
                          className="p-1 rounded hover:bg-[#1a2029] text-[#656e7d] hover:text-emerald-400"
                          title="Mark quest complete"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      {mapObjectives.map((obj) => {
                        const done = profile.completedObjectiveIds.includes(obj.id);
                        const firstZone =
                          obj.zones.find((z) => z.mapId === mapEntity.id) ??
                          obj.zones.find((z) => variantMapIds.has(z.mapId));
                        return (
                          <div key={obj.id} className="flex items-start gap-2 text-[11px]">
                            <input
                              type="checkbox"
                              checked={done}
                              onChange={() => toggleObjectiveComplete(obj.id)}
                              className="mt-0.5 accent-[#d2af78] cursor-pointer"
                            />
                            <span className={`flex-1 leading-snug ${done ? 'line-through text-[#656e7d]' : 'text-[#c9c5b8]'}`}>
                              {obj.description}
                            </span>
                            {firstZone && (
                              <button
                                onClick={() => onFocusPosition(firstZone.position, obj.id)}
                                className="p-1 rounded bg-[#1a2029] hover:bg-[#d2af78]/20 text-[#d2af78] shrink-0"
                                title="Locate on map"
                              >
                                <MapPin className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Quick PMC Extracts */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#9aa2b1] px-1">
            PMC & Shared Extracts ({pmcExtracts.length})
          </div>
          <div className="space-y-1">
            {pmcExtracts.map((ex) => {
              const meta = classifyExtract(ex, mapEntity.switches);
              return (
                <button
                  key={ex.id}
                  onClick={() => onFocusPosition(ex.position)}
                  className="w-full px-2.5 py-1.5 rounded bg-[#13171d] hover:bg-[#1a2029] border border-[#1d232c] flex items-center justify-between gap-2 text-left text-[11px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-5 h-5 rounded flex items-center justify-center shrink-0"
                      style={{ background: meta.bg, border: `1px solid ${meta.border}` }}
                      dangerouslySetInnerHTML={{ __html: meta.svg }}
                    />
                    <span className="text-[#e6e2d6] truncate">{ex.name}</span>
                  </div>
                  <span
                    className="px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0"
                    style={{ color: meta.color, background: meta.bg, border: `1px solid ${meta.border}` }}
                  >
                    {meta.label.replace(' Extract', '').replace(' (V-Ex)', '')}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Boss Chances */}
        {mapEntity.bosses.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#9aa2b1] flex items-center gap-1.5 px-1">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Boss Threats
            </div>
            <div className="space-y-1">
              {mapEntity.bosses.map((b) => (
                <div
                  key={b.mobId}
                  className="px-2.5 py-1.5 rounded bg-[#13171d] border border-[#1d232c] flex items-center justify-between text-[11px]"
                >
                  <span className="text-[#e6e2d6] font-medium">{b.mobName}</span>
                  <span className="font-mono-num text-rose-300 font-semibold">
                    {Math.round(b.spawnChance * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
