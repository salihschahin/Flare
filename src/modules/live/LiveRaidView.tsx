import { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Flag,
  FolderOpen,
  KeyRound,
  MapPin,
  Play,
  Radio,
  RefreshCw,
  Route,
  SlidersHorizontal,
  Square,
  Target,
} from 'lucide-react';
import { PopoverMenu } from '../../components/PopoverMenu';
import { useApp } from '../../state/AppContext';
import type { MapExtract, Vec3 } from '../../types/tarkov';
import { formatRubles, evaluateItemEconomy } from '../../utils/economyEngine';
import {
  getCanonicalMapEntity,
  getInteractiveMapConfig,
  getInteractiveMapConfigs,
  getVariantMapIds,
} from '../../utils/mapProjection';
import { buildDeduplicatedQuestSpots } from '../../utils/questMapMarkers';
import { computeOptimalRaidRoute } from '../../utils/raidRouteSolver';
import { LiveRouteMap } from './LiveRouteMap';

const MAP_DISPLAY_ORDER = [
  'customs',
  'woods',
  'ground-zero',
  'shoreline',
  'interchange',
  'reserve',
  'lighthouse',
  'streets-of-tarkov',
  'factory',
  'the-lab',
  'the-labyrinth',
  'terminal',
  'icebreaker',
];

const RUN_THROUGH_SECONDS = 7 * 60;

