import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import type {
  GameMode,
  LiveGameState,
  LiveTaskLogEvent,
  LogWatcherStatus,
  TaskHistorySyncResult,
} from '../src/types/tarkov';
import {
  createInitialLiveGameState,
  parseApplicationLogChunk,
  parseNotificationsLogChunk,
  parseOutputLogChunk,
  reduceLiveGameState,
} from '../src/utils/eftLogParser';

const REGISTRY_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EscapeFromTarkov',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EscapeFromTarkov',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 3932890',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 3932890',
];

const COMMON_INSTALL_DIRS = [
  'D:\\SteamLibrary\\steamapps\\common\\Escape from Tarkov',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Escape from Tarkov',
  'C:\\Battlestate Games\\EFT',
  'D:\\Battlestate Games\\EFT',
  'E:\\SteamLibrary\\steamapps\\common\\Escape from Tarkov',
];

function execFileAsync(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err) {
        resolve('');
        return;
      }
      resolve(String(stdout ?? ''));
    });
  });
}

async function queryInstallLocation(regKey: string): Promise<string | null> {
  const out = await execFileAsync('reg', ['query', regKey, '/v', 'InstallLocation']);
  if (!out) return null;
  const m = /InstallLocation\s+REG_SZ\s+(.+)/i.exec(out);
  return m ? m[1].trim() : null;
}

export async function detectDefaultEftLogsDir(): Promise<string | null> {
  if (process.platform !== 'win32') return null;

  const candidates: string[] = [];
  for (const key of REGISTRY_KEYS) {
    const loc = await queryInstallLocation(key);
    if (loc) candidates.push(loc);
  }
  candidates.push(...COMMON_INSTALL_DIRS);

  const seen = new Set<string>();
  for (const base of candidates) {
    const normalized = path.normalize(base);
    if (seen.has(normalized.toLowerCase())) continue;
    seen.add(normalized.toLowerCase());

    // Steam EFT stores logs in build\Logs; BSG Launcher stores logs in Logs
    for (const sub of [path.join(normalized, 'build', 'Logs'), path.join(normalized, 'Logs')]) {
      if (fs.existsSync(sub)) return sub;
    }
  }

  return null;
}

async function checkEftProcessRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const out = await execFileAsync('tasklist', ['/FI', 'IMAGENAME eq EscapeFromTarkov.exe', '/NH']);
  return out.toLowerCase().includes('escapefromtarkov.exe');
}

async function readNewBytes(filePath: string, fromOffset: number): Promise<{ text: string; nextOffset: number }> {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) return { text: '', nextOffset: fromOffset };
    if (stat.size < fromOffset) {
      // File rotated or truncated
      fromOffset = 0;
    }
    if (stat.size === fromOffset) return { text: '', nextOffset: fromOffset };

    const length = stat.size - fromOffset;
    const handle = await fsp.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buf, 0, length, fromOffset);
      return {
        text: buf.subarray(0, bytesRead).toString('utf8'),
        nextOffset: fromOffset + bytesRead,
      };
    } finally {
      await handle.close();
    }
  } catch {
    return { text: '', nextOffset: fromOffset };
  }
}

export class LogWatcherService {
  private state: LiveGameState = createInitialLiveGameState();
  private customDir: string | null = null;
  private detectedDir: string | null = null;
  private activeDir: string | null = null;
  private activeSessionFolder: string | null = null;
  private watching = false;
  private lastError: string | undefined;

  private dirWatcher: fs.FSWatcher | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private processTimer: NodeJS.Timeout | null = null;

  private fileOffsets = new Map<string, number>();
  private appLineRemainder = '';
  private notifRemainder = '';
  private seenTaskEventIds = new Set<string>();
  private outputTail = '';
  private isPolling = false;
  private pollQueued = false;

  private onStateChanged: (state: LiveGameState) => void;
  private onTaskEvent: (event: LiveTaskLogEvent) => void;

  constructor(
    onStateChanged: (state: LiveGameState) => void,
    onTaskEvent: (event: LiveTaskLogEvent) => void
  ) {
    this.onStateChanged = onStateChanged;
    this.onTaskEvent = onTaskEvent;
  }

  getState(): LiveGameState {
    return { ...this.state };
  }

  getStatus(): LogWatcherStatus {
    const dir = this.customDir || this.detectedDir;
    const exists = Boolean(dir && fs.existsSync(dir));
    return {
      watching: this.watching,
      directory: dir,
      detectedDirectory: this.detectedDir,
      isCustom: Boolean(this.customDir),
      exists,
      activeSessionFolder: this.activeSessionFolder,
      error: this.lastError,
    };
  }

