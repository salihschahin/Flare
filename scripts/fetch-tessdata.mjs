import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'build', 'tessdata');
const OUT_FILE = path.join(OUT_DIR, 'eng.traineddata.gz');

const SOURCES = [
  'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  'https://github.com/naptha/tessdata/raw/gh-pages/4.0.0_fast/eng.traineddata.gz',
];

function hasGzipMagic(buf) {
  return buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

async function main() {
  if (fs.existsSync(OUT_FILE)) {
    const existing = fs.readFileSync(OUT_FILE);
    if (existing.length > 100_000 && hasGzipMagic(existing)) {
      console.log(`[fetch-tessdata] Using cached ${OUT_FILE} (${(existing.length / (1024 * 1024)).toFixed(2)} MB)`);
      return;
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  let lastErr = null;
  for (const url of SOURCES) {
    try {
      console.log(`[fetch-tessdata] Downloading ${url} ...`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!hasGzipMagic(buf)) {
        throw new Error('Downloaded file is not valid gzip data');
      }
      fs.writeFileSync(OUT_FILE, buf);
      console.log(`[fetch-tessdata] Saved ${OUT_FILE} (${(buf.length / (1024 * 1024)).toFixed(2)} MB)`);
      return;
    } catch (err) {
      lastErr = err;
      console.warn(`[fetch-tessdata] Failed from ${url}:`, err instanceof Error ? err.message : String(err));
    }
  }

  throw lastErr ?? new Error('Unable to download eng.traineddata.gz');
}

main().catch((err) => {
  console.error('[fetch-tessdata] Error:', err);
  process.exit(1);
});
