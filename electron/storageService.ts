import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import { createDefaultPersistedState, type PersistedAppState } from '../src/types/tarkov';
import { normalizePersistedState } from '../src/utils/profileState';

function getProfileFilePath(): string {
  return path.join(app.getPath('userData'), 'profile-state.json');
}

export async function loadPersistedState(): Promise<PersistedAppState> {
  const filePath = getProfileFilePath();
  try {
    const raw = await fsp.readFile(filePath, 'utf8');
    return normalizePersistedState(JSON.parse(raw));
  } catch {
    return createDefaultPersistedState();
  }
}

let saveQueue: Promise<void> = Promise.resolve();

export async function savePersistedState(state: PersistedAppState): Promise<void> {
  const filePath = getProfileFilePath();
  const normalized = normalizePersistedState(state);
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
    title: 'Export Flare Backup',
    defaultPath: `flare-backup-${dateTag}.json`,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  };
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  await fsp.writeFile(result.filePath, JSON.stringify(normalizePersistedState(state), null, 2), 'utf8');
  return { ok: true, filePath: result.filePath };
}

export async function importProfileBackup(
  win: BrowserWindow | null
): Promise<{ ok: boolean; state?: PersistedAppState; filePath?: string; canceled?: boolean; error?: string }> {
  const options = {
    title: 'Import Flare Backup',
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
    const state = normalizePersistedState(parsed);
    await savePersistedState(state);
    return { ok: true, state, filePath: result.filePaths[0] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
