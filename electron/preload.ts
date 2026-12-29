import { contextBridge, ipcRenderer } from 'electron';
import type {
  GameDataBundle,
  GameMode,
  LiveGameState,
  LiveTaskLogEvent,
  LogWatcherStatus,
  ParsedScreenshotPin,
  PersistedAppState,
  PriceUpdatePayload,
  RawScreenshotFile,
  ScreenshotCleanupResult,
  ScreenshotFolderStats,
  TaskHistorySyncResult,
  WatcherStatus,
} from '../src/types/tarkov';

const api = {
  isElectron: true,
  getGameData: (gameMode: GameMode, forceRefresh = false): Promise<GameDataBundle> =>
    ipcRenderer.invoke('data:getBundle', gameMode, forceRefresh),
  refreshPrices: (gameMode: GameMode): Promise<PriceUpdatePayload> =>
    ipcRenderer.invoke('data:refreshPrices', gameMode),
  loadState: (): Promise<PersistedAppState> => ipcRenderer.invoke('storage:loadState'),
  saveState: (state: PersistedAppState): Promise<boolean> =>
    ipcRenderer.invoke('storage:saveState', state),
  exportBackup: (
    state: PersistedAppState
  ): Promise<{ ok: boolean; filePath?: string; canceled?: boolean }> =>
    ipcRenderer.invoke('storage:exportBackup', state),
  importBackup: (): Promise<{
    ok: boolean;
    state?: PersistedAppState;
    filePath?: string;
    canceled?: boolean;
    error?: string;
  }> => ipcRenderer.invoke('storage:importBackup'),
  getWatcherStatus: (): Promise<WatcherStatus> => ipcRenderer.invoke('screenshots:getStatus'),
  scanLatestScreenshots: (limit = 15): Promise<ParsedScreenshotPin[]> =>
    ipcRenderer.invoke('screenshots:scanLatest', limit),
  chooseScreenshotsFolder: (): Promise<{ status: WatcherStatus; changed: boolean }> =>
    ipcRenderer.invoke('screenshots:chooseFolder'),
  resetScreenshotsFolder: (): Promise<WatcherStatus> =>
    ipcRenderer.invoke('screenshots:resetFolder'),
  onScreenshotDetected: (callback: (pin: ParsedScreenshotPin) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, pin: ParsedScreenshotPin) => callback(pin);
    ipcRenderer.on('screenshot:detected', handler);
    return () => ipcRenderer.removeListener('screenshot:detected', handler);
  },
  onRawScreenshotDetected: (callback: (file: RawScreenshotFile) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, file: RawScreenshotFile) => callback(file);
    ipcRenderer.on('screenshot:rawDetected', handler);
    return () => ipcRenderer.removeListener('screenshot:rawDetected', handler);
  },
  listRecentScreenshotFiles: (limit = 12): Promise<RawScreenshotFile[]> =>
    ipcRenderer.invoke('screenshots:listRecentFiles', limit),
  readScreenshotAsDataUrl: (filePath: string): Promise<string | null> =>
    ipcRenderer.invoke('screenshots:readImageDataUrl', filePath),
  getScreenshotCleanupStats: (): Promise<ScreenshotFolderStats> =>
    ipcRenderer.invoke('screenshots:getCleanupStats'),
  runScreenshotCleanupNow: (): Promise<ScreenshotCleanupResult> =>
    ipcRenderer.invoke('screenshots:runCleanupNow'),
  onScreenshotCleanupCompleted: (
    callback: (result: ScreenshotCleanupResult) => void
  ): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, result: ScreenshotCleanupResult) =>
      callback(result);
    ipcRenderer.on('screenshots:cleanupCompleted', handler);
    return () => ipcRenderer.removeListener('screenshots:cleanupCompleted', handler);
  },
  getLiveGameState: (): Promise<LiveGameState> => ipcRenderer.invoke('game:getLiveState'),
  getLogWatcherStatus: (): Promise<LogWatcherStatus> =>
    ipcRenderer.invoke('game:getLogWatcherStatus'),
  chooseLogsFolder: (): Promise<{ status: LogWatcherStatus; changed: boolean }> =>
    ipcRenderer.invoke('game:chooseLogsFolder'),
  resetLogsFolder: (): Promise<LogWatcherStatus> => ipcRenderer.invoke('game:resetLogsFolder'),
  syncTaskHistory: (maxSessions = 0): Promise<TaskHistorySyncResult> =>
    ipcRenderer.invoke('game:syncTaskHistory', maxSessions),
  importTaskHistoryFromFolder: (): Promise<TaskHistorySyncResult> =>
    ipcRenderer.invoke('game:importTaskHistoryFromFolder'),
  ocrRecognize: (
    pngDataUrl: string,
    digitsOnly = false
  ): Promise<{ text: string; confidence: number }> =>
    ipcRenderer.invoke('ocr:recognize', pngDataUrl, digitsOnly),
  ocrRecognizeBatch: (
    items: Array<{ id: string; pngDataUrl: string; digitsOnly?: boolean }>
  ): Promise<Array<{ id: string; text: string; confidence: number }>> =>
    ipcRenderer.invoke('ocr:recognizeBatch', items),
  getBatchIconDataUrls: (
    entries: Array<{ id: string; url: string }>
  ): Promise<Record<string, string>> => ipcRenderer.invoke('icons:getBatchDataUrls', entries),
  onLiveGameStateChanged: (callback: (state: LiveGameState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: LiveGameState) => callback(state);
    ipcRenderer.on('game:liveStateChanged', handler);
    return () => ipcRenderer.removeListener('game:liveStateChanged', handler);
  },
  onLiveTaskEvent: (callback: (ev: LiveTaskLogEvent) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, ev: LiveTaskLogEvent) => callback(ev);
    ipcRenderer.on('game:taskEvent', handler);
    return () => ipcRenderer.removeListener('game:taskEvent', handler);
  },
  openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('shell:openExternal', url),
  windowMinimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: (): Promise<{ isMaximized: boolean; isAlwaysOnTop: boolean }> =>
    ipcRenderer.invoke('window:toggleMaximize'),
  windowClose: (): Promise<void> => ipcRenderer.invoke('window:close'),
  windowGetState: (): Promise<{ isMaximized: boolean; isAlwaysOnTop: boolean }> =>
    ipcRenderer.invoke('window:getState'),
  windowToggleAlwaysOnTop: (): Promise<{ isMaximized: boolean; isAlwaysOnTop: boolean }> =>
    ipcRenderer.invoke('window:toggleAlwaysOnTop'),
  onWindowStateChanged: (
    callback: (state: { isMaximized: boolean; isAlwaysOnTop: boolean }) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      state: { isMaximized: boolean; isAlwaysOnTop: boolean }
    ) => callback(state);
    ipcRenderer.on('window:stateChanged', handler);
    return () => ipcRenderer.removeListener('window:stateChanged', handler);
  },
};

contextBridge.exposeInMainWorld('tarkovBridge', api);

export type TarkovBridgeAPI = typeof api;
