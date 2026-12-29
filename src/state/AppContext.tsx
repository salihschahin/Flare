import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getBridge } from '../services/bridge';
import {
  createDefaultPersistedState,
  createDefaultProfile,
  type AppViewId,
  type EconomyDeepLinkTarget,
  type GameDataBundle,
  type GameMode,
  type LiveGameState,
  type LiveTaskLogEvent,
  type LogWatcherStatus,
  type MapDeepLinkTarget,
  type OperationalTaskEntry,
  type ParsedScreenshotPin,
  type PersistedAppState,
  type PlayerProfile,
  type QuestDeepLinkTarget,
  type RawScreenshotFile,
  type ScreenshotCleanupConfig,
  type ScreenshotCleanupResult,
  type ScreenshotFolderStats,
  type StashGridRegion,
  type StoryChapterProgress,
  type WatcherStatus,
} from '../types/tarkov';
import { formatBytes } from '../utils/screenshotCleanup';
import { createInitialLiveGameState } from '../utils/eftLogParser';
import {
  buildKeepOrSellIndex,
  getFeeOptionsFromProfile,
  type ItemDemandEntry,
} from '../utils/economyEngine';
import type { FleaFeeOptions } from '../utils/fleaFee';
import { guessMapsContainingPoint } from '../utils/mapProjection';
import {
  applyBatchQuestUpdate,
  applyLogTaskEventsToProfile,
  computeTaskStatuses,
  getStrictUpstreamPrerequisites,
  getUpstreamPrerequisites,
  type QuestBatchUpdateInput,
  type TaskStatus,
} from '../utils/questEngine';

export interface LogSyncCoverageInfo {
  sessionsScanned: number;
  earliestSessionDate: string | null;
  latestSessionDate: string | null;
  lastSyncedAt: number;
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

interface AppContextValue {
  activeView: AppViewId;
  setActiveView: (view: AppViewId) => void;
  gameMode: GameMode;
  switchGameMode: (mode: GameMode) => void;
  bundle: GameDataBundle | null;
  loadingData: boolean;
  refreshingPrices: boolean;
  dataError: string | null;
  refreshAllData: () => Promise<void>;
  refreshLivePrices: () => Promise<void>;
  persistedState: PersistedAppState;
  profile: PlayerProfile;
  updateProfile: (updater: (prev: PlayerProfile) => PlayerProfile) => void;
  toggleTaskComplete: (taskId: string) => void;
  completeTaskWithPrereqs: (taskId: string) => void;
  toggleObjectiveComplete: (objectiveId: string) => void;
  toggleActiveTask: (taskId: string) => void;
  togglePinTask: (taskId: string) => void;
  adjustCollectedItem: (itemId: string, deltaOrValue: number, absolute?: boolean) => void;
  toggleOwnedKey: (keyId: string) => void;
  setHideoutLevel: (stationId: string, level: number) => void;
  setTraderLevel: (traderId: string, level: number) => void;
  setStashGridCalibration: (grid: StashGridRegion | null) => void;
  setCustomFolders: (patch: { customScreenshotsDir?: string | null; customLogsDir?: string | null }) => void;
  updateScreenshotCleanupConfig: (patch: Partial<ScreenshotCleanupConfig>) => void;
  screenshotCleanupStats: ScreenshotFolderStats | null;
  refreshScreenshotCleanupStats: () => Promise<void>;
  runScreenshotCleanupNow: () => Promise<ScreenshotCleanupResult>;
  resetCurrentProfile: () => void;
  replacePersistedState: (state: PersistedAppState) => void;
  taskStatuses: Record<string, TaskStatus>;
  keepOrSellIndex: Record<string, ItemDemandEntry>;
  feeOptions: FleaFeeOptions;
  icLevel: number;
  setIcLevelQuick: (level: number) => void;
  watcherStatus: WatcherStatus | null;
  setWatcherStatus: (status: WatcherStatus) => void;
  logWatcherStatus: LogWatcherStatus | null;
  setLogWatcherStatus: (status: LogWatcherStatus) => void;
  liveGameState: LiveGameState;
  recentLogTaskEvents: LiveTaskLogEvent[];
  lastLogSyncInfo: LogSyncCoverageInfo | null;
  latestRawScreenshot: RawScreenshotFile | null;
  syncTasksFromEftLogs: (options?: { silent?: boolean }) => Promise<{
    started: number;
    finished: number;
    inferred: number;
    sessionsScanned: number;
    earliestSessionDate: string | null;
  }>;
  importTasksFromLogsFolder: () => Promise<{
    started: number;
    finished: number;
    inferred: number;
    sessionsScanned: number;
    canceled?: boolean;
  }>;
  applyQuestBatchUpdate: (
    update: QuestBatchUpdateInput,
    toastLabel?: string
  ) => { addedCompletedCount: number; addedActiveCount: number; inferredCompletedCount: number };
  upsertStoryChapter: (chapter: StoryChapterProgress) => void;
  setStoryChapterStatus: (
    chapterId: string,
    title: string,
    status: StoryChapterProgress['status']
  ) => void;
  toggleStoryObjective: (chapterId: string, kind: 'main' | 'optional', index: number) => void;
  upsertOperationalTask: (task: OperationalTaskEntry) => void;
  updateOperationalTaskStatus: (id: string, status: OperationalTaskEntry['status']) => void;
  removeOperationalTask: (id: string) => void;
  clearExpiredOperationalTasks: () => void;
  simulateLiveRaid: (mapKey: string | null) => void;
  recentPins: ParsedScreenshotPin[];
  activePin: ParsedScreenshotPin | null;
  pushPin: (pin: ParsedScreenshotPin, navigateToMap?: boolean) => void;
  clearActivePin: () => void;
  loadLatestScreenshots: () => Promise<ParsedScreenshotPin[]>;
  mapDeepLink: MapDeepLinkTarget | null;
  navigateToMap: (target: Omit<MapDeepLinkTarget, 'nonce'>) => void;
  clearMapDeepLink: () => void;
  economyDeepLink: EconomyDeepLinkTarget | null;
  navigateToEconomy: (target: Omit<EconomyDeepLinkTarget, 'nonce'>) => void;
  clearEconomyDeepLink: () => void;
  questDeepLink: QuestDeepLinkTarget | null;
  navigateToQuest: (taskId: string) => void;
  clearQuestDeepLink: () => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const bridge = useMemo(() => getBridge(), []);
  const [activeView, setActiveView] = useState<AppViewId>('dashboard');
  const [persistedState, setPersistedState] = useState<PersistedAppState>(createDefaultPersistedState);
  const [stateLoaded, setStateLoaded] = useState(false);

