import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { getGameBundle, refreshPricesOnly } from './dataService';
import { getBatchIconDataUrls, type IconCacheRequest } from './iconCacheService';
import { LogWatcherService } from './logWatcher';
import {
  recognizeBatch,
  recognizePngDataUrl,
  shutdownOcrWorker,
  type OcrBatchRequest,
} from './ocrService';
import { ScreenshotWatcherService } from './screenshotWatcher';
import {
  exportProfileBackup,
  importProfileBackup,
  loadPersistedState,
  savePersistedState,
} from './storageService';
import type { GameMode, PersistedAppState, ScreenshotCleanupConfig } from '../src/types/tarkov';

const isSmokeTest = process.argv.includes('--smoke-test');
const isOcrSmokeTest = process.argv.includes('--ocr-smoke-test');
const isAuditStash = process.argv.includes('--audit-stash');
const isAuditTasks = process.argv.includes('--audit-tasks');
const isAuditScroll = process.argv.includes('--audit-scroll');
const isDev = Boolean(process.env.VITE_DEV_SERVER_URL) || !app.isPackaged;

let mainWindow: BrowserWindow | null = null;
let screenshotWatcher: ScreenshotWatcherService | null = null;
let logWatcher: LogWatcherService | null = null;

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#090b0f',
    frame: false,
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    title: 'Flare',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const auditQuery = isAuditStash
    ? 'auditStash=1'
    : isAuditTasks
      ? 'auditTasks=1'
      : isAuditScroll
        ? 'auditScroll=1'
        : '';
  if (devUrl && isDev) {
    win.loadURL(auditQuery ? `${devUrl}?${auditQuery}` : devUrl);
  } else {
    const rendererPath = path.join(__dirname, '..', '..', 'dist', 'index.html');
    win.loadFile(
      rendererPath,
      isAuditStash
        ? { query: { auditStash: '1' } }
        : isAuditTasks
          ? { query: { auditTasks: '1' } }
          : isAuditScroll
            ? { query: { auditScroll: '1' } }
            : undefined
    );
  }

  win.once('ready-to-show', () => {
    if (!isSmokeTest && !isAuditStash && !isAuditTasks && !isAuditScroll) {
      win.show();
    }
  });

  const emitWindowState = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('window:stateChanged', {
        isMaximized: win.isMaximized(),
        isAlwaysOnTop: win.isAlwaysOnTop(),
      });
    }
  };
  win.on('maximize', emitWindowState);
  win.on('unmaximize', emitWindowState);

  if (isSmokeTest) {
    const timeout = setTimeout(() => {
      console.error('[smoke-test] Timed out waiting for renderer load');
      app.exit(1);
    }, 20000);

    win.webContents.once('did-finish-load', () => {
      // Wait briefly for initial React mount and check no renderer crash
      setTimeout(() => {
        clearTimeout(timeout);
        console.log('[smoke-test] Renderer loaded cleanly (did-finish-load)');
        app.exit(0);
      }, 1500);
    });

    win.webContents.once('did-fail-load', (_e, code, desc) => {
      clearTimeout(timeout);
      console.error(`[smoke-test] Renderer failed to load: ${code} ${desc}`);
      app.exit(1);
    });
  }

  if (isAuditStash) {
    const auditTimeout = setTimeout(async () => {
      console.error('[audit-stash] Timed out after 240s');
      await shutdownOcrWorker().catch(() => {});
      app.exit(1);
    }, 240000);

    win.webContents.on('console-message', async (_e, _level, message) => {
      if (typeof message !== 'string') return;
      if (message.startsWith('[audit-stash]')) {
        console.log(message);
        if (message.startsWith('[audit-stash] DONE')) {
          clearTimeout(auditTimeout);
          await shutdownOcrWorker().catch(() => {});
          app.exit(message.includes('ERROR') ? 1 : 0);
        }
      }
    });

    win.webContents.once('did-finish-load', () => {
      const filesJson = process.env.AUDIT_STASH_FILES ?? '[]';
      win.webContents
        .executeJavaScript(`window.__AUDIT_STASH_FILES__ = ${filesJson};`)
        .catch(() => {});
    });
  }

  if (isAuditTasks) {
    const auditTimeout = setTimeout(async () => {
      console.error('[audit-tasks] Timed out after 180s');
      await shutdownOcrWorker().catch(() => {});
      app.exit(1);
    }, 180000);

    win.webContents.on('console-message', async (_e, _level, message) => {
      if (typeof message !== 'string') return;
      if (message.startsWith('[audit-tasks]')) {
        console.log(message);
        if (message.startsWith('[audit-tasks] DONE')) {
          clearTimeout(auditTimeout);
          await shutdownOcrWorker().catch(() => {});
          app.exit(message.includes('ERROR') ? 1 : 0);
        }
      }
    });

    win.webContents.once('did-finish-load', () => {
      const filesJson = process.env.AUDIT_TASKS_FILES ?? '[]';
      win.webContents
        .executeJavaScript(`window.__AUDIT_TASKS_FILES__ = ${filesJson};`)
        .catch(() => {});
    });
  }

  if (isAuditScroll) {
    const scrollTimeout = setTimeout(() => {
      console.error('[audit-scroll] Timed out after 30s');
      app.exit(1);
    }, 30000);

    win.webContents.on('console-message', (_e, _level, message) => {
      if (typeof message !== 'string') return;
      if (message.startsWith('[audit-scroll]')) {
        console.log(message);
        if (message.startsWith('[audit-scroll] DONE')) {
          clearTimeout(scrollTimeout);
          app.exit(message.includes('ERROR') ? 1 : 0);
        }
      }
    });
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

function syncScreenshotCleanup(config: ScreenshotCleanupConfig | undefined): void {
  if (!screenshotWatcher || !config) return;
  screenshotWatcher.configureCleanup(config, (result) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screenshots:cleanupCompleted', result);
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('data:getBundle', async (_event, gameMode: GameMode, forceRefresh = false) => {
    const safeMode: GameMode = gameMode === 'pve' ? 'pve' : 'regular';
    return getGameBundle(safeMode, Boolean(forceRefresh));
  });

  ipcMain.handle('data:refreshPrices', async (_event, gameMode: GameMode) => {
    const safeMode: GameMode = gameMode === 'pve' ? 'pve' : 'regular';
    return refreshPricesOnly(safeMode);
  });

  ipcMain.handle('storage:loadState', async () => {
    return loadPersistedState();
  });

  ipcMain.handle('storage:saveState', async (_event, state: PersistedAppState) => {
    await savePersistedState(state);
    syncScreenshotCleanup(state?.screenshotCleanup);
    return true;
  });

  ipcMain.handle('storage:exportBackup', async (_event, state: PersistedAppState) => {
    return exportProfileBackup(mainWindow, state);
  });

  ipcMain.handle('storage:importBackup', async () => {
    const res = await importProfileBackup(mainWindow);
    if (res.ok && res.state) {
      screenshotWatcher?.start(res.state.customScreenshotsDir);
      syncScreenshotCleanup(res.state.screenshotCleanup);
      logWatcher?.start(res.state.customLogsDir).catch(() => {});
    }
    return res;
  });

  ipcMain.handle('screenshots:getStatus', async () => {
    return screenshotWatcher?.getStatus();
  });

  ipcMain.handle('screenshots:scanLatest', async (_event, limit = 15) => {
    return (await screenshotWatcher?.scanLatestScreenshots(Number(limit) || 15)) ?? [];
  });

  ipcMain.handle('screenshots:chooseFolder', async () => {
    const chosen = await screenshotWatcher?.chooseFolder(mainWindow);
    if (!chosen) {
      return { status: screenshotWatcher!.getStatus(), changed: false };
    }
    const state = await loadPersistedState();
    state.customScreenshotsDir = chosen;
    await savePersistedState(state);
    const status = screenshotWatcher!.start(chosen);
    return { status, changed: true };
  });

  ipcMain.handle('screenshots:resetFolder', async () => {
    const state = await loadPersistedState();
    state.customScreenshotsDir = null;
    await savePersistedState(state);
    return screenshotWatcher!.start(null);
  });

  ipcMain.handle('screenshots:listRecentFiles', async (_event, limit = 12) => {
    return (await screenshotWatcher?.listRecentScreenshotFiles(Number(limit) || 12)) ?? [];
  });

  ipcMain.handle('screenshots:readImageDataUrl', async (_event, filePath: string) => {
    return (await screenshotWatcher?.readScreenshotAsDataUrl(filePath)) ?? null;
  });

  ipcMain.handle('screenshots:getCleanupStats', async () => {
    return (
      (await screenshotWatcher?.getFolderStats()) ?? {
        fileCount: 0,
        totalBytes: 0,
        eligibleCount: 0,
        lastCleanupAt: null,
        lastDeletedCount: 0,
        lastFreedBytes: 0,
      }
    );
  });

  ipcMain.handle('screenshots:runCleanupNow', async () => {
    return (
      (await screenshotWatcher?.runCleanup(undefined, { ignoreAge: true })) ?? {
        ok: false,
        deletedCount: 0,
        freedBytes: 0,
        skippedCount: 0,
        errors: ['Screenshot watcher unavailable'],
        ranAt: Date.now(),
      }
    );
  });

  ipcMain.handle('game:getLiveState', async () => {
    return logWatcher?.getState();
  });

  ipcMain.handle('game:getLogWatcherStatus', async () => {
    return logWatcher?.getStatus();
  });

  ipcMain.handle('game:chooseLogsFolder', async () => {
    const chosen = await logWatcher?.chooseFolder(mainWindow);
    if (!chosen) {
      return { status: logWatcher!.getStatus(), changed: false };
    }
    const state = await loadPersistedState();
    state.customLogsDir = chosen;
    await savePersistedState(state);
    const status = await logWatcher!.start(chosen);
    return { status, changed: true };
  });

  ipcMain.handle('game:resetLogsFolder', async () => {
    const state = await loadPersistedState();
    state.customLogsDir = null;
    await savePersistedState(state);
    return await logWatcher!.start(null);
  });

  ipcMain.handle('game:syncTaskHistory', async (_event, maxSessions = 0) => {
    const limit = Number.isFinite(Number(maxSessions)) ? Number(maxSessions) : 0;
    return (
      (await logWatcher?.syncHistoricalTasks(limit)) ?? {
        events: [],
        sessionsScanned: 0,
        earliestSessionDate: null,
        latestSessionDate: null,
      }
    );
  });

  ipcMain.handle('game:importTaskHistoryFromFolder', async () => {
    const chosen = await logWatcher?.chooseLogsFolderForImport(mainWindow);
    if (!chosen) {
      return {
        events: [],
        sessionsScanned: 0,
        earliestSessionDate: null,
        latestSessionDate: null,
        canceled: true,
      };
    }
    return logWatcher!.syncHistoricalTasks(0, chosen);
  });

  ipcMain.handle('ocr:recognize', async (_event, pngDataUrl: string, digitsOnly = false) => {
    return recognizePngDataUrl(pngDataUrl, Boolean(digitsOnly));
  });

  ipcMain.handle('ocr:recognizeBatch', async (_event, items: OcrBatchRequest[]) => {
    return recognizeBatch(items);
  });

  ipcMain.handle('icons:getBatchDataUrls', async (_event, entries: IconCacheRequest[]) => {
    return getBatchIconDataUrls(entries);
  });

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return { isMaximized: false, isAlwaysOnTop: false };
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return {
      isMaximized: mainWindow.isMaximized(),
      isAlwaysOnTop: mainWindow.isAlwaysOnTop(),
    };
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('window:getState', () => ({
    isMaximized: mainWindow?.isMaximized() ?? false,
    isAlwaysOnTop: mainWindow?.isAlwaysOnTop() ?? false,
  }));

  ipcMain.handle('window:toggleAlwaysOnTop', () => {
    if (!mainWindow) return { isMaximized: false, isAlwaysOnTop: false };
    const next = !mainWindow.isAlwaysOnTop();
    mainWindow.setAlwaysOnTop(next, 'floating');
    const state = { isMaximized: mainWindow.isMaximized(), isAlwaysOnTop: mainWindow.isAlwaysOnTop() };
    mainWindow.webContents.send('window:stateChanged', state);
    return state;
  });
}

function migrateLegacyUserData(): void {
  try {
    const currentDir = app.getPath('userData');
    const legacyDir = path.join(app.getPath('appData'), 'tarkov-tactical-companion');
    if (legacyDir === currentDir || !fs.existsSync(legacyDir)) return;
    if (fs.existsSync(path.join(currentDir, 'profile-state.json'))) return;

    fs.mkdirSync(currentDir, { recursive: true });

    const legacyProfile = path.join(legacyDir, 'profile-state.json');
    if (fs.existsSync(legacyProfile)) {
      try {
        fs.copyFileSync(legacyProfile, path.join(currentDir, 'profile-state.json'));
      } catch {
        // ignore individual copy errors
      }
    }

    for (const sub of ['data-cache', 'icon-cache', 'tessdata-cache']) {
      const src = path.join(legacyDir, sub);
      const dst = path.join(currentDir, sub);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        try {
          fs.cpSync(src, dst, { recursive: true, force: false });
        } catch {
          // ignore individual cache copy errors
        }
      }
    }
  } catch {
    // never block app startup on migration
  }
}

app.whenReady().then(async () => {
  migrateLegacyUserData();
  if (isOcrSmokeTest) {
    try {
      // Minimal valid 1x1 white PNG
      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const res = await recognizePngDataUrl(tinyPng);
      console.log(`[ocr-smoke-test] OK (text="${res.text}", conf=${res.confidence.toFixed(2)})`);
      await shutdownOcrWorker();
      app.exit(0);
    } catch (err) {
      console.error('[ocr-smoke-test] FAILED:', err);
      await shutdownOcrWorker();
      app.exit(1);
    }
    return;
  }

  const initialState = await loadPersistedState();
  screenshotWatcher = new ScreenshotWatcherService(
    (pin) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('screenshot:detected', pin);
      }
    },
    (rawFile) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('screenshot:rawDetected', rawFile);
      }
    }
  );
  screenshotWatcher.start(initialState.customScreenshotsDir);
  syncScreenshotCleanup(initialState.screenshotCleanup);

  logWatcher = new LogWatcherService(
    (liveState) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('game:liveStateChanged', liveState);
      }
    },
    (taskEvent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('game:taskEvent', taskEvent);
      }
    }
  );
  logWatcher.start(initialState.customLogsDir).catch(() => {});

  registerIpcHandlers();
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  screenshotWatcher?.stop();
  logWatcher?.stop();
  shutdownOcrWorker().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
