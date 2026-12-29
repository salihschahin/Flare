import {
  createDefaultPersistedState,
  type GameDataBundle,
  type GameMode,
  type LiveGameState,
  type LiveTaskLogEvent,
  type LogWatcherStatus,
  type ParsedScreenshotPin,
  type PersistedAppState,
  type PriceUpdatePayload,
  type RawScreenshotFile,
  type ScreenshotCleanupResult,
  type ScreenshotFolderStats,
  type TaskHistorySyncResult,
  type WatcherStatus,
} from '../types/tarkov';

interface TarkovBridgeContract {
  isElectron: boolean;
  getGameData: (gameMode: GameMode, forceRefresh?: boolean) => Promise<GameDataBundle>;
  refreshPrices: (gameMode: GameMode) => Promise<PriceUpdatePayload>;
  loadState: () => Promise<PersistedAppState>;
  saveState: (state: PersistedAppState) => Promise<boolean>;
  exportBackup: (
    state: PersistedAppState
  ) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
  importBackup: () => Promise<{
    ok: boolean;
    state?: PersistedAppState;
    filePath?: string;
    canceled?: boolean;
    error?: string;
  }>;
  getWatcherStatus: () => Promise<WatcherStatus>;
  scanLatestScreenshots: (limit?: number) => Promise<ParsedScreenshotPin[]>;
  chooseScreenshotsFolder: () => Promise<{ status: WatcherStatus; changed: boolean }>;
  resetScreenshotsFolder: () => Promise<WatcherStatus>;
  onScreenshotDetected: (callback: (pin: ParsedScreenshotPin) => void) => () => void;
  onRawScreenshotDetected: (callback: (file: RawScreenshotFile) => void) => () => void;
  listRecentScreenshotFiles: (limit?: number) => Promise<RawScreenshotFile[]>;
  readScreenshotAsDataUrl: (filePath: string) => Promise<string | null>;
  getScreenshotCleanupStats: () => Promise<ScreenshotFolderStats>;
  runScreenshotCleanupNow: () => Promise<ScreenshotCleanupResult>;
  onScreenshotCleanupCompleted: (callback: (result: ScreenshotCleanupResult) => void) => () => void;
  getLiveGameState: () => Promise<LiveGameState>;
  getLogWatcherStatus: () => Promise<LogWatcherStatus>;
  chooseLogsFolder: () => Promise<{ status: LogWatcherStatus; changed: boolean }>;
  resetLogsFolder: () => Promise<LogWatcherStatus>;
  syncTaskHistory: (maxSessions?: number) => Promise<TaskHistorySyncResult>;
  importTaskHistoryFromFolder: () => Promise<TaskHistorySyncResult>;
  ocrRecognize: (
    pngDataUrl: string,
    digitsOnly?: boolean
  ) => Promise<{ text: string; confidence: number }>;
  ocrRecognizeBatch: (
    items: Array<{ id: string; pngDataUrl: string; digitsOnly?: boolean }>
  ) => Promise<Array<{ id: string; text: string; confidence: number }>>;
  getBatchIconDataUrls: (
    entries: Array<{ id: string; url: string }>
  ) => Promise<Record<string, string>>;
  onLiveGameStateChanged: (callback: (state: LiveGameState) => void) => () => void;
  onLiveTaskEvent: (callback: (ev: LiveTaskLogEvent) => void) => () => void;
  openExternal: (url: string) => Promise<boolean>;
  windowMinimize: () => Promise<void>;
  windowToggleMaximize: () => Promise<{ isMaximized: boolean; isAlwaysOnTop: boolean }>;
  windowClose: () => Promise<void>;
  windowGetState: () => Promise<{ isMaximized: boolean; isAlwaysOnTop: boolean }>;
  windowToggleAlwaysOnTop: () => Promise<{ isMaximized: boolean; isAlwaysOnTop: boolean }>;
  onWindowStateChanged: (
    callback: (state: { isMaximized: boolean; isAlwaysOnTop: boolean }) => void
  ) => () => void;
}

declare global {
  interface Window {
    tarkovBridge?: TarkovBridgeContract;
  }
}

const LOCAL_STORAGE_KEY = 'flare-state-v1';
const LEGACY_LOCAL_STORAGE_KEY = 'tarkov-tactical-companion-state-v1';

