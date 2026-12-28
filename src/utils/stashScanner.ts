import { createWorker, PSM, type Worker } from 'tesseract.js';
import type { GameDataBundle, StashGridRegion, TarkovItem } from '../types/tarkov';
import {
  classifyTileRgbToRarity,
  matchOcrLabelToItem,
  type EftRarityColor,
  type IndexedStashItem,
  type StashMatchCandidate,
} from './stashMatcher';

export interface SegmentedStashTile {
  id: string;
  col: number;
  row: number;
  wSlots: number;
  hSlots: number;
  // Pixel coordinates inside the source image
  px: number;
  py: number;
  pw: number;
  ph: number;
  rarityColor: EftRarityColor;
}

export interface ScannedStashEntry {
  id: string;
  tile: SegmentedStashTile;
  ocrText: string;
  ocrConfidence: number;
  matchConfidence: number;
  item: TarkovItem | null;
  alternatives: StashMatchCandidate[];
  qty: number;
  manual?: boolean;
}

export interface StashScanProgress {
  phase: 'init' | 'segment' | 'ocr' | 'done';
  done: number;
  total: number;
  currentLabel?: string;
}

let cachedWorkerPromise: Promise<Worker> | null = null;

async function getOcrWorker(): Promise<Worker> {
  if (!cachedWorkerPromise) {
    cachedWorkerPromise = (async () => {
      const worker = await createWorker('eng');
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-+/' ",
      });
      return worker;
    })().catch((err) => {
      cachedWorkerPromise = null;
      throw err;
    });
  }
  return cachedWorkerPromise;
}

/**
 * Default normalized 10-column EFT stash grid region for 16:9 / 16:10 / 21:9 resolutions.
 * Standard 1920x1080 EFT places the 10-column stash at ~x=1255..1885, y=160..1020.
 */
export function estimateDefaultStashGrid(imgW: number, imgH: number): StashGridRegion {
  const aspect = imgW / Math.max(1, imgH);
  // EFT anchors the stash panel to the right edge at fixed height-relative cell size (~63px @ 1080p)
  const cellHeightFrac = 63 / 1080;
  const cellWidthFrac = (cellHeightFrac * imgH) / imgW;
  const cols = 10;
  const width = Math.min(0.65, cellWidthFrac * cols);
  const rightMargin = aspect > 2.0 ? 0.015 : 0.018;
  const x = Math.max(0.05, 1 - rightMargin - width);
  const y = 0.148;
  const availHeight = 0.805;
  const rows = Math.max(6, Math.min(18, Math.floor(availHeight / cellHeightFrac)));
  const height = rows * cellHeightFrac;
  return { x, y, width, height, cols, rows };
}

function pixelLuma(data: Uint8ClampedArray, idx: number): number {
  return 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
}

/**
 * Refines the horizontal/vertical alignment of the 10-column stash grid by looking
 * for subtle dark EFT cell border lines inside the right portion of the screenshot.
 */
export function detectStashGridRegion(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number
): StashGridRegion {
  const def = estimateDefaultStashGrid(imgW, imgH);
  try {
    const startX = Math.floor(imgW * Math.max(0.45, def.x - 0.06));
    const startY = Math.floor(imgH * Math.max(0.08, def.y - 0.04));
    const scanW = Math.min(imgW - startX, Math.floor(imgW * (def.width + 0.08)));
    const scanH = Math.min(imgH - startY, Math.floor(imgH * 0.7));
    if (scanW < 200 || scanH < 200) return def;

    const img = ctx.getImageData(startX, startY, scanW, scanH);
    const data = img.data;

    // Average column brightness to locate vertical grid borders
    const colMeans = new Float32Array(scanW);
    for (let x = 0; x < scanW; x++) {
      let sum = 0;
      const step = 3;
      let cnt = 0;
      for (let y = 0; y < scanH; y += step) {
        sum += pixelLuma(data, (y * scanW + x) * 4);
        cnt += 1;
      }
      colMeans[x] = sum / Math.max(1, cnt);
    }

    const expectedPitch = (def.width * imgW) / def.cols;
    let bestScore = -1;
    let bestX = Math.round(def.x * imgW);

    const minPitch = Math.floor(expectedPitch * 0.9);
    const maxPitch = Math.ceil(expectedPitch * 1.1);
    for (let pitch = minPitch; pitch <= maxPitch; pitch += 1) {
      const totalSpan = pitch * def.cols;
      if (totalSpan >= scanW) continue;
      for (let ox = 0; ox < scanW - totalSpan; ox += 2) {
        // Dark border dips relative to neighboring interior columns
        let dipScore = 0;
        for (let c = 0; c <= def.cols; c++) {
          const bx = Math.round(ox + c * pitch);
          if (bx <= 1 || bx >= scanW - 2) continue;
          const border = colMeans[bx];
          const side = (colMeans[bx - 2] + colMeans[bx + 2]) * 0.5;
          if (side > border) dipScore += side - border;
        }
        if (dipScore > bestScore) {
          bestScore = dipScore;
          bestX = startX + ox;
          def.width = totalSpan / imgW;
        }
      }
    }

    // Only accept refined position if border signal is reasonably crisp
    if (bestScore > 28) {
      def.x = Math.max(0.02, Math.min(0.95 - def.width, bestX / imgW));
      const cellPx = (def.width * imgW) / def.cols;
      const rows = Math.max(6, Math.min(18, Math.floor((0.82 * imgH) / cellPx)));
      def.rows = rows;
      def.height = (rows * cellPx) / imgH;
    }
  } catch {
    // Fallback cleanly to default estimate
  }
  return def;
}

