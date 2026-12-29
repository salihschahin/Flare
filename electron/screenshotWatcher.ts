import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import {
  createDefaultScreenshotCleanupConfig,
  type ParsedScreenshotPin,
  type RawScreenshotFile,
  type ScreenshotCleanupConfig,
  type ScreenshotCleanupResult,
  type ScreenshotFolderStats,
  type WatcherStatus,
} from '../src/types/tarkov';
import {
  isEftScreenshotFilename,
  selectScreenshotsForCleanup,
  type ScreenshotCandidateFile,
} from '../src/utils/screenshotCleanup';
import { parseTarkovScreenshotFilename } from '../src/utils/screenshotParser';

export type ScreenshotCallback = (pin: ParsedScreenshotPin) => void;
export type RawScreenshotCallback = (file: RawScreenshotFile) => void;
export type AutoCleanupCallback = (result: ScreenshotCleanupResult) => void;

export class ScreenshotWatcherService {
  private watcher: fs.FSWatcher | null = null;
  private customDir: string | null = null;
  private activeDir = '';
  private watching = false;
  private lastError: string | undefined;
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private seenKeys = new Set<string>();
  private onDetected: ScreenshotCallback;
  private onRawScreenshot?: RawScreenshotCallback;
  private cleanupConfig: ScreenshotCleanupConfig = createDefaultScreenshotCleanupConfig();
  private cleanupTimer: NodeJS.Timeout | null = null;
  private cleanupStartupTimer: NodeJS.Timeout | null = null;
  private cleanupInFlight = false;
  private onAutoCleanup?: AutoCleanupCallback;
  private lastCleanupAt: number | null = null;
  private lastDeletedCount = 0;
  private lastFreedBytes = 0;

  constructor(onDetected: ScreenshotCallback, onRawScreenshot?: RawScreenshotCallback) {
    this.onDetected = onDetected;
    this.onRawScreenshot = onRawScreenshot;
  }

  getDefaultDirectory(): string {
    return path.join(app.getPath('documents'), 'Escape from Tarkov', 'Screenshots');
  }

  getStatus(): WatcherStatus {
    const dir = this.customDir || this.getDefaultDirectory();
    const exists = fs.existsSync(dir);
    return {
      watching: this.watching,
      directory: dir,
      defaultDirectory: this.getDefaultDirectory(),
      isCustom: Boolean(this.customDir),
      exists,
      error: this.lastError,
    };
  }

  private stopFileWatcher(): void {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    this.watching = false;
  }

  start(customDir: string | null): WatcherStatus {
    this.stopFileWatcher();
    this.customDir = customDir;
    this.activeDir = customDir || this.getDefaultDirectory();
    this.lastError = undefined;

    if (!fs.existsSync(this.activeDir)) {
      this.watching = false;
      this.lastError = 'Folder does not exist yet';
      return this.getStatus();
    }

    try {
      this.watcher = fs.watch(this.activeDir, { persistent: false }, (eventType, filename) => {
        if (!filename) return;
        const lower = filename.toLowerCase();
        if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) {
          return;
        }
        if (eventType !== 'rename' && eventType !== 'change') return;

        const existingTimer = this.debounceTimers.get(filename);
        if (existingTimer) clearTimeout(existingTimer);

        const timer = setTimeout(() => {
          this.debounceTimers.delete(filename);
          this.handleFileEvent(filename).catch(() => {});
        }, 180);

        this.debounceTimers.set(filename, timer);
      });

      this.watcher.on('error', (err) => {
        this.lastError = err.message;
        this.watching = false;
      });

      this.watching = true;
    } catch (err) {
      this.watching = false;
      this.lastError = err instanceof Error ? err.message : String(err);
    }

