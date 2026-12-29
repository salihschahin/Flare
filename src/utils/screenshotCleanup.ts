import type { ScreenshotCleanupConfig } from '../types/tarkov';
import { parseTarkovScreenshotFilename } from './screenshotParser';

export interface ScreenshotCandidateFile {
  filename: string;
  fullPath: string;
  mtimeMs: number;
  sizeBytes: number;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g)$/i;
const EFT_TIMESTAMP_PREFIX_REGEX = /^\d{4}-\d{2}-\d{2}\[\d{2}-\d{2}\]/;

const AUTO_MIN_GRACE_MS = 60_000;
const MANUAL_MIN_GRACE_MS = 5_000;

/**
 * Returns true only for image files whose filename matches Escape from Tarkov's
 * timestamped screenshot naming pattern (stash/tasks screenshots and in-raid coordinate pins).
 * Protects arbitrary user images from ever being deleted.
 */
export function isEftScreenshotFilename(filename: string): boolean {
  if (typeof filename !== 'string') return false;
  const base = filename.trim();
  if (!base || base.includes('/') || base.includes('\\')) return false;
  if (!IMAGE_EXT_REGEX.test(base)) return false;
  if (EFT_TIMESTAMP_PREFIX_REGEX.test(base)) return true;
  return Boolean(parseTarkovScreenshotFilename(base));
}

/**
 * Pure selector that returns which EFT screenshot files should be removed
 * for a given cleanup config and current timestamp.
 */
export function selectScreenshotsForCleanup(
  files: ScreenshotCandidateFile[],
  config: ScreenshotCleanupConfig,
  nowMs = Date.now(),
  options?: { ignoreAge?: boolean }
): ScreenshotCandidateFile[] {
  const eligible = files.filter((f) => {
    if (!isEftScreenshotFilename(f.filename)) return false;
    if (config.scope === 'raid_pins_only') {
      return Boolean(parseTarkovScreenshotFilename(f.filename));
    }
    return true;
  });

  // Sort newest first so we always preserve the newest N screenshots
  eligible.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const keepCount = Math.max(0, Math.floor(config.keepLatestCount));
  const beyondKeep = eligible.slice(keepCount);

  if (options?.ignoreAge) {
    // Still guard against deleting a screenshot EFT finished writing < 5 seconds ago
    return beyondKeep.filter((f) => nowMs - f.mtimeMs >= MANUAL_MIN_GRACE_MS);
  }

  const maxAgeMs = Math.max(AUTO_MIN_GRACE_MS, Math.max(1, config.intervalMinutes) * 60_000);
  return beyondKeep.filter((f) => nowMs - f.mtimeMs >= maxAgeMs);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(1)} ${units[idx]}`;
}
