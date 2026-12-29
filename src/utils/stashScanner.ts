import { getBridge } from '../services/bridge';
import type { GameDataBundle, StashGridRegion, TarkovItem } from '../types/tarkov';
import {
  classifyTileRgbToRarity,
  detectContainerCategoryFromTitle,
  getAllVisualCandidatesForSlot,
  getFallbackVisualCandidates,
  matchOcrLabelToItem,
  normalizeOcrText,
  parseStackCountText,
  type ContainerCategory,
  type EftRarityColor,
  type IndexedStashItem,
  type StashMatchCandidate,
} from './stashMatcher';
import {
  computeVisualSimilarity,
  extractVisualFingerprintFromGrid,
  fuseOcrAndVisualScore,
  type VisualFingerprint,
} from './visualMatcher';

export type StashScanMode = 'all' | 'stash_only' | 'containers_only';

export interface DetectedStashGrid extends StashGridRegion {
  id: string;
  label: string;
  kind: 'main_stash' | 'open_container';
  containerCategory?: ContainerCategory;
  titleText?: string;
  framePx?: { x0: number; y0: number; x1: number; y1: number };
}

export interface SegmentedStashTile {
  id: string;
  gridId: string;
  sourceLabel: string;
  col: number;
  row: number;
  wSlots: number;
  hSlots: number;
  px: number;
  py: number;
  pw: number;
  ph: number;
  rarityColor: EftRarityColor;
  hasTopRightLabel: boolean;
  hasBottomRightBadge: boolean;
}

export interface ScannedStashEntry {
  id: string;
  sourceLabel: string;
  tile: SegmentedStashTile;
  ocrText: string;
  ocrConfidence: number;
  matchConfidence: number;
  visualConfidence?: number;
  stackRaw?: string;
  isRatioBadge?: boolean;
  item: TarkovItem | null;
  alternatives: StashMatchCandidate[];
  qty: number;
  manual?: boolean;
}

export interface StashScanProgress {
  phase: 'init' | 'segment' | 'ocr' | 'visual' | 'done';
  done: number;
  total: number;
  currentLabel?: string;
}

const FINGERPRINT_SIZE = 20;
const ICON_FETCH_CHUNK_SIZE = 150;
const iconFingerprintCache = new Map<string, VisualFingerprint>();

const EFT_CELL_HEIGHT_RATIO = 63.1 / 1080;

function pixelLuma(data: Uint8ClampedArray, idx: number): number {
  return 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
}

