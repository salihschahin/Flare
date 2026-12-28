import path from 'node:path';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { getGameBundle, refreshPricesOnly } from './dataService';
import { LogWatcherService } from './logWatcher';
import { ScreenshotWatcherService } from './screenshotWatcher';
import {
  exportProfileBackup,
  importProfileBackup,
  loadPersistedState,
  savePersistedState,
} from './storageService';
import type { GameMode, PersistedAppState } from '../src/types/tarkov';

const isSmokeTest = process.argv.includes('--smoke-test');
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
    title: 'Tarkov Tactical Companion',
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
  if (devUrl && isDev) {
    win.loadURL(devUrl);
  } else {
    const rendererPath = path.join(__dirname, '..', '..', 'dist', 'index.html');
    win.loadFile(rendererPath);
  }

  win.once('ready-to-show', () => {
    if (!isSmokeTest) {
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

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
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
    return true;
  });

  ipcMain.handle('storage:exportBackup', async (_event, state: PersistedAppState) => {
    return exportProfileBackup(mainWindow, state);
  });

  ipcMain.handle('storage:importBackup', async () => {
    const res = await importProfileBackup(mainWindow);
    if (res.ok && res.state) {
      screenshotWatcher?.start(res.state.customScreenshotsDir);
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

  ipcMain.handle('game:syncTaskHistory', async (_event, maxSessions = 30) => {
    return (await logWatcher?.syncHistoricalTasks(Number(maxSessions) || 30)) ?? {
      events: [],
      sessionsScanned: 0,
    };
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

app.whenReady().then(async () => {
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
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
