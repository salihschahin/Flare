import type { TarkovItem } from '../types/tarkov';

export type EftRarityColor =
  | 'default'
  | 'grey'
  | 'blue'
  | 'violet'
  | 'yellow'
  | 'orange'
  | 'green'
  | 'red'
  | 'black';

export interface IndexedStashItem {
  item: TarkovItem;
  normShort: string;
  canonShort: string;
  normName: string;
  canonName: string;
  bgColor: EftRarityColor;
}

export interface StashMatchCandidate {
  item: TarkovItem;
  score: number;
}

export interface StashMatchResult {
  bestMatch: TarkovItem | null;
  confidence: number;
  alternatives: StashMatchCandidate[];
}

/**
 * Strips punctuation noise and uppercases OCR output while keeping alphanumerics
 * and key weapon/item separators (`-`, `.`, `/`).
 */
export function normalizeOcrText(raw: string): string {
  if (!raw) return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Canonicalizes common EFT Bender-font OCR confusions so fuzzy matching catches
 * `BoIts` -> `BOLTS`, `SaIewa` -> `SALEWA`, `0` vs `O`, `5` vs `S`, `8` vs `B`, etc.
 */
function canonicalizeForOcr(norm: string): string {
  return norm
    .replace(/\s+/g, '')
    .replace(/RN/g, 'M')
    .replace(/VV/g, 'W')
    .replace(/[IL1|]/g, 'I')
    .replace(/[0O]/g, 'O')
    .replace(/[5S]/g, 'S')
    .replace(/[8B]/g, 'B')
    .replace(/[\-./]/g, '');
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
}

export function similarityScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return Math.max(0, 1 - levenshteinDistance(a, b) / maxLen);
}

/**
 * Classifies a sampled RGB background pixel from an EFT stash tile into
 * the item's `backgroundColor` rarity bucket.
 */
export function classifyTileRgbToRarity(r: number, g: number, b: number): EftRarityColor {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const val = max / 255;
  const sat = max === 0 ? 0 : delta / max;

  if (val < 0.08) return 'black';
  if (sat < 0.16) {
    if (val > 0.28) return 'grey';
    return 'default';
  }

  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }

  if (hue >= 255 && hue < 320) return 'violet';
  if (hue >= 195 && hue < 255) return 'blue';
  if (hue >= 85 && hue < 170) return 'green';
  if (hue >= 42 && hue < 85) return 'yellow';
  if (hue >= 18 && hue < 42) return 'orange';
  if (hue >= 320 || hue < 18) return 'red';
  return 'default';
}

function normalizeBgColor(raw?: string): EftRarityColor {
  const c = (raw ?? '').toLowerCase();
  if (c === 'violet' || c === 'blue' || c === 'green' || c === 'yellow' || c === 'orange' || c === 'red' || c === 'grey' || c === 'black') {
    return c;
  }
  return 'default';
}

export function buildStashItemIndex(items: Record<string, TarkovItem>): IndexedStashItem[] {
  const out: IndexedStashItem[] = [];
  for (const item of Object.values(items)) {
    const normShort = normalizeOcrText(item.shortName || item.name);
    const normName = normalizeOcrText(item.name || item.shortName);
    out.push({
      item,
      normShort,
      canonShort: canonicalizeForOcr(normShort),
      normName,
      canonName: canonicalizeForOcr(normName),
      bgColor: normalizeBgColor(item.backgroundColor),
    });
  }
  return out;
}

/**
 * Matches a raw OCR label read from an EFT stash tile against all catalog items,
 * weighted by text similarity (Bender OCR-confusion tolerant), slot geometry `(W x H)`,
 * and sampled tile rarity background color.
 */
export function matchOcrLabelToItem(params: {
  ocrText: string;
  slotWidth?: number;
  slotHeight?: number;
  rarityColor?: EftRarityColor;
  index: IndexedStashItem[];
  topK?: number;
}): StashMatchResult {
  const { ocrText, slotWidth, slotHeight, rarityColor, index, topK = 5 } = params;
  const normOcr = normalizeOcrText(ocrText);
  const canonOcr = canonicalizeForOcr(normOcr);

  if (!canonOcr || canonOcr.length < 2) {
    return { bestMatch: null, confidence: 0, alternatives: [] };
  }

  const scored: StashMatchCandidate[] = [];

  for (const entry of index) {
    if (!entry.canonShort) continue;

    // Fast similarity on canonicalized shortName (primary EFT stash label)
    let textScore = similarityScore(canonOcr, entry.canonShort);

    // Exact match bonus
    if (normOcr === entry.normShort) {
      textScore = Math.max(textScore, 1.0);
    } else if (canonOcr === entry.canonShort) {
      textScore = Math.max(textScore, 0.98);
    } else if (canonOcr.length >= 3 && entry.canonShort.startsWith(canonOcr)) {
      // Truncated shortName in narrow 1x1 cell (e.g. "CORRU" -> "CORRUGATEDHOSE")
      const coverage = canonOcr.length / entry.canonShort.length;
      textScore = Math.max(textScore, 0.62 + 0.34 * coverage);
    } else if (entry.canonShort.length >= 3 && canonOcr.startsWith(entry.canonShort)) {
      const coverage = entry.canonShort.length / canonOcr.length;
      textScore = Math.max(textScore, 0.6 + 0.34 * coverage);
    }

    // Secondary check against item full name if shortName score is weak
    if (textScore < 0.72 && entry.canonName) {
      const nameSim = similarityScore(canonOcr, entry.canonName);
      if (nameSim > textScore) textScore = nameSim * 0.92;
      if (canonOcr.length >= 4 && entry.canonName.includes(canonOcr)) {
        const cov = Math.min(1, canonOcr.length / entry.canonName.length);
        textScore = Math.max(textScore, 0.56 + 0.28 * cov);
      }
    }

    // Prune weak text matches early before allocating candidates
    if (textScore < 0.38) continue;

    let dimBonus = 0;
    if (slotWidth && slotHeight) {
      const iw = entry.item.width || 1;
      const ih = entry.item.height || 1;
      const exactDim = (iw === slotWidth && ih === slotHeight) || (iw === slotHeight && ih === slotWidth);
      if (exactDim) {
        dimBonus = 0.14;
      } else {
        const areaRatio = Math.max(iw * ih, slotWidth * slotHeight) / Math.max(1, Math.min(iw * ih, slotWidth * slotHeight));
        if (areaRatio >= 3) dimBonus = -0.14;
        else if (areaRatio >= 2) dimBonus = -0.07;
        else dimBonus = -0.03;
      }
    }

    let colorBonus = 0;
    if (rarityColor && rarityColor !== 'default' && rarityColor !== 'black') {
      if (entry.bgColor === rarityColor) {
        colorBonus = 0.06;
      }
    }

    const finalScore = Math.max(0, Math.min(1, textScore + dimBonus + colorBonus));
    scored.push({ item: entry.item, score: finalScore });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, topK);

  if (top.length === 0) {
    return { bestMatch: null, confidence: 0, alternatives: [] };
  }

  return {
    bestMatch: top[0].item,
    confidence: Number(top[0].score.toFixed(3)),
    alternatives: top,
  };
}