function pixelChroma(data: Uint8ClampedArray, idx: number): number {
  const r = data[idx];
  const g = data[idx + 1];
  const b = data[idx + 2];
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/**
 * Exact EFT 1.4 10-column main stash grid default estimate.
 * Verified on real EFT 1.4.0.0 screenshot (2000x1124 -> x=1318, y=82, pitch=65.7px, 13 full rows).
 */
export function estimateDefaultStashGrid(imgW: number, imgH: number): StashGridRegion {
  const cellPx = imgH * EFT_CELL_HEIGHT_RATIO;
  const cols = 10;
  const width = Math.min(0.65, (cols * cellPx) / imgW);
  const rightMargin = 0.0125;
  const x = Math.max(0.05, 1 - rightMargin - width);
  const y = 0.073;
  const maxAvailH = 0.888 - y;
  const rows = Math.max(6, Math.min(18, Math.floor((maxAvailH * imgH) / cellPx)));
  const height = (rows * cellPx) / imgH;
  return { x, y, width, height, cols, rows };
}

/**
 * Detects the exact bright neutral-grey 10-column main stash grid alignment using
 * vertical and horizontal ridge scores (EFT dividers are bright grey 1px lines, NOT dark dips).
 */
export function detectMainStashGrid(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number
): DetectedStashGrid {
  const def = estimateDefaultStashGrid(imgW, imgH);
  const expectedPitch = imgH * EFT_CELL_HEIGHT_RATIO;

  try {
    const startX = Math.floor(imgW * Math.max(0.55, def.x - 0.035));
    const endX = Math.min(imgW - 1, Math.floor(imgW * 0.996));
    const startY = Math.floor(imgH * 0.075);
    const endY = Math.min(imgH - 1, Math.floor(imgH * 0.78));
    const scanW = endX - startX;
    const scanH = endY - startY;

    if (scanW >= expectedPitch * 10 && scanH >= expectedPitch * 4) {
      const img = ctx.getImageData(startX, startY, scanW, scanH);
      const data = img.data;

      // Vertical bright-grey ridge profile
      const colLuma = new Float32Array(scanW);
      const colChroma = new Float32Array(scanW);
      for (let x = 0; x < scanW; x++) {
        let sL = 0;
        let sC = 0;
        let cnt = 0;
        for (let y = 0; y < scanH; y += 3) {
          const i = (y * scanW + x) * 4;
          sL += pixelLuma(data, i);
          sC += pixelChroma(data, i);
          cnt += 1;
        }
        colLuma[x] = sL / Math.max(1, cnt);
        colChroma[x] = sC / Math.max(1, cnt);
      }

      const colRidge = new Float32Array(scanW);
      for (let x = 2; x < scanW - 2; x++) {
        const m = colLuma[x];
        const nbr = Math.min(colLuma[x - 2], colLuma[x + 2]);
        const diff = m - nbr;
        // Neutral grey bright line (chroma penalty keeps colored item highlights from scoring high)
        const neutralWeight = colChroma[x] < 38 ? 1 : 0.25;
        colRidge[x] = diff > 4 && m >= 52 && m <= 170 ? diff * neutralWeight : 0;
      }

      let bestScore = -1;
      let bestX = Math.round(def.x * imgW);
      let bestPitch = expectedPitch;

      const minPitch = expectedPitch * 0.96;
      const maxPitch = expectedPitch * 1.04;
      for (let pitch = minPitch; pitch <= maxPitch; pitch += 0.25) {
        const span = pitch * 10;
        if (span >= scanW - 4) continue;
        const maxOx = Math.floor(scanW - span - 2);
        for (let ox = 2; ox <= maxOx; ox += 1) {
          let score = 0;
          for (let c = 0; c <= 10; c++) {
            const bx = Math.round(ox + c * pitch);
            if (bx <= 1 || bx >= scanW - 2) continue;
            const localMax = Math.max(colRidge[bx - 1], colRidge[bx], colRidge[bx + 1]);
            // Strongly weight outer frame borders of the 10-col stash
            const weight = c === 0 || c === 10 ? 2.2 : 1.0;
            score += localMax * weight;
          }
          if (score > bestScore) {
            bestScore = score;
            bestX = startX + ox;
            bestPitch = pitch;
          }
        }
      }

      // Now lock horizontal Y origin using the same bright-grey ridge method inside the locked X span
      if (bestScore > 65) {
        const hx0 = Math.max(0, Math.floor(bestX + 4));
        const hx1 = Math.min(imgW - 1, Math.floor(bestX + bestPitch * 10 - 4));
        const hy0 = Math.floor(imgH * 0.045);
        const hy1 = Math.min(imgH - 1, Math.floor(imgH * 0.91));
        const hW = hx1 - hx0;
        const hH = hy1 - hy0;

        if (hW > 100 && hH > bestPitch * 5) {
          const hImg = ctx.getImageData(hx0, hy0, hW, hH);
          const hData = hImg.data;
          const rowLuma = new Float32Array(hH);
          const rowChroma = new Float32Array(hH);
          for (let y = 0; y < hH; y++) {
            let sL = 0;
            let sC = 0;
            let cnt = 0;
            for (let x = 0; x < hW; x += 5) {
              const i = (y * hW + x) * 4;
              sL += pixelLuma(hData, i);
              sC += pixelChroma(hData, i);
              cnt += 1;
            }
            rowLuma[y] = sL / Math.max(1, cnt);
            rowChroma[y] = sC / Math.max(1, cnt);
          }

          const rowRidge = new Float32Array(hH);
          for (let y = 2; y < hH - 2; y++) {
            const m = rowLuma[y];
            const nbr = Math.min(rowLuma[y - 2], rowLuma[y + 2]);
            const diff = m - nbr;
            const neutralWeight = rowChroma[y] < 38 ? 1 : 0.25;
            rowRidge[y] = diff > 4 && m >= 52 && m <= 175 ? diff * neutralWeight : 0;
          }

          let bestYScore = -1;
          let bestY = Math.round(def.y * imgH);
          const maxOy = Math.min(hH - Math.floor(bestPitch * 6), Math.floor(imgH * 0.14));
          for (let oy = 2; oy <= maxOy; oy += 1) {
            let score = 0;
            const testRows = Math.floor((hH - oy) / bestPitch);
            const usedRows = Math.min(13, testRows);
            for (let r = 0; r <= usedRows; r++) {
              const by = Math.round(oy + r * bestPitch);
              if (by <= 1 || by >= hH - 2) continue;
              const localMax = Math.max(rowRidge[by - 1], rowRidge[by], rowRidge[by + 1]);
              score += localMax * (r === 0 ? 2.0 : 1.0);
            }
            if (score > bestYScore) {
              bestYScore = score;
              bestY = hy0 + oy;
            }
          }

          const maxBottom = imgH * 0.888;
          const rows = Math.max(6, Math.min(18, Math.floor((maxBottom - bestY) / bestPitch)));

          return {
            id: 'main-stash',
            label: `Main Stash (10×${rows})`,
            kind: 'main_stash',
            x: Math.max(0, bestX / imgW),
            y: Math.max(0, bestY / imgH),
            width: Math.min(1 - bestX / imgW, (bestPitch * 10) / imgW),
            height: Math.min(1 - bestY / imgH, (rows * bestPitch) / imgH),
            cols: 10,
            rows,
          };
        }
      }
    }
  } catch {
    // Fallback to exact default geometry
  }

  return {
    id: 'main-stash',
    label: `Main Stash (${def.cols}×${def.rows})`,
    kind: 'main_stash',
    ...def,
  };
}

/**
 * Checks whether a cell contains real item content (above empty EFT grid darkness).
 */
function isCellOccupied(
  data: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  cellW: number,
  cellH: number
): boolean {
  const ix0 = Math.floor(x0 + cellW * 0.14);
  const ix1 = Math.floor(x0 + cellW * 0.86);
  const iy0 = Math.floor(y0 + cellH * 0.14);
  const iy1 = Math.floor(y0 + cellH * 0.86);

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  let brightCount = 0;

  for (let y = iy0; y < iy1; y += 2) {
    for (let x = ix0; x < ix1; x += 2) {
      const i = (y * imgW + x) * 4;
      const maxCh = Math.max(data[i], data[i + 1], data[i + 2]);
      const effL = Math.max(pixelLuma(data, i), maxCh * 0.72);
      sum += effL;
      sumSq += effL * effL;
      if (effL > 50) brightCount += 1;
      count += 1;
    }
  }
  if (count === 0) return false;
  const mean = sum / count;
  const variance = sumSq / count - mean * mean;
  return brightCount / count > 0.025 || mean > 26 || variance > 58;
}

/**
 * Checks whether a cell contains bright neutral off-white EFT label pixels in its top-right strip.
 */
function cellHasTopRightLabel(
  data: Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  cellW: number,
  cellH: number
): boolean {
  const topPad = Math.max(2, Math.round((cellH / 63.1) * 2.5));
  const lx0 = Math.floor(x0 + cellW * 0.18);
  const lx1 = Math.floor(x0 + cellW - 2);
  const ly0 = Math.floor(y0 + topPad);
  const ly1 = Math.floor(y0 + cellH * 0.25);
  let textPx = 0;
  for (let y = ly0; y < ly1; y++) {
    for (let x = lx0; x < lx1; x++) {
      const i = (y * imgW + x) * 4;
      const l = pixelLuma(data, i);
      const ch = pixelChroma(data, i);
      if (l - ch * 1.25 > 125) {
        textPx += 1;
        if (textPx >= 12) return true;
      }
    }
  }
  return false;
}

/**
 * Extracts individual pocket sub-grids inside a multi-pocket EFT container popup
 * (e.g., Mechanism, Gladiator, Terraframe, tactical rigs with inter-pocket dark gutters).
 */
function extractMultiPocketSubGrids(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  ix0: number,
  iy0: number,
  ix1: number,
  iy1: number,
  cellPx: number
): Array<{ x0: number; y0: number; cols: number; rows: number; cellW: number; cellH: number }> {
  const getLuma = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= imgW || y >= imgH) return 0;
    return pixelLuma(data, (y * imgW + x) * 4);
  };
  const getChroma = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= imgW || y >= imgH) return 0;
    return pixelChroma(data, (y * imgW + x) * 4);
  };

  const minSegLen = Math.round(cellPx * 0.82);
  const yMaxScan = iy1 - Math.floor(cellPx * 0.8);
  const rawPockets: Array<{ x0: number; y0: number; cols: number; rows: number; cellW: number; cellH: number }> = [];

  for (let y = Math.max(2, iy0 - 2); y <= yMaxScan; y++) {
    let runStart = -1;
    let lastHit = -1;

    const trySegment = (sx0: number, sx1: number) => {
      const segW = sx1 - sx0;
      if (segW < minSegLen) return;
      const pCols = Math.round(segW / cellPx);
      if (pCols < 1 || pCols > 10) return;
      if (Math.abs(segW - pCols * cellPx) > Math.max(10, pCols * 2.2)) return;

      // Verify dark gutter immediately ABOVE y (ensures this is a pocket TOP edge, not an internal row line)
      let aboveDark = 0;
      for (let s = 0; s < 8; s++) {
        const sx = Math.round(sx0 + 6 + ((segW - 12) * s) / 7);
        const minAbove = Math.min(getLuma(sx, y - 2), getLuma(sx, y - 3), getLuma(sx, y - 4));
        if (minAbove < 24) aboveDark += 1;
      }
      if (aboveDark < 5) return;

      for (let pRows = 1; pRows <= 10; pRows++) {
        const yBotSeg = Math.round(y + pRows * cellPx);
        if (yBotSeg > iy1 + 8) break;

        // Horizontal grey border at yBotSeg ± 2
        let botHits = 0;
        let belowDark = 0;
        for (let s = 0; s < 8; s++) {
          const sx = Math.round(sx0 + 6 + ((segW - 12) * s) / 7);
          let hasBot = false;
          for (let d = -2; d <= 2; d++) {
            const bl = getLuma(sx, yBotSeg + d);
            const bch = getChroma(sx, yBotSeg + d);
            if (bl >= 44 && bch < 38) {
              hasBot = true;
              break;
            }
          }
          if (hasBot) botHits += 1;
          const minBelow = Math.min(
            getLuma(sx, yBotSeg + 2),
            getLuma(sx, yBotSeg + 3),
            getLuma(sx, yBotSeg + 4)
          );
          if (minBelow < 24) belowDark += 1;
        }
        if (botHits < 5) continue;
        if (belowDark < 5 && yBotSeg < iy1 - 4) continue;

        // Left (sx0 ± 2) and right (sx1 ± 2) vertical grey borders along 6 vertical samples
        let sideHits = 0;
        for (let vs = 0; vs < 6; vs++) {
          const sy = Math.round(y + 4 + ((yBotSeg - y - 8) * (vs + 0.5)) / 6);
          let lOk = false;
          let rOk = false;
          for (let d = -2; d <= 2; d++) {
            if (!lOk && getLuma(sx0 + d, sy) >= 42 && getChroma(sx0 + d, sy) < 38) lOk = true;
            if (!rOk && getLuma(sx1 + d, sy) >= 42 && getChroma(sx1 + d, sy) < 38) rOk = true;
          }
          if (lOk) sideHits += 1;
          if (rOk) sideHits += 1;
        }
        if (sideHits < 8) continue;

        rawPockets.push({
          x0: sx0,
          y0: y,
          cols: pCols,
          rows: pRows,
          cellW: segW / pCols,
          cellH: (yBotSeg - y) / pRows,
        });
        break;
      }
    };

    for (let x = Math.max(0, ix0 - 2); x <= Math.min(imgW - 1, ix1 + 2); x++) {
      const l = getLuma(x, y);
      const ch = getChroma(x, y);
      const ok =
        l >= 44 &&
        l <= 155 &&
        ch < 36 &&
        l - Math.min(getLuma(x, y - 2), getLuma(x, y + 2)) >= 6;
      if (ok) {
        if (runStart === -1) runStart = x;
        lastHit = x;
      } else if (runStart !== -1 && x - lastHit > 3) {
        trySegment(runStart, lastHit);
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      trySegment(runStart, lastHit);
    }
  }

  // Deduplicate overlapping pockets (keep largest area)
  rawPockets.sort(
    (a, b) => b.cols * b.rows * b.cellW * b.cellH - a.cols * a.rows * a.cellW * a.cellH
  );
  const kept: typeof rawPockets = [];
  for (const cand of rawPockets) {
    const cx1 = cand.x0 + cand.cols * cand.cellW;
    const cy1 = cand.y0 + cand.rows * cand.cellH;
    const cArea = cand.cols * cand.rows * cand.cellW * cand.cellH;
    const overlaps = kept.some((k) => {
      const kx1 = k.x0 + k.cols * k.cellW;
      const ky1 = k.y0 + k.rows * k.cellH;
      const ix = Math.max(0, Math.min(cx1, kx1) - Math.max(cand.x0, k.x0));
      const iy = Math.max(0, Math.min(cy1, ky1) - Math.max(cand.y0, k.y0));
      const minArea = Math.min(cArea, k.cols * k.rows * k.cellW * k.cellH);
      return ix * iy > minArea * 0.25;
    });
    if (!overlaps) kept.push(cand);
  }

  // Keep only pockets with at least 1 occupied cell
  return kept.filter((p) => {
    for (let rr = 0; rr < p.rows; rr++) {
      for (let cc = 0; cc < p.cols; cc++) {
        if (isCellOccupied(data, imgW, p.x0 + cc * p.cellW, p.y0 + rr * p.cellH, p.cellW, p.cellH)) {
          return true;
        }
      }
    }
    return false;
  });
}

/**
 * Refines a uniform single-grid container window to exact 1px internal vertical & horizontal dividers.
 */
