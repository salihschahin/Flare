import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { ParsedScreenshotPin, RawScreenshotFile, WatcherStatus } from '../src/types/tarkov';
import { parseTarkovScreenshotFilename } from '../src/utils/screenshotParser';

export type ScreenshotCallback = (pin: ParsedScreenshotPin) => void;
export type RawScreenshotCallback = (file: RawScreenshotFile) => void;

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

  start(customDir: string | null): WatcherStatus {
    this.stop();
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

  stop(): void {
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
}