  private emitState(): void {
    this.state = {
      ...this.state,
      logsDirectory: this.activeDir,
      activeSessionFolder: this.activeSessionFolder,
      watching: this.watching,
      error: this.lastError,
    };
    this.onStateChanged(this.getState());
  }

  async start(customDir: string | null): Promise<LogWatcherStatus> {
    this.stop();
    this.customDir = customDir;
    this.lastError = undefined;

    if (!this.detectedDir) {
      this.detectedDir = await detectDefaultEftLogsDir();
    }
    this.activeDir = this.customDir || this.detectedDir;

    const running = await checkEftProcessRunning();
    this.state = {
      ...createInitialLiveGameState(),
      gameRunning: running,
      phase: running ? 'menus' : 'offline',
      logsDirectory: this.activeDir,
    };

    if (!this.activeDir || !fs.existsSync(this.activeDir)) {
      this.watching = false;
      this.lastError = this.activeDir
        ? 'Logs folder does not exist'
        : 'EFT installation Logs folder not detected automatically';
      this.emitState();
      this.startProcessPolling();
      return this.getStatus();
    }

    await this.attachLatestSession(true);

    try {
      this.dirWatcher = fs.watch(this.activeDir, { persistent: false }, () => {
        this.pollLatestSession().catch(() => {});
      });
      this.dirWatcher.on('error', (err) => {
        this.lastError = err.message;
        this.watching = false;
        this.emitState();
      });
      this.watching = true;
    } catch (err) {
      this.watching = false;
      this.lastError = err instanceof Error ? err.message : String(err);
    }

    this.pollTimer = setInterval(() => {
      this.pollLatestSession().catch(() => {});
    }, 2500);

    this.startProcessPolling();
    this.emitState();
    return this.getStatus();
  }

  private startProcessPolling(): void {
    if (this.processTimer) clearInterval(this.processTimer);
    this.processTimer = setInterval(async () => {
      const running = await checkEftProcessRunning();
      if (running !== this.state.gameRunning) {
        if (!running) {
          this.state = {
            ...this.state,
            gameRunning: false,
            phase: 'offline',
            raidStartedAt: null,
            phaseUpdatedAt: Date.now(),
          };
        } else {
          this.state = {
            ...this.state,
            gameRunning: true,
            phase: this.state.phase === 'offline' ? 'menus' : this.state.phase,
            phaseUpdatedAt: Date.now(),
          };
        }
        this.emitState();
      }
    }, 5000);
  }