function refineGridAlignment(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  cellPx: number
): { refX0: number; refY0: number; refCellW: number; refCellH: number } {
  let refX0 = x0;
  let refY0 = y0;
  let refCellW = cellW;
  let refCellH = cellH;

  const getLuma = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= imgW || y >= imgH) return 0;
    return pixelLuma(data, (y * imgW + x) * 4);
  };

  try {
    const xSpan = Math.round(cols * cellW);
    const ySpan = Math.round(rows * cellH);
    const pad = 6;
    const sx0 = Math.max(0, Math.floor(x0 - pad));
    const sy0 = Math.max(0, Math.floor(y0 - pad));
    const sx1 = Math.min(imgW, Math.ceil(x0 + xSpan + pad));
    const sy1 = Math.min(imgH, Math.ceil(y0 + ySpan + pad));
    const sw = sx1 - sx0;
    const sh = sy1 - sy0;

    if (sw > 40 && sh > 40) {
      const colRidge = new Float32Array(sw);
      for (let lx = 2; lx < sw - 2; lx++) {
        let sum = 0;
        let cnt = 0;
        const ax = sx0 + lx;
        for (let y = sy0 + 4; y < sy1 - 4; y += 4) {
          const i = (y * imgW + ax) * 4;
          const l = pixelLuma(data, i);
          const ch = pixelChroma(data, i);
          const diff = l - Math.min(getLuma(ax - 2, y), getLuma(ax + 2, y));
          if (ch < 38 && l >= 48 && l <= 170 && diff > 4) {
            sum += diff;
          }
          cnt += 1;
        }
        colRidge[lx] = cnt > 0 ? sum / cnt : 0;
      }

      let bestXScore = -1;
      for (let pitch = cellPx * 0.985; pitch <= cellPx * 1.015; pitch += 0.1) {
        for (let ox = x0 - 4; ox <= x0 + 4; ox += 1) {
          let sc = 0;
          for (let c = 0; c <= cols; c++) {
            const lx = Math.round(ox + c * pitch - sx0);
            if (lx >= 1 && lx < sw - 1) {
              sc += Math.max(colRidge[lx - 1], colRidge[lx], colRidge[lx + 1]);
            }
          }
          if (sc > bestXScore) {
            bestXScore = sc;
            refX0 = ox;
            refCellW = pitch;
          }
        }
      }

      const rowRidge = new Float32Array(sh);
      for (let ly = 2; ly < sh - 2; ly++) {
        let sum = 0;
        let cnt = 0;
        const ay = sy0 + ly;
        for (let x = sx0 + 4; x < sx1 - 4; x += 4) {
          const i = (ay * imgW + x) * 4;
          const l = pixelLuma(data, i);
          const ch = pixelChroma(data, i);
          const diff = l - Math.min(getLuma(x, ay - 2), getLuma(x, ay + 2));
          if (ch < 38 && l >= 48 && l <= 170 && diff > 4) {
            sum += diff;
          }
          cnt += 1;
        }
        rowRidge[ly] = cnt > 0 ? sum / cnt : 0;
      }

      let bestYScore = -1;
      for (let pitch = cellPx * 0.985; pitch <= cellPx * 1.015; pitch += 0.1) {
        for (let oy = y0 - 4; oy <= y0 + 4; oy += 1) {
          let sc = 0;
          for (let r = 0; r <= rows; r++) {
            const ly = Math.round(oy + r * pitch - sy0);
            if (ly >= 1 && ly < sh - 1) {
              sc += Math.max(rowRidge[ly - 1], rowRidge[ly], rowRidge[ly + 1]);
            }
          }
          if (sc > bestYScore) {
            bestYScore = sc;
            refY0 = oy;
            refCellH = pitch;
          }
        }
      }
    }
  } catch {
    // Keep unrefined coordinates if refinement throws
  }

  return { refX0, refY0, refCellW, refCellH };
}

/**
 * Detects full open EFT container popup windows anywhere on screen (INCLUDING focused khaki
 * windows like Junk Box, dark unfocused backpacks like Attack 2 / F5 Switchblade / LBT-1476A,
 * and multi-pocket rigs/backpacks like Mechanism / Terraframe / Gladiator).
 */
