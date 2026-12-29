import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import {
  createDefaultPersistedState,
  createDefaultProfile,
  type PersistedAppState,
  type PlayerProfile,
  type StashGridRegion,
} from '../src/types/tarkov';

function getProfileFilePath(): string {
  return path.join(app.getPath('userData'), 'profile-state.json');
}

function normalizeProfile(raw: any): PlayerProfile {
  const def = createDefaultProfile();
  if (!raw || typeof raw !== 'object') return def;
  return {
    playerLevel:
      typeof raw.playerLevel === 'number' && Number.isFinite(raw.playerLevel)
        ? Math.max(1, Math.min(79, Math.round(raw.playerLevel)))
        : def.playerLevel,
    faction: raw.faction === 'BEAR' ? 'BEAR' : 'USEC',
    traderLevels: { ...def.traderLevels, ...(raw.traderLevels && typeof raw.traderLevels === 'object' ? raw.traderLevels : {}) },
    completedTaskIds: Array.isArray(raw.completedTaskIds) ? raw.completedTaskIds.filter((x: unknown): x is string => typeof x === 'string') : [],
    completedObjectiveIds: Array.isArray(raw.completedObjectiveIds)
      ? raw.completedObjectiveIds.filter((x: unknown): x is string => typeof x === 'string')
      : [],
    activeTaskIds: Array.isArray(raw.activeTaskIds)
      ? Array.from(new Set(raw.activeTaskIds.filter((x: unknown): x is string => typeof x === 'string')))
      : [],
    pinnedTaskIds: Array.isArray(raw.pinnedTaskIds) ? raw.pinnedTaskIds.filter((x: unknown): x is string => typeof x === 'string') : [],
    collectedItems: raw.collectedItems && typeof raw.collectedItems === 'object' ? { ...raw.collectedItems } : {},
    ownedKeyIds: Array.isArray(raw.ownedKeyIds) ? raw.ownedKeyIds.filter((x: unknown): x is string => typeof x === 'string') : [],
    hideoutLevels: raw.hideoutLevels && typeof raw.hideoutLevels === 'object' ? { ...raw.hideoutLevels } : {},
    hideoutManagementLevel:
      typeof raw.hideoutManagementLevel === 'number' && Number.isFinite(raw.hideoutManagementLevel)
        ? Math.max(0, Math.min(51, Math.round(raw.hideoutManagementLevel)))
        : 0,
  };
}

function normalizeStashGrid(raw: any): StashGridRegion | null {
  if (!raw || typeof raw !== 'object') return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const width = Number(raw.width);
  const height = Number(raw.height);
  const cols = Number(raw.cols);
  const rows = Number(raw.rows);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0.05 ||
    height <= 0.05
  ) {
    return null;
  }
  return {
    x: Math.max(0, Math.min(0.95, x)),
    y: Math.max(0, Math.min(0.95, y)),
    width: Math.max(0.05, Math.min(1, width)),
    height: Math.max(0.05, Math.min(1, height)),
    cols: Number.isFinite(cols) ? Math.max(1, Math.min(20, Math.round(cols))) : 10,
    rows: Number.isFinite(rows) ? Math.max(1, Math.min(40, Math.round(rows))) : 12,
  };
}

function normalizeState(raw: any): PersistedAppState {
  if (!raw || typeof raw !== 'object') return createDefaultPersistedState();
  return {
    version: 1,
    activeGameMode: raw.activeGameMode === 'pve' ? 'pve' : 'regular',
    customScreenshotsDir:
      typeof raw.customScreenshotsDir === 'string' && raw.customScreenshotsDir.trim()
        ? raw.customScreenshotsDir.trim()
        : null,
    customLogsDir:
      typeof raw.customLogsDir === 'string' && raw.customLogsDir.trim()
        ? raw.customLogsDir.trim()
        : null,
    stashGridCalibration: normalizeStashGrid(raw.stashGridCalibration),
    profiles: {
      regular: normalizeProfile(raw.profiles?.regular),
      pve: normalizeProfile(raw.profiles?.pve),
    },
  };
}

export async function loadPersistedState(): Promise<PersistedAppState> {
  const filePath = getProfileFilePath();
  try {
    const raw = await fsp.readFile(filePath, 'utf8');
    return normalizeState(JSON.parse(raw));
  } catch {
    return createDefaultPersistedState();
  }
}

let saveQueue: Promise<void> = Promise.resolve();

export async function savePersistedState(state: PersistedAppState): Promise<void> {
  const filePath = getProfileFilePath();
  const normalized = normalizeState(state);
  const run = async () => {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await fsp.writeFile(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
    await fsp.rename(tmpPath, filePath);
  };
  saveQueue = saveQueue.then(run, run);
  return saveQueue;
}

export async function exportProfileBackup(
  win: BrowserWindow | null,
  state: PersistedAppState
): Promise<{ ok: boolean; filePath?: string; canceled?: boolean }> {
  const dateTag = new Date().toISOString().slice(0, 10);
  const options = {
    title: 'Export Tarkov Tactical Companion Backup',
    defaultPath: `tarkov-companion-backup-${dateTag}.json`,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  };
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  await fsp.writeFile(result.filePath, JSON.stringify(normalizeState(state), null, 2), 'utf8');
  return { ok: true, filePath: result.filePath };
}

export async function importProfileBackup(
  win: BrowserWindow | null
): Promise<{ ok: boolean; state?: PersistedAppState; filePath?: string; canceled?: boolean; error?: string }> {
  const options = {
    title: 'Import Tarkov Tactical Companion Backup',
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    properties: ['openFile' as const],
  };
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) {
    return { ok: false, canceled: true };
  }
  try {
    const raw = await fsp.readFile(result.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.profiles) {
      return { ok: false, error: 'Invalid backup file: missing profiles data.' };
    }
    const state = normalizeState(parsed);
    await savePersistedState(state);
    return { ok: true, state, filePath: result.filePaths[0] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