// Minimal fallback when opening the Vite renderer outside Electron (e.g. browser preview)
const browserFallback: TarkovBridgeContract = {
  isElectron: false,
  getGameData: async (gameMode) => {
    throw new Error(
      `Direct API fetch (${gameMode}) requires the Electron desktop app to avoid browser CORS restrictions.`
    );
  },
  refreshPrices: async () => {
    throw new Error('Price refresh requires Electron desktop bridge.');
  },
  loadState: async () => {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY) ?? localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as PersistedAppState;
    } catch {
      // ignore
    }
    return createDefaultPersistedState();
  },
  saveState: async (state) => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
    return true;
  },
  exportBackup: async (state) => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flare-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    return { ok: true, filePath: a.download };
  },
  importBackup: async () => ({
    ok: false,
    error: 'File picker import is available in the Electron desktop app.',
  }),
  getWatcherStatus: async () => ({
    watching: false,
    directory: 'Documents\\Escape from Tarkov\\Screenshots',
    defaultDirectory: 'Documents\\Escape from Tarkov\\Screenshots',
    isCustom: false,
    exists: false,
    error: 'Desktop app required for live folder watching',
  }),
  scanLatestScreenshots: async () => [],
  chooseScreenshotsFolder: async () => ({
    status: {
      watching: false,
      directory: '',
      defaultDirectory: '',
      isCustom: false,
      exists: false,
      error: 'Desktop app required',
    },
    changed: false,
  }),
  resetScreenshotsFolder: async () => ({
    watching: false,
    directory: '',
    defaultDirectory: '',
    isCustom: false,
    exists: false,
  }),
  onScreenshotDetected: () => () => {},
  onRawScreenshotDetected: () => () => {},
  listRecentScreenshotFiles: async () => [],
  readScreenshotAsDataUrl: async () => null,
  getScreenshotCleanupStats: async () => ({
    fileCount: 0,
    totalBytes: 0,
    eligibleCount: 0,
    lastCleanupAt: null,
    lastDeletedCount: 0,
    lastFreedBytes: 0,
  }),
  runScreenshotCleanupNow: async () => ({
    ok: false,
    deletedCount: 0,
    freedBytes: 0,
    skippedCount: 0,
    errors: ['Desktop app required for screenshot cleanup'],
    ranAt: Date.now(),
  }),
  onScreenshotCleanupCompleted: () => () => {},
  getLiveGameState: async () => ({
    gameRunning: false,
    phase: 'offline',
    sessionMode: null,
    mapKey: null,
    rawLocation: null,
    raidMode: null,
    raidId: null,
    raidStartedAt: null,
    phaseUpdatedAt: Date.now(),
    logsDirectory: null,
    activeSessionFolder: null,
    watching: false,
  }),
  getLogWatcherStatus: async () => ({
    watching: false,
    directory: null,
    detectedDirectory: null,
    isCustom: false,
    exists: false,
    activeSessionFolder: null,
    error: 'Desktop app required for live EFT log watching',
  }),
  chooseLogsFolder: async () => ({
    status: {
      watching: false,
      directory: null,
      detectedDirectory: null,
      isCustom: false,
      exists: false,
      activeSessionFolder: null,
      error: 'Desktop app required',
    },
    changed: false,
  }),
  resetLogsFolder: async () => ({
    watching: false,
    directory: null,
    detectedDirectory: null,
    isCustom: false,
    exists: false,
    activeSessionFolder: null,
  }),
  syncTaskHistory: async () => ({
    events: [],
    sessionsScanned: 0,
    earliestSessionDate: null,
    latestSessionDate: null,
  }),
  importTaskHistoryFromFolder: async () => ({
    events: [],
    sessionsScanned: 0,
    earliestSessionDate: null,
    latestSessionDate: null,
    canceled: true,
  }),
  ocrRecognize: async () => {
    throw new Error('Offline OCR requires the Electron desktop app.');
  },
  ocrRecognizeBatch: async () => {
    throw new Error('Offline OCR requires the Electron desktop app.');
  },
  getBatchIconDataUrls: async () => ({}),
  onLiveGameStateChanged: () => () => {},
  onLiveTaskEvent: () => () => {},
  openExternal: async (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  },
  windowMinimize: async () => {},
  windowToggleMaximize: async () => ({ isMaximized: false, isAlwaysOnTop: false }),
  windowClose: async () => {},
  windowGetState: async () => ({ isMaximized: false, isAlwaysOnTop: false }),
  windowToggleAlwaysOnTop: async () => ({ isMaximized: false, isAlwaysOnTop: false }),
  onWindowStateChanged: () => () => {},
};

export function getBridge(): TarkovBridgeContract {
  return window.tarkovBridge ?? browserFallback;
}