export function detectOpenContainerGrids(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  cellPx: number,
  _mainStash: DetectedStashGrid | null
): DetectedStashGrid[] {
  const detected: DetectedStashGrid[] = [];
  const scaleY = imgH / 1080;
  const titleH = Math.max(16, Math.round(24 * scaleY));
  const gridOffsetY = Math.max(18, Math.round(27 * scaleY));
  const insetX = Math.max(2, Math.round(4 * scaleY));

  const minX = Math.floor(imgW * 0.02);
  const maxX = Math.min(imgW - 4, Math.floor(imgW * 0.99));
  const minY = Math.floor(imgH * 0.02);
  const maxY = Math.min(imgH - titleH - 30, Math.floor(imgH * 0.78));

  try {
    const fullImg = ctx.getImageData(0, 0, imgW, imgH);
    const data = fullImg.data;

    const getLuma = (x: number, y: number): number => {
      if (x < 0 || y < 0 || x >= imgW || y >= imgH) return 0;
      return pixelLuma(data, (y * imgW + x) * 4);
    };
    const getChroma = (x: number, y: number): number => {
      if (x < 0 || y < 0 || x >= imgW || y >= imgH) return 0;
      return pixelChroma(data, (y * imgW + x) * 4);
    };

    const isFocusedGoldPx = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= imgW || y >= imgH) return false;
      const i = (y * imgW + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      return r >= 145 && g >= 125 && r >= b + 20 && l <= 230;
    };

    const isPopupFramePx = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= imgW || y >= imgH) return false;
      const i = (y * imgW + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const ch = Math.max(r, g, b) - Math.min(r, g, b);
      // Matches focused EFT gold borders (rgb(231,201,97) at 1440p PNG, khaki in JPEG) AND unfocused grey borders
      const isFocusedGold = r >= 145 && g >= 125 && r >= b + 20 && l <= 230;
      const isUnfocusedGrey = l >= 28 && l <= 150 && ch <= 36;
      return isFocusedGold || isUnfocusedGrey;
    };

    const shMax = Math.max(2, Math.round(2.5 * scaleY));
    const botInsetMax = Math.max(6, Math.round(7.5 * scaleY));

    const isTopFrameRunPx = (x: number, yTop: number): boolean => {
      if (!isPopupFramePx(x, yTop)) return false;

      // Dark shadow line immediately below the top outer frame border
      let minShadow = 255;
      for (let k = 1; k <= shMax; k++) {
        const sl = getLuma(x, yTop + k);
        if (sl < minShadow) minShadow = sl;
      }
      if (minShadow > 16) return false;

      // Pure black divider separating title bar from row 0
      const minDiv = Math.min(
        getLuma(x, yTop + titleH - 2),
        getLuma(x, yTop + titleH - 1),
        getLuma(x, yTop + titleH),
        getLuma(x, yTop + titleH + 1),
        getLuma(x, yTop + titleH + 2)
      );
      return minDiv < 14;
    };

    const minSpan = Math.floor(cellPx * 2.05);
    const outerWindows: Array<{
      xLeft: number;
      xRight: number;
      yTop: number;
      yBot: number;
      score: number;
    }> = [];

    for (let yTop = minY; yTop < maxY; yTop++) {
      // Quick pre-check on yTop across sparse X to skip empty rows instantaneously
      let sparseHits = 0;
      for (let x = minX; x < maxX; x += 48) {
        if (isTopFrameRunPx(x, yTop)) sparseHits += 1;
      }
      if (sparseHits < 2) continue;

      // Tight gap tolerance keeps side-by-side backpacks separate while bridging tiny 1px specks
      const maxGap = Math.max(8, Math.round(10 * scaleY));
      let runStart = -1;
      let lastHit = -1;

      const evaluateRun = (rs: number, re: number) => {
        if (re - rs < minSpan) return;

        // Run-level charcoal title bar verification
        const titleY = yTop + Math.round(titleH * 0.55);
        let titleCharcoalHits = 0;
        let titleSamples = 0;
        for (let sx = rs + 10; sx <= re - 10; sx += 12) {
          const tl = getLuma(sx, titleY);
          if (tl >= 14 && tl <= 52) titleCharcoalHits += 1;
          titleSamples += 1;
        }
        if (titleSamples === 0 || titleCharcoalHits / titleSamples < 0.45) return;

        // Walk left & right outer borders downward from title bar to locate exact window bottom
        let ySideEnd = yTop + titleH;
        let missRun = 0;
        for (let y = yTop + titleH; y < imgH - 2; y++) {
          const lOk =
            isPopupFramePx(rs - 1, y) || isPopupFramePx(rs, y) || isPopupFramePx(rs + 1, y);
          const rOk =
            isPopupFramePx(re - 1, y) || isPopupFramePx(re, y) || isPopupFramePx(re + 1, y);
          if (lOk && rOk) {
            ySideEnd = y;
            missRun = 0;
          } else if (lOk || rOk) {
            missRun += 1;
          } else {
            missRun += 2;
          }
          if (missRun > 22) break;
        }

        // Check if top border is focused gold so bottom search locks onto the matching gold frame first
        let goldTopHits = 0;
        for (let s = 0; s < 8; s++) {
          const sx = Math.round(rs + 10 + ((re - rs - 20) * s) / 7);
          if (isFocusedGoldPx(sx, yTop)) goldTopHits += 1;
        }
        const isFocusedTop = goldTopHits >= 5;

        const yMin = yTop + gridOffsetY + Math.floor(cellPx * 0.9);
        const testBottomLine = (yb: number, goldOnly: boolean): boolean => {
          let fH = 0;
          let bH = 0;
          for (let s = 0; s < 12; s++) {
            const sx = Math.round(rs + 10 + ((re - rs - 20) * s) / 11);
            if (goldOnly ? isFocusedGoldPx(sx, yb) : isPopupFramePx(sx, yb)) fH += 1;
            let mb = 255;
            for (let k = 1; k <= botInsetMax; k++) {
              const kl = getLuma(sx, yb - k);
              if (kl < mb) mb = kl;
            }
            if (mb < 16) bH += 1;
          }
          return fH >= (goldOnly ? 6 : 8) && bH >= 8;
        };

        let bestBot = -1;
        const tightMax = Math.min(imgH - 2, ySideEnd + 8);
        const tightMin = Math.max(yMin, ySideEnd - 12);
        if (isFocusedTop) {
          for (let yb = tightMax; yb >= tightMin; yb--) {
            if (testBottomLine(yb, true)) {
              bestBot = yb;
              break;
            }
          }
        }
        if (bestBot <= 0) {
          for (let yb = tightMax; yb >= tightMin; yb--) {
            if (testBottomLine(yb, false)) {
              bestBot = yb;
              break;
            }
          }
        }
        if (bestBot <= 0) {
          const wideMax = Math.min(imgH - 2, ySideEnd + 14);
          for (let yb = wideMax; yb >= yMin; yb--) {
            if (testBottomLine(yb, isFocusedTop) || (!isFocusedTop && testBottomLine(yb, false))) {
              bestBot = yb;
              break;
            }
          }
        }
        if (bestBot <= 0) {
          const wideMax = Math.min(imgH - 2, ySideEnd + 14);
          for (let yb = wideMax; yb >= yMin; yb--) {
            if (testBottomLine(yb, false)) {
              bestBot = yb;
              break;
            }
          }
        }
        if (bestBot <= 0) return;

        outerWindows.push({
          xLeft: rs,
          xRight: re,
          yTop,
          yBot: bestBot,
          score: (re - rs) * (bestBot - yTop),
        });
      };

      for (let x = minX; x <= maxX; x++) {
        if (x < maxX && isTopFrameRunPx(x, yTop)) {
          if (runStart === -1) runStart = x;
          lastHit = x;
        } else if (runStart !== -1 && (x === maxX || x - lastHit > maxGap)) {
          evaluateRun(runStart, lastHit);
          runStart = -1;
        }
      }
    }

    // Deduplicate overlapping outer windows (prefer largest area)
    outerWindows.sort((a, b) => b.score - a.score);
    const keptWindows: typeof outerWindows = [];
    for (const cand of outerWindows) {
      const overlaps = keptWindows.some((k) => {
        const ix = Math.max(0, Math.min(cand.xRight, k.xRight) - Math.max(cand.xLeft, k.xLeft));
        const iy = Math.max(0, Math.min(cand.yBot, k.yBot) - Math.max(cand.yTop, k.yTop));
        const minArea = Math.min(cand.score, k.score);
        return ix * iy > minArea * 0.25;
      });
      if (!overlaps) keptWindows.push(cand);
    }

    // Stage B: Convert each kept outer window into either a Uniform Single Grid OR Multi-Pocket Sub-Grids
    keptWindows.forEach((w, winIdx) => {
      const ix0 = w.xLeft + insetX;
      const ix1 = w.xRight - insetX;
      const iy0 = w.yTop + gridOffsetY;
      const iy1 = w.yBot - Math.round(6 * scaleY);
      const innerW = ix1 - ix0;
      const innerH = iy1 - iy0;
      const cols = Math.round(innerW / cellPx);
      const rows = Math.round(innerH / cellPx);
      const wErr = Math.abs(innerW - cols * cellPx);
      const hErr = Math.abs(innerH - rows * cellPx);
      const parentFramePx = {
        x0: Math.max(0, w.xLeft - 4),
        y0: Math.max(0, w.yTop - 4),
        x1: Math.min(imgW, w.xRight + 4),
        y1: Math.min(imgH, w.yBot + 4),
      };

      const isUniformSingle =
        cols >= 2 &&
        cols <= 18 &&
        rows >= 1 &&
        rows <= 18 &&
        wErr <= Math.max(12, Math.round(cols * 1.6 * scaleY)) &&
        hErr <= Math.max(14, Math.round(rows * 1.8 * scaleY));

      if (isUniformSingle) {
        const cellW = innerW / cols;
        const cellH = innerH / rows;
        let hasOcc = false;
        for (let rr = 0; rr < rows && !hasOcc; rr++) {
          for (let cc = 0; cc < cols && !hasOcc; cc++) {
            if (isCellOccupied(data, imgW, ix0 + cc * cellW, iy0 + rr * cellH, cellW, cellH)) {
              hasOcc = true;
            }
          }
        }
        if (!hasOcc) return;

        const { refX0, refY0, refCellW, refCellH } = refineGridAlignment(
          data,
          imgW,
          imgH,
          ix0,
          iy0,
          cols,
          rows,
          cellW,
          cellH,
          cellPx
        );
        const label =
          cols === 14 && rows === 14
            ? `Open Box #${winIdx + 1} (14×14)`
            : `Open Container #${winIdx + 1} (${cols}×${rows})`;
        detected.push({
          id: `container-${winIdx + 1}`,
          label,
          kind: 'open_container',
          x: refX0 / imgW,
          y: refY0 / imgH,
          width: (cols * refCellW) / imgW,
          height: (rows * refCellH) / imgH,
          cols,
          rows,
          framePx: parentFramePx,
        });
      } else {
        const pockets = extractMultiPocketSubGrids(data, imgW, imgH, ix0, iy0, ix1, iy1, cellPx);
        pockets.forEach((p, pIdx) => {
          detected.push({
            id: `container-${winIdx + 1}-p${pIdx + 1}`,
            label: `Open Container #${winIdx + 1} (${p.cols}×${p.rows})`,
            kind: 'open_container',
            x: p.x0 / imgW,
            y: p.y0 / imgH,
            width: (p.cols * p.cellW) / imgW,
            height: (p.rows * p.cellH) / imgH,
            cols: p.cols,
            rows: p.rows,
            framePx: parentFramePx,
          });
        });
      }
    });
  } catch {
    // ignore container scan errors gracefully
  }

  return detected;
}

export function detectAllEftGrids(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  scanMode: StashScanMode = 'all',
  overrideMainGrid?: StashGridRegion | null
): DetectedStashGrid[] {
  const cellPx = imgH * EFT_CELL_HEIGHT_RATIO;
  const mainGrid: DetectedStashGrid = overrideMainGrid
    ? {
        id: 'main-stash',
        label: `Main Stash (${overrideMainGrid.cols}×${overrideMainGrid.rows})`,
        kind: 'main_stash',
        ...overrideMainGrid,
      }
    : detectMainStashGrid(ctx, imgW, imgH);

  if (scanMode === 'stash_only') return [mainGrid];

  const containers = detectOpenContainerGrids(ctx, imgW, imgH, cellPx, mainGrid);
  if (scanMode === 'containers_only') return containers;

  return [mainGrid, ...containers];
}

/**
 * Segments occupied cells inside a detected grid into individual item tiles (`1×1`, `1×2`, `2×2`, etc.)
 * using EFT's **bright neutral-grey 1px divider lines** + **top-right label exclusivity**.
 */