  private async findSessionFolders(
    limit = 0,
    targetDir?: string
  ): Promise<Array<{ name: string; fullPath: string; mtimeMs: number }>> {
    const dir = targetDir ?? this.activeDir;
    if (!dir || !fs.existsSync(dir)) return [];
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const dirs: Array<{ name: string; fullPath: string; mtimeMs: number }> = [];
      for (const e of entries) {
        if (!e.isDirectory() || !e.name.startsWith('log_')) continue;
        const fullPath = path.join(dir, e.name);
        try {
          const st = await fsp.stat(fullPath);
          dirs.push({ name: e.name, fullPath, mtimeMs: st.mtimeMs });
        } catch {
          // ignore
        }
      }
      dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return limit > 0 ? dirs.slice(0, limit) : dirs;
    } catch {
      return [];
    }
  }

  private extractSessionDateLabel(folderName: string, mtimeMs: number): string {
    const m = /^log_(\d{4})\.(\d{2})\.(\d{2})/.exec(folderName);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return new Date(mtimeMs).toISOString().slice(0, 10);
  }

  private async detectSessionMode(sessionPath: string, files: string[]): Promise<GameMode | null> {
    // Prefer application_*.log `Session mode:` line
    for (const f of files) {
      const lower = f.toLowerCase();
      if (!lower.includes('application') || !lower.endsWith('.log')) continue;
      try {
        const content = await fsp.readFile(path.join(sessionPath, f), 'utf8');
        const m = /Session mode:\s*([^\s|]+)/i.exec(content);
        if (m) {
          const raw = m[1].toLowerCase();
          if (raw === 'pve') return 'pve';
          if (raw === 'regular' || raw === 'pvp') return 'regular';
        }
      } catch {
        // ignore
      }
    }

    // Fallback: inspect backend_*.log gateway URLs (`gw-pve` vs `gw-pvp`)
    for (const f of files) {
      const lower = f.toLowerCase();
      if (!lower.includes('backend') || !lower.endsWith('.log')) continue;
      try {
        const content = await fsp.readFile(path.join(sessionPath, f), 'utf8');
        if (/gw-pve\.escapefromtarkov\.com|vhost=pve/i.test(content)) return 'pve';
        if (/gw-pvp\.escapefromtarkov\.com|vhost=pvp/i.test(content)) return 'regular';
      } catch {
        // ignore
      }
    }

    return null;
  }

  private async attachLatestSession(initial: boolean): Promise<void> {
    const sessions = await this.findSessionFolders(1);
    if (sessions.length === 0) return;

    const latest = sessions[0];
    if (latest.fullPath === this.activeSessionFolder && !initial) return;

    this.activeSessionFolder = latest.fullPath;
    this.fileOffsets.clear();
    this.appLineRemainder = '';
    this.notifRemainder = '';
    this.outputTail = '';

    const files = await fsp.readdir(latest.fullPath).catch(() => [] as string[]);

    for (const f of files) {
      const lower = f.toLowerCase();
      if (!lower.endsWith('.log')) continue;
      const fullPath = path.join(latest.fullPath, f);

      if (!initial) {
        // Newly created session dir after EFT launched: read from byte 0 so Session mode & early events aren't missed
        this.fileOffsets.set(fullPath, 0);
      } else if (this.state.gameRunning && lower.includes('application')) {
        // Reconstruct live session state from current application log
        const res = await readNewBytes(fullPath, 0);
        this.fileOffsets.set(fullPath, res.nextOffset);
        const appEvents = parseApplicationLogChunk(res.text);
        for (const ev of appEvents) {
          this.state = reduceLiveGameState(this.state, ev);
        }
      } else {
        // Seek to EOF for notifications/output (or all files when game is offline)
        const st = await fsp.stat(fullPath).catch(() => null);
        this.fileOffsets.set(fullPath, st ? st.size : 0);
      }
    }
  }

  private async pollLatestSession(): Promise<void> {
    if (this.isPolling) {
      this.pollQueued = true;
      return;
    }
    this.isPolling = true;
    try {
      do {
        this.pollQueued = false;
        await this.pollLatestSessionInner();
      } while (this.pollQueued);
    } finally {
      this.isPolling = false;
    }
  }

  private async pollLatestSessionInner(): Promise<void> {
    if (!this.activeDir || !fs.existsSync(this.activeDir)) return;

    const sessions = await this.findSessionFolders(1);
    if (sessions.length > 0 && sessions[0].fullPath !== this.activeSessionFolder) {
      await this.attachLatestSession(false);
      this.emitState();
    }

    if (!this.activeSessionFolder) return;

    const files = await fsp.readdir(this.activeSessionFolder).catch(() => [] as string[]);
    let stateChanged = false;

    for (const f of files) {
      const lower = f.toLowerCase();
      if (!lower.endsWith('.log')) continue;
      const fullPath = path.join(this.activeSessionFolder, f);

      if (lower.includes('application')) {
        const prevOffset = this.fileOffsets.get(fullPath) ?? 0;
        const { text, nextOffset } = await readNewBytes(fullPath, prevOffset);
        this.fileOffsets.set(fullPath, nextOffset);
        if (!text) continue;

        const combinedApp = this.appLineRemainder + text;
        const lastNl = combinedApp.lastIndexOf('\n');
        let completeText = '';
        if (lastNl === -1) {
          this.appLineRemainder = combinedApp;
        } else {
          completeText = combinedApp.slice(0, lastNl + 1);
          this.appLineRemainder = combinedApp.slice(lastNl + 1);
        }
        if (!completeText) continue;

        const events = parseApplicationLogChunk(completeText);
        for (const ev of events) {
          this.state = reduceLiveGameState(this.state, ev);
          stateChanged = true;
        }
      } else if (lower.includes('notifications')) {
        const prevOffset = this.fileOffsets.get(fullPath) ?? 0;
        const { text, nextOffset } = await readNewBytes(fullPath, prevOffset);
        this.fileOffsets.set(fullPath, nextOffset);
        if (!text) continue;

        const combined = this.notifRemainder + text;
        const parsed = parseNotificationsLogChunk(combined);
        this.notifRemainder = parsed.remainder;

        if (parsed.matchOver) {
          this.state = reduceLiveGameState(this.state, { kind: 'match_over', timeMs: Date.now() });
          stateChanged = true;
        }

        for (const ev of parsed.taskEvents) {
          if (this.seenTaskEventIds.has(ev.id)) continue;
          this.seenTaskEventIds.add(ev.id);
          if (this.seenTaskEventIds.size > 500) {
            const first = this.seenTaskEventIds.values().next().value;
            if (first) this.seenTaskEventIds.delete(first);
          }
          this.onTaskEvent(ev);
        }
      } else if (lower.includes('output')) {
        const prevOffset = this.fileOffsets.get(fullPath) ?? 0;
        const { text, nextOffset } = await readNewBytes(fullPath, prevOffset);
        this.fileOffsets.set(fullPath, nextOffset);
        if (!text) continue;

        const combined = this.outputTail + text;
        if (parseOutputLogChunk(combined)) {
          this.outputTail = '';
          if (this.state.phase === 'in_raid' || this.state.phase === 'starting') {
            this.state = reduceLiveGameState(this.state, { kind: 'raid_stopping', timeMs: Date.now() });
            stateChanged = true;
          }
        } else {
          this.outputTail = combined.slice(-31);
        }
      }
    }

    if (stateChanged) {
      if (!this.state.gameRunning) {
        this.state.gameRunning = true;
      }
      this.emitState();
    }
  }

  async syncHistoricalTasks(maxSessions = 0, targetDir?: string): Promise<TaskHistorySyncResult> {
    const dir = targetDir ?? this.activeDir;
    const sessions = await this.findSessionFolders(maxSessions, targetDir);
    // Process oldest -> newest so chronological task state resolves cleanly
    const ordered = [...sessions].reverse();
    const events: LiveTaskLogEvent[] = [];
    const dedupe = new Set<string>();

    const earliestSessionDate =
      ordered.length > 0 ? this.extractSessionDateLabel(ordered[0].name, ordered[0].mtimeMs) : null;
    const latestSessionDate =
      ordered.length > 0
        ? this.extractSessionDateLabel(
            ordered[ordered.length - 1].name,
            ordered[ordered.length - 1].mtimeMs
          )
        : null;

    for (const session of ordered) {
      const files = await fsp.readdir(session.fullPath).catch(() => [] as string[]);
      const notifFiles = files.filter(
        (f) => f.toLowerCase().includes('notifications') && f.toLowerCase().endsWith('.log')
      );
      if (notifFiles.length === 0) continue;

      const sessionMode = await this.detectSessionMode(session.fullPath, files);
      for (const f of notifFiles) {
        const fullPath = path.join(session.fullPath, f);
        try {
          const content = await fsp.readFile(fullPath, 'utf8');
          const parsed = parseNotificationsLogChunk(content);
          for (const ev of parsed.taskEvents) {
            const key = `${sessionMode ?? 'any'}:${ev.id}`;
            if (dedupe.has(key)) continue;
            dedupe.add(key);
            events.push({
              ...ev,
              gameMode: sessionMode,
            });
          }
        } catch {
          // ignore unreadable file
        }
      }
    }

    events.sort((a, b) => a.detectedAt - b.detectedAt);
    return {
      events,
      sessionsScanned: ordered.length,
      earliestSessionDate,
      latestSessionDate,
      directory: dir,
    };
  }

  async chooseLogsFolderForImport(win: BrowserWindow | null): Promise<string | null> {
    const defaultPath =
      this.activeDir && fs.existsSync(this.activeDir) ? this.activeDir : app.getPath('documents');
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Select Older / Archived EFT Logs Folder',
          defaultPath,
          properties: ['openDirectory'],
        })
      : await dialog.showOpenDialog({
          title: 'Select Older / Archived EFT Logs Folder',
          properties: ['openDirectory'],
        });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  }

  async chooseFolder(win: BrowserWindow | null): Promise<string | null> {
    const defaultPath =
      this.activeDir && fs.existsSync(this.activeDir) ? this.activeDir : app.getPath('documents');
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Select Escape from Tarkov Logs Folder',
          defaultPath,
          properties: ['openDirectory'],
        })
      : await dialog.showOpenDialog({
          title: 'Select Escape from Tarkov Logs Folder',
          properties: ['openDirectory'],
        });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  }

  stop(): void {
    if (this.dirWatcher) {
      this.dirWatcher.close();
      this.dirWatcher = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.processTimer) {
      clearInterval(this.processTimer);
      this.processTimer = null;
    }
    this.watching = false;
  }
}