  const [bundlesByMode, setBundlesByMode] = useState<Partial<Record<GameMode, GameDataBundle>>>({});
  const [loadingData, setLoadingData] = useState(true);
  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [watcherStatus, setWatcherStatus] = useState<WatcherStatus | null>(null);
  const [screenshotCleanupStats, setScreenshotCleanupStats] = useState<ScreenshotFolderStats | null>(null);
  const [logWatcherStatus, setLogWatcherStatus] = useState<LogWatcherStatus | null>(null);
  const [realLiveGameState, setRealLiveGameState] = useState<LiveGameState>(createInitialLiveGameState);
  const [simulatedMapKey, setSimulatedMapKey] = useState<string | null>(null);
  const [simulatedStartedAt, setSimulatedStartedAt] = useState<number | null>(null);
  const [recentLogTaskEvents, setRecentLogTaskEvents] = useState<LiveTaskLogEvent[]>([]);
  const [lastLogSyncInfo, setLastLogSyncInfo] = useState<LogSyncCoverageInfo | null>(null);
  const [latestRawScreenshot, setLatestRawScreenshot] = useState<RawScreenshotFile | null>(null);
  const [recentPins, setRecentPins] = useState<ParsedScreenshotPin[]>([]);
  const [activePin, setActivePin] = useState<ParsedScreenshotPin | null>(null);
  const bundleRef = useRef<GameDataBundle | null>(null);
  const persistedStateRef = useRef<PersistedAppState>(persistedState);
  const realLiveGameStateRef = useRef<LiveGameState>(realLiveGameState);
  const autoSyncedModesRef = useRef<Set<GameMode>>(new Set());

  const [mapDeepLink, setMapDeepLink] = useState<MapDeepLinkTarget | null>(null);
  const [economyDeepLink, setEconomyDeepLink] = useState<EconomyDeepLinkTarget | null>(null);
  const [questDeepLink, setQuestDeepLink] = useState<QuestDeepLinkTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const gameMode = persistedState.activeGameMode;
  const profile = persistedState.profiles[gameMode];
  const bundle = bundlesByMode[gameMode] ?? null;
  bundleRef.current = bundle;
  persistedStateRef.current = persistedState;
  realLiveGameStateRef.current = realLiveGameState;