export function segmentStashTiles(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  grid: DetectedStashGrid,
  occludingRects: Array<{ x0: number; y0: number; x1: number; y1: number }> = []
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
  const occludedGrid: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const hasLabel: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const bgRgb: Array<Array<[number, number, number]>> = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => [0, 0, 0] as [number, number, number])
  );
  const topLeftRgb: Array<Array<[number, number, number]>> = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => [0, 0, 0] as [number, number, number])
  );

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * cellW;
      const y0 = r * cellH;
      const absCx = gx + x0 + cellW * 0.5;
      const absCy = gy + y0 + cellH * 0.5;
      const occluded = occludingRects.some(
        (rect) => absCx >= rect.x0 && absCx <= rect.x1 && absCy >= rect.y0 && absCy <= rect.y1
      );
      if (occluded) {
        occludedGrid[r][c] = true;
        occupied[r][c] = false;
        hasLabel[r][c] = false;
        continue;
      }
      occupied[r][c] = isCellOccupied(data, gw, x0, y0, cellW, cellH);
      hasLabel[r][c] = occupied[r][c] && cellHasTopRightLabel(data, gw, x0, y0, cellW, cellH);

      // Sample top-left safe corner (no shortName, no FiR checkmark, no stack count)
      const tlx0 = Math.floor(x0 + cellW * 0.06);
      const tlx1 = Math.min(gw, Math.floor(x0 + cellW * 0.22));
      const tly0 = Math.floor(y0 + cellH * 0.06);
      const tly1 = Math.min(gh, Math.floor(y0 + cellH * 0.22));
      let tr = 0;
      let tg = 0;
      let tb = 0;
      let tc = 0;
      for (let y = tly0; y < tly1; y++) {
        for (let x = tlx0; x < tlx1; x++) {
          const i = (y * gw + x) * 4;
          tr += data[i];
          tg += data[i + 1];
          tb += data[i + 2];
          tc += 1;
        }
      }
      topLeftRgb[r][c] = tc > 0 ? [tr / tc, tg / tc, tb / tc] : [0, 0, 0];

      // Sample lower-left quiet corner for rarity background color
      const sx0 = Math.floor(x0 + cellW * 0.08);
      const sx1 = Math.min(gw, Math.floor(x0 + cellW * 0.25));
      const sy0 = Math.floor(y0 + cellH * 0.7);
      const sy1 = Math.min(gh, Math.floor(y0 + cellH * 0.9));
      let sr = 0;
      let sg = 0;
      let sb = 0;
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
    }
  }

  const scaleY = imgH / 1080;
  const borderStep = Math.max(2, Math.round(2.2 * scaleY));

  /**
   * Measures straight-line EFT 1px divider ratio along a FIXED offset `d ∈ [-2..+2]`,
   * avoiding wobbling-`d` false positives on diagonal gun barrels, backpack straps, and labels.
   */
  const measureFixedBorderRatio = (r1: number, c1: number, r2: number, c2: number): number => {
    let bestFixedRatio = 0;

    if (r1 === r2) {
      const bx = Math.round(Math.max(c1, c2) * cellW);
      const y0 = Math.floor(r1 * cellH + cellH * 0.12);
      const y1 = Math.min(gh, Math.floor((r1 + 1) * cellH - cellH * 0.12));
      for (let d = -2; d <= 2; d++) {
        const x = Math.max(0, Math.min(gw - 1, bx + d));
        const xL = Math.max(0, x - borderStep);
        const xR = Math.min(gw - 1, x + borderStep);
        let hits = 0;
        let tot = 0;
        for (let y = y0; y < y1; y += 2) {
          const i = (y * gw + x) * 4;
          const l = pixelLuma(data, i);
          const ch = pixelChroma(data, i);
          const lL = pixelLuma(data, (y * gw + xL) * 4);
          const lR = pixelLuma(data, (y * gw + xR) * 4);
          const isBrightRidge =
            l >= 48 && l <= 135 && ch < 24 && l - Math.min(lL, lR) >= 6 && l - Math.max(lL, lR) >= -6;
          const isBrightToBrightSeam = l < 75 && ch < 24 && Math.min(lL, lR) - l >= 18;
          if (isBrightRidge || isBrightToBrightSeam) hits += 1;
          tot += 1;
        }
        const rat = tot > 0 ? hits / tot : 0;
        if (rat > bestFixedRatio) bestFixedRatio = rat;
      }
    } else {
      const by = Math.round(Math.max(r1, r2) * cellH);
      const x0 = Math.floor(c1 * cellW + cellW * 0.12);
      const x1 = Math.min(gw, Math.floor((c1 + 1) * cellW - cellW * 0.12));
      for (let d = -2; d <= 2; d++) {
        const y = Math.max(0, Math.min(gh - 1, by + d));
        const yU = Math.max(0, y - borderStep);
        const yD = Math.min(gh - 1, y + borderStep);
        let hits = 0;
        let tot = 0;
        for (let x = x0; x < x1; x += 2) {
          const i = (y * gw + x) * 4;
          const l = pixelLuma(data, i);
          const ch = pixelChroma(data, i);
          const lU = pixelLuma(data, (yU * gw + x) * 4);
          const lD = pixelLuma(data, (yD * gw + x) * 4);
          const isBrightRidge =
            l >= 48 && l <= 135 && ch < 24 && l - Math.min(lU, lD) >= 6 && l - Math.max(lU, lD) >= -6;
          const isBrightToBrightSeam = l < 75 && ch < 24 && Math.min(lU, lD) - l >= 18;
          if (isBrightRidge || isBrightToBrightSeam) hits += 1;
          tot += 1;
        }
        const rat = tot > 0 ? hits / tot : 0;
        if (rat > bestFixedRatio) bestFixedRatio = rat;
      }
    }

    return bestFixedRatio;
  };

  /**
   * Determines whether two adjacent occupied cells belong to DIFFERENT items.
   * - Uses fixed-offset straight-line divider ratios so guns, armors, and backpacks stay whole
   *   while adjacent Junk Box items and 1×1 ammo stacks split cleanly.
   */
  const hasBorderBetween = (r1: number, c1: number, r2: number, c2: number): boolean => {
    // Prevent empty stash cells from chaining together across faint empty-cell lines
    if (!occupied[r1][c1] && !occupied[r2][c2]) return true;

    const ratio = measureFixedBorderRatio(r1, c1, r2, c2);

    // Connect occupied item cell to an adjacent dark interior cell (e.g. under DVL-10/AKS-74U barrel) only when clearly borderless
    if (!occupied[r1][c1] || !occupied[r2][c2]) {
      return ratio >= 0.25;
    }

    // Vertical boundaries: EFT labels never wrap vertically
    if (c1 === c2 && r2 > r1) {
      if (hasLabel[r2][c2]) return ratio >= 0.36;
      return ratio >= 0.68;
    }

    // Horizontal boundaries: keep large items (armors, bags, Junk Box) intact without noisy color-diff splits
    if (ratio >= 0.62) return true;
    if (ratio < 0.38) return false;

    return hasLabel[r1][c1] && hasLabel[r2][c2];
  };

  const hasBottomRightBadge = (px: number, py: number, pw: number, ph: number): boolean => {
    const bx0 = Math.max(0, Math.floor(px - gx + pw - cellW * 0.72));
    const bx1 = Math.min(gw, Math.floor(px - gx + pw - 2));
    const by0 = Math.max(0, Math.floor(py - gy + ph - cellH * 0.27));
    const by1 = Math.min(gh, Math.floor(py - gy + ph - 1));
    let cnt = 0;
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) {
        const i = (y * gw + x) * 4;
        const l = pixelLuma(data, i);
        const ch = pixelChroma(data, i);
        if (l - ch * 1.4 > 142) {
          cnt += 1;
          if (cnt >= 8) return true;
        }
      }
    }
    return false;
  };

  // Border-graph connected components: keeps guns with dark interior cells (e.g. AKS-74U 4×2, DVL-10 5×2)
  // whole so embedded magazines/grips never split off as separate 1×1 items.
  const visited: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const tiles: SegmentedStashTile[] = [];

  const emitTileRect = (minR: number, minC: number, w: number, h: number) => {
    const px = Math.round(gx + minC * cellW);
    const py = Math.round(gy + minR * cellH);
    const pw = Math.round(w * cellW);
    const ph = Math.round(h * cellH);
    let rgb = bgRgb[minR][minC];
    if (!occupied[minR][minC]) {
      outer: for (let dr = 0; dr < h; dr++) {
        for (let dc = 0; dc < w; dc++) {
          if (occupied[minR + dr][minC + dc]) {
            rgb = bgRgb[minR + dr][minC + dc];
            break outer;
          }
        }
      }
    }
    tiles.push({
      id: `${grid.id}-r${minR}c${minC}-${w}x${h}`,
      gridId: grid.id,
      sourceLabel: grid.label,
      col: minC,
      row: minR,
      wSlots: w,
      hSlots: h,
      px,
      py,
      pw,
      ph,
      rarityColor: classifyTileRgbToRarity(rgb[0], rgb[1], rgb[2]),
      hasTopRightLabel: hasLabel[minR][minC + w - 1],
      hasBottomRightBadge: hasBottomRightBadge(px, py, pw, ph),
    });
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (visited[r][c] || occludedGrid[r][c]) continue;

      const queue: Array<[number, number]> = [[r, c]];
      const comp: Array<[number, number]> = [];
      visited[r][c] = true;
      let anyOcc = false;
      let minR = r;
      let maxR = r;
      let minC = c;
      let maxC = c;

      while (queue.length > 0) {
        const [cr, cc] = queue.shift()!;
        comp.push([cr, cc]);
        if (occupied[cr][cc] || hasLabel[cr][cc]) anyOcc = true;
        if (cr < minR) minR = cr;
        if (cr > maxR) maxR = cr;
        if (cc < minC) minC = cc;
        if (cc > maxC) maxC = cc;

        const dirs: Array<[number, number]> = [
          [0, 1],
          [0, -1],
          [1, 0],
          [-1, 0],
        ];
        for (const [dr, dc] of dirs) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          if (visited[nr][nc] || occludedGrid[nr][nc]) continue;
          const ar = Math.min(cr, nr);
          const ac = Math.min(cc, nc);
          const br = Math.max(cr, nr);
          const bc = Math.max(cc, nc);
          if (!hasBorderBetween(ar, ac, br, bc)) {
            visited[nr][nc] = true;
            queue.push([nr, nc]);
          }
        }
      }

      if (!anyOcc) continue;

      const rw = maxC - minC + 1;
      const rh = maxR - minR + 1;
      if (comp.length >= rw * rh * 0.7) {
        emitTileRect(minR, minC, rw, rh);
      } else {
        // Safety fallback: greedy rectangular packing strictly inside this component's cells
        const inComp = new Set(comp.map(([cr, cc]) => `${cr},${cc}`));
        const packed = new Set<string>();
        comp.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        for (const [sr, sc] of comp) {
          const key = `${sr},${sc}`;
          if (packed.has(key)) continue;
          let w = 1;
          while (sc + w < cols && inComp.has(`${sr},${sc + w}`) && !packed.has(`${sr},${sc + w}`)) {
            w += 1;
          }
          let h = 1;
          while (sr + h < rows) {
            let ok = true;
            for (let dc = 0; dc < w; dc++) {
              const k = `${sr + h},${sc + dc}`;
              if (!inComp.has(k) || packed.has(k)) {
                ok = false;
                break;
              }
            }
            if (!ok) break;
            h += 1;
          }
          let rectHasOcc = false;
          for (let dr = 0; dr < h; dr++) {
            for (let dc = 0; dc < w; dc++) {
              const rr = sr + dr;
              const cc = sc + dc;
              packed.add(`${rr},${cc}`);
              if (occupied[rr][cc] || hasLabel[rr][cc]) rectHasOcc = true;
            }
          }
          if (rectHasOcc) {
            emitTileRect(sr, sc, w, h);
          }
        }
      }
    }
  }

  return tiles;
}

