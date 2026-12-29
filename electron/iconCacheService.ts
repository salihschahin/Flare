import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';

export interface IconCacheRequest {
  id: string;
  url: string;
}

const CONCURRENCY = 16;
const FETCH_TIMEOUT_MS = 6000;

function getCacheDir(): string {
  const dir = path.join(app.getPath('userData'), 'icon-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

function guessExtAndMime(url: string, contentType?: string | null): { ext: string; mime: string } {
  const ct = (contentType ?? '').toLowerCase();
  const lowerUrl = url.toLowerCase();
  if (ct.includes('png') || lowerUrl.endsWith('.png')) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (ct.includes('jpeg') || ct.includes('jpg') || lowerUrl.endsWith('.jpg') || lowerUrl.endsWith('.jpeg')) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  return { ext: '.webp', mime: 'image/webp' };
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches and caches official `assets.tarkov.dev` WebP item icons in Electron Main Process
 * (bypassing browser CORS restrictions so Canvas 2D can extract visual fingerprints offline).
 */
export async function getBatchIconDataUrls(
  entries: IconCacheRequest[]
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (!Array.isArray(entries) || entries.length === 0) return result;

  const cacheDir = getCacheDir();
  const toFetch: IconCacheRequest[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (!entry?.id || !entry?.url) continue;
    const id = safeId(entry.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    // Check local disk cache across supported extensions
    let hit = false;
    for (const [ext, mime] of [
      ['.webp', 'image/webp'],
      ['.png', 'image/png'],
      ['.jpg', 'image/jpeg'],
    ] as const) {
      const filePath = path.join(cacheDir, `${id}${ext}`);
      if (fs.existsSync(filePath)) {
        try {
          const buf = await fsp.readFile(filePath);
          if (buf.length > 64) {
            result[entry.id] = `data:${mime};base64,${buf.toString('base64')}`;
            hit = true;
            break;
          }
        } catch {
          // treat as miss
        }
      }
    }

    if (!hit && /^https?:\/\//i.test(entry.url)) {
      toFetch.push({ id: entry.id, url: entry.url });
    }
  }

  // Fetch uncached icons with bounded concurrency
  let cursor = 0;
  const worker = async () => {
    while (cursor < toFetch.length) {
      const idx = cursor++;
      const entry = toFetch[idx];
      const id = safeId(entry.id);
      try {
        const resp = await fetchWithTimeout(entry.url, FETCH_TIMEOUT_MS);
        if (!resp.ok) continue;
        const arrBuf = await resp.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        if (buf.length < 64) continue;
        const { ext, mime } = guessExtAndMime(entry.url, resp.headers.get('content-type'));
        const filePath = path.join(cacheDir, `${id}${ext}`);
        await fsp.writeFile(filePath, buf).catch(() => {});
        result[entry.id] = `data:${mime};base64,${buf.toString('base64')}`;
      } catch {
        // skip single failed download without aborting batch
      }
    }
  };

  const workers = Array.from({ length: Math.min(CONCURRENCY, toFetch.length) }, () => worker());
  await Promise.all(workers);

  return result;
}