/**
 * Segments occupied stash cells into rectangular item tiles (`1x1`, `1x2`, `2x2`, etc.)
 * using cell occupancy variance + border edge strength between adjacent cells.
 */
export function segmentStashTiles(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  grid: StashGridRegion
): SegmentedStashTile[] {
  const cols = Math.max(1, grid.cols);
  const rows = Math.max(1, grid.rows);
  const gx = Math.floor(grid.x * imgW);
  const gy = Math.floor(grid.y * imgH);
  const gw = Math.min(imgW - gx, Math.floor(grid.width * imgW));
  const gh = Math.min(imgH - gy, Math.floor(grid.height * imgH));
  if (gw <= 20 || gh <= 20) return [];

  const cellW = gw / cols;
  const cellH = gh / rows;
  const imgData = ctx.getImageData(gx, gy, gw, gh);
  const data = imgData.data;

  const occupied: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const bgRgb: Array<Array<[number, number, number]>> = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => [0, 0, 0] as [number, number, number])
  );
  const cellLuma: number[][] = Array.from({ length: rows }, () => Array(cols).fill(0));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor(c * cellW + cellW * 0.12);
      const x1 = Math.min(gw, Math.floor((c + 1) * cellW - cellW * 0.12));
      const y0 = Math.floor(r * cellH + cellH * 0.12);
      const y1 = Math.min(gh, Math.floor((r + 1) * cellH - cellH * 0.12));

      let sum = 0;
      let sumSq = 0;
      let count = 0;
      let brightCount = 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;

      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * gw + x) * 4;
          const l = pixelLuma(data, i);
          sum += l;
          sumSq += l * l;
          if (l > 55) brightCount += 1;
          count += 1;
        }
      }

      // Sample lower-left quiet corner for item background rarity tint
      const sx0 = Math.floor(c * cellW + cellW * 0.08);
      const sx1 = Math.min(gw, Math.floor(c * cellW + cellW * 0.25));
      const sy0 = Math.floor((r + 1) * cellH - cellH * 0.28);
      const sy1 = Math.min(gh, Math.floor((r + 1) * cellH - cellH * 0.1));
      let sc = 0;
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const i = (y * gw + x) * 4;
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
          sc += 1;
        }
      }
      bgRgb[r][c] = sc > 0 ? [sr / sc, sg / sc, sb / sc] : [0, 0, 0];

      const mean = count > 0 ? sum / count : 0;
      const variance = count > 0 ? sumSq / count - mean * mean : 0;
      cellLuma[r][c] = mean;
      const hasBright = count > 0 && brightCount / count > 0.035;

      // Empty EFT stash cells are uniformly near-black with low variance
      occupied[r][c] = hasBright || mean > 28 || variance > 65;
    }
  }

  // Helper to check if a strong dark/bright grid border separates two adjacent cells
  const hasBorderBetween = (r1: number, c1: number, r2: number, c2: number): boolean => {
    const colorDiff =
      Math.abs(bgRgb[r1][c1][0] - bgRgb[r2][c2][0]) +
      Math.abs(bgRgb[r1][c1][1] - bgRgb[r2][c2][1]) +
      Math.abs(bgRgb[r1][c1][2] - bgRgb[r2][c2][2]);
    if (colorDiff > 48) return true;

    let minLine = 255;
    let avgNear = 0;
    let samples = 0;

    if (r1 === r2) {
      const bx = Math.floor(Math.max(c1, c2) * cellW);
      const y0 = Math.floor(r1 * cellH + cellH * 0.18);
      const y1 = Math.min(gh, Math.floor((r1 + 1) * cellH - cellH * 0.18));
      for (let d = -2; d <= 2; d++) {
        const x = Math.max(0, Math.min(gw - 1, bx + d));
        let sum = 0;
        let cnt = 0;
        for (let y = y0; y < y1; y += 2) {
          sum += pixelLuma(data, (y * gw + x) * 4);
          cnt += 1;
        }
        const m = cnt > 0 ? sum / cnt : 0;
        if (m < minLine) minLine = m;
        if (Math.abs(d) === 2) {
          avgNear += m;
          samples += 1;
        }
      }
    } else {
      const by = Math.floor(Math.max(r1, r2) * cellH);
      const x0 = Math.floor(c1 * cellW + cellW * 0.18);
      const x1 = Math.min(gw, Math.floor((c1 + 1) * cellW - cellW * 0.18));
      for (let d = -2; d <= 2; d++) {
        const y = Math.max(0, Math.min(gh - 1, by + d));
        let sum = 0;
        let cnt = 0;
        for (let x = x0; x < x1; x += 2) {
          sum += pixelLuma(data, (y * gw + x) * 4);
          cnt += 1;
        }
        const m = cnt > 0 ? sum / cnt : 0;
        if (m < minLine) minLine = m;
        if (Math.abs(d) === 2) {
          avgNear += m;
          samples += 1;
        }
      }
    }

    const near = samples > 0 ? avgNear / samples : 0;
    // Strong dark/grey EFT cell divider line between distinct items
    return (near - minLine > 10 && minLine < 42) || (minLine > 60 && near - minLine > 14);
  };

  // Greedy rectangular merging for multi-slot items
  const visited: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const tiles: SegmentedStashTile[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!occupied[r][c] || visited[r][c]) continue;

      let w = 1;
      while (
        c + w < cols &&
        occupied[r][c + w] &&
        !visited[r][c + w] &&
        !hasBorderBetween(r, c + w - 1, r, c + w)
      ) {
        w += 1;
      }

      let h = 1;
      while (r + h < rows) {
        let canExpand = true;
        for (let dc = 0; dc < w; dc++) {
          if (
            !occupied[r + h][c + dc] ||
            visited[r + h][c + dc] ||
            hasBorderBetween(r + h - 1, c + dc, r + h, c + dc)
          ) {
            canExpand = false;
            break;
          }
          if (dc > 0 && hasBorderBetween(r + h, c + dc - 1, r + h, c + dc)) {
            canExpand = false;
            break;
          }
        }
        if (!canExpand) break;
        h += 1;
      }

      for (let dr = 0; dr < h; dr++) {
        for (let dc = 0; dc < w; dc++) {
          visited[r + dr][c + dc] = true;
        }
      }

      const rgb = bgRgb[r][c];
      tiles.push({
        id: `tile-${r}-${c}-${w}x${h}`,
        col: c,
        row: r,
        wSlots: w,
        hSlots: h,
        px: Math.round(gx + c * cellW),
        py: Math.round(gy + r * cellH),
        pw: Math.round(w * cellW),
        ph: Math.round(h * cellH),
        rarityColor: classifyTileRgbToRarity(rgb[0], rgb[1], rgb[2]),
      });
    }
  }

  return tiles;
}

