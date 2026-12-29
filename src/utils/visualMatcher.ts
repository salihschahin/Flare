export interface VisualFingerprint {
  rgbVec: Float32Array;
  edgeVec: Float32Array;
  hueHist: Float32Array;
  aspect: number;
}

const HUE_BINS = 18;

/**
 * Rotates an RGBA image buffer 90 degrees clockwise (for comparing rotated 1×2 ↔ 2×1 items).
 */
export function rotateRgba90CW(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const srcIdx = (y * w + x) * 4;
      const nx = h - 1 - y;
      const ny = x;
      const dstIdx = (ny * h + nx) * 4;
      out[dstIdx] = rgba[srcIdx];
      out[dstIdx + 1] = rgba[srcIdx + 1];
      out[dstIdx + 2] = rgba[srcIdx + 2];
      out[dstIdx + 3] = rgba[srcIdx + 3];
    }
  }
  return out;
}

function isHudMaskedPixel(x: number, y: number, size: number): boolean {
  // Outer 1px frame border
  if (x === 0 || x === size - 1 || y === 0 || y === size - 1) return true;
  // Top-right shortName label strip
  if (y < size * 0.28 && x >= size * 0.14) return true;
  // Bottom-left FiR checkmark badge
  if (y >= size * 0.72 && x < size * 0.3) return true;
  // Bottom-right stack count / magazine ratio badge
  if (y >= size * 0.72 && x >= size * 0.45) return true;
  return false;
}

/**
 * Builds a compact, illumination-invariant visual fingerprint from a square RGBA buffer
 * (typically 20×20):
 * - Zero-mean, unit-norm masked RGB vector
 * - Zero-mean, unit-norm masked Sobel edge magnitude vector
 * - L1-normalized 18-bin foreground hue + saturation histogram
 */
export function extractVisualFingerprintFromGrid(
  rgba: Uint8ClampedArray,
  size: number,
  maskHudCorners = true,
  aspect = 1
): VisualFingerprint {
  const totalPx = size * size;
  const lumas = new Float32Array(totalPx);
  const masked = new Uint8Array(totalPx);

  let unmaskedCount = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      const i = p * 4;
      const a = rgba[i + 3] / 255;
      const r = rgba[i] * a;
      const g = rgba[i + 1] * a;
      const b = rgba[i + 2] * a;
      lumas[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      if (maskHudCorners && isHudMaskedPixel(x, y, size)) {
        masked[p] = 1;
      } else {
        unmaskedCount += 1;
        rSum += r;
        gSum += g;
        bSum += b;
      }
    }
  }

  const denom = Math.max(1, unmaskedCount);
  // Subtract global scalar luminance mean (NOT per-channel means) so true RGB color tint
  // (e.g. cool silver-blue SSD vs warm olive-brown SICC) is preserved while staying brightness-invariant
  const scalarMean = (rSum + gSum + bSum) / (denom * 3);

  const rgbVec = new Float32Array(totalPx * 3);
  const hueHist = new Float32Array(HUE_BINS);
  let rgbNormSq = 0;
  let hueTotal = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      if (masked[p]) continue;
      const i = p * 4;
      const a = rgba[i + 3] / 255;
      const r = rgba[i] * a;
      const g = rgba[i + 1] * a;
      const b = rgba[i + 2] * a;

      const dr = r - scalarMean;
      const dg = g - scalarMean;
      const db = b - scalarMean;
      const o = p * 3;
      rgbVec[o] = dr;
      rgbVec[o + 1] = dg;
      rgbVec[o + 2] = db;
      rgbNormSq += dr * dr + dg * dg + db * db;

      // Foreground hue histogram (skip dark empty background)
      const luma = lumas[p];
      if (luma >= 36) {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const delta = max - min;
        const sat = max > 0 ? delta / max : 0;
        if (sat >= 0.14 && delta > 6) {
          let hue = 0;
          if (max === r) hue = ((g - b) / delta) % 6;
          else if (max === g) hue = (b - r) / delta + 2;
          else hue = (r - g) / delta + 4;
          hue *= 60;
          if (hue < 0) hue += 360;
          const bin = Math.min(HUE_BINS - 1, Math.floor((hue / 360) * HUE_BINS));
          const weight = sat * Math.min(1, luma / 140);
          hueHist[bin] += weight;
          hueTotal += weight;
        }
      }
    }
  }

  const rgbNorm = Math.sqrt(rgbNormSq);
  if (rgbNorm > 1e-6) {
    for (let i = 0; i < rgbVec.length; i++) rgbVec[i] /= rgbNorm;
  }

  if (hueTotal > 1e-6) {
    for (let i = 0; i < HUE_BINS; i++) hueHist[i] /= hueTotal;
  }

  // Sobel edge magnitude over unmasked pixels
  const edgeVec = new Float32Array(totalPx);
  let edgeSum = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const p = y * size + x;
      if (masked[p]) continue;
      const tl = lumas[(y - 1) * size + (x - 1)];
      const tc = lumas[(y - 1) * size + x];
      const tr = lumas[(y - 1) * size + (x + 1)];
      const ml = lumas[y * size + (x - 1)];
      const mr = lumas[y * size + (x + 1)];
      const bl = lumas[(y + 1) * size + (x - 1)];
      const bc = lumas[(y + 1) * size + x];
      const br = lumas[(y + 1) * size + (x + 1)];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.hypot(gx, gy);
      edgeVec[p] = mag;
      edgeSum += mag;
    }
  }

  const edgeMean = edgeSum / denom;
  let edgeNormSq = 0;
  for (let p = 0; p < totalPx; p++) {
    if (masked[p]) continue;
    const d = edgeVec[p] - edgeMean;
    edgeVec[p] = d;
    edgeNormSq += d * d;
  }
  const edgeNorm = Math.sqrt(edgeNormSq);
  if (edgeNorm > 1e-6) {
    for (let p = 0; p < totalPx; p++) edgeVec[p] /= edgeNorm;
  }

  return { rgbVec, edgeVec, hueHist, aspect };
}