  const liveGameState = useMemo<LiveGameState>(() => {
    if (simulatedMapKey) {
      return {
        ...realLiveGameState,
        gameRunning: true,
        phase: 'in_raid',
        sessionMode: gameMode,
        mapKey: simulatedMapKey,
        rawLocation: `SIM:${simulatedMapKey}`,
        raidMode: 'Online',
        raidId: 'SIM001',
        raidStartedAt: simulatedStartedAt ?? Date.now(),
        phaseUpdatedAt: simulatedStartedAt ?? Date.now(),
        isSimulated: true,
      };
    }
    return realLiveGameState;
  }, [realLiveGameState, simulatedMapKey, simulatedStartedAt, gameMode]);

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  // Load persisted profile state + watcher status + live game status on boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loaded, status, logStatus, liveState] = await Promise.all([
          bridge.loadState(),
          bridge.getWatcherStatus(),
          bridge.getLogWatcherStatus(),
          bridge.getLiveGameState(),
        ]);
        if (!active) return;
        setPersistedState(loaded);
        setWatcherStatus(status);
        setLogWatcherStatus(logStatus);
        if (liveState) setRealLiveGameState(liveState);
      } catch (err) {
        console.warn('Initial state load failed:', err);
      } finally {
        if (active) setStateLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [bridge]);

  // Debounced persist whenever state changes after initial load
  useEffect(() => {
    if (!stateLoaded) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      bridge.saveState(persistedState).catch((err) => console.warn('Save failed:', err));
    }, 250);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [persistedState, stateLoaded, bridge]);

  // Fetch data bundle when gameMode changes or on boot
  const fetchModeData = useCallback(
    async (mode: GameMode, forceRefresh = false) => {
      setLoadingData(true);
      setDataError(null);
      try {
        const data = await bridge.getGameData(mode, forceRefresh);
        setBundlesByMode((prev) => ({ ...prev, [mode]: data }));
        if (data.staleOffline) {
          showToast('Offline mode: showing cached Tarkov data', 'warning');
        } else if (forceRefresh) {
          showToast(`Synced ${mode === 'pve' ? 'PvE' : 'PvP'} live data from json.tarkov.dev`, 'success');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setDataError(msg);
      } finally {
        setLoadingData(false);
      }
    },
    [bridge, showToast]
  );

  useEffect(() => {
    if (!stateLoaded) return;
    if (!bundlesByMode[gameMode]) {
      fetchModeData(gameMode, false);
    }
  }, [stateLoaded, gameMode, bundlesByMode, fetchModeData]);

  const refreshAllData = useCallback(async () => {
    await fetchModeData(gameMode, true);
  }, [fetchModeData, gameMode]);

  const refreshLivePrices = useCallback(async () => {
    if (!bundle) {
      await fetchModeData(gameMode, true);
      return;
    }
    setRefreshingPrices(true);
    try {
      const update = await bridge.refreshPrices(gameMode);
      setBundlesByMode((prev) => {
        const current = prev[gameMode];
        if (!current) return prev;
        const nextItems = { ...current.items };
        for (const [id, rub] of Object.entries(update.prices)) {
          const it = nextItems[id];
          if (it) {
            nextItems[id] = {
              ...it,
              lastLowPrice: rub.lastLowPrice ?? null,
              avg24hPrice: rub.avg24hPrice ?? null,
              low24hPrice: rub.low24hPrice ?? null,
              high24hPrice: rub.high24hPrice ?? null,
              changeLast48h: rub.changeLast48h ?? null,
              changeLast48hPercent: rub.changeLast48hPercent ?? null,
              lastOfferCount: rub.lastOfferCount ?? null,
              lastScan: rub.lastScan ?? null,
            };
          }
        }
        return {
          ...prev,
          [gameMode]: { ...current, items: nextItems, pricesUpdatedAt: update.pricesUpdatedAt },
        };
      });
      showToast(`Live ${gameMode === 'pve' ? 'PvE' : 'PvP'} Flea prices updated`, 'success');
    } catch (err) {
      showToast(`Price refresh failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setRefreshingPrices(false);
    }
  }, [bridge, bundle, fetchModeData, gameMode, showToast]);

  const pushPin = useCallback(
    (pin: ParsedScreenshotPin, navigateToMap = false) => {
      const candidates = guessMapsContainingPoint(pin.position.x, pin.position.z);
      const enriched: ParsedScreenshotPin = {
        ...pin,
        suggestedMapKey: pin.suggestedMapKey ?? candidates[0] ?? null,
      };
      setActivePin(enriched);
      setRecentPins((prev) => {
        const filtered = prev.filter((p) => p.id !== enriched.id);
        return [enriched, ...filtered].slice(0, 15);
      });
      if (navigateToMap) {
        setActiveView('maps');
        if (enriched.suggestedMapKey) {
          setMapDeepLink({
            mapKey: enriched.suggestedMapKey,
            position: enriched.position,
            nonce: Date.now(),
          });
        }
      }
    },
    []
  );

  const refreshScreenshotCleanupStats = useCallback(async () => {
    try {
      const stats = await bridge.getScreenshotCleanupStats();
      setScreenshotCleanupStats(stats);
    } catch {
      // ignore
    }
  }, [bridge]);

  // Subscribe to live EFT screenshots (both coordinate pins, raw files, and auto-cleanup events)
  useEffect(() => {
    const unsubPin = bridge.onScreenshotDetected((pin) => {
      pushPin(pin, false);
      showToast(
        `Screenshot pin detected (${pin.position.x.toFixed(1)}, ${pin.position.z.toFixed(1)})`,
        'success'
      );
    });
    const unsubRaw = bridge.onRawScreenshotDetected((file) => {
      setLatestRawScreenshot(file);
      refreshScreenshotCleanupStats();
    });
    const unsubCleanup = bridge.onScreenshotCleanupCompleted((res) => {
      refreshScreenshotCleanupStats();
      if (res.deletedCount > 0) {
        showToast(
          `Auto-cleaned ${res.deletedCount} EFT screenshot${res.deletedCount === 1 ? '' : 's'} (${formatBytes(res.freedBytes)} freed)`,
          'info'
        );
      }
    });
    return () => {
      unsubPin();
      unsubRaw();
      unsubCleanup();
    };
  }, [bridge, pushPin, showToast, refreshScreenshotCleanupStats]);

  useEffect(() => {
    if (!stateLoaded) return;
    const timer = window.setTimeout(() => {
      refreshScreenshotCleanupStats();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [stateLoaded, watcherStatus?.directory, persistedState.screenshotCleanup, refreshScreenshotCleanupStats]);

  // Subscribe to live EFT game state & quest notifications
  useEffect(() => {
    const unsubState = bridge.onLiveGameStateChanged((state) => {
      setRealLiveGameState(state);
    });
    const unsubTask = bridge.onLiveTaskEvent((ev) => {
      setRecentLogTaskEvents((prev) => [ev, ...prev].slice(0, 40));
      const matchedTask = bundleRef.current?.tasks.find((t) => t.id === ev.taskId);

      setPersistedState((prev) => {
        const mode = realLiveGameStateRef.current.sessionMode ?? prev.activeGameMode;
        const prof = prev.profiles[mode];
        const tasksById = new Map((bundleRef.current?.tasks ?? []).map((t) => [t.id, t]));
        const strictPrereqs =
          ev.status === 'started' || ev.status === 'finished'
            ? getStrictUpstreamPrerequisites(ev.taskId, tasksById)
            : [];
        const completedSet = new Set(prof.completedTaskIds);
        const activeSet = new Set(prof.activeTaskIds);
        const pinnedSet = new Set(prof.pinnedTaskIds);

        for (const pid of strictPrereqs) {
          completedSet.add(pid);
          activeSet.delete(pid);
          pinnedSet.delete(pid);
        }

        if (ev.status === 'started') {
          completedSet.delete(ev.taskId);
          activeSet.add(ev.taskId);
        } else if (ev.status === 'finished') {
          activeSet.delete(ev.taskId);
          pinnedSet.delete(ev.taskId);
          completedSet.add(ev.taskId);
        } else {
          activeSet.delete(ev.taskId);
        }

        return {
          ...prev,
          profiles: {
            ...prev.profiles,
            [mode]: {
              ...prof,
              activeTaskIds: Array.from(activeSet),
              completedTaskIds: Array.from(completedSet),
              pinnedTaskIds: Array.from(pinnedSet),
            },
          },
        };
      });

      const taskLabel = matchedTask?.name ?? ev.taskId;
      if (ev.status === 'started') {
        showToast(`Quest Accepted: ${taskLabel}`, 'info');
      } else if (ev.status === 'finished') {
        showToast(`Quest Completed: ${taskLabel}`, 'success');
      } else {
        showToast(`Quest Failed: ${taskLabel}`, 'warning');
      }
    });
    return () => {
      unsubState();
      unsubTask();
    };
  }, [bridge, showToast]);

  // Ctrl+K global search shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const switchGameMode = useCallback((mode: GameMode) => {
    setPersistedState((prev) => (prev.activeGameMode === mode ? prev : { ...prev, activeGameMode: mode }));
  }, []);

  const updateProfile = useCallback(
    (updater: (prev: PlayerProfile) => PlayerProfile) => {
      setPersistedState((prev) => {
        const mode = prev.activeGameMode;
        return {
          ...prev,
          profiles: {
            ...prev.profiles,
            [mode]: updater(prev.profiles[mode]),
          },
        };
      });
    },
    []
  );

  const toggleTaskComplete = useCallback(
    (taskId: string) => {
      updateProfile((prev) => {
        const exists = prev.completedTaskIds.includes(taskId);
        return {
          ...prev,
          completedTaskIds: exists
            ? prev.completedTaskIds.filter((id) => id !== taskId)
            : [...prev.completedTaskIds, taskId],
          activeTaskIds: exists
            ? prev.activeTaskIds
            : prev.activeTaskIds.filter((id) => id !== taskId),
          pinnedTaskIds: exists ? prev.pinnedTaskIds : prev.pinnedTaskIds.filter((id) => id !== taskId),
        };
      });
    },
    [updateProfile]
  );

  const completeTaskWithPrereqs = useCallback(
    (taskId: string) => {
      if (!bundle) return;
      const byId = new Map(bundle.tasks.map((t) => [t.id, t]));
      const prereqs = getUpstreamPrerequisites(taskId, byId);
      updateProfile((prev) => {
        const merged = new Set([...prev.completedTaskIds, taskId, ...prereqs]);
        return {
          ...prev,
          completedTaskIds: Array.from(merged),
          activeTaskIds: prev.activeTaskIds.filter((id) => !merged.has(id)),
          pinnedTaskIds: prev.pinnedTaskIds.filter((id) => !merged.has(id)),
        };
      });
      showToast(`Completed task + ${prereqs.length} prerequisites`, 'success');
    },
    [bundle, updateProfile, showToast]
  );

  const toggleActiveTask = useCallback(
    (taskId: string) => {
      updateProfile((prev) => {
        const exists = prev.activeTaskIds.includes(taskId);
        return {
          ...prev,
          activeTaskIds: exists
            ? prev.activeTaskIds.filter((id) => id !== taskId)
            : [...prev.activeTaskIds, taskId],
          completedTaskIds: exists
            ? prev.completedTaskIds
            : prev.completedTaskIds.filter((id) => id !== taskId),
        };
      });
    },
    [updateProfile]
  );

  const syncTasksFromEftLogs = useCallback(
    async (options?: { silent?: boolean }) => {
      const res = await bridge.syncTaskHistory(0);
      const tasksById = new Map((bundleRef.current?.tasks ?? []).map((t) => [t.id, t]));
      const currentState = persistedStateRef.current;
      const mode = currentState.activeGameMode;
      const baseProfile = currentState.profiles[mode];

      if (res.events.length > 0) {
        setRecentLogTaskEvents((prev) => {
          const seen = new Set(prev.map((e) => e.id));
          const merged = [...res.events.slice(-40).reverse().filter((e) => !seen.has(e.id)), ...prev];
          return merged.slice(0, 40);
        });
      }

      setLastLogSyncInfo({
        sessionsScanned: res.sessionsScanned,
        earliestSessionDate: res.earliestSessionDate,
        latestSessionDate: res.latestSessionDate,
        lastSyncedAt: Date.now(),
      });

      const applied = applyLogTaskEventsToProfile(baseProfile, res.events, tasksById, mode);
      const hasChanges =
        applied.startedCount > 0 ||
        applied.finishedCount > 0 ||
        applied.inferredCompletedCount > 0 ||
        applied.nextProfile.activeTaskIds.length !== baseProfile.activeTaskIds.length ||
        applied.nextProfile.completedTaskIds.length !== baseProfile.completedTaskIds.length ||
        applied.nextProfile.pinnedTaskIds.length !== baseProfile.pinnedTaskIds.length;

      if (hasChanges) {
        setPersistedState((prev) => ({
          ...prev,
          profiles: {
            ...prev.profiles,
            [mode]: applied.nextProfile,
          },
        }));
      }

      if (!options?.silent) {
        if (res.sessionsScanned === 0) {
          showToast('No EFT session logs found. Check Logs folder in Config.', 'warning');
        } else {
          const sinceStr = res.earliestSessionDate ? ` since ${res.earliestSessionDate}` : '';
          const inferStr =
            applied.inferredCompletedCount > 0
              ? `, +${applied.inferredCompletedCount} prereqs inferred`
              : '';
          showToast(
            `Scanned ${res.sessionsScanned} log sessions${sinceStr} (+${applied.startedCount} active, +${applied.finishedCount} completed${inferStr})`,
            'success'
          );
        }
      } else if (
        applied.startedCount > 0 ||
        applied.finishedCount > 0 ||
        applied.inferredCompletedCount > 0
      ) {
        showToast(
          `Auto-synced EFT logs (+${applied.startedCount} active, +${applied.finishedCount + applied.inferredCompletedCount} completed)`,
          'info'
        );
      }

      return {
        started: applied.startedCount,
        finished: applied.finishedCount,
        inferred: applied.inferredCompletedCount,
        sessionsScanned: res.sessionsScanned,
        earliestSessionDate: res.earliestSessionDate,
      };
    },
    [bridge, showToast]
  );

  // Silent one-time auto-sync per game mode once state & catalog bundle are loaded
  useEffect(() => {
    if (!stateLoaded || !bundle || !bridge.isElectron) return;
    if (autoSyncedModesRef.current.has(gameMode)) return;
    autoSyncedModesRef.current.add(gameMode);
    syncTasksFromEftLogs({ silent: true }).catch(() => {});
  }, [stateLoaded, bundle, bridge.isElectron, gameMode, syncTasksFromEftLogs]);

  const importTasksFromLogsFolder = useCallback(async () => {
    const res = await bridge.importTaskHistoryFromFolder();
    if (res.canceled) {
      return { started: 0, finished: 0, inferred: 0, sessionsScanned: 0, canceled: true };
    }
    const tasksById = new Map((bundleRef.current?.tasks ?? []).map((t) => [t.id, t]));
    const currentState = persistedStateRef.current;
    const mode = currentState.activeGameMode;
    const baseProfile = currentState.profiles[mode];
    const applied = applyLogTaskEventsToProfile(baseProfile, res.events, tasksById, mode);

    setPersistedState((prev) => ({
      ...prev,
      profiles: {
        ...prev.profiles,
        [mode]: applied.nextProfile,
      },
    }));

    if (res.sessionsScanned === 0) {
      showToast('No EFT log_* session folders found in the selected directory.', 'warning');
    } else {
      const sinceStr = res.earliestSessionDate ? ` (from ${res.earliestSessionDate})` : '';
      showToast(
        `Imported ${res.sessionsScanned} archived sessions${sinceStr}: +${applied.startedCount} active, +${applied.finishedCount + applied.inferredCompletedCount} completed`,
        'success'
      );
    }

    return {
      started: applied.startedCount,
      finished: applied.finishedCount,
      inferred: applied.inferredCompletedCount,
      sessionsScanned: res.sessionsScanned,
    };
  }, [bridge, showToast]);

  const applyQuestBatchUpdate = useCallback(
    (update: QuestBatchUpdateInput, toastLabel?: string) => {
      const tasksById = new Map((bundleRef.current?.tasks ?? []).map((t) => [t.id, t]));
      const currentState = persistedStateRef.current;
      const mode = currentState.activeGameMode;
      const baseProfile = currentState.profiles[mode];
      const result = applyBatchQuestUpdate(baseProfile, update, tasksById);

      setPersistedState((prev) => ({
        ...prev,
        profiles: {
          ...prev.profiles,
          [mode]: result.nextProfile,
        },
      }));

      if (toastLabel) {
        showToast(toastLabel, 'success');
      } else {
        const parts: string[] = [];
        if (result.addedCompletedCount > 0) parts.push(`${result.addedCompletedCount} completed`);
        if (result.inferredCompletedCount > 0) parts.push(`+${result.inferredCompletedCount} prereqs`);
        if (result.addedActiveCount > 0) parts.push(`${result.addedActiveCount} active`);
        if (parts.length > 0) {
          showToast(`Updated quests: ${parts.join(', ')}`, 'success');
        }
      }

      return {
        addedCompletedCount: result.addedCompletedCount,
        addedActiveCount: result.addedActiveCount,
        inferredCompletedCount: result.inferredCompletedCount,
      };
    },
    [showToast]
  );

  const upsertStoryChapter = useCallback(
    (chapter: StoryChapterProgress) => {
      updateProfile((prev) => {
        const existingMap = prev.storyChapters ?? {};
        const prevCh = existingMap[chapter.chapterId];
        const merged: StoryChapterProgress = {
          ...chapter,
          mainObjectives:
            chapter.mainObjectives.length > 0
              ? chapter.mainObjectives
              : prevCh?.mainObjectives ?? [],
          optionalObjectives:
            chapter.optionalObjectives.length > 0
              ? chapter.optionalObjectives
              : prevCh?.optionalObjectives ?? [],
          updatedAt: Date.now(),
        };
        return {
          ...prev,
          storyChapters: {
            ...existingMap,
            [chapter.chapterId]: merged,
          },
        };
      });
    },
    [updateProfile]
  );

  const setStoryChapterStatus = useCallback(
    (chapterId: string, title: string, status: StoryChapterProgress['status']) => {
      updateProfile((prev) => {
        const existingMap = prev.storyChapters ?? {};
        const prevCh = existingMap[chapterId];
        return {
          ...prev,
          storyChapters: {
            ...existingMap,
            [chapterId]: {
              chapterId,
              title: prevCh?.title ?? title,
              status,
              mainObjectives: prevCh?.mainObjectives ?? [],
              optionalObjectives: prevCh?.optionalObjectives ?? [],
              updatedAt: Date.now(),
            },
          },
        };
      });
    },
    [updateProfile]
  );

  const toggleStoryObjective = useCallback(
    (chapterId: string, kind: 'main' | 'optional', index: number) => {
      updateProfile((prev) => {
        const existingMap = prev.storyChapters ?? {};
        const prevCh = existingMap[chapterId];
        if (!prevCh) return prev;
        const field = kind === 'main' ? 'mainObjectives' : 'optionalObjectives';
        const list = prevCh[field].map((obj, idx) =>
          idx === index ? { ...obj, completed: !obj.completed } : obj
        );
        return {
          ...prev,
          storyChapters: {
            ...existingMap,
            [chapterId]: {
              ...prevCh,
              [field]: list,
              updatedAt: Date.now(),
            },
          },
        };
      });
    },
    [updateProfile]
  );

  const upsertOperationalTask = useCallback(
    (task: OperationalTaskEntry) => {
      updateProfile((prev) => {
        const list = prev.operationalTasks ?? [];
        const normKey = `${task.cadence}:${task.title.trim().toLowerCase()}`;
        const existingIdx = list.findIndex(
          (t) => t.id === task.id || `${t.cadence}:${t.title.trim().toLowerCase()}` === normKey
        );
        if (existingIdx >= 0) {
          const next = [...list];
          next[existingIdx] = {
            ...list[existingIdx],
            ...task,
            id: list[existingIdx].id,
            updatedAt: Date.now(),
          };
          return { ...prev, operationalTasks: next };
        }
        return {
          ...prev,
          operationalTasks: [{ ...task, updatedAt: Date.now() }, ...list],
        };
      });
    },
    [updateProfile]
  );

  const updateOperationalTaskStatus = useCallback(
    (id: string, status: OperationalTaskEntry['status']) => {
      updateProfile((prev) => ({
        ...prev,
        operationalTasks: (prev.operationalTasks ?? []).map((t) =>
          t.id === id ? { ...t, status, updatedAt: Date.now() } : t
        ),
      }));
    },
    [updateProfile]
  );

  const removeOperationalTask = useCallback(
    (id: string) => {
      updateProfile((prev) => ({
        ...prev,
        operationalTasks: (prev.operationalTasks ?? []).filter((t) => t.id !== id),
      }));
    },
    [updateProfile]
  );

  const clearExpiredOperationalTasks = useCallback(() => {
    const now = Date.now();
    updateProfile((prev) => ({
      ...prev,
      operationalTasks: (prev.operationalTasks ?? []).filter(
        (t) => t.expiresAt == null || t.expiresAt > now
      ),
    }));
    showToast('Cleared expired operational tasks', 'info');
  }, [updateProfile, showToast]);

  const simulateLiveRaid = useCallback((mapKey: string | null) => {
    setSimulatedMapKey(mapKey);
    setSimulatedStartedAt(mapKey ? Date.now() : null);
    if (mapKey) {
      showToast(`Simulating live raid on ${mapKey}`, 'info');
    } else {
      showToast('Stopped live raid simulation', 'info');
    }
  }, [showToast]);

  const setStashGridCalibration = useCallback((grid: StashGridRegion | null) => {
    setPersistedState((prev) => ({
      ...prev,
      stashGridCalibration: grid,
    }));
  }, []);

  const setCustomFolders = useCallback(
    (patch: { customScreenshotsDir?: string | null; customLogsDir?: string | null }) => {
      setPersistedState((prev) => ({
        ...prev,
        ...(patch.customScreenshotsDir !== undefined
          ? { customScreenshotsDir: patch.customScreenshotsDir }
          : {}),
        ...(patch.customLogsDir !== undefined ? { customLogsDir: patch.customLogsDir } : {}),
      }));
    },
    []
  );

  const toggleObjectiveComplete = useCallback(
    (objectiveId: string) => {
      updateProfile((prev) => {
        const exists = prev.completedObjectiveIds.includes(objectiveId);
        return {
          ...prev,
          completedObjectiveIds: exists
            ? prev.completedObjectiveIds.filter((id) => id !== objectiveId)
            : [...prev.completedObjectiveIds, objectiveId],
        };
      });
    },
    [updateProfile]
  );

  const togglePinTask = useCallback(
    (taskId: string) => {
      updateProfile((prev) => {
        const exists = prev.pinnedTaskIds.includes(taskId);
        return {
          ...prev,
          pinnedTaskIds: exists
            ? prev.pinnedTaskIds.filter((id) => id !== taskId)
            : [...prev.pinnedTaskIds, taskId],
        };
      });
    },
    [updateProfile]
  );

  const adjustCollectedItem = useCallback(
    (itemId: string, deltaOrValue: number, absolute = false) => {
      updateProfile((prev) => {
        const cur = prev.collectedItems[itemId] ?? 0;
        const nextVal = Math.max(0, Math.round(absolute ? deltaOrValue : cur + deltaOrValue));
        const nextMap = { ...prev.collectedItems };
        if (nextVal === 0) {
          delete nextMap[itemId];
        } else {
          nextMap[itemId] = nextVal;
        }
        return { ...prev, collectedItems: nextMap };
      });
    },
    [updateProfile]
  );

  const toggleOwnedKey = useCallback(
    (keyId: string) => {
      updateProfile((prev) => {
        const exists = prev.ownedKeyIds.includes(keyId);
        return {
          ...prev,
          ownedKeyIds: exists
            ? prev.ownedKeyIds.filter((id) => id !== keyId)
            : [...prev.ownedKeyIds, keyId],
        };
      });
    },
    [updateProfile]
  );

  const setHideoutLevel = useCallback(
    (stationId: string, level: number) => {
      updateProfile((prev) => ({
        ...prev,
        hideoutLevels: { ...prev.hideoutLevels, [stationId]: Math.max(0, level) },
      }));
    },
    [updateProfile]
  );

  const setTraderLevel = useCallback(
    (traderId: string, level: number) => {
      updateProfile((prev) => ({
        ...prev,
        traderLevels: { ...prev.traderLevels, [traderId]: Math.max(1, Math.min(4, level)) },
      }));
    },
    [updateProfile]
  );

  const resetCurrentProfile = useCallback(() => {
    setPersistedState((prev) => ({
      ...prev,
      profiles: {
        ...prev.profiles,
        [prev.activeGameMode]: createDefaultProfile(),
      },
    }));
    showToast(`Reset ${gameMode === 'pve' ? 'PvE' : 'PvP'} profile`, 'info');
  }, [gameMode, showToast]);

  const replacePersistedState = useCallback((state: PersistedAppState) => {
    setPersistedState(state);
  }, []);

  const updateScreenshotCleanupConfig = useCallback((patch: Partial<ScreenshotCleanupConfig>) => {
    setPersistedState((prev) => ({
      ...prev,
      screenshotCleanup: {
        ...prev.screenshotCleanup,
        ...patch,
      },
    }));
  }, []);

  const runScreenshotCleanupNow = useCallback(async () => {
    const res = await bridge.runScreenshotCleanupNow();
    await refreshScreenshotCleanupStats();
    const action = persistedStateRef.current.screenshotCleanup.action;
    if (res.deletedCount > 0) {
      const verb = action === 'delete' ? 'Deleted' : 'Moved to Recycle Bin:';
      showToast(
        `${verb} ${res.deletedCount} EFT screenshot${res.deletedCount === 1 ? '' : 's'} (${formatBytes(res.freedBytes)} freed)`,
        'success'
      );
    } else if (res.errors.length > 0) {
      showToast(`Cleanup error: ${res.errors[0]}`, 'error');
    } else {
      showToast('No eligible EFT screenshots to clean right now', 'info');
    }
    return res;
  }, [bridge, refreshScreenshotCleanupStats, showToast]);

  const taskStatuses = useMemo(() => {
    if (!bundle) return {};
    return computeTaskStatuses(bundle.tasks, profile);
  }, [bundle, profile]);

  const keepOrSellIndex = useMemo(() => {
    if (!bundle) return {};
    return buildKeepOrSellIndex(bundle, profile);
  }, [bundle, profile]);

  const feeOptions = useMemo<FleaFeeOptions>(() => {
    if (!bundle) return { Ti: 0.05, Tr: 0.05, intelligenceCenterLevel: 0, hideoutManagementLevel: 0 };
    return getFeeOptionsFromProfile(bundle, profile);
  }, [bundle, profile]);

  const icStationId = useMemo(
    () => bundle?.hideoutStations.find((s) => s.normalizedName === 'intelligence-center')?.id,
    [bundle]
  );
  const icLevel = icStationId ? profile.hideoutLevels[icStationId] ?? 0 : 0;

  const setIcLevelQuick = useCallback(
    (level: number) => {
      if (!icStationId) return;
      setHideoutLevel(icStationId, level);
    },
    [icStationId, setHideoutLevel]
  );

  const loadLatestScreenshots = useCallback(async () => {
    const pins = await bridge.scanLatestScreenshots(15);
    const enriched = pins.map((p) => {
      const candidates = guessMapsContainingPoint(p.position.x, p.position.z);
      return { ...p, suggestedMapKey: candidates[0] ?? null };
    });
    setRecentPins(enriched);
    if (enriched[0]) {
      setActivePin(enriched[0]);
      showToast(`Loaded latest pin: ${enriched[0].filename}`, 'success');
    } else {
      showToast('No EFT coordinate screenshots found in folder', 'info');
    }
    return enriched;
  }, [bridge, showToast]);

  const navigateToMap = useCallback((target: Omit<MapDeepLinkTarget, 'nonce'>) => {
    setMapDeepLink({ ...target, nonce: Date.now() });
    setActiveView('maps');
  }, []);
  const clearMapDeepLink = useCallback(() => setMapDeepLink(null), []);

  const navigateToEconomy = useCallback((target: Omit<EconomyDeepLinkTarget, 'nonce'>) => {
    setEconomyDeepLink({ ...target, nonce: Date.now() });
    setActiveView('economy');
  }, []);
  const clearEconomyDeepLink = useCallback(() => setEconomyDeepLink(null), []);

  const navigateToQuest = useCallback((taskId: string) => {
    setQuestDeepLink({ taskId, nonce: Date.now() });
    setActiveView('quests');
  }, []);
  const clearQuestDeepLink = useCallback(() => setQuestDeepLink(null), []);

  const clearActivePin = useCallback(() => setActivePin(null), []);

  const value: AppContextValue = {
    activeView,
    setActiveView,
    gameMode,
    switchGameMode,
    bundle,
    loadingData,
    refreshingPrices,
    dataError,
    refreshAllData,
    refreshLivePrices,
    persistedState,
    profile,
    updateProfile,
    toggleTaskComplete,
    completeTaskWithPrereqs,
    toggleObjectiveComplete,
    toggleActiveTask,
    togglePinTask,
    adjustCollectedItem,
    toggleOwnedKey,
    setHideoutLevel,
    setTraderLevel,
    setStashGridCalibration,
    setCustomFolders,
    updateScreenshotCleanupConfig,
    screenshotCleanupStats,
    refreshScreenshotCleanupStats,
    runScreenshotCleanupNow,
    resetCurrentProfile,
    replacePersistedState,
    taskStatuses,
    keepOrSellIndex,
    feeOptions,
    icLevel,
    setIcLevelQuick,
    watcherStatus,
    setWatcherStatus,
    logWatcherStatus,
    setLogWatcherStatus,
    liveGameState,
    recentLogTaskEvents,
    lastLogSyncInfo,
    latestRawScreenshot,
    syncTasksFromEftLogs,
    importTasksFromLogsFolder,
    applyQuestBatchUpdate,
    upsertStoryChapter,
    setStoryChapterStatus,
    toggleStoryObjective,
    upsertOperationalTask,
    updateOperationalTaskStatus,
    removeOperationalTask,
    clearExpiredOperationalTasks,
    simulateLiveRaid,
    recentPins,
    activePin,
    pushPin,
    clearActivePin,
    loadLatestScreenshots,
    mapDeepLink,
    navigateToMap,
    clearMapDeepLink,
    economyDeepLink,
    navigateToEconomy,
    clearEconomyDeepLink,
    questDeepLink,
    navigateToQuest,
    clearQuestDeepLink,
    searchOpen,
    setSearchOpen,
    toast,
    showToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