/**
 * Extracts and preprocesses the top-right EFT item `shortName` strip at 3x resolution
 * with crisp binarization (black text on white background) for optimal Tesseract accuracy.
 */
function buildLabelCanvas(
  srcCanvas: HTMLCanvasElement,
  tile: SegmentedStashTile,
  singleCellHeight: number
): HTMLCanvasElement {
  const padX = Math.max(2, Math.round(tile.pw * 0.03));
  const padY = Math.max(1, Math.round(singleCellHeight * 0.03));
  const stripH = Math.max(12, Math.round(Math.min(singleCellHeight * 0.34, 28 * (singleCellHeight / 63))));
  const stripW = Math.max(16, tile.pw - padX * 2);

  const scale = 3;
  const out = document.createElement('canvas');
  out.width = stripW * scale;
  out.height = (stripH + 6) * scale;
  const octx = out.getContext('2d')!;
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, out.width, out.height);

  // Draw zoomed source strip
  const tmp = document.createElement('canvas');
  tmp.width = stripW;
  tmp.height = stripH;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(
    srcCanvas,
    tile.px + padX,
    tile.py + padY,
    stripW,
    stripH,
    0,
    0,
    stripW,
    stripH
  );

  const srcData = tctx.getImageData(0, 0, stripW, stripH);
  const sd = srcData.data;

  // Binarize EFT off-white Bender label text -> crisp black ink on white paper
  for (let i = 0; i < sd.length; i += 4) {
    const r = sd[i];
    const g = sd[i + 1];
    const b = sd[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const isText = luma > 130 && chroma < 75;
    const val = isText ? 0 : 255;
    sd[i] = val;
    sd[i + 1] = val;
    sd[i + 2] = val;
    sd[i + 3] = 255;
  }
  tctx.putImageData(srcData, 0, 0);

  octx.imageSmoothingEnabled = false;
  octx.drawImage(tmp, 0, 3 * scale, stripW * scale, stripH * scale);
  return out;
}