function formatTimer(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LiveRaidView() {
  const {
    bundle,
    gameMode,
    profile,
    taskStatuses,
    feeOptions,
    liveGameState,
    logWatcherStatus,
    recentLogTaskEvents,
    activePin,
    syncTasksFromEftLogs,
    simulateLiveRaid,
    toggleObjectiveComplete,
    loadLatestScreenshots,
    setActiveView,
    showToast,
  } = useApp();

  const [selectedMapKey, setSelectedMapKey] = useState<string>(liveGameState.mapKey ?? 'customs');
  const [mapStyle, setMapStyle] = useState<'tile' | 'svg'>('svg');
  const [activeFloor, setActiveFloor] = useState<string>('BASE');
  const [onlyAccepted, setOnlyAccepted] = useState<boolean>(true);
  const [showSpawns, setShowSpawns] = useState<boolean>(true);
  const [showBosses, setShowBosses] = useState<boolean>(true);
  const [manualStartPos, setManualStartPos] = useState<Vec3 | null>(null);
  const [manualStartLabel, setManualStartLabel] = useState<string | null>(null);
  const [preferredExtractId, setPreferredExtractId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ pos: Vec3; nonce: number } | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [simMapChoice, setSimMapChoice] = useState<string>('customs');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Tick every second while in raid
  useEffect(() => {
    if (liveGameState.phase !== 'in_raid' || !liveGameState.raidStartedAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [liveGameState.phase, liveGameState.raidStartedAt]);

  // Auto-switch map when live EFT detects a new map or raid ID (preserve user choices across phase transitions)
  useEffect(() => {
    if (liveGameState.mapKey && getInteractiveMapConfig(liveGameState.mapKey)) {
      setSelectedMapKey(liveGameState.mapKey);
      setActiveFloor('BASE');
      setPreferredExtractId(null);
      setManualStartPos(null);
      setManualStartLabel(null);
    }
  }, [liveGameState.mapKey, liveGameState.raidId]);

  const allConfigs = useMemo(() => {
    return [...getInteractiveMapConfigs()].sort((a, b) => {
      const ia = MAP_DISPLAY_ORDER.indexOf(a.key);
      const ib = MAP_DISPLAY_ORDER.indexOf(b.key);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, []);

  const mapConfig = useMemo(
    () => getInteractiveMapConfig(selectedMapKey) ?? allConfigs[0],
    [selectedMapKey, allConfigs]
  );

  const mapEntity = useMemo(
    () => (bundle && mapConfig ? getCanonicalMapEntity(mapConfig.key, bundle.maps) : undefined),
    [bundle, mapConfig]
  );

  const variantMapIds = useMemo(
    () => (bundle && mapConfig ? getVariantMapIds(mapConfig.key, bundle.maps) : new Set<string>()),
    [bundle, mapConfig]
  );

  // Choose base map style if selected style isn't available
  useEffect(() => {
    if (!mapConfig) return;
    setActiveFloor('BASE');
    if (mapStyle === 'tile' && !mapConfig.tilePath && mapConfig.svgPath) setMapStyle('svg');
    if (mapStyle === 'svg' && !mapConfig.svgPath && mapConfig.tilePath) setMapStyle('tile');
  }, [mapConfig?.key]);

  // Check if live PrintScreen pin lies inside the current map bounds
  const livePinOnCurrentMap = useMemo(() => {
    if (!activePin || !mapConfig) return null;
    const minX = Math.min(mapConfig.bounds[0][0], mapConfig.bounds[1][0]);
    const maxX = Math.max(mapConfig.bounds[0][0], mapConfig.bounds[1][0]);
    const minZ = Math.min(mapConfig.bounds[0][1], mapConfig.bounds[1][1]);
    const maxZ = Math.max(mapConfig.bounds[0][1], mapConfig.bounds[1][1]);
    const inside =
      activePin.position.x >= minX - 10 &&
      activePin.position.x <= maxX + 10 &&
      activePin.position.z >= minZ - 10 &&
      activePin.position.z <= maxZ + 10;
    return inside ? activePin : null;
  }, [activePin, mapConfig]);

  const effectiveStartPos = livePinOnCurrentMap?.position ?? manualStartPos;
  const effectiveStartLabel = livePinOnCurrentMap
    ? `Live Pin (${livePinOnCurrentMap.position.x.toFixed(0)}, ${livePinOnCurrentMap.position.z.toFixed(0)})`
    : manualStartLabel;

  const questSpots = useMemo(() => {
    if (!bundle || !mapEntity) return [];
    return buildDeduplicatedQuestSpots({
      tasks: bundle.tasks,
      taskStatuses,
      completedObjectiveIds: profile.completedObjectiveIds,
      pinnedTaskIds: profile.pinnedTaskIds,
      canonicalMapId: mapEntity.id,
      variantMapIds,
      showActive: true,
      showAll: false,
      activeTaskIds: profile.activeTaskIds,
      onlyAcceptedActive: onlyAccepted,
    });
  }, [bundle, mapEntity, taskStatuses, profile.completedObjectiveIds, profile.pinnedTaskIds, profile.activeTaskIds, variantMapIds, onlyAccepted]);

  const route = useMemo(() => {
    if (!mapEntity) return null;
    return computeOptimalRaidRoute({
      startPosition: effectiveStartPos,
      questSpots,
      candidateExtracts: mapEntity.extracts,
      preferredExtractId,
    });
  }, [mapEntity, effectiveStartPos, questSpots, preferredExtractId]);

  const pmcExtracts = useMemo(() => {
    if (!mapEntity) return [];
    return mapEntity.extracts.filter((e) => e.faction === 'pmc' || e.faction === 'shared');
  }, [mapEntity]);

  const requiredKeys = useMemo(() => {
    if (!bundle || !mapEntity) return [];
    const activeIds = new Set(questSpots.map((s) => s.taskId));
    const seen = new Set<string>();
    const out: Array<{ keyId: string; taskName: string }> = [];
    for (const task of bundle.tasks) {
      if (!activeIds.has(task.id)) continue;
      for (const nk of task.neededKeys) {
        if (!variantMapIds.has(nk.mapId)) continue;
        for (const keyId of nk.keyIds) {
          if (seen.has(keyId)) continue;
          seen.add(keyId);
          out.push({ keyId, taskName: task.name });
        }
      }
    }
    return out;
  }, [bundle, mapEntity, questSpots, variantMapIds]);

  const elapsedSec =
    liveGameState.phase === 'in_raid' && liveGameState.raidStartedAt
      ? Math.max(0, (nowMs - liveGameState.raidStartedAt) / 1000)
      : 0;
  const survivedSafe = elapsedSec >= RUN_THROUGH_SECONDS;
  const survivedPct = Math.min(100, (elapsedSec / RUN_THROUGH_SECONDS) * 100);

  const phaseMeta = useMemo(() => {
    switch (liveGameState.phase) {
      case 'in_raid':
        return { label: liveGameState.isSimulated ? 'IN RAID (SIM)' : 'IN RAID', cls: 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300', dot: 'bg-emerald-400 animate-pulse' };
      case 'starting':
        return { label: 'RAID STARTING', cls: 'bg-amber-500/20 border-amber-500/60 text-amber-300', dot: 'bg-amber-400 animate-pulse' };
      case 'matching':
        return { label: 'MATCHING', cls: 'bg-amber-500/20 border-amber-500/50 text-amber-300', dot: 'bg-amber-400 animate-pulse' };
      case 'loading_map':
        return { label: 'LOADING MAP', cls: 'bg-sky-500/20 border-sky-500/50 text-sky-300', dot: 'bg-sky-400 animate-pulse' };
      case 'post_raid':
        return { label: 'POST RAID', cls: 'bg-violet-500/20 border-violet-500/50 text-violet-300', dot: 'bg-violet-400' };
      case 'menus':
        return { label: 'IN STASH / MENUS', cls: 'bg-sky-500/15 border-sky-500/40 text-sky-300', dot: 'bg-sky-400' };
      default:
        return { label: 'EFT OFFLINE', cls: 'bg-[#1a2029] border-[#2d3542] text-[#9aa2b1]', dot: 'bg-[#656e7d]' };
    }
  }, [liveGameState.phase, liveGameState.isSimulated]);

  if (!bundle || !mapConfig || !mapEntity) return null;

  const handleSelectStart = (pos: Vec3, label?: string) => {
    setManualStartPos(pos);
    setManualStartLabel(label ?? `Custom (${pos.x.toFixed(0)}, ${pos.z.toFixed(0)})`);
    showToast(`Route start set: ${label ?? 'Custom point'}`, 'info');
  };

  const handleSelectExtract = (ex: MapExtract) => {
    setPreferredExtractId(ex.id);
    showToast(`Target exfil set: ${ex.name}`, 'info');
  };

  let stepCounter = 0;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Live Status Telemetry Bar */}
      <div className="shrink-0 px-6 py-3.5 border-b border-[#1c2432] bg-[#0d1119] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className={`px-3 py-1 rounded-lg border text-[11px] font-bold uppercase tracking-wider flex items-center gap-2 ${phaseMeta.cls}`}>
            <span className={`w-2 h-2 rounded-full ${phaseMeta.dot}`} />
            {phaseMeta.label}
          </div>

          <div className="text-sm font-semibold text-[#f2ede0] flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#e5a95c]" />
            <span>{mapEntity.name}</span>
            {liveGameState.raidMode && (
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#161c28] border border-[#242e40] text-[#98a2b3] font-medium">
                {liveGameState.raidMode}
              </span>
            )}
            {liveGameState.sessionMode && liveGameState.sessionMode !== gameMode && (
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/35">
                Log: {liveGameState.sessionMode === 'pve' ? 'PvE' : 'PvP'}
              </span>
            )}
          </div>

          {/* Raid Timer & 7:00 Run-Through Bar */}
          {liveGameState.phase === 'in_raid' && liveGameState.raidStartedAt && (
            <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#090c12] border border-[#242e40]">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              <span className="font-mono-num text-xs font-bold text-[#f2ede0]">
                {formatTimer(elapsedSec)}
              </span>
              <div className="w-24 h-1.5 rounded-full bg-[#18202e] overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${survivedSafe ? 'bg-emerald-400' : 'bg-amber-400'}`}
                  style={{ width: `${survivedPct}%` }}
                />
              </div>
              <span className={`text-[10.5px] font-bold ${survivedSafe ? 'text-emerald-400' : 'text-amber-300'}`}>
                {survivedSafe ? 'SURVIVED' : `RT ${formatTimer(RUN_THROUGH_SECONDS - elapsedSec)}`}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {liveGameState.isSimulated ? (
            <button
              onClick={() => simulateLiveRaid(null)}
              className="h-9 px-3.5 rounded-lg bg-rose-500/18 hover:bg-rose-500/28 border border-rose-500/45 text-rose-300 text-xs font-semibold flex items-center gap-2"
            >
              <Square className="w-3 h-3 fill-current" /> Stop Simulation
            </button>
          ) : (
            <PopoverMenu
              align="right"
              widthClass="w-72"
              trigger={({ open, toggle }) => (
                <button
                  onClick={toggle}
                  className={`h-9 px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-2 transition-colors ${
                    open
                      ? 'bg-[#1a2232] border-[#e5a95c]/50 text-[#f2ede0]'
                      : 'bg-[#151b26] hover:bg-[#1d2536] border-[#263144] text-[#ebe7dc]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#e5a95c]" />
                  <span>Tools</span>
                  {!logWatcherStatus?.exists && (
                    <span className="w-2 h-2 rounded-full bg-amber-400" title="Logs folder not configured" />
                  )}
                  <ChevronDown className={`w-3.5 h-3.5 text-[#667085] transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
              )}
            >
              {({ close }) => (
                <div className="p-4 space-y-4">
                  <button
                    onClick={async () => {
                      setSyncing(true);
                      try {
                        await syncTasksFromEftLogs();
                      } finally {
                        setSyncing(false);
                        close();
                      }
                    }}
                    disabled={syncing}
                    className="w-full h-9 px-3 rounded-lg bg-emerald-500/14 hover:bg-emerald-500/22 border border-emerald-500/35 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    <span>Sync Quests from EFT Logs</span>
                  </button>

                  <div className="pt-3 border-t border-[#1e2636] space-y-2">
                    <div className="text-[11px] font-semibold text-[#98a2b3]">Simulate Raid Route</div>
                    <select
                      value={simMapChoice}
                      onChange={(e) => setSimMapChoice(e.target.value)}
                      className="w-full h-8.5 px-2.5 rounded-lg bg-[#0b0e14] border border-[#242e40] text-xs text-[#ebe7dc]"
                    >
                      {allConfigs.map((cfg) => (
                        <option key={cfg.key} value={cfg.key}>
                          {getCanonicalMapEntity(cfg.key, bundle.maps)?.name ?? cfg.key}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        simulateLiveRaid(simMapChoice);
                        close();
                      }}
                      className="w-full h-8.5 rounded-lg bg-[#e5a95c] hover:bg-[#f0be7a] text-[#090b10] text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Play className="w-3 h-3 fill-current" /> Start Simulation
                    </button>
                  </div>

                  <div className="pt-3 border-t border-[#1e2636]">
                    <button
                      onClick={() => {
                        close();
                        setActiveView('settings');
                      }}
                      className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors ${
                        !logWatcherStatus?.exists
                          ? 'bg-amber-500/15 border border-amber-500/35 text-amber-300'
                          : 'hover:bg-[#1a2232] text-[#98a2b3] hover:text-[#ebe7dc]'
                      }`}
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{!logWatcherStatus?.exists ? 'Configure EFT Logs Folder' : 'Logs Folder Settings'}</span>
                    </button>
                  </div>
                </div>
              )}
            </PopoverMenu>
          )}
        </div>
      </div>

      {/* Main Split View: Live Route Map + Dynamic Route Checklist */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Left/Center Map (8 cols) */}
        <div className="lg:col-span-8 min-h-0 relative overflow-hidden border-r border-[#1d232c]">
          <LiveRouteMap
            mapConfig={mapConfig}
            mapEntity={mapEntity}
            traders={bundle.traders}
            mapStyle={mapStyle}
            activeFloor={activeFloor}
            questSpots={questSpots}
            route={route}
            activePin={livePinOnCurrentMap}
            manualStartPos={manualStartPos}
            preferredExtractId={preferredExtractId}
            showSpawns={showSpawns}
            showBosses={showBosses}
            focusTarget={focusTarget}
            onSelectStartPos={handleSelectStart}
            onSelectExtract={handleSelectExtract}
          />

          {/* Top-left floating map switcher & style */}
          <div className="absolute top-3 left-14 z-10 flex flex-wrap items-center gap-1.5">
            <select
              value={selectedMapKey}
              onChange={(e) => {
                setSelectedMapKey(e.target.value);
                setPreferredExtractId(null);
                setManualStartPos(null);
                setManualStartLabel(null);
              }}
              className="h-8 px-2.5 rounded bg-[#13171d]/95 border border-[#2d3542] text-xs font-semibold text-[#e6e2d6] shadow-lg"
            >
              {allConfigs.map((cfg) => (
                <option key={cfg.key} value={cfg.key}>
                  {getCanonicalMapEntity(cfg.key, bundle.maps)?.name ?? cfg.key}
                </option>
              ))}
            </select>

            {mapConfig.tilePath && mapConfig.svgPath && (
              <div className="flex p-0.5 rounded bg-[#13171d]/95 border border-[#2d3542] shadow-lg">
                <button
                  onClick={() => setMapStyle('tile')}
                  className={`px-2 py-1 rounded text-[11px] font-semibold ${mapStyle === 'tile' ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1]'}`}
                >
                  Satellite
                </button>
                <button
                  onClick={() => setMapStyle('svg')}
                  className={`px-2 py-1 rounded text-[11px] font-semibold ${mapStyle === 'svg' ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1]'}`}
                >
                  Vector
                </button>
              </div>
            )}

            {mapConfig.layers && mapConfig.layers.length > 0 && (
              <div className="flex p-0.5 rounded bg-[#13171d]/95 border border-[#2d3542] shadow-lg">
                <button
                  onClick={() => setActiveFloor('BASE')}
                  className={`px-2 py-1 rounded text-[11px] font-semibold ${activeFloor === 'BASE' ? 'bg-[#252e3d] text-[#d2af78]' : 'text-[#9aa2b1]'}`}
                >
                  Main
                </button>
                {mapConfig.layers
                  .filter((l) => l.name && (l.svgLayer || l.tilePath))
                  .map((l) => (
                    <button
                      key={l.name}
                      onClick={() => setActiveFloor(l.name)}
                      className={`px-2 py-1 rounded text-[11px] font-semibold ${activeFloor === l.name ? 'bg-[#252e3d] text-[#d2af78]' : 'text-[#9aa2b1]'}`}
                    >
                      {l.name}
                    </button>
                  ))}
              </div>
            )}

            <button
              onClick={() => setShowSpawns((v) => !v)}
              className={`h-8 px-2 rounded border text-[11px] font-semibold shadow-lg ${
                showSpawns
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                  : 'bg-[#13171d]/95 border-[#2d3542] text-[#9aa2b1]'
              }`}
            >
              Spawns
            </button>
            <button
              onClick={() => setShowBosses((v) => !v)}
              className={`h-8 px-2 rounded border text-[11px] font-semibold shadow-lg ${
                showBosses
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-300'
                  : 'bg-[#13171d]/95 border-[#2d3542] text-[#9aa2b1]'
              }`}
            >
              Bosses
            </button>
          </div>

          {/* Bottom helper bar */}
          <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-md bg-[#13171d]/95 border border-[#2d3542] shadow-xl text-[11px] text-[#9aa2b1]">
            <Compass className="w-3.5 h-3.5 text-sky-400" />
            <span>Click a blue <strong className="text-sky-300">PMC Spawn</strong> dot or <strong className="text-[#e6e2d6]">Shift+Click</strong> map to set Start.</span>
            <button
              onClick={loadLatestScreenshots}
              className="px-2 py-0.5 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#e6e2d6] font-semibold flex items-center gap-1"
            >
              <Camera className="w-3 h-3 text-[#d2af78]" /> Latest Pin
            </button>
          </div>
        </div>

        {/* Right Panel: Optimal Raid Route Plan (4 cols) */}
        <div className="lg:col-span-4 min-h-0 flex flex-col overflow-hidden bg-[#0e1116]">
          <div className="shrink-0 p-3.5 border-b border-[#1d232c] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Route className="w-4 h-4 text-amber-400" />
                <h2 className="text-xs font-black uppercase tracking-wider text-[#e6e2d6]">
                  Optimal Raid Route
                </h2>
              </div>
              <div className="flex p-0.5 rounded bg-[#0b0d10] border border-[#1d232c]">
                <button
                  onClick={() => setOnlyAccepted(true)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    onlyAccepted ? 'bg-emerald-500/25 text-emerald-300' : 'text-[#656e7d]'
                  }`}
                >
                  Active Only ({profile.activeTaskIds.length})
                </button>
                <button
                  onClick={() => setOnlyAccepted(false)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    !onlyAccepted ? 'bg-[#d2af78]/25 text-[#d2af78]' : 'text-[#656e7d]'
                  }`}
                >
                  Unlocked
                </button>
              </div>
            </div>

            {/* Route KPIs */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded bg-[#13171d] border border-[#1d232c] px-2.5 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-[#656e7d]">Distance</div>
                <div className="font-mono-num text-sm font-black text-amber-300">
                  {route ? `${Math.round(route.totalDistanceMeters)}m` : '—'}
                </div>
              </div>
              <div className="rounded bg-[#13171d] border border-[#1d232c] px-2.5 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-[#656e7d]">Est. Time</div>
                <div className="font-mono-num text-sm font-black text-[#e6e2d6]">
                  {route ? `${route.estimatedMinutes.toFixed(1)}m` : '—'}
                </div>
              </div>
              <div className="rounded bg-[#13171d] border border-[#1d232c] px-2.5 py-2">
                <div className="text-[9.5px] uppercase tracking-wider text-[#656e7d]">Stops</div>
                <div className="font-mono-num text-sm font-black text-emerald-400">
                  {questSpots.length}
                </div>
              </div>
            </div>

            {/* Target Exfil Selector */}
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-wider text-[#656e7d]">
                Target PMC Exfil
              </label>
              <select
                value={preferredExtractId ?? ''}
                onChange={(e) => setPreferredExtractId(e.target.value || null)}
                className="w-full h-8 px-2.5 rounded bg-[#13171d] border border-[#2d3542] text-xs text-[#e6e2d6]"
              >
                <option value="">
                  Auto-Optimal{route?.selectedExtractName ? ` (${route.selectedExtractName})` : ''}
                </option>
                {pmcExtracts.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name}
                    {ex.switchRequired ? ' [Switch]' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Step-by-Step Optimal Checklist */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {onlyAccepted && profile.activeTaskIds.length === 0 && (
              <div className="rounded-md bg-emerald-500/10 border border-emerald-500/35 p-3 space-y-2 text-[11px] text-[#e6e2d6]">
                <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5" /> No accepted quests synced yet
                </div>
                <p className="text-[#9aa2b1]">
                  Click <strong>Sync Quests from Logs</strong> above to import every active quest directly from EFT&apos;s logs, or preview all unlocked quests on {mapEntity.name}.
                </p>
                <button
                  onClick={() => setOnlyAccepted(false)}
                  className="px-2.5 py-1 rounded bg-[#1a2029] border border-[#2d3542] text-[#d2af78] font-semibold"
                >
                  Preview Unlocked Quests
                </button>
              </div>
            )}

            {route && route.waypoints.length > 0 ? (
              route.waypoints.map((wp) => {
                if (wp.kind === 'start') {
                  return (
                    <div
                      key={wp.id}
                      className="rounded-md bg-sky-500/10 border border-sky-500/40 p-2.5 flex items-center gap-2.5"
                    >
                      <div className="w-6 h-6 rounded-full bg-sky-400 text-[#0b0d10] font-mono-num text-[11px] font-black flex items-center justify-center shrink-0">
                        S
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-sky-300 truncate">
                          {effectiveStartLabel ?? wp.label}
                        </div>
                        <div className="text-[10px] text-[#9aa2b1]">
                          Starting position · click any spawn or press your EFT Screenshot key to update
                        </div>
                      </div>
                    </div>
                  );
                }

                if (wp.kind === 'extract') {
                  return (
                    <div
                      key={wp.id}
                      onClick={() => setFocusTarget({ pos: wp.position, nonce: Date.now() })}
                      className="rounded-md bg-emerald-500/12 border border-emerald-500/45 p-2.5 flex items-center gap-2.5 cursor-pointer hover:bg-emerald-500/20"
                    >
                      <div className="w-6 h-6 rounded-full bg-emerald-400 text-[#052e16] font-mono-num text-[10px] font-black flex items-center justify-center shrink-0">
                        <Flag className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-emerald-300 truncate">
                            Exfil: {wp.label}
                          </span>
                          <span className="font-mono-num text-[10px] text-emerald-400 shrink-0">
                            +{Math.round(wp.legDistanceMeters)}m
                          </span>
                        </div>
                        {wp.sublabel && (
                          <div className="text-[10px] text-[#9aa2b1] truncate">{wp.sublabel}</div>
                        )}
                      </div>
                    </div>
                  );
                }

                stepCounter += 1;
                const spot = questSpots.find((s) => `obj-${s.id}` === wp.id);
                return (
                  <div
                    key={wp.id}
                    className="rounded-md bg-[#13171d] border border-[#2d3542] hover:border-amber-400/50 p-2.5 space-y-2 transition-colors"
                  >
                    <div
                      className="flex items-center gap-2.5 cursor-pointer"
                      onClick={() => setFocusTarget({ pos: wp.position, nonce: Date.now() })}
                    >
                      <div className="w-6 h-6 rounded-full bg-amber-400 text-[#0b0d10] font-mono-num text-[11px] font-black flex items-center justify-center shrink-0">
                        {stepCounter}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#e6e2d6] truncate">{wp.label}</span>
                          {wp.legDistanceMeters > 0 && (
                            <span className="font-mono-num text-[10px] text-amber-300 shrink-0">
                              +{Math.round(wp.legDistanceMeters)}m
                            </span>
                          )}
                        </div>
                        {spot && (
                          <div className="text-[10px] text-[#656e7d]">
                            {bundle.traders[spot.traderId]?.name ?? 'Trader'} · Click to focus
                          </div>
                        )}
                      </div>
                    </div>
                    {spot && (
                      <div className="pl-8 space-y-1">
                        {spot.objectives.map((obj) => (
                          <button
                            key={obj.objectiveId}
                            onClick={() => toggleObjectiveComplete(obj.objectiveId)}
                            className="w-full text-left flex items-start gap-2 text-[11px] text-[#cbd5e1] hover:text-emerald-300 group"
                            title="Mark objective complete — route recalculates instantly"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#4d5563] group-hover:text-emerald-400 shrink-0 mt-0.5" />
                            <span className="leading-snug">{obj.description}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="py-10 text-center text-xs text-[#656e7d] space-y-1">
                <Target className="w-6 h-6 mx-auto text-[#3a4456]" />
                <div>No active quest objectives on {mapEntity.name}.</div>
                <div>Select a PMC spawn to draw a direct route to exfil.</div>
              </div>
            )}

            {/* Required Keys for Active Route */}
            {requiredKeys.length > 0 && (
              <div className="pt-3 mt-2 border-t border-[#1d232c] space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5" /> Bring Keys ({requiredKeys.length})
                </div>
                {requiredKeys.map(({ keyId, taskName }) => {
                  const keyItem = bundle.items[keyId];
                  if (!keyItem) return null;
                  const owned = profile.ownedKeyIds.includes(keyId);
                  const econ = evaluateItemEconomy(keyItem, bundle.fleaMarket, feeOptions);
                  return (
                    <div
                      key={keyId}
                      className="px-2.5 py-1.5 rounded bg-[#13171d] border border-[#1d232c] flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className={`font-semibold truncate ${owned ? 'text-emerald-300' : 'text-[#e6e2d6]'}`}>
                          {owned ? '✓ ' : ''}
                          {keyItem.shortName || keyItem.name}
                        </div>
                        <div className="text-[9.5px] text-[#656e7d] truncate">{taskName}</div>
                      </div>
                      <span className="font-mono-num text-[10px] text-[#9aa2b1] shrink-0">
                        {econ.fleaPrice > 0 ? formatRubles(econ.fleaPrice) : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Recent Log Events Feed */}
            {recentLogTaskEvents.length > 0 && (
              <div className="pt-3 mt-2 border-t border-[#1d232c] space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#656e7d]">
                  Recent Log Events
                </div>
                {recentLogTaskEvents.slice(0, 5).map((ev) => {
                  const taskName = bundle.tasks.find((t) => t.id === ev.taskId)?.name ?? ev.taskId.slice(0, 8);
                  return (
                    <div key={ev.id} className="flex items-center justify-between text-[10px] px-2 py-1 rounded bg-[#13171d]/60">
                      <span className="truncate text-[#cbd5e1]">{taskName}</span>
                      <span
                        className={`uppercase font-bold shrink-0 ml-2 ${
                          ev.status === 'finished'
                            ? 'text-emerald-400'
                            : ev.status === 'started'
                              ? 'text-sky-400'
                              : 'text-rose-400'
                        }`}
                      >
                        {ev.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