/**
 * Selects the best horizontal ink band for an EFT top-right `shortName` label strip:
 * skips thin 1–2px border slivers at the top edge (`y0 <= 1 && height <= 2`) when real text exists below,
 * and stops before disconnected bottom-edge bullet glints (e.g. diagonal glare below `PP`).
 */
export function selectBestInkBand(
  rowInk: Int32Array | number[],
  ch: number
): { y0: number; y1: number } | null {
  const upperLimit = Math.max(1, Math.floor(ch * 0.72));
  const bands: Array<{ y0: number; y1: number; totalInk: number }> = [];

  let y = 0;
  while (y < upperLimit && y < rowInk.length) {
    if (rowInk[y] < 1) {
      y += 1;
      continue;
    }
    const y0 = y;
    let y1 = y;
    let totalInk = rowInk[y];
    let gap = 0;
    y += 1;
    while (y < rowInk.length) {
      if (rowInk[y] >= 1) {
        y1 = y;
        totalInk += rowInk[y];
        gap = 0;
      } else {
        gap += 1;
        if (gap > 1) break;
      }
      y += 1;
    }
    bands.push({ y0, y1, totalInk });
  }

  if (bands.length === 0) return null;

  const hasTallBand = bands.some((b) => b.y1 - b.y0 + 1 >= 4);
  const filtered = hasTallBand
    ? bands.filter((b) => !(b.y0 <= 1 && b.y1 - b.y0 + 1 <= 2))
    : bands;

  const pool = filtered.length > 0 ? filtered : bands;
  const firstGood = pool.find((b) => b.y1 - b.y0 + 1 >= 4 && b.totalInk >= 6);
  if (firstGood) {
    return { y0: firstGood.y0, y1: firstGood.y1 };
  }

  let best = pool[0];
  for (let i = 1; i < pool.length; i++) {
    if (pool[i].totalInk > best.totalInk) best = pool[i];
  }
  return { y0: best.y0, y1: best.y1 };
}

/**
 * 4× chroma-penalized soft inverted-grayscale strip builder.
 * Tight-crops the topmost text ink band to trim away diagonal bullet glints below short labels (e.g. `PP`),
 * avoiding bilinear washout on tiny Bender characters.
 */