export function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load screenshot image'));
    img.src = dataUrl;
  });
}

export async function scanStashImage(params: {
  dataUrl: string;
  grid?: StashGridRegion | null;
  index: IndexedStashItem[];
  onProgress?: (p: StashScanProgress) => void;
}): Promise<{
  entries: ScannedStashEntry[];
  grid: StashGridRegion;
  imageWidth: number;
  imageHeight: number;
}> {
  const { dataUrl, index, onProgress } = params;
  onProgress?.({ phase: 'init', done: 0, total: 1, currentLabel: 'Loading image...' });

  const img = await loadImageFromDataUrl(dataUrl);
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;

  const canvas = document.createElement('canvas');
  canvas.width = imgW;
  canvas.height = imgH;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  const grid = params.grid ?? detectStashGridRegion(ctx, imgW, imgH);
  onProgress?.({ phase: 'segment', done: 0, total: 1, currentLabel: 'Detecting stash items...' });

  const tiles = segmentStashTiles(ctx, imgW, imgH, grid);
  if (tiles.length === 0) {
    onProgress?.({ phase: 'done', done: 0, total: 0 });
    return { entries: [], grid, imageWidth: imgW, imageHeight: imgH };
  }

  onProgress?.({
    phase: 'ocr',
    done: 0,
    total: tiles.length,
    currentLabel: 'Starting offline OCR engine...',
  });

  const worker = await getOcrWorker();
  const singleCellHeight = (grid.height * imgH) / Math.max(1, grid.rows);
  const entries: ScannedStashEntry[] = [];

  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const labelCanvas = buildLabelCanvas(canvas, tile, singleCellHeight);

    let ocrText = '';
    let ocrConfidence = 0;
    try {
      const result = await worker.recognize(labelCanvas);
      ocrText = (result.data.text ?? '').replace(/\s+/g, ' ').trim();
      ocrConfidence = (result.data.confidence ?? 0) / 100;
    } catch {
      ocrText = '';
      ocrConfidence = 0;
    }

    const match = matchOcrLabelToItem({
      ocrText,
      slotWidth: tile.wSlots,
      slotHeight: tile.hSlots,
      rarityColor: tile.rarityColor,
      index,
      topK: 5,
    });

    entries.push({
      id: tile.id,
      tile,
      ocrText,
      ocrConfidence,
      matchConfidence: match.confidence,
      item: match.bestMatch,
      alternatives: match.alternatives,
      qty: 1,
    });

    onProgress?.({
      phase: 'ocr',
      done: i + 1,
      total: tiles.length,
      currentLabel: match.bestMatch?.shortName || ocrText || `Slot ${i + 1}`,
    });
  }

  onProgress?.({ phase: 'done', done: tiles.length, total: tiles.length });
  return { entries, grid, imageWidth: imgW, imageHeight: imgH };
}

const RARITY_BG_HEX: Record<string, string> = {
  violet: '#3a2252',
  yellow: '#50421b',
  blue: '#1c344f',
  green: '#1e3e28',
  orange: '#543018',
  red: '#4e1f22',
  grey: '#2f343c',
  default: '#20242a',
};

/**
 * Generates a realistic 1920x1080 EFT-styled stash screenshot containing iconic loot items
 * from the active live bundle so users can test the OCR + Keep/Sell pipeline immediately.
 */