function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/**
 * Returns similarity in `[0..1]` between two visual fingerprints.
 */
export function computeVisualSimilarity(a: VisualFingerprint, b: VisualFingerprint): number {
  const rgbSim = Math.max(0, Math.min(1, dot(a.rgbVec, b.rgbVec)));
  const edgeSim = Math.max(0, Math.min(1, dot(a.edgeVec, b.edgeVec)));

  let hueInter = 0;
  let aHasHue = false;
  let bHasHue = false;
  for (let i = 0; i < HUE_BINS; i++) {
    if (a.hueHist[i] > 0.01) aHasHue = true;
    if (b.hueHist[i] > 0.01) bHasHue = true;
    hueInter += Math.min(a.hueHist[i], b.hueHist[i]);
  }
  // If both items are monochrome (e.g. black mags / grey steel), rely primarily on RGB + edge structure
  if (!aHasHue && !bHasHue) {
    return Math.max(0, Math.min(1, 0.52 * rgbSim + 0.48 * edgeSim));
  }

  return Math.max(0, Math.min(1, 0.4 * rgbSim + 0.3 * edgeSim + 0.3 * hueInter));
}

/**
 * OCR-respecting tiered visual fusion:
 * - Tier 1 (strong OCR >= 0.78): OCR leads (0.82/0.18), visual breaks identical-shortName ties
 *   and never vetoes exact reads like "Wires", "Bulb", "GPX", "Bloodset", "Powerban".
 * - Tier 2 (ambiguous OCR < 0.78): balanced blend (0.55/0.45) with gentle penalty only below 0.16,
 *   plus strong boost when visual >= 0.72 so "SSC" -> SSD wins cleanly.
 * - Tier 3 (no OCR): pure visual recovery for unreadable bright-silver art (HDD/DVD).
 */
export function fuseOcrAndVisualScore(params: {
  ocrScore: number;
  visualScore: number;
  hasOcrText: boolean;
  dimExact: boolean;
}): number {
  const { ocrScore, visualScore, hasOcrText, dimExact } = params;

  if (!hasOcrText) {
    const score = visualScore + (dimExact ? 0.08 : -0.1);
    return Math.max(0, Math.min(1, score));
  }

  if (ocrScore >= 0.78) {
    let fused = 0.82 * ocrScore + 0.18 * visualScore + (dimExact ? 0.08 : -0.08);
    if (dimExact && ocrScore >= 0.82) {
      fused = Math.max(fused, ocrScore * 0.9);
    }
    return Math.max(0, Math.min(1, fused));
  }

  let fused = 0.55 * ocrScore + 0.45 * visualScore + (dimExact ? 0.08 : -0.08);

  if (visualScore < 0.16) {
    fused -= 0.1;
  }

  if (visualScore >= 0.72 && dimExact) {
    fused = Math.max(fused, visualScore * 0.9);
  }

  return Math.max(0, Math.min(1, fused));
}
