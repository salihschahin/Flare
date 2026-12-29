import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { createScheduler, createWorker, OEM, PSM, type Scheduler, type Worker } from 'tesseract.js';

const POOL_SIZE = 3;
const LABEL_WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-+/' ";
const DIGITS_WHITELIST = '0123456789/';

export interface OcrBatchRequest {
  id: string;
  pngDataUrl: string;
  digitsOnly?: boolean;
}

export interface OcrBatchResult {
  id: string;
  text: string;
  confidence: number;
}

let cachedSchedulerPromise: Promise<{ textScheduler: Scheduler; workers: Worker[] }> | null = null;
let cachedDigitsSchedulerPromise: Promise<{ digitsScheduler: Scheduler; worker: Worker }> | null = null;

function toUnpackedPath(p: string): string {
  if (p.includes('app.asar') && !p.includes('app.asar.unpacked')) {
    return p.replace('app.asar', 'app.asar.unpacked');
  }
  return p;
}

function getLocalTessPaths(): { workerPath: string; langPath: string; cachePath: string } {
  const rawWorkerPath = require.resolve('tesseract.js/src/worker-script/node/index.js');
  const workerPath = toUnpackedPath(rawWorkerPath);
  const langPath = toUnpackedPath(path.join(__dirname, '..', '..', 'build', 'tessdata'));
  const cachePath = path.join(app.getPath('userData'), 'tessdata-cache');
  fs.mkdirSync(cachePath, { recursive: true });
  return { workerPath, langPath, cachePath };
}

async function createConfiguredWorker(whitelist: string): Promise<Worker> {
  const { workerPath, langPath, cachePath } = getLocalTessPaths();
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath,
    langPath,
    cachePath,
    gzip: true,
    logger: () => {},
  });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
    tessedit_char_whitelist: whitelist,
  });
  return worker;
}

async function getTextScheduler(): Promise<{ textScheduler: Scheduler; workers: Worker[] }> {
  if (!cachedSchedulerPromise) {
    cachedSchedulerPromise = (async () => {
      const scheduler = createScheduler();
      const workers: Worker[] = [];
      try {
        for (let i = 0; i < POOL_SIZE; i++) {
          const w = await createConfiguredWorker(LABEL_WHITELIST);
          workers.push(w);
          scheduler.addWorker(w);
        }
        return { textScheduler: scheduler, workers };
      } catch (err) {
        for (const w of workers) {
          await w.terminate().catch(() => {});
        }
        throw err;
      }
    })().catch((err) => {
      cachedSchedulerPromise = null;
      throw err;
    });
  }
  return cachedSchedulerPromise;
}

async function getDigitsScheduler(): Promise<{ digitsScheduler: Scheduler; worker: Worker }> {
  if (!cachedDigitsSchedulerPromise) {
    cachedDigitsSchedulerPromise = (async () => {
      const scheduler = createScheduler();
      const worker = await createConfiguredWorker(DIGITS_WHITELIST);
      scheduler.addWorker(worker);
      return { digitsScheduler: scheduler, worker };
    })().catch((err) => {
      cachedDigitsSchedulerPromise = null;
      throw err;
    });
  }
  return cachedDigitsSchedulerPromise;
}

function dataUrlToBuffer(pngDataUrl: string): Buffer {
  if (typeof pngDataUrl !== 'string' || !pngDataUrl.trim()) return Buffer.alloc(0);
  const commaIdx = pngDataUrl.indexOf(',');
  const base64 = commaIdx !== -1 ? pngDataUrl.slice(commaIdx + 1) : pngDataUrl;
  return Buffer.from(base64, 'base64');
}

export async function recognizePngDataUrl(
  pngDataUrl: string,
  digitsOnly = false
): Promise<{ text: string; confidence: number }> {
  const buffer = dataUrlToBuffer(pngDataUrl);
  if (buffer.length === 0) {
    return { text: '', confidence: 0 };
  }

  if (digitsOnly) {
    const { digitsScheduler } = await getDigitsScheduler();
    const res = await digitsScheduler.addJob('recognize', buffer);
    return {
      text: (res.data.text ?? '').replace(/\s+/g, '').trim(),
      confidence: (res.data.confidence ?? 0) / 100,
    };
  }

  const { textScheduler } = await getTextScheduler();
  const res = await textScheduler.addJob('recognize', buffer);
  return {
    text: (res.data.text ?? '').replace(/\s+/g, ' ').trim(),
    confidence: (res.data.confidence ?? 0) / 100,
  };
}

export async function recognizeBatch(items: OcrBatchRequest[]): Promise<OcrBatchResult[]> {
  if (!Array.isArray(items) || items.length === 0) return [];

  const textItems = items.filter((it) => !it.digitsOnly);
  const digitItems = items.filter((it) => it.digitsOnly);

  const results = new Map<string, OcrBatchResult>();

  const runText = async () => {
    if (textItems.length === 0) return;
    const { textScheduler } = await getTextScheduler();
    await Promise.all(
      textItems.map(async (it) => {
        const buf = dataUrlToBuffer(it.pngDataUrl);
        if (buf.length === 0) {
          results.set(it.id, { id: it.id, text: '', confidence: 0 });
          return;
        }
        try {
          const res = await textScheduler.addJob('recognize', buf);
          results.set(it.id, {
            id: it.id,
            text: (res.data.text ?? '').replace(/\s+/g, ' ').trim(),
            confidence: (res.data.confidence ?? 0) / 100,
          });
        } catch {
          results.set(it.id, { id: it.id, text: '', confidence: 0 });
        }
      })
    );
  };

  const runDigits = async () => {
    if (digitItems.length === 0) return;
    const { digitsScheduler } = await getDigitsScheduler();
    await Promise.all(
      digitItems.map(async (it) => {
        const buf = dataUrlToBuffer(it.pngDataUrl);
        if (buf.length === 0) {
          results.set(it.id, { id: it.id, text: '', confidence: 0 });
          return;
        }
        try {
          const res = await digitsScheduler.addJob('recognize', buf);
          results.set(it.id, {
            id: it.id,
            text: (res.data.text ?? '').replace(/\s+/g, '').trim(),
            confidence: (res.data.confidence ?? 0) / 100,
          });
        } catch {
          results.set(it.id, { id: it.id, text: '', confidence: 0 });
        }
      })
    );
  };

  await Promise.all([runText(), runDigits()]);
  return items.map((it) => results.get(it.id) ?? { id: it.id, text: '', confidence: 0 });
}

export async function shutdownOcrWorker(): Promise<void> {
  if (cachedSchedulerPromise) {
    try {
      const { textScheduler } = await cachedSchedulerPromise;
      await textScheduler.terminate();
    } catch {
      // ignore
    } finally {
      cachedSchedulerPromise = null;
    }
  }
  if (cachedDigitsSchedulerPromise) {
    try {
      const { digitsScheduler } = await cachedDigitsSchedulerPromise;
      await digitsScheduler.terminate();
    } catch {
      // ignore
    } finally {
      cachedDigitsSchedulerPromise = null;
    }
  }
}
