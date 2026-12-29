import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  ExternalLink,
  GitBranch,
  Info,
  KeyRound,
  ListChecks,
  MapPin,
  Radio,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { getBridge } from '../../services/bridge';
import { ItemTile } from '../../components/ItemTile';
import { PopoverMenu } from '../../components/PopoverMenu';
import { useApp } from '../../state/AppContext';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';
import { getCanonicalMapKey, getInteractiveMapConfig } from '../../utils/mapProjection';
import { getUpstreamPrerequisites } from '../../utils/questEngine';
import { OperationalTasksView } from './OperationalTasksView';
import { QuestChainTree } from './QuestChainTree';
import { QuestItemsChecklist } from './QuestItemsChecklist';
import { QuestSyncModal, type QuestSyncTab } from './QuestSyncModal';
import { StoryChaptersView } from './StoryChaptersView';

type StatusFilter = 'active_ingame' | 'available' | 'pinned' | 'level_locked' | 'locked' | 'completed' | 'ALL';

export function QuestsView() {
  const {
    bundle,
    profile,
    taskStatuses,
    feeOptions,
    lastLogSyncInfo,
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

  const [subView, setSubView] = useState<'tracker' | 'story' | 'operational' | 'checklist'>('tracker');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() =>
    profile.activeTaskIds.length > 0 ? 'active_ingame' : 'available'
  );
  const [syncingLogs, setSyncingLogs] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncModalTab, setSyncModalTab] = useState<QuestSyncTab>('screenshot');
  const [dismissedCoverageHint, setDismissedCoverageHint] = useState(false);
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
        if (statusFilter === 'active_ingame' && (st === 'completed' || !profile.activeTaskIds.includes(t.id))) return false;
        if (statusFilter === 'pinned' && (st === 'completed' || !profile.pinnedTaskIds.includes(t.id))) return false;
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
    if (selectedTaskId && tasksById.has(selectedTaskId) && taskStatuses[selectedTaskId] !== 'wrong_faction') {
      return tasksById.get(selectedTaskId)!;
    }
    return filteredTasks[0] ?? null;
  }, [selectedTaskId, tasksById, taskStatuses, filteredTasks]);

  const filterCounts = useMemo(() => {
    const counts = {
      active_ingame: 0,
      available: 0,
      pinned: 0,
      level_locked: 0,
      locked: 0,
      completed: 0,
      ALL: 0,
    };
    if (!bundle) return counts;
    const activeSet = new Set(profile.activeTaskIds);
    const pinnedSet = new Set(profile.pinnedTaskIds);
    for (const t of bundle.tasks) {
      const st = taskStatuses[t.id];
      if (st === 'wrong_faction') continue;
      counts.ALL += 1;
      if (activeSet.has(t.id) && st !== 'completed') counts.active_ingame += 1;
      if (pinnedSet.has(t.id) && st !== 'completed') counts.pinned += 1;
      if (st === 'available') counts.available += 1;
      else if (st === 'level_locked') counts.level_locked += 1;
      else if (st === 'locked') counts.locked += 1;
      else if (st === 'completed') counts.completed += 1;
    }
    return counts;
  }, [bundle, taskStatuses, profile.activeTaskIds, profile.pinnedTaskIds]);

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
      <div className="shrink-0 px-6 py-4 border-b border-[#1c2432] bg-[#0d1119] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          <h1 className="text-lg font-bold text-[#f2ede0] tracking-tight">Quests</h1>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090c12] border border-[#1e2636]">
            <button
              onClick={() => setSubView('tracker')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                subView === 'tracker' ? 'bg-[#e5a95c] text-[#090b10]' : 'text-[#8e98aa] hover:text-[#ebe7dc]'
              }`}
            >
              <ScrollText className="w-3.5 h-3.5" /> Side Quests
            </button>
            <button
              onClick={() => setSubView('story')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                subView === 'story' ? 'bg-[#e5a95c] text-[#090b10]' : 'text-[#8e98aa] hover:text-[#ebe7dc]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Story
              {Object.values(profile.storyChapters ?? {}).filter((s) => s.status !== 'not_started')
                .length > 0 && (
                <span className="px-1.5 rounded-full bg-black/25 text-[10px] font-mono-num">
                  {
                    Object.values(profile.storyChapters ?? {}).filter(
                      (s) => s.status !== 'not_started'
                    ).length
                  }
                </span>
              )}
            </button>
            <button
              onClick={() => setSubView('operational')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                subView === 'operational'
                  ? 'bg-[#e5a95c] text-[#090b10]'
                  : 'text-[#8e98aa] hover:text-[#ebe7dc]'
              }`}
            >
              <Clock className="w-3.5 h-3.5" /> Daily / Weekly
              {(profile.operationalTasks ?? []).filter((t) => t.status === 'active').length > 0 && (
                <span className="px-1.5 rounded-full bg-black/25 text-[10px] font-mono-num">
                  {(profile.operationalTasks ?? []).filter((t) => t.status === 'active').length}
                </span>
              )}
            </button>
            <button
              onClick={() => setSubView('checklist')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                subView === 'checklist' ? 'bg-[#e5a95c] text-[#090b10]' : 'text-[#8e98aa] hover:text-[#ebe7dc]'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" /> Items & Keys
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setSyncModalTab('screenshot');
              setSyncModalOpen(true);
            }}
            className="h-9 px-3.5 rounded-lg bg-[#e5a95c] hover:bg-[#f0be7a] text-[#090b10] text-xs font-bold flex items-center gap-2 transition-colors"
            title="Scan your EFT Tasks screen, bulk mark past completed quests, or import logs / JSON"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Sync &amp; Scan</span>
          </button>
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
            className="h-9 w-9 rounded-lg bg-[#151b26] hover:bg-[#1d2536] border border-[#263144] text-emerald-300 flex items-center justify-center transition-colors disabled:opacity-50"
            title="Sync EFT notification logs"
          >
            <RefreshCw className={`w-4 h-4 ${syncingLogs ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact Log Coverage Banner */}
      {!dismissedCoverageHint && lastLogSyncInfo?.earliestSessionDate && (
        <div className="shrink-0 px-6 py-2 border-b border-[#1c2432] bg-[#10151f] flex flex-wrap items-center justify-between gap-2 text-xs text-[#8e98aa]">
          <div className="flex items-center gap-2 min-w-0">
            <Info className="w-3.5 h-3.5 text-[#e5a95c] shrink-0" />
            <span>
              Logs cover sessions since{' '}
              <span className="font-mono-num text-[#ebe7dc] font-semibold">
                {lastLogSyncInfo.earliestSessionDate}
              </span>{' '}
              ({lastLogSyncInfo.sessionsScanned} session
              {lastLogSyncInfo.sessionsScanned === 1 ? '' : 's'}). Missing earlier quests?
            </span>
            <button
              onClick={() => {
                setSyncModalTab('screenshot');
                setSyncModalOpen(true);
              }}
              className="text-[#e5a95c] hover:underline font-semibold shrink-0"
            >
              Scan Tasks
            </button>
            <span className="text-[#293345]">·</span>
            <button
              onClick={() => {
                setSyncModalTab('catchup');
                setSyncModalOpen(true);
              }}
              className="text-[#e5a95c] hover:underline font-semibold shrink-0"
            >
              Quick Catch-Up
            </button>
          </div>
          <button
            onClick={() => setDismissedCoverageHint(true)}
            className="text-[#667085] hover:text-[#ebe7dc] p-1 rounded"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subView === 'story' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <StoryChaptersView
            onOpenScanner={() => {
              setSyncModalTab('screenshot');
              setSyncModalOpen(true);
            }}
          />
        </div>
      ) : subView === 'operational' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <OperationalTasksView
            onOpenScanner={() => {
              setSyncModalTab('screenshot');
              setSyncModalOpen(true);
            }}
          />
        </div>
      ) : subView === 'checklist' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <QuestItemsChecklist
            onSelectTask={(taskId) => {
              setSelectedTaskId(taskId);
              setSubView('tracker');
              setStatusFilter('ALL');
            }}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Filterable Task List */}
          <div className="lg:col-span-5 xl:col-span-4 min-h-0 border-r border-[#1c2432] flex flex-col overflow-hidden bg-[#0c1017]">
            <div className="shrink-0 p-4 border-b border-[#1c2432] space-y-3">
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 h-9 px-3 rounded-lg bg-[#121722] border border-[#242e40] focus-within:border-[#e5a95c]/50 transition-colors">
                  <Search className="w-3.5 h-3.5 text-[#e5a95c] shrink-0" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search quests or objectives..."
                    className="w-full bg-transparent text-xs text-[#ebe7dc] placeholder-[#667085] outline-none"
                  />
                  {query && (
                    <button onClick={() => setQuery('')} className="text-[#667085] hover:text-[#ebe7dc]">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {(() => {
                  const secondaryActiveCount =
                    (traderFilter !== 'ALL' ? 1 : 0) +
                    (mapFilter !== 'ALL' ? 1 : 0) +
                    (kappaOnly ? 1 : 0) +
                    (lkOnly ? 1 : 0) +
                    (['pinned', 'level_locked', 'locked'].includes(statusFilter) ? 1 : 0);
                  return (
                    <PopoverMenu
                      align="right"
                      widthClass="w-72"
                      trigger={({ open, toggle }) => (
                        <button
                          onClick={toggle}
                          className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors ${
                            open || secondaryActiveCount > 0
                              ? 'bg-[#e5a95c]/14 border-[#e5a95c]/45 text-[#f0be7a]'
                              : 'bg-[#121722] hover:bg-[#192030] border-[#242e40] text-[#cbd5e1]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Filters</span>
                          {secondaryActiveCount > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full bg-[#e5a95c] text-[#090b10] text-[10px] font-bold font-mono-num">
                              {secondaryActiveCount}
                            </span>
                          )}
                          <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
                        </button>
                      )}
                    >
                      {({ close }) => (
                        <div className="p-4 space-y-3.5">
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-[#98a2b3]">More Statuses</div>
                            <div className="flex flex-wrap gap-1.5">
                              {(
                                [
                                  ['pinned', `★ Pinned (${filterCounts.pinned})`],
                                  ['level_locked', `Level Lock (${filterCounts.level_locked})`],
                                  ['locked', `Locked (${filterCounts.locked})`],
                                ] as Array<[StatusFilter, string]>
                              ).map(([id, label]) => (
                                <button
                                  key={id}
                                  onClick={() => setStatusFilter(id)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                                    statusFilter === id
                                      ? 'bg-[#e5a95c]/18 border-[#e5a95c]/55 text-[#f0be7a]'
                                      : 'bg-[#0b0e14] border-[#242e40] text-[#98a2b3] hover:text-[#ebe7dc]'
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label className="text-[11px] text-[#8e98aa]">Trader</label>
                              <select
                                value={traderFilter}
                                onChange={(e) => setTraderFilter(e.target.value)}
                                className="w-full h-8 px-2 rounded-lg bg-[#0b0e14] border border-[#242e40] text-xs text-[#ebe7dc]"
                              >
                                <option value="ALL">All Traders</option>
                                {questTraders.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] text-[#8e98aa]">Map</label>
                              <select
                                value={mapFilter}
                                onChange={(e) => setMapFilter(e.target.value)}
                                className="w-full h-8 px-2 rounded-lg bg-[#0b0e14] border border-[#242e40] text-xs text-[#ebe7dc]"
                              >
                                <option value="ALL">All Maps</option>
                                {questMaps.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="flex gap-2">
                            <button
                              onClick={() => setKappaOnly((k) => !k)}
                              className={`flex-1 h-8 rounded-lg text-xs font-semibold border transition-colors ${
                                kappaOnly
                                  ? 'bg-[#e5a95c]/18 border-[#e5a95c]/55 text-[#f0be7a]'
                                  : 'bg-[#0b0e14] border-[#242e40] text-[#8e98aa] hover:text-[#ebe7dc]'
                              }`}
                            >
                              Kappa Only
                            </button>
                            <button
                              onClick={() => setLkOnly((l) => !l)}
                              className={`flex-1 h-8 rounded-lg text-xs font-semibold border transition-colors ${
                                lkOnly
                                  ? 'bg-violet-500/20 border-violet-500/55 text-violet-300'
                                  : 'bg-[#0b0e14] border-[#242e40] text-[#8e98aa] hover:text-[#ebe7dc]'
                              }`}
                            >
                              Lightkeeper
                            </button>
                          </div>

                          {secondaryActiveCount > 0 && (
                            <div className="pt-2 border-t border-[#1e2636] flex justify-end">
                              <button
                                onClick={() => {
                                  setTraderFilter('ALL');
                                  setMapFilter('ALL');
                                  setKappaOnly(false);
                                  setLkOnly(false);
                                  if (['pinned', 'level_locked', 'locked'].includes(statusFilter)) {
                                    setStatusFilter('available');
                                  }
                                  close();
                                }}
                                className="text-xs text-[#e5a95c] hover:underline font-medium"
                              >
                                Reset Filters
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </PopoverMenu>
                  );
                })()}
              </div>

              {/* Clean 4-item Primary Status Strip */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#090c12] border border-[#1e2636]">
                {(
                  [
                    ['active_ingame', `Active (${filterCounts.active_ingame})`],
                    ['available', `Unlocked (${filterCounts.available})`],
                    ['completed', `Done (${filterCounts.completed})`],
                    ['ALL', `All (${filterCounts.ALL})`],
                  ] as Array<[StatusFilter, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setStatusFilter(id)}
                    className={`py-1.5 px-1 rounded-md text-[11px] font-semibold truncate transition-colors ${
                      statusFilter === id
                        ? id === 'active_ingame'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-[#1e2738] text-[#f0be7a]'
                        : 'text-[#8a94a6] hover:text-[#ebe7dc]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Active Secondary Filter Chips */}
              {(traderFilter !== 'ALL' ||
                mapFilter !== 'ALL' ||
                kappaOnly ||
                lkOnly ||
                ['pinned', 'level_locked', 'locked'].includes(statusFilter)) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {['pinned', 'level_locked', 'locked'].includes(statusFilter) && (
                    <button
                      onClick={() => setStatusFilter('available')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#e5a95c]/15 border border-[#e5a95c]/40 text-[#f0be7a] text-[10.5px] font-medium"
                    >
                      <span>
                        {statusFilter === 'pinned'
                          ? '★ Pinned'
                          : statusFilter === 'level_locked'
                            ? 'Level Lock'
                            : 'Locked'}
                      </span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {traderFilter !== 'ALL' && (
                    <button
                      onClick={() => setTraderFilter('ALL')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1a2232] border border-[#2b374d] text-[#ebe7dc] text-[10.5px] font-medium"
                    >
                      <span>{bundle.traders[traderFilter]?.name ?? 'Trader'}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {mapFilter !== 'ALL' && (
                    <button
                      onClick={() => setMapFilter('ALL')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1a2232] border border-[#2b374d] text-[#ebe7dc] text-[10.5px] font-medium"
                    >
                      <span>{mapsById.get(mapFilter)?.name ?? 'Map'}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {kappaOnly && (
                    <button
                      onClick={() => setKappaOnly(false)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#e5a95c]/15 border border-[#e5a95c]/40 text-[#f0be7a] text-[10.5px] font-medium"
                    >
                      <span>Kappa</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {lkOnly && (
                    <button
                      onClick={() => setLkOnly(false)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/18 border border-violet-500/45 text-violet-300 text-[10.5px] font-medium"
                    >
                      <span>Lightkeeper</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#18202d]">
              {filteredTasks.map((t) => {
                const st = taskStatuses[t.id];
                const trader = bundle.traders[t.traderId];
                const isSelected = selectedTask?.id === t.id;
                const isPinned = profile.pinnedTaskIds.includes(t.id);
                return (
                  <div
                    key={t.id}
                    onClick={() => setSelectedTaskId(t.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedTaskId(t.id);
                      }
                    }}
                    className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#e5a95c]/12' : 'hover:bg-[#131926]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleTaskComplete(t.id);
                      }}
                      title={st === 'completed' ? 'Undo completed' : 'Quick mark completed'}
                      className={`shrink-0 p-0.5 rounded-full transition-colors ${
                        st === 'completed'
                          ? 'text-emerald-400 hover:text-emerald-300'
                          : 'text-[#475569] hover:text-emerald-400'
                      }`}
                    >
                      {st === 'completed' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Circle className="w-4 h-4" />
                      )}
                    </button>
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
                        {profile.activeTaskIds.includes(t.id) && st !== 'completed' && (
                          <span className="px-1 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300">
                            IN-GAME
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
                            ? 'Unlocked'
                            : st === 'level_locked'
                              ? `Lvl ${t.minPlayerLevel}`
                              : 'Locked'}
                      </span>
                    </div>
                  </div>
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
          <div className="lg:col-span-7 xl:col-span-8 min-h-0 overflow-y-auto p-6 space-y-5 bg-[#090c12]">
            {selectedTask ? (
              <>
                {/* Top Card */}
                <div className="rounded-xl bg-[#111622] border border-[#1e2636] p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                      {bundle.traders[selectedTask.traderId]?.imageLink && (
                        <img
                          src={bundle.traders[selectedTask.traderId].imageLink}
                          alt=""
                          className="w-12 h-12 rounded-full object-cover border border-[#2a3447]"
                        />
                      )}
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-lg font-bold text-[#f2ede0]">{selectedTask.name}</h2>
                          {selectedTask.kappaRequired && (
                            <span className="px-2 py-0.5 rounded-md bg-[#e5a95c]/16 text-[#f0be7a] text-[10px] font-semibold">
                              Kappa
                            </span>
                          )}
                          {selectedTask.lightkeeperRequired && (
                            <span className="px-2 py-0.5 rounded-md bg-violet-500/18 text-violet-300 text-[10px] font-semibold">
                              Lightkeeper
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#98a2b3] mt-1">
                          {bundle.traders[selectedTask.traderId]?.name ?? 'Trader'} · Min Level{' '}
                          {selectedTask.minPlayerLevel} ·{' '}
                          <span className="font-mono-num text-[#e5a95c]">
                            +{selectedTask.experience.toLocaleString()} XP
                          </span>
                          {selectedTask.mapId && mapsById.get(selectedTask.mapId) && (
                            <> · {mapsById.get(selectedTask.mapId)!.name}</>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => toggleTaskComplete(selectedTask.id)}
                        className={`h-9 px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                          selectedStatus === 'completed'
                            ? 'bg-[#1a2232] border border-[#2a3447] text-[#ebe7dc] hover:bg-[#232d42]'
                            : 'bg-emerald-500 text-[#090b10] hover:bg-emerald-400'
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

                      {selectedStatus !== 'completed' && (
                        <button
                          onClick={() => toggleActiveTask(selectedTask.id)}
                          className={`h-9 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            profile.activeTaskIds.includes(selectedTask.id)
                              ? 'bg-emerald-500/16 border-emerald-500/50 text-emerald-300'
                              : 'bg-[#151b26] border-[#263144] text-[#98a2b3] hover:text-[#ebe7dc]'
                          }`}
                          title="Mark as accepted/active in-game so it appears on Live Raid & Maps"
                        >
                          <Radio className="w-3.5 h-3.5" />
                          {profile.activeTaskIds.includes(selectedTask.id) ? 'Active In-Game' : 'Accept'}
                        </button>
                      )}

                      {selectedStatus !== 'completed' && upstreamCount > 0 && (
                        <button
                          onClick={() => completeTaskWithPrereqs(selectedTask.id)}
                          className="h-9 px-3 rounded-lg bg-[#e5a95c]/14 hover:bg-[#e5a95c]/22 border border-[#e5a95c]/40 text-[#f0be7a] text-xs font-semibold flex items-center gap-1.5"
                          title="Marks this quest and every incomplete prerequisite quest as completed"
                        >
                          <GitBranch className="w-3.5 h-3.5" /> + {upstreamCount} Prereqs
                        </button>
                      )}

                      <button
                        onClick={() => togglePinTask(selectedTask.id)}
                        title={profile.pinnedTaskIds.includes(selectedTask.id) ? 'Unpin quest' : 'Pin quest'}
                        className={`h-9 w-9 rounded-lg border flex items-center justify-center transition-colors ${
                          profile.pinnedTaskIds.includes(selectedTask.id)
                            ? 'bg-[#e5a95c]/18 border-[#e5a95c]/60 text-[#e5a95c]'
                            : 'bg-[#151b26] border-[#263144] text-[#98a2b3] hover:text-[#ebe7dc]'
                        }`}
                      >
                        <Star
                          className={`w-4 h-4 ${
                            profile.pinnedTaskIds.includes(selectedTask.id) ? 'fill-[#e5a95c]' : ''
                          }`}
                        />
                      </button>

                      {selectedTask.wikiLink && (
                        <button
                          onClick={() => getBridge().openExternal(selectedTask.wikiLink!)}
                          title="Open on Tarkov Wiki"
                          className="h-9 w-9 rounded-lg bg-[#151b26] hover:bg-[#1e2636] border border-[#263144] text-[#98a2b3] hover:text-[#ebe7dc] flex items-center justify-center"
                        >
                          <ExternalLink className="w-4 h-4" />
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

      <QuestSyncModal
        open={syncModalOpen}
        initialTab={syncModalTab}
        onClose={() => setSyncModalOpen(false)}
      />
    </div>
  );
}