function buildSmoothInvertedStripCanvas(
  srcCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  options?: { tightCrop?: boolean; crisp?: boolean }
): HTMLCanvasElement {
  const cw = Math.max(8, Math.round(sw));
  const ch = Math.max(8, Math.round(sh));
  const tightCrop = options?.tightCrop !== false;
  const crisp = Boolean(options?.crisp);

  const tmp = document.createElement('canvas');
  tmp.width = cw;
  tmp.height = ch;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(srcCanvas, Math.round(sx), Math.round(sy), cw, ch, 0, 0, cw, ch);

  const img = tctx.getImageData(0, 0, cw, ch);
  const d = img.data;
  const rowInk = new Int32Array(ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = (y * cw + x) * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const eff = luma - chroma * 1.15;
      let t = (eff - 72) / 94;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const v = Math.round(255 * (1 - t));
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
      if (v < 200) rowInk[y] += 1;
    }
  }
  tctx.putImageData(img, 0, 0);

  let srcX0 = 0;
  let srcY0 = 0;
  let srcW = cw;
  let srcH = ch;

  if (tightCrop) {
    const band = selectBestInkBand(rowInk, ch);
    if (band) {
      let minX = cw;
      let maxX = -1;
      for (let y = band.y0; y <= band.y1; y++) {
        for (let x = 0; x < cw; x++) {
          if (d[(y * cw + x) * 4] < 205) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      if (maxX >= minX && band.y1 >= band.y0) {
        srcX0 = Math.max(0, minX - 3);
        srcY0 = Math.max(0, band.y0 - 2);
        const srcX1 = Math.min(cw - 1, maxX + 3);
        const srcY1 = Math.min(ch - 1, band.y1 + 2);
        srcW = Math.max(4, srcX1 - srcX0 + 1);
        srcH = Math.max(4, srcY1 - srcY0 + 1);
      }
    }
  }

  const scale = 4;
  const pad = 16;
  const out = document.createElement('canvas');
  out.width = srcW * scale + pad * 2;
  out.height = srcH * scale + pad * 2;
  const octx = out.getContext('2d')!;
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, out.width, out.height);
  octx.imageSmoothingEnabled = !crisp;
  if (!crisp) {
    octx.imageSmoothingQuality = 'high';
  }
  octx.drawImage(tmp, srcX0, srcY0, srcW, srcH, pad, pad, srcW * scale, srcH * scale);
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
  scanMode?: StashScanMode;
  index: IndexedStashItem[];
  onProgress?: (p: StashScanProgress) => void;
}): Promise<{
  entries: ScannedStashEntry[];
  grid: StashGridRegion;
  detectedGrids: DetectedStashGrid[];
  imageWidth: number;
  imageHeight: number;
}> {
  const { dataUrl, index, onProgress, scanMode = 'all' } = params;
  onProgress?.({ phase: 'init', done: 0, total: 1, currentLabel: 'Loading image...' });

  const img = await loadImageFromDataUrl(dataUrl);
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;

  const canvas = document.createElement('canvas');
  canvas.width = imgW;
  canvas.height = imgH;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);

  onProgress?.({ phase: 'segment', done: 0, total: 1, currentLabel: 'Detecting stash & open boxes...' });

  const bridge = getBridge();
  const detectedGrids = detectAllEftGrids(ctx, imgW, imgH, scanMode, params.grid);
  const scaleY = imgH / 1080;
  const titleH = Math.max(16, Math.round(24 * scaleY));

  // OCR open container title bars (cached per outer popup window so multi-pocket containers OCR once)
  const titleOcrCache = new Map<string, string>();
  for (const g of detectedGrids) {
    if (g.kind !== 'open_container') continue;
    let titleText = '';
    if (g.framePx) {
      const frameKey = `${g.framePx.x0},${g.framePx.y0},${g.framePx.x1},${g.framePx.y1}`;
      if (titleOcrCache.has(frameKey)) {
        titleText = titleOcrCache.get(frameKey)!;
      } else {
        const fx = g.framePx.x0 + 4;
        const fy = g.framePx.y0 + 4;
        const fw = Math.max(40, g.framePx.x1 - g.framePx.x0 - 8);
        const cropX = fx + Math.round(28 * scaleY);
        const cropW = Math.max(32, Math.min(Math.round(210 * scaleY), fw - Math.round(68 * scaleY)));
        const titleCanvas = buildSmoothInvertedStripCanvas(canvas, cropX, fy + 2, cropW, Math.max(14, titleH - 4));
        try {
          const res = await bridge.ocrRecognize(titleCanvas.toDataURL('image/png'), false);
          titleText = res.text;
        } catch {
          titleText = '';
        }
        titleOcrCache.set(frameKey, titleText);
      }
    }
    const category = detectContainerCategoryFromTitle(titleText, g.cols, g.rows);
    g.titleText = titleText || undefined;
    g.containerCategory = category;
    const cleanedTitleNorm = normalizeOcrText(titleText);
    const cleanedTitleDisplay = titleText
      .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const catLabel =
      category === 'junk'
        ? 'Junk Box'
        : category === 'ammo'
          ? 'Ammo Case'
          : category === 'meds'
            ? 'Medcase'
            : category === 'mags'
              ? 'Mag Case'
              : category === 'food'
                ? 'Holodilnick'
                : cleanedTitleNorm.replace(/[^A-Z0-9]/g, '').length >= 2 && cleanedTitleDisplay
                  ? cleanedTitleDisplay
                  : 'Open Container';
    g.label = `${catLabel} (${g.cols}×${g.rows})`;
  }

  const primaryGrid = detectedGrids.find((g) => g.kind === 'main_stash') ?? detectedGrids[0] ?? estimateDefaultStashGrid(imgW, imgH);
  const gridCategoryMap = new Map<string, ContainerCategory>();
  for (const g of detectedGrids) {
    gridCategoryMap.set(g.id, g.containerCategory ?? 'any');
  }

  const occludingRects = detectedGrids
    .filter((g) => g.kind === 'open_container' && g.framePx)
    .map((g) => g.framePx!);

  const tiles: SegmentedStashTile[] = [];
  for (const g of detectedGrids) {
    tiles.push(...segmentStashTiles(ctx, imgW, imgH, g, g.kind === 'main_stash' ? occludingRects : []));
  }

  if (tiles.length === 0) {
    onProgress?.({ phase: 'done', done: 0, total: 0 });
    return { entries: [], grid: primaryGrid, detectedGrids, imageWidth: imgW, imageHeight: imgH };
  }

  onProgress?.({
    phase: 'ocr',
    done: 0,
    total: tiles.length,
    currentLabel: `Starting parallel OCR (${tiles.length} slots across ${detectedGrids.length} grid${detectedGrids.length > 1 ? 's' : ''})...`,
  });

  const singleCellH = imgH * EFT_CELL_HEIGHT_RATIO;
  const CHUNK_SIZE = 12;

  interface TileOcrPacket {
    tile: SegmentedStashTile;
    containerCategory: ContainerCategory;
    ocrText: string;
    ocrConfidence: number;
    stackRaw?: string;
    stackHint?: ReturnType<typeof parseStackCountText>;
    isNoisyFragment: boolean;
    ocrCandidates: StashMatchCandidate[];
    allCandidateItems: Map<string, { item: TarkovItem; ocrScore: number }>;
  }

  const packets: TileOcrPacket[] = [];

  for (let start = 0; start < tiles.length; start += CHUNK_SIZE) {
    const chunk = tiles.slice(start, start + CHUNK_SIZE);
    const batchReq: Array<{ id: string; pngDataUrl: string; digitsOnly?: boolean }> = [];

    const labelTopPad = Math.max(2, Math.round(2.5 * scaleY));
    for (const tile of chunk) {
      const stripH = Math.max(12, Math.round(singleCellH * 0.28));
      // Right-align multi-slot label crop so bright silver left-cell art never ruins OCR, widened for long rifle names
      const maxCropFactor = tile.wSlots >= 3 ? 2.6 : 1.65;
      const cropW = Math.min(tile.pw - 4, Math.round(singleCellH * maxCropFactor));
      const cropX = tile.px + tile.pw - cropW - 2;
      const labelCanvas = buildSmoothInvertedStripCanvas(
        canvas,
        cropX,
        tile.py + labelTopPad,
        cropW,
        stripH
      );
      batchReq.push({ id: `lbl:${tile.id}`, pngDataUrl: labelCanvas.toDataURL('image/png'), digitsOnly: false });

      if (tile.hasBottomRightBadge) {
        const badgeH = Math.max(12, Math.round(singleCellH * 0.26));
        const badgeW = Math.max(16, Math.round(singleCellH * 0.72));
        const badgeCanvas = buildSmoothInvertedStripCanvas(
          canvas,
          tile.px + tile.pw - badgeW - 2,
          tile.py + tile.ph - badgeH - 1,
          badgeW,
          badgeH,
          { tightCrop: true, crisp: true }
        );
        // Use the full parallel text scheduler (reads single digits like "6" at 88% vs "" on digits-only whitelist)
        batchReq.push({ id: `qty:${tile.id}`, pngDataUrl: badgeCanvas.toDataURL('image/png'), digitsOnly: false });
      }
    }

    const batchRes = await bridge.ocrRecognizeBatch(batchReq);
    const resMap = new Map(batchRes.map((r) => [r.id, r]));

    // Targeted crisp retry for labeled tiles whose first OCR read returned no alphanumerics (e.g. "PP" -> "" or "-")
    const retryReq: Array<{ id: string; pngDataUrl: string; digitsOnly?: boolean }> = [];
    for (const tile of chunk) {
      if (!tile.hasTopRightLabel) continue;
      const firstLbl = resMap.get(`lbl:${tile.id}`);
      const alnum = normalizeOcrText(firstLbl?.text ?? '').replace(/[^A-Z0-9]/g, '');
      if (alnum.length > 0) continue;
      const retryH = Math.max(10, Math.round(singleCellH * 0.22));
      const retryW = Math.min(tile.pw - 4, Math.round(singleCellH * 0.85));
      const retryX = tile.px + tile.pw - retryW - 2;
      const retryCanvas = buildSmoothInvertedStripCanvas(canvas, retryX, tile.py + labelTopPad, retryW, retryH, {
        tightCrop: true,
        crisp: true,
      });
      retryReq.push({ id: `lbl:${tile.id}`, pngDataUrl: retryCanvas.toDataURL('image/png'), digitsOnly: false });
    }
    if (retryReq.length > 0) {
      const retryRes = await bridge.ocrRecognizeBatch(retryReq);
      for (const rr of retryRes) {
        if (normalizeOcrText(rr.text).replace(/[^A-Z0-9]/g, '').length > 0) {
          resMap.set(rr.id, rr);
        }
      }
    }

    for (const tile of chunk) {
      const containerCategory = gridCategoryMap.get(tile.gridId) ?? 'any';
      const lbl = resMap.get(`lbl:${tile.id}`) ?? { text: '', confidence: 0 };
      const qtyRes = resMap.get(`qty:${tile.id}`);
      let stackHint: ReturnType<typeof parseStackCountText> | undefined;
      if (qtyRes && qtyRes.confidence >= 0.5 && qtyRes.text.trim().length > 0) {
        const parsedStack = parseStackCountText(qtyRes.text);
        if (parsedStack.isRatio || parsedStack.qty > 1) {
          stackHint = parsedStack;
        }
      }
      const trimmedLbl = lbl.text.trim();

      const isNoisyFragment =
        (!tile.hasTopRightLabel && (lbl.confidence < 0.55 || trimmedLbl.length <= 2)) ||
        (trimmedLbl.length <= 1 && lbl.confidence < 0.65);

      const broadOcr = isNoisyFragment
        ? { bestMatch: null, confidence: 0, alternatives: [] as StashMatchCandidate[] }
        : matchOcrLabelToItem({
            ocrText: lbl.text,
            slotWidth: tile.wSlots,
            slotHeight: tile.hSlots,
            rarityColor: tile.rarityColor,
            stackHint,
            containerCategory,
            index,
            topK: 18,
            minTextScore: 0.26,
          });

      const allCandidateItems = new Map<string, { item: TarkovItem; ocrScore: number }>();
      for (const alt of broadOcr.alternatives) {
        allCandidateItems.set(alt.item.id, { item: alt.item, ocrScore: alt.score });
      }

      // For specialized containers (Junk Box / Ammo / Meds / Mags / Food), search ALL eligible same-size items visually!
      if (containerCategory !== 'any') {
        const exhaustive = getAllVisualCandidatesForSlot({
          slotWidth: tile.wSlots,
          slotHeight: tile.hSlots,
          containerCategory,
          index,
        });
        for (const it of exhaustive) {
          if (!allCandidateItems.has(it.id)) {
            allCandidateItems.set(it.id, { item: it, ocrScore: 0 });
          }
        }
      } else if (isNoisyFragment || broadOcr.confidence < 0.65 || broadOcr.alternatives.length < 4) {
        const fallbacks = getFallbackVisualCandidates({
          slotWidth: tile.wSlots,
          slotHeight: tile.hSlots,
          rarityColor: tile.rarityColor,
          stackHint,
          ocrText: lbl.text,
          isContainer: tile.gridId !== 'main-stash',
          containerCategory,
          index,
          limit: 36,
        });
        for (const fb of fallbacks) {
          if (!allCandidateItems.has(fb.id)) {
            allCandidateItems.set(fb.id, { item: fb, ocrScore: 0 });
          }
        }
      }

      packets.push({
        tile,
        containerCategory,
        ocrText: lbl.text,
        ocrConfidence: lbl.confidence,
        stackRaw: qtyRes?.text || undefined,
        stackHint,
        isNoisyFragment,
        ocrCandidates: broadOcr.alternatives,
        allCandidateItems,
      });
    }

    const done = Math.min(tiles.length, start + chunk.length);
    const lastPkt = packets[packets.length - 1];
    onProgress?.({
      phase: 'ocr',
      done,
      total: tiles.length,
      currentLabel: lastPkt?.ocrCandidates[0]?.item.shortName || lastPkt?.ocrText || `Slot ${done}`,
    });
  }

  // Stage 3: Load ALL uncached candidate icons in chunks of 150 (no hard cap — disk-cached permanently!)
  const uncachedRequests: Array<{ id: string; url: string }> = [];
  const seenUncached = new Set<string>();
  for (const pkt of packets) {
    for (const { item } of pkt.allCandidateItems.values()) {
      if (iconFingerprintCache.has(item.id) || seenUncached.has(item.id)) continue;
      const url = item.gridImageLink || item.iconLink;
      if (!url) continue;
      seenUncached.add(item.id);
      uncachedRequests.push({ id: item.id, url });
    }
  }

  const fpCanvas = document.createElement('canvas');
  fpCanvas.width = FINGERPRINT_SIZE;
  fpCanvas.height = FINGERPRINT_SIZE;
  const fpCtx = fpCanvas.getContext('2d', { willReadFrequently: true })!;

  for (let start = 0; start < uncachedRequests.length; start += ICON_FETCH_CHUNK_SIZE) {
    const chunk = uncachedRequests.slice(start, start + ICON_FETCH_CHUNK_SIZE);
    onProgress?.({
      phase: 'visual',
      done: start,
      total: uncachedRequests.length,
      currentLabel: `Loading item visuals (${start} / ${uncachedRequests.length})...`,
    });

    try {
      const dataUrls = await bridge.getBatchIconDataUrls(chunk);
      for (const [itemId, iconUrl] of Object.entries(dataUrls)) {
        try {
          const iconImg = await loadImageFromDataUrl(iconUrl);
          fpCtx.clearRect(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
          fpCtx.fillStyle = '#0e1114';
          fpCtx.fillRect(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
          fpCtx.drawImage(iconImg, 0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
          const rgba = fpCtx.getImageData(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE).data;
          const aspect = (iconImg.naturalWidth || 1) / Math.max(1, iconImg.naturalHeight || 1);
          iconFingerprintCache.set(
            itemId,
            extractVisualFingerprintFromGrid(rgba, FINGERPRINT_SIZE, true, aspect)
          );
        } catch {
          // ignore unreadable icon
        }
      }
    } catch {
      // ignore chunk failure and continue
    }
  }

  onProgress?.({
    phase: 'visual',
    done: packets.length,
    total: packets.length,
    currentLabel: 'Visually verifying detected items...',
  });

  const entries: ScannedStashEntry[] = [];
  for (const pkt of packets) {
    const { tile } = pkt;

    // Build tile visual fingerprint (0°) and true-aspect rotated 90° fingerprint for non-square items
    fpCtx.clearRect(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
    fpCtx.drawImage(
      canvas,
      tile.px,
      tile.py,
      tile.pw,
      tile.ph,
      0,
      0,
      FINGERPRINT_SIZE,
      FINGERPRINT_SIZE
    );
    const tileRgba = fpCtx.getImageData(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE).data;
    const tileFp = extractVisualFingerprintFromGrid(
      tileRgba,
      FINGERPRINT_SIZE,
      true,
      tile.wSlots / Math.max(1, tile.hSlots)
    );

    let tileFpRot: VisualFingerprint | null = null;
    if (tile.wSlots !== tile.hSlots) {
      fpCtx.save();
      fpCtx.clearRect(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
      fpCtx.translate(FINGERPRINT_SIZE / 2, FINGERPRINT_SIZE / 2);
      fpCtx.rotate(Math.PI / 2);
      fpCtx.drawImage(
        canvas,
        tile.px,
        tile.py,
        tile.pw,
        tile.ph,
        -FINGERPRINT_SIZE / 2,
        -FINGERPRINT_SIZE / 2,
        FINGERPRINT_SIZE,
        FINGERPRINT_SIZE
      );
      fpCtx.restore();
      const rotRgba = fpCtx.getImageData(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE).data;
      tileFpRot = extractVisualFingerprintFromGrid(
        rotRgba,
        FINGERPRINT_SIZE,
        false,
        tile.hSlots / Math.max(1, tile.wSlots)
      );
    }

    const tileLandscape = tile.wSlots > tile.hSlots;
    const bestOcrScore = pkt.ocrCandidates[0]?.score ?? 0;
    const fusedList: Array<{ item: TarkovItem; score: number; visualSim: number }> = [];

    for (const { item, ocrScore } of pkt.allCandidateItems.values()) {
      const iw = item.width || 1;
      const ih = item.height || 1;
      const types = item.types ?? [];
      const isGunFitsTile =
        types.includes('gun') &&
        tile.wSlots * tile.hSlots >= 2 &&
        ((iw <= tile.wSlots && ih <= tile.hSlots) || (ih <= tile.wSlots && iw <= tile.hSlots));
      const dimExact =
        (iw === tile.wSlots && ih === tile.hSlots) ||
        (iw === tile.hSlots && ih === tile.wSlots) ||
        isGunFitsTile;
      const isStackableItem =
        types.includes('ammo') || item.categoryNames.some((c) => /money|currency/i.test(c));
      const applyStackHint = (base: number, itemOcrScore: number): number => {
        let s = base;
        if (pkt.stackHint && !pkt.stackHint.isRatio && pkt.stackHint.qty > 1) {
          if (isStackableItem) {
            if (itemOcrScore >= 0.65 || pkt.isNoisyFragment) s += 0.1;
          } else if (itemOcrScore < 0.88) {
            s -= 0.22;
          }
        } else if (pkt.stackHint && pkt.stackHint.isRatio) {
          if (types.includes('ammo')) s -= 0.2;
        }
        return Math.max(0, Math.min(1, s));
      };
      const refFp = iconFingerprintCache.get(item.id);
      if (refFp) {
        let visualSim = 0;
        if (tile.wSlots === tile.hSlots || iw === ih) {
          visualSim = computeVisualSimilarity(tileFp, refFp);
        } else {
          const itemLandscape = iw > ih;
          visualSim =
            itemLandscape === tileLandscape || !tileFpRot
              ? computeVisualSimilarity(tileFp, refFp)
              : computeVisualSimilarity(tileFpRot, refFp);
        }

        const hasOcr = !pkt.isNoisyFragment && ocrScore > 0;
        const fusedOcrVisual = fuseOcrAndVisualScore({
          ocrScore,
          visualScore: visualSim,
          hasOcrText: hasOcr,
          dimExact,
        });
        // Only let pure visual fallback compete when OCR itself wasn't a strong match (< 0.75)
        let score = fusedOcrVisual;
        if (bestOcrScore < 0.75) {
          const pureVisual = fuseOcrAndVisualScore({
            ocrScore: 0,
            visualScore: visualSim,
            hasOcrText: false,
            dimExact,
          });
          const pureVisFloor =
            bestOcrScore < 0.65 && pkt.containerCategory !== 'any' && dimExact ? 0.56 : 0.7;
          if (pureVisual >= pureVisFloor) {
            score = Math.max(score, pureVisual);
          }
        }
        score = applyStackHint(score, ocrScore);
        fusedList.push({ item, score, visualSim });
      } else if (!pkt.isNoisyFragment && ocrScore >= 0.45) {
        fusedList.push({ item, score: applyStackHint(ocrScore * 0.85, ocrScore), visualSim: 0 });
      }
    }

    fusedList.sort((a, b) => b.score - a.score);
    const best = fusedList[0];

    const acceptThreshold = pkt.isNoisyFragment
      ? pkt.containerCategory !== 'any'
        ? 0.56
        : 0.62
      : 0.48;
    const accepted = best && best.score >= acceptThreshold ? best : null;

    // Skip phantom unmatched label-less 0–1 char orphan fragments ("I", "J", ".", "-", "-e", "y")
    if (!accepted && !tile.hasTopRightLabel) {
      const alnum = normalizeOcrText(pkt.ocrText).replace(/[^A-Z0-9]/g, '');
      if (alnum.length <= 1 && (best?.visualSim ?? 0) < 0.52) {
        continue;
      }
    }

    const isStackable = Boolean(
      accepted &&
        (accepted.item.types.includes('ammo') ||
          accepted.item.categoryNames.some((c) => /money|ammo|currency/i.test(c)))
    );
    const resolvedQty =
      isStackable && pkt.stackHint && !pkt.stackHint.isRatio ? pkt.stackHint.qty : 1;

    entries.push({
      id: tile.id,
      sourceLabel: tile.sourceLabel,
      tile,
      ocrText: pkt.ocrText,
      ocrConfidence: pkt.ocrConfidence,
      matchConfidence: accepted ? Number(accepted.score.toFixed(3)) : best ? Number(best.score.toFixed(3)) : 0,
      visualConfidence: best ? Number(best.visualSim.toFixed(3)) : 0,
      stackRaw: pkt.stackRaw,
      isRatioBadge: pkt.stackHint?.isRatio ?? false,
      item: accepted ? accepted.item : null,
      alternatives: fusedList.slice(0, 5).map(({ item, score }) => ({ item, score })),
      qty: resolvedQty,
    });
  }

  onProgress?.({ phase: 'done', done: tiles.length, total: tiles.length });
  return { entries, grid: primaryGrid, detectedGrids, imageWidth: imgW, imageHeight: imgH };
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
 * Generates a realistic 1920×1080 EFT-styled stash screenshot containing iconic loot items
 * with authentic bright-grey 1px dividers for instant 1-click testing.
 */
export function generateDemoStashDataUrl(bundle: GameDataBundle): string {
  const W = 1920;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c0e11';
  ctx.fillRect(0, 0, W, H);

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

  ctx.fillStyle = '#0f1215';
  ctx.fillRect(gx, gy, gw, gh);
  ctx.strokeStyle = '#5a6069';
  ctx.lineWidth = 1;
  for (let r = 0; r <= grid.rows; r++) {
    const y = Math.round(gy + r * cellH) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx + gw, y);
    ctx.stroke();
  }
  for (let c = 0; c <= grid.cols; c++) {
    const x = Math.round(gx + c * cellW) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x, gy + gh);
    ctx.stroke();
  }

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

        ctx.fillStyle = RARITY_BG_HEX[(item.backgroundColor ?? 'default').toLowerCase()] ?? RARITY_BG_HEX.default;
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);

        ctx.fillStyle = 'rgba(220,220,220,0.18)';
        ctx.fillRect(x + Math.round(w * 0.25), y + Math.round(h * 0.38), Math.round(w * 0.5), Math.round(h * 0.38));

        // Bright neutral-grey 1px item border matching EFT 1.4
        ctx.strokeStyle = '#6c727a';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

        ctx.fillStyle = '#e8e6df';
        ctx.font = 'bold 12px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(item.shortName, x + w - 4, y + 3, w - 8);
        placed = true;
      }
    }
  }

  return canvas.toDataURL('image/png');
}
