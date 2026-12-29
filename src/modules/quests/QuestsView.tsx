import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  KeyRound,
  ListChecks,
  MapPin,
  Radio,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Star,
} from 'lucide-react';
import { getBridge } from '../../services/bridge';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';
import { getCanonicalMapKey, getInteractiveMapConfig } from '../../utils/mapProjection';
import { getUpstreamPrerequisites } from '../../utils/questEngine';
import { QuestChainTree } from './QuestChainTree';
import { QuestItemsChecklist } from './QuestItemsChecklist';

type StatusFilter = 'active_ingame' | 'available' | 'pinned' | 'level_locked' | 'locked' | 'completed' | 'ALL';

export function QuestsView() {
  const {
    bundle,
    profile,
    taskStatuses,
    feeOptions,
    toggleTaskComplete,
    completeTaskWithPrereqs,
    toggleObjectiveComplete,
    toggleActiveTask,
    togglePinTask,
    toggleOwnedKey,
    syncTasksFromEftLogs,
    navigateToMap,
    navigateToEconomy,
    questDeepLink,
    clearQuestDeepLink,
  } = useApp();

  const [subView, setSubView] = useState<'tracker' | 'checklist'>('tracker');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('available');
  const [syncingLogs, setSyncingLogs] = useState(false);
  const [traderFilter, setTraderFilter] = useState<string>('ALL');
  const [mapFilter, setMapFilter] = useState<string>('ALL');
  const [kappaOnly, setKappaOnly] = useState(false);
  const [lkOnly, setLkOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const tasksById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof bundle>['tasks'][number]>();
    if (bundle) {
      for (const t of bundle.tasks) map.set(t.id, t);
    }
    return map;
  }, [bundle]);

  const mapsById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof bundle>['maps'][number]>();
    if (bundle) {
      for (const m of bundle.maps) map.set(m.id, m);
    }
    return map;
  }, [bundle]);

  useEffect(() => {
    if (!questDeepLink) return;
    setSubView('tracker');
    setSelectedTaskId(questDeepLink.taskId);
    setStatusFilter('ALL');
    clearQuestDeepLink();
  }, [questDeepLink?.nonce]);

  const filteredTasks = useMemo(() => {
    if (!bundle) return [];
    const q = query.trim().toLowerCase();

    return bundle.tasks
      .filter((t) => {
        const st = taskStatuses[t.id];
        if (st === 'wrong_faction') return false;
        if (statusFilter === 'active_ingame' && !profile.activeTaskIds.includes(t.id)) return false;
        if (statusFilter === 'pinned' && !profile.pinnedTaskIds.includes(t.id)) return false;
        if (statusFilter !== 'ALL' && statusFilter !== 'pinned' && statusFilter !== 'active_ingame' && st !== statusFilter) return false;
        if (traderFilter !== 'ALL' && t.traderId !== traderFilter) return false;
        if (kappaOnly && !t.kappaRequired) return false;
        if (lkOnly && !t.lightkeeperRequired) return false;
        if (mapFilter !== 'ALL') {
          const matchesMap =
            t.mapId === mapFilter ||
            t.objectives.some(
              (o) => o.mapIds.includes(mapFilter) || o.zones.some((z) => z.mapId === mapFilter)
            );
          if (!matchesMap) return false;
        }
        if (q && !t.name.toLowerCase().includes(q) && !t.objectives.some((o) => o.description.toLowerCase().includes(q))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const pinDiff = Number(profile.pinnedTaskIds.includes(b.id)) - Number(profile.pinnedTaskIds.includes(a.id));
        if (pinDiff !== 0) return pinDiff;
        return a.minPlayerLevel - b.minPlayerLevel || a.name.localeCompare(b.name);
      });
  }, [bundle, taskStatuses, profile, statusFilter, traderFilter, mapFilter, kappaOnly, lkOnly, query]);

  const selectedTask = useMemo(() => {
    if (selectedTaskId && tasksById.has(selectedTaskId)) return tasksById.get(selectedTaskId)!;
    return filteredTasks[0] ?? null;
  }, [selectedTaskId, tasksById, filteredTasks]);

  if (!bundle) return null;

  const questTraders = Object.values(bundle.traders).filter((tr) =>
    bundle.tasks.some((t) => t.traderId === tr.id)
  );
  const questMaps = bundle.maps.filter((m) => !['ground-zero-tutorial', 'the-lab-dark'].includes(m.normalizedName));

  const selectedStatus = selectedTask ? taskStatuses[selectedTask.id] : 'locked';
  const upstreamCount = selectedTask ? getUpstreamPrerequisites(selectedTask.id, tasksById).filter((id) => !profile.completedTaskIds.includes(id)).length : 0;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 px-5 pt-4 pb-3 border-b border-[#1d232c] bg-[#0f1318] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
            Progression & Unlock Graph
          </div>
          <h1 className="text-lg font-bold text-[#e6e2d6] tracking-tight">Quest Helper</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={async () => {
              setSyncingLogs(true);
              try {
                await syncTasksFromEftLogs();
              } finally {
                setSyncingLogs(false);
              }
            }}
            disabled={syncingLogs}
            className="h-8 px-3 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            title="Scan EFT notification logs to auto-detect accepted and completed quests"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingLogs ? 'animate-spin' : ''}`} />
            Sync EFT Logs
          </button>
          <div className="flex items-center gap-1 p-1 rounded-md bg-[#0b0d10] border border-[#1d232c]">
            <button
              onClick={() => setSubView('tracker')}
              className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 ${
                subView === 'tracker' ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1] hover:text-[#e6e2d6]'
              }`}
            >
              <ScrollText className="w-3.5 h-3.5" /> Quest Tracker
            </button>
            <button
              onClick={() => setSubView('checklist')}
              className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 ${
                subView === 'checklist' ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1] hover:text-[#e6e2d6]'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" /> Items & Keys Checklist
            </button>
          </div>
        </div>
      </div>

      {subView === 'checklist' ? (
        <div className="flex-1 overflow-hidden">
          <QuestItemsChecklist
            onSelectTask={(taskId) => {
              setSelectedTaskId(taskId);
              setSubView('tracker');
              setStatusFilter('ALL');
            }}
          />
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Filterable Task List */}
          <div className="lg:col-span-5 xl:col-span-4 border-r border-[#1d232c] flex flex-col overflow-hidden bg-[#0e1116]">
            <div className="shrink-0 p-3 border-b border-[#1d232c] space-y-2.5">
              <div className="flex items-center gap-2 h-8 px-2.5 rounded bg-[#13171d] border border-[#2d3542]">
                <Search className="w-3.5 h-3.5 text-[#d2af78]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search quest name or objective..."
                  className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['active_ingame', `Active In-Game (${profile.activeTaskIds.length})`],
                    ['available', 'Unlocked'],
                    ['pinned', '★ Pinned'],
                    ['level_locked', 'Level Lock'],
                    ['locked', 'Locked'],
                    ['completed', 'Done'],
                    ['ALL', 'All'],
                  ] as Array<[StatusFilter, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setStatusFilter(id)}
                    className={`px-2 py-1 rounded text-[10px] font-semibold border ${
                      statusFilter === id
                        ? id === 'active_ingame'
                          ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                          : 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                        : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5 items-center">
                <select
                  value={traderFilter}
                  onChange={(e) => setTraderFilter(e.target.value)}
                  className="h-7 px-2 rounded bg-[#13171d] border border-[#2d3542] text-[11px] text-[#e6e2d6] flex-1"
                >
                  <option value="ALL">All Traders</option>
                  {questTraders.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <select
                  value={mapFilter}
                  onChange={(e) => setMapFilter(e.target.value)}
                  className="h-7 px-2 rounded bg-[#13171d] border border-[#2d3542] text-[11px] text-[#e6e2d6] flex-1"
                >
                  <option value="ALL">All Maps</option>
                  {questMaps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => setKappaOnly((k) => !k)}
                  className={`h-7 px-2 rounded text-[10px] font-bold border ${
                    kappaOnly
                      ? 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                      : 'bg-[#13171d] border-[#1d232c] text-[#656e7d]'
                  }`}
                >
                  Kappa
                </button>
                <button
                  onClick={() => setLkOnly((l) => !l)}
                  className={`h-7 px-2 rounded text-[10px] font-bold border ${
                    lkOnly
                      ? 'bg-violet-500/20 border-violet-500/60 text-violet-300'
                      : 'bg-[#13171d] border-[#1d232c] text-[#656e7d]'
                  }`}
                >
                  LK
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#1d232c]/60">
              {filteredTasks.map((t) => {
                const st = taskStatuses[t.id];
                const trader = bundle.traders[t.traderId];
                const isSelected = selectedTask?.id === t.id;
                const isPinned = profile.pinnedTaskIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    onClick={() => setSelectedTaskId(t.id)}
                    className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left transition-colors ${
                      isSelected ? 'bg-[#d2af78]/12' : 'hover:bg-[#13171d]'
                    }`}
                  >
                    {trader?.imageLink && (
                      <img
                        src={trader.imageLink}
                        alt=""
                        className="w-8 h-8 rounded-full object-cover bg-[#0b0d10] border border-[#2d3542] shrink-0"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-[#e6e2d6] truncate flex items-center gap-1.5">
                        {isPinned && <Star className="w-3 h-3 fill-[#d2af78] text-[#d2af78] shrink-0" />}
                        <span className={st === 'completed' ? 'line-through text-emerald-400/80' : ''}>
                          {t.name}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#656e7d] flex items-center gap-1.5 mt-0.5">
                        <span>{trader?.name ?? 'Trader'}</span>
                        <span>·</span>
                        <span>Lvl {t.minPlayerLevel}+</span>
                        {t.mapId && mapsById.get(t.mapId) && (
                          <>
                            <span>·</span>
                            <span className="truncate">{mapsById.get(t.mapId)!.name}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <div className="flex gap-1">
                        {profile.activeTaskIds.includes(t.id) && (
                          <span className="px-1 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300">
                            LIVE
                          </span>
                        )}
                        {t.kappaRequired && (
                          <span className="px-1 rounded text-[9px] font-bold bg-[#d2af78]/20 text-[#d2af78]">
                            K
                          </span>
                        )}
                        {t.lightkeeperRequired && (
                          <span className="px-1 rounded text-[9px] font-bold bg-violet-500/20 text-violet-300">
                            LK
                          </span>
                        )}
                      </div>
                      <span
                        className={`text-[9px] uppercase font-bold ${
                          st === 'completed'
                            ? 'text-emerald-400'
                            : st === 'available'
                              ? 'text-[#d2af78]'
                              : st === 'level_locked'
                                ? 'text-amber-400'
                                : 'text-[#656e7d]'
                        }`}
                      >
                        {st === 'completed'
                          ? 'Done'
                          : st === 'available'
                            ? 'Active'
                            : st === 'level_locked'
                              ? `Lvl ${t.minPlayerLevel}`
                              : 'Locked'}
                      </span>
                    </div>
                  </button>
                );
              })}
              {filteredTasks.length === 0 && (
                <div className="py-16 text-center text-xs text-[#656e7d]">
                  No quests match the current filters.
                </div>
              )}
            </div>
          </div>

          {/* Right: Quest Detail & Unlock Tree */}
          <div className="lg:col-span-7 xl:col-span-8 overflow-y-auto p-5 space-y-4 bg-[#0b0d10]">
            {selectedTask ? (
              <>
                {/* Top Card */}
                <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {bundle.traders[selectedTask.traderId]?.imageLink && (
                        <img
                          src={bundle.traders[selectedTask.traderId].imageLink}
                          alt=""
                          className="w-12 h-12 rounded-full object-cover border border-[#2d3542]"
                        />
                      )}
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-lg font-bold text-[#e6e2d6]">{selectedTask.name}</h2>
                          {selectedTask.kappaRequired && (
                            <span className="px-1.5 py-0.5 rounded bg-[#d2af78]/20 text-[#d2af78] text-[10px] font-bold">
                              Kappa Required
                            </span>
                          )}
                          {selectedTask.lightkeeperRequired && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 text-[10px] font-bold">
                              Lightkeeper
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#9aa2b1] mt-0.5">
                          {bundle.traders[selectedTask.traderId]?.name ?? 'Trader'} · Min Level{' '}
                          {selectedTask.minPlayerLevel} ·{' '}
                          <span className="font-mono-num text-[#d2af78]">
                            +{selectedTask.experience.toLocaleString()} XP
                          </span>
                          {selectedTask.mapId && mapsById.get(selectedTask.mapId) && (
                            <> · {mapsById.get(selectedTask.mapId)!.name}</>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedStatus !== 'completed' && (
                        <button
                          onClick={() => toggleActiveTask(selectedTask.id)}
                          className={`h-8 px-2.5 rounded border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            profile.activeTaskIds.includes(selectedTask.id)
                              ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                              : 'bg-[#1a2029] border-[#2d3542] text-[#9aa2b1] hover:text-[#e6e2d6]'
                          }`}
                          title="Mark as accepted/active in-game so it appears on Live Raid & Locations maps"
                        >
                          <Radio className="w-3.5 h-3.5" />
                          {profile.activeTaskIds.includes(selectedTask.id) ? 'Active In-Game' : 'Accept Quest'}
                        </button>
                      )}

                      <button
                        onClick={() => togglePinTask(selectedTask.id)}
                        className={`h-8 px-2.5 rounded border text-xs font-semibold flex items-center gap-1.5 ${
                          profile.pinnedTaskIds.includes(selectedTask.id)
                            ? 'bg-[#d2af78]/20 border-[#d2af78] text-[#d2af78]'
                            : 'bg-[#1a2029] border-[#2d3542] text-[#9aa2b1] hover:text-[#e6e2d6]'
                        }`}
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            profile.pinnedTaskIds.includes(selectedTask.id) ? 'fill-[#d2af78]' : ''
                          }`}
                        />
                        Pin
                      </button>

                      <button
                        onClick={() => toggleTaskComplete(selectedTask.id)}
                        className={`h-8 px-3 rounded text-xs font-bold flex items-center gap-1.5 transition-colors ${
                          selectedStatus === 'completed'
                            ? 'bg-[#1a2029] border border-[#2d3542] text-[#e6e2d6] hover:bg-[#252d3a]'
                            : 'bg-emerald-500 text-[#0b0d10] hover:bg-emerald-400'
                        }`}
                      >
                        {selectedStatus === 'completed' ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" /> Undo Complete
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Mark Complete
                          </>
                        )}
                      </button>

                      {selectedStatus !== 'completed' && upstreamCount > 0 && (
                        <button
                          onClick={() => completeTaskWithPrereqs(selectedTask.id)}
                          className="h-8 px-2.5 rounded bg-[#d2af78]/15 hover:bg-[#d2af78]/25 border border-[#d2af78]/40 text-[#d2af78] text-xs font-semibold flex items-center gap-1.5"
                          title="Marks this quest and every incomplete prerequisite quest as completed"
                        >
                          <GitBranch className="w-3.5 h-3.5" /> Complete + {upstreamCount} Prereqs
                        </button>
                      )}

                      {selectedTask.wikiLink && (
                        <button
                          onClick={() => getBridge().openExternal(selectedTask.wikiLink!)}
                          className="h-8 px-2.5 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs text-[#9aa2b1] hover:text-[#e6e2d6] flex items-center gap-1"
                        >
                          Wiki <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Objectives Breakdown */}
                <div className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#1d232c] text-xs font-bold uppercase tracking-wider text-[#e6e2d6]">
                    Objectives ({selectedTask.objectives.length})
                  </div>
                  <div className="divide-y divide-[#1d232c]/70">
                    {selectedTask.objectives.map((obj) => {
                      const done =
                        selectedStatus === 'completed' || profile.completedObjectiveIds.includes(obj.id);
                      const firstZone = obj.zones[0];
                      const mapForZone = firstZone ? mapsById.get(firstZone.mapId) : mapsById.get(obj.mapIds[0] ?? '');
                      const mapKey = mapForZone ? getCanonicalMapKey(mapForZone.normalizedName) : null;
                      const canJumpToMap = Boolean(mapKey && getInteractiveMapConfig(mapKey));
                      const singleItem = obj.itemIds.length === 1 ? bundle.items[obj.itemIds[0]] : obj.itemId ? bundle.items[obj.itemId] : null;
                      const markerItem = obj.markerItemId ? bundle.items[obj.markerItemId] : null;

                      return (
                        <div key={obj.id} className="px-4 py-3 flex items-start gap-3">
                          <input
                            type="checkbox"
                            checked={done}
                            disabled={selectedStatus === 'completed'}
                            onChange={() => toggleObjectiveComplete(obj.id)}
                            className="mt-1 w-4 h-4 accent-[#d2af78] cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                          />
                          <div className="flex-1 min-w-0">
                            <div className={`text-xs leading-relaxed ${done ? 'line-through text-[#656e7d]' : 'text-[#e6e2d6]'}`}>
                              {obj.description}
                              {obj.optional && (
                                <span className="ml-2 px-1 rounded bg-[#1a2029] text-[#9aa2b1] text-[9px] uppercase">
                                  Optional
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                              {obj.foundInRaid && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                                  Found in Raid
                                </span>
                              )}
                              {singleItem && (
                                <button
                                  onClick={() => navigateToEconomy({ itemId: singleItem.id, tab: 'compare' })}
                                  className="inline-flex items-center gap-1.5 pl-0.5 pr-2 py-0.5 rounded bg-[#0b0d10] border border-[#2d3542] hover:border-[#d2af78] text-[10px] text-[#e6e2d6]"
                                >
                                  <ItemTile item={singleItem} size="xs" />
                                  {singleItem.shortName}
                                  {obj.count && obj.count > 1 ? ` ×${obj.count}` : ''}
                                </button>
                              )}
                              {markerItem && (
                                <button
                                  onClick={() => navigateToEconomy({ itemId: markerItem.id, tab: 'compare' })}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-300"
                                >
                                  Bring: {markerItem.shortName}
                                </button>
                              )}
                              {obj.itemIds.length > 1 && (
                                <span className="text-[10px] text-violet-300">
                                  Flexible: any {obj.count ?? 1} of {obj.itemIds.length} accepted items
                                </span>
                              )}
                            </div>
                          </div>
                          {canJumpToMap && mapKey && (
                            <button
                              onClick={() =>
                                navigateToMap({
                                  mapKey,
                                  position: firstZone?.position,
                                  objectiveId: obj.id,
                                  taskId: selectedTask.id,
                                })
                              }
                              className="h-7 px-2.5 rounded bg-[#d2af78]/15 hover:bg-[#d2af78]/25 border border-[#d2af78]/40 text-[10px] font-bold text-[#d2af78] flex items-center gap-1 shrink-0"
                            >
                              <MapPin className="w-3 h-3" />
                              View on Map
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Required Keys & Rewards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Keys */}
                  <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" /> Required Keys
                    </h3>
                    {selectedTask.neededKeys.length === 0 ? (
                      <div className="text-xs text-[#656e7d]">No keys required for this task.</div>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedTask.neededKeys.flatMap((nk) =>
                          nk.keyIds.map((kid) => {
                            const item = bundle.items[kid];
                            if (!item) return null;
                            const owned = profile.ownedKeyIds.includes(kid);
                            const econ = evaluateItemEconomy(item, bundle.fleaMarket, feeOptions);
                            return (
                              <div
                                key={`${nk.mapId}-${kid}`}
                                className="flex items-center gap-2.5 px-2.5 py-2 rounded bg-[#0b0d10] border border-[#1d232c]"
                              >
                                <input
                                  type="checkbox"
                                  checked={owned}
                                  onChange={() => toggleOwnedKey(kid)}
                                  className="accent-emerald-500 cursor-pointer"
                                />
                                <ItemTile item={item} size="sm" />
                                <div className="flex-1 min-w-0">
                                  <div className={`text-xs font-medium truncate ${owned ? 'text-emerald-300' : 'text-[#e6e2d6]'}`}>
                                    {item.shortName}
                                  </div>
                                  <div className="text-[10px] text-[#656e7d]">
                                    {mapsById.get(nk.mapId)?.name ?? ''}
                                  </div>
                                </div>
                                <span className="text-[10px] font-mono-num text-[#d2af78]">
                                  {econ.fleaPrice > 0 ? formatRubles(econ.fleaPrice) : 'No Flea'}
                                </span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>

                  {/* Rewards */}
                  <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                      Completion Rewards
                    </h3>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-[#0b0d10] border border-[#2d3542] font-mono-num text-[#d2af78]">
                        +{selectedTask.experience.toLocaleString()} XP
                      </span>
                      {selectedTask.finishRewards.traderStanding.map((st, idx) => (
                        <span
                          key={idx}
                          className={`px-2 py-0.5 rounded bg-[#0b0d10] border border-[#2d3542] font-mono-num ${
                            st.standing >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {bundle.traders[st.traderId]?.name ?? 'Trader'}{' '}
                          {st.standing >= 0 ? `+${st.standing}` : st.standing}
                        </span>
                      ))}
                    </div>
                    {selectedTask.finishRewards.items.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {selectedTask.finishRewards.items.map((ri, idx) => {
                          const it = bundle.items[ri.itemId];
                          return (
                            <div
                              key={idx}
                              className="flex items-center gap-1.5 pl-0.5 pr-2 py-0.5 rounded bg-[#0b0d10] border border-[#1d232c] text-[10px]"
                            >
                              <ItemTile item={it} size="xs" />
                              <span className="text-[#e6e2d6]">{it?.shortName ?? ri.itemId}</span>
                              <span className="font-mono-num text-[#d2af78]">×{ri.count.toLocaleString()}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {selectedTask.finishRewards.offerUnlock.length > 0 && (
                      <div className="text-[10px] text-sky-300 pt-1">
                        Unlocks {selectedTask.finishRewards.offerUnlock.length} trader offer(s)
                      </div>
                    )}
                    {selectedTask.finishRewards.craftUnlock.length > 0 && (
                      <div className="text-[10px] text-amber-300">
                        Unlocks {selectedTask.finishRewards.craftUnlock.length} hideout craft(s)
                      </div>
                    )}
                  </div>
                </div>

                {/* Visual Unlock Chain Tree */}
                <QuestChainTree
                  task={selectedTask}
                  tasksById={tasksById}
                  onSelectTask={(id) => setSelectedTaskId(id)}
                />
              </>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#656e7d]">
                Select a quest from the list to inspect objectives, keys, and unlock chain.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