export function generateDemoStashDataUrl(bundle: GameDataBundle): string {
  const W = 1920;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Dark Tarkov UI backdrop
  ctx.fillStyle = '#0c0e11';
  ctx.fillRect(0, 0, W, H);

  // Subtle left character panel header text
  ctx.fillStyle = '#181c22';
  ctx.fillRect(40, 140, 1140, 880);
  ctx.strokeStyle = '#2d343e';
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 140, 1140, 880);
  ctx.fillStyle = '#6c7584';
  ctx.font = 'bold 28px "Segoe UI", sans-serif';
  ctx.fillText('DEMO STASH PREVIEW — PRESS CTRL+V OR LOAD YOUR OWN SCREENSHOT', 90, 560);

  const grid = estimateDefaultStashGrid(W, H);
  const gx = Math.floor(grid.x * W);
  const gy = Math.floor(grid.y * H);
  const gw = Math.floor(grid.width * W);
  const gh = Math.floor(grid.height * H);
  const cellW = gw / grid.cols;
  const cellH = gh / grid.rows;

  // Empty dark stash background
  ctx.fillStyle = '#0f1215';
  ctx.fillRect(gx, gy, gw, gh);
  ctx.strokeStyle = '#313741';
  ctx.lineWidth = 1;
  for (let r = 0; r <= grid.rows; r++) {
    const y = Math.round(gy + r * cellH);
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx + gw, y);
    ctx.stroke();
  }
  for (let c = 0; c <= grid.cols; c++) {
    const x = Math.round(gx + c * cellW);
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x, gy + gh);
    ctx.stroke();
  }

  // Pick recognizable real items from bundle
  const wantTerms = [
    'LEDX',
    'GPU',
    'Salewa',
    'GasAn',
    'Bolts',
    'MTube',
    'BTC',
    'Defib',
    'Moonshine',
    'SSD',
    'Relay',
    'Spark plug',
    'Tetriz',
    'Lion',
    'Corrugated hose',
    'Tushonka',
  ];
  const allItems = Object.values(bundle.items);
  const chosen: TarkovItem[] = [];
  for (const term of wantTerms) {
    const found = allItems.find(
      (it) =>
        it.shortName.toLowerCase() === term.toLowerCase() ||
        it.shortName.toLowerCase().includes(term.toLowerCase())
    );
    if (found && !chosen.some((x) => x.id === found.id)) {
      chosen.push(found);
    }
  }

  // Pack items cleanly on the grid
  const used: boolean[][] = Array.from({ length: grid.rows }, () => Array(grid.cols).fill(false));
  const canPlace = (r: number, c: number, w: number, h: number) => {
    if (r + h > grid.rows || c + w > grid.cols) return false;
    for (let dr = 0; dr < h; dr++) {
      for (let dc = 0; dc < w; dc++) {
        if (used[r + dr][c + dc]) return false;
      }
    }
    return true;
  };

  for (const item of chosen) {
    const iw = Math.min(4, Math.max(1, item.width || 1));
    const ih = Math.min(3, Math.max(1, item.height || 1));
    let placed = false;
    for (let r = 0; r < grid.rows && !placed; r++) {
      for (let c = 0; c < grid.cols && !placed; c++) {
        if (!canPlace(r, c, iw, ih)) continue;
        for (let dr = 0; dr < ih; dr++) {
          for (let dc = 0; dc < iw; dc++) used[r + dr][c + dc] = true;
        }
        const x = Math.round(gx + c * cellW);
        const y = Math.round(gy + r * cellH);
        const w = Math.round(iw * cellW);
        const h = Math.round(ih * cellH);

        // Item tile background fill matching EFT rarity tint
        ctx.fillStyle = RARITY_BG_HEX[(item.backgroundColor ?? 'default').toLowerCase()] ?? RARITY_BG_HEX.default;
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);

        // Distinct item silhouette accent in center
        ctx.fillStyle = 'rgba(220,220,220,0.22)';
        ctx.fillRect(x + Math.round(w * 0.25), y + Math.round(h * 0.38), Math.round(w * 0.5), Math.round(h * 0.38));

        // Crisp dark border around item
        ctx.strokeStyle = '#090b0d';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

        // Top-right crisp off-white shortName text (exact style EFT uses)
        ctx.fillStyle = '#e8e6df';
        ctx.font = 'bold 13px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        const maxLabelW = w - 8;
        ctx.fillText(item.shortName, x + w - 4, y + 4, maxLabelW);
        placed = true;
      }
    }
  }

  return canvas.toDataURL('image/png');
}