    return this.getStatus();
  }

  private async handleFileEvent(filename: string): Promise<void> {
    const fullPath = path.join(this.activeDir, filename);
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(fullPath);
      if (!stat.isFile()) return;
    } catch {
      return;
    }

    const dedupeKey = `${filename}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
    if (this.seenKeys.has(dedupeKey)) return;
    this.seenKeys.add(dedupeKey);
    if (this.seenKeys.size > 200) {
      const first = this.seenKeys.values().next().value;
      if (first) this.seenKeys.delete(first);
    }

    const parsed = parseTarkovScreenshotFilename(filename, {
      filePath: fullPath,
      mtimeMs: stat.mtimeMs,
      source: 'watcher',
    });

    if (this.onRawScreenshot) {
      this.onRawScreenshot({
        filename,
        filePath: fullPath,
        mtimeMs: stat.mtimeMs,
        hasRaidCoords: Boolean(parsed),
      });
    }

    if (parsed) {
      this.onDetected(parsed);
    }
  }

  async listRecentScreenshotFiles(limit = 12): Promise<RawScreenshotFile[]> {
    const dir = this.customDir || this.getDefaultDirectory();
    if (!fs.existsSync(dir)) return [];

    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const candidates: Array<{ name: string; fullPath: string; mtimeMs: number }> = [];

      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const lower = entry.name.toLowerCase();
        if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) continue;
        const fullPath = path.join(dir, entry.name);
        try {
          const st = await fsp.stat(fullPath);
          candidates.push({ name: entry.name, fullPath, mtimeMs: st.mtimeMs });
        } catch {
          // ignore unreadable file
        }
      }

      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return candidates.slice(0, limit).map((c) => {
        const parsed = parseTarkovScreenshotFilename(c.name, {
          filePath: c.fullPath,
          mtimeMs: c.mtimeMs,
          source: 'scan',
        });
        return {
          filename: c.name,
          filePath: c.fullPath,
          mtimeMs: c.mtimeMs,
          hasRaidCoords: Boolean(parsed),
        };
      });
    } catch {
      return [];
    }
  }

  async readScreenshotAsDataUrl(filePath: string): Promise<string | null> {
    if (typeof filePath !== 'string' || !filePath.trim()) return null;
    const lower = filePath.toLowerCase();
    if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) {
      return null;
    }
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) return null;
      const buf = await fsp.readFile(filePath);
      const mime = lower.endsWith('.png') ? 'image/png' : 'image/jpeg';
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  async scanLatestScreenshots(limit = 15): Promise<ParsedScreenshotPin[]> {
    const dir = this.customDir || this.getDefaultDirectory();
    if (!fs.existsSync(dir)) return [];

    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const candidates: Array<{ name: string; fullPath: string; mtimeMs: number }> = [];

      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const lower = entry.name.toLowerCase();
        if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg')) continue;
        const fullPath = path.join(dir, entry.name);
        try {
          const st = await fsp.stat(fullPath);
          candidates.push({ name: entry.name, fullPath, mtimeMs: st.mtimeMs });
        } catch {
          // ignore unreadable file
        }
      }

      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      const pins: ParsedScreenshotPin[] = [];

      for (const c of candidates) {
        const parsed = parseTarkovScreenshotFilename(c.name, {
          filePath: c.fullPath,
          mtimeMs: c.mtimeMs,
          source: 'scan',
        });
        if (parsed) {
          pins.push(parsed);
          if (pins.length >= limit) break;
        }
      }

      return pins;
    } catch {
      return [];
    }
  }

  async chooseFolder(win: BrowserWindow | null): Promise<string | null> {
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Select Escape from Tarkov Screenshots Folder',
          defaultPath: fs.existsSync(this.activeDir) ? this.activeDir : app.getPath('documents'),
          properties: ['openDirectory'],
        })
      : await dialog.showOpenDialog({
          title: 'Select Escape from Tarkov Screenshots Folder',
          properties: ['openDirectory'],
        });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  }

  private async scanFolderCandidates(): Promise<{ dir: string; files: ScreenshotCandidateFile[] }> {
    const dir = this.customDir || this.getDefaultDirectory();
    if (!fs.existsSync(dir)) return { dir, files: [] };

    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const files: ScreenshotCandidateFile[] = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (!isEftScreenshotFilename(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        try {
          const st = await fsp.stat(fullPath);
          if (!st.isFile()) continue;
          files.push({
            filename: entry.name,
            fullPath,
            mtimeMs: st.mtimeMs,
            sizeBytes: st.size,
          });
        } catch {
          // ignore unreadable or concurrently removed files
        }
      }
      return { dir, files };
    } catch {
      return { dir, files: [] };
    }
  }

  async getFolderStats(overrideConfig?: ScreenshotCleanupConfig): Promise<ScreenshotFolderStats> {
    const cfg = overrideConfig ?? this.cleanupConfig;
    const { files } = await this.scanFolderCandidates();
    const totalBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);
    const eligible = selectScreenshotsForCleanup(files, cfg, Date.now(), { ignoreAge: true });
    return {
      fileCount: files.length,
      totalBytes,
      eligibleCount: eligible.length,
      lastCleanupAt: this.lastCleanupAt,
      lastDeletedCount: this.lastDeletedCount,
      lastFreedBytes: this.lastFreedBytes,
    };
  }

  async runCleanup(
    overrideConfig?: ScreenshotCleanupConfig,
    options?: { ignoreAge?: boolean }
  ): Promise<ScreenshotCleanupResult> {
    const ranAt = Date.now();
    if (this.cleanupInFlight) {
      return { ok: false, deletedCount: 0, freedBytes: 0, skippedCount: 0, errors: ['Cleanup already in progress'], ranAt };
    }
    this.cleanupInFlight = true;
    try {
      const cfg = overrideConfig ?? this.cleanupConfig;
      const { dir, files } = await this.scanFolderCandidates();
      if (!fs.existsSync(dir)) {
        return { ok: true, deletedCount: 0, freedBytes: 0, skippedCount: 0, errors: [], ranAt };
      }

      const targets = selectScreenshotsForCleanup(files, cfg, ranAt, options);
      const resolvedDir = path.resolve(dir);
      let deletedCount = 0;
      let freedBytes = 0;
      const errors: string[] = [];

      for (const target of targets) {
        const resolvedFile = path.resolve(target.fullPath);
        if (path.dirname(resolvedFile).toLowerCase() !== resolvedDir.toLowerCase()) {
          continue;
        }
        try {
          if (cfg.action === 'delete') {
            await fsp.unlink(resolvedFile);
          } else {
            await shell.trashItem(resolvedFile);
          }
          deletedCount += 1;
          freedBytes += target.sizeBytes;
        } catch (err) {
          errors.push(`${target.filename}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (deletedCount > 0) {
        this.lastCleanupAt = ranAt;
        this.lastDeletedCount = deletedCount;
        this.lastFreedBytes = freedBytes;
      }

      return {
        ok: errors.length === 0,
        deletedCount,
        freedBytes,
        skippedCount: Math.max(0, files.length - deletedCount),
        errors,
        ranAt,
      };
    } finally {
      this.cleanupInFlight = false;
    }
  }

  private clearCleanupTimers(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.cleanupStartupTimer) {
      clearTimeout(this.cleanupStartupTimer);
      this.cleanupStartupTimer = null;
    }
  }

  configureCleanup(config: ScreenshotCleanupConfig, onAutoCleanup?: AutoCleanupCallback): void {
    this.cleanupConfig = { ...config };
    if (onAutoCleanup) {
      this.onAutoCleanup = onAutoCleanup;
    }
    this.clearCleanupTimers();
    if (!config.enabled) return;

    const runScheduled = async () => {
      const res = await this.runCleanup(this.cleanupConfig, { ignoreAge: false });
      if (res.deletedCount > 0 && this.onAutoCleanup) {
        this.onAutoCleanup(res);
      }
    };

    const intervalMs = Math.max(60_000, Math.min(24 * 60 * 60 * 1000, config.intervalMinutes * 60_000));
    this.cleanupStartupTimer = setTimeout(() => {
      this.cleanupStartupTimer = null;
      runScheduled().catch(() => {});
    }, 5_000);
    this.cleanupStartupTimer.unref?.();

    this.cleanupTimer = setInterval(() => {
      runScheduled().catch(() => {});
    }, intervalMs);
    this.cleanupTimer.unref?.();
  }

  stop(): void {
    this.clearCleanupTimers();
    this.stopFileWatcher();
  }
}
