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

const CYRILLIC_LOOKALIKES: Record<string, string> = {
  А: 'A',
  В: 'B',
  С: 'C',
  Е: 'E',
  Н: 'H',
  К: 'K',
  М: 'M',
  О: 'O',
  Р: 'P',
  Т: 'T',
  Х: 'X',
  У: 'Y',
  а: 'A',
  в: 'B',
  с: 'C',
  е: 'E',
  н: 'H',
  к: 'K',
  м: 'M',
  о: 'O',
  р: 'P',
  т: 'T',
  х: 'X',
  у: 'Y',
};

/**
 * Transliterates Cyrillic lookalikes (e.g. BSG's `С-1` keycard uses Cyrillic `С` U+0421),
 * strips punctuation noise, and uppercases OCR output while keeping alphanumerics
 * and key weapon/item separators (`-`, `.`, `/`).
 */
export function normalizeOcrText(raw: string): string {
  if (!raw) return '';
  let mapped = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    mapped += CYRILLIC_LOOKALIKES[ch] ?? ch;
  }
  return mapped
    .toUpperCase()
    .replace(/[^A-Z0-9\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-./]+|[\s\-./]+$/g, '')
    .trim();
}

export type ContainerCategory = 'any' | 'junk' | 'ammo' | 'meds' | 'mags' | 'food';

/**
 * Classifies an open EFT container popup window from its OCR'd title bar text
 * (e.g. `"- Junk"` -> `'junk'`, `"Ammo"` -> `'ammo'`, `"Medcase"` -> `'meds'`).
 * Only returns a restrictive category when confident; unnamed cases/backpacks stay `'any'`.
 */
export function detectContainerCategoryFromTitle(
  titleText: string,
  cols: number,
  rows: number
): ContainerCategory {
  const cleaned = normalizeOcrText(titleText);
  if (/JUNK|SCAV/i.test(cleaned)) return 'junk';
  if (/\bAMMO\b/i.test(cleaned)) return 'ammo';
  if (/\bMED(S|CASE|BOX|ICAL)?\b/i.test(cleaned)) return 'meds';
  if (/\bMAG(S|BOX|CASE)?\b/i.test(cleaned)) return 'mags';
  if (/FOOD|HOLODIL|COOLER|THERMOBAG/i.test(cleaned)) return 'food';
  // 14×14 is uniquely the Lucky Scav Junk Box in EFT
  if (cols === 14 && rows === 14) return 'junk';
  return 'any';
}

/**
 * Strictly checks whether a Tarkov item is allowed inside a detected container category.
 * Eliminates impossible false positives like `SICC`, `Knife`, `AX-15`, or `LVOA-C` inside a Scav Junk Box.
 */
export function isItemEligibleForContainer(
  item: TarkovItem,
  category: ContainerCategory
): boolean {
  if (category === 'any') return true;
  const types = item.types ?? [];
  const cats = item.categoryNames ?? [];

  switch (category) {
    case 'junk': {
      if (
        types.includes('gun') ||
        types.includes('mods') ||
        types.includes('ammo') ||
        types.includes('ammoBox') ||
        types.includes('armor') ||
        types.includes('container')
      ) {
        return false;
      }
      if (types.includes('wearable') && !types.includes('barter')) return false;
      return (
        types.includes('barter') ||
        types.includes('poster') ||
        cats.some((c) =>
          /barter|info|dogtag|flyer|fuel|lubricant|electronics|building|household|energy|medical supplies|tool|valuables|jewelry/i.test(
            c
          )
        )
      );
    }
    case 'ammo':
      return types.includes('ammo') || types.includes('ammoBox');
    case 'meds':
      return (
        types.includes('meds') ||
        cats.some((c) => /med|injector|stimulant|drug|injury/i.test(c))
      );
    case 'mags':
      return cats.some((c) => /magazine/i.test(c));
    case 'food':
      return (
        types.includes('provisions') ||
        cats.some((c) => /food|drink|provision/i.test(c))
      );
    default:
      return true;
  }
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

export interface StackCountHint {
  qty: number;
  isRatio: boolean;
}

/**
 * Parses EFT's bottom-right item badge text:
 * - `"20/20"`, `"3/3"`, `"1550/1800"` -> `{ qty: 1, isRatio: true }` (mag/med/durability, not stack count)
 * - `"44"`, `"60"`, `"80"` -> `{ qty: 44, isRatio: false }` (ammo/money stack count)
 */
export function parseStackCountText(raw: string): StackCountHint {
  let cleaned = (raw ?? '').replace(/\s+/g, '').trim();
  if (!cleaned) return { qty: 1, isRatio: false };
  if (cleaned.length <= 11 && /\d/.test(cleaned)) {
    cleaned = cleaned
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/[Ss]/g, '5')
      .replace(/B/g, '8');
  }
  if (/^\d+\/\d+$/.test(cleaned)) {
    return { qty: 1, isRatio: true };
  }
  const m = /^(\d{1,6})$/.exec(cleaned);
  if (m) {
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 500000) {
      return { qty: n, isRatio: false };
    }
  }
  return { qty: 1, isRatio: false };
}

/**
 * Matches a raw OCR label read from an EFT stash tile against all catalog items,
 * weighted by text similarity (Bender OCR-confusion tolerant), slot geometry `(W x H)`,
 * sampled tile rarity background color, and optional bottom-right stack/ratio badge hint.
 */
export function matchOcrLabelToItem(params: {
  ocrText: string;
  slotWidth?: number;
  slotHeight?: number;
  rarityColor?: EftRarityColor;
  stackHint?: StackCountHint;
  containerCategory?: ContainerCategory;
  index: IndexedStashItem[];
  topK?: number;
  minTextScore?: number;
}): StashMatchResult {
  const {
    ocrText,
    slotWidth,
    slotHeight,
    rarityColor,
    stackHint,
    containerCategory = 'any',
    index,
    topK = 5,
    minTextScore = 0.42,
  } = params;
  const normOcr = normalizeOcrText(ocrText);
  const canonOcr = canonicalizeForOcr(normOcr);

  if (!canonOcr || canonOcr.length < 1) {
    return { bestMatch: null, confidence: 0, alternatives: [] };
  }

  const scored: Array<StashMatchCandidate & { sortScore: number }> = [];

  for (const entry of index) {
    if (!entry.canonShort) continue;
    if (containerCategory !== 'any' && !isItemEligibleForContainer(entry.item, containerCategory)) {
      continue;
    }

    // Strict 1-char guard: only exact ASCII match (e.g. "T" ammo), never canonical "1"=="I" match
    if (normOcr.length === 1) {
      if (entry.normShort !== normOcr) continue;
    }

    // Fast similarity on canonicalized shortName (exact ASCII always beats canonicalized lookalikes)
    let textScore = similarityScore(canonOcr, entry.canonShort) * (normOcr === entry.normShort ? 1.0 : 0.95);

    // Exact match bonus
    if (normOcr === entry.normShort) {
      textScore = 1.0;
    } else if (canonOcr === entry.canonShort) {
      textScore = Math.max(textScore, 0.95);
    } else if (canonOcr.length >= 5 && entry.canonShort.startsWith(canonOcr)) {
      const coverage = canonOcr.length / entry.canonShort.length;
      textScore = Math.max(textScore, 0.78 + 0.2 * coverage);
    } else if (canonOcr.length >= 3 && entry.canonShort.startsWith(canonOcr)) {
      const coverage = canonOcr.length / entry.canonShort.length;
      textScore = Math.max(textScore, 0.64 + 0.34 * coverage);
    } else if (entry.canonShort.length >= 3 && canonOcr.startsWith(entry.canonShort)) {
      const coverage = entry.canonShort.length / canonOcr.length;
      textScore = Math.max(textScore, 0.58 + 0.3 * coverage);
    } else if (canonOcr.length >= 4 && entry.canonShort.length > canonOcr.length) {
      // Fuzzy clipped-prefix matching for truncated 1x1 Junk Box labels (e.g. "Pawerban" -> "Powerbank")
      const prefixSim = similarityScore(canonOcr, entry.canonShort.slice(0, canonOcr.length));
      if (prefixSim >= 0.78) {
        const coverage = canonOcr.length / entry.canonShort.length;
        textScore = Math.max(textScore, prefixSim * (0.72 + 0.26 * coverage));
      }
    } else if (
      // Catch OCR vowel confusion in 4-char labels like "SasT" -> "SOST", "FMJa3" -> "FMJ43"
      canonOcr.length >= 4 &&
      entry.canonShort.length === canonOcr.length
    ) {
      const rawSim = similarityScore(normOcr.replace(/[\s\-./]/g, ''), entry.normShort.replace(/[\s\-./]/g, ''));
      if (rawSim >= 0.72) textScore = Math.max(textScore, rawSim);
      // Tolerate a single substituted digit/vowel inside 4-6 char strings
      const cDist = levenshteinDistance(canonOcr, entry.canonShort);
      if (cDist === 1) textScore = Math.max(textScore, 0.84);
      else if (cDist === 2 && canonOcr.length >= 5) textScore = Math.max(textScore, 0.74);
    }

    // Clipped-suffix rescue for long multi-word names cut off on the left (e.g. "VAL MOD A" -> "AS VAL MOD.4")
    if (canonOcr.length >= 6 && entry.canonShort.length > canonOcr.length) {
      const tail = entry.canonShort.slice(entry.canonShort.length - canonOcr.length);
      const tailSim = similarityScore(canonOcr, tail);
      if (tailSim >= 0.8) {
        const cov = canonOcr.length / entry.canonShort.length;
        textScore = Math.max(textScore, tailSim * (0.76 + 0.2 * cov));
      }
    }

    // Rightmost-token rescue ONLY for short 1-2 char leading OCR garbage or 3+ tokens (e.g. "pu Fue" -> "Fuel", "A Saboteur" -> "DVL-10 Saboteur")
    if (normOcr.includes(' ')) {
      const tokens = normOcr.split(' ');
      const firstToken = tokens[0];
      if (firstToken.length <= 2 || tokens.length >= 3) {
        const lastToken = tokens[tokens.length - 1];
        const lastCanon = canonicalizeForOcr(lastToken);
        if (lastCanon.length >= 3) {
          if (entry.canonShort === lastCanon) {
            textScore = Math.max(textScore, 0.86);
          } else if (entry.canonShort.startsWith(lastCanon)) {
            textScore = Math.max(textScore, 0.66 + 0.24 * (lastCanon.length / entry.canonShort.length));
          } else if (lastCanon.length >= 5 && entry.canonShort.endsWith(lastCanon)) {
            textScore = Math.max(textScore, 0.78);
          }
        }
      }
    }

    // Secondary check against item full name if shortName score is weak
    if (textScore < 0.72 && entry.canonName && canonOcr.length >= 3) {
      const nameSim = similarityScore(canonOcr, entry.canonName);
      if (nameSim > textScore) textScore = nameSim * 0.9;
      if (canonOcr.length >= 4 && entry.canonName.includes(canonOcr)) {
        const cov = Math.min(1, canonOcr.length / entry.canonName.length);
        textScore = Math.max(textScore, 0.56 + 0.28 * cov);
      }
    }

    // Prune weak text matches early before allocating candidates
    if (textScore < minTextScore) continue;

    let dimBonus = 0;
    if (slotWidth && slotHeight) {
      const iw = entry.item.width || 1;
      const ih = entry.item.height || 1;
      const types = entry.item.types ?? [];
      const exactDim = (iw === slotWidth && ih === slotHeight) || (iw === slotHeight && ih === slotWidth);
      const gunFits =
        types.includes('gun') &&
        slotWidth * slotHeight >= 2 &&
        ((iw <= slotWidth && ih <= slotHeight) || (ih <= slotWidth && iw <= slotHeight));
      if (exactDim) {
        dimBonus = 0.14;
      } else if (gunFits) {
        // Assembled guns occupy more cells than bare receiver catalog dimensions (both horizontal & vertical)
        dimBonus = 0.1;
      } else if (types.includes('mods') && iw * ih === 1 && slotWidth * slotHeight >= 3) {
        dimBonus = -0.22;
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

    // Disambiguate loose ammo vs ammoBox vs mags/guns using unclamped bottom-right badge weighting
    let stackBonus = 0;
    if (stackHint) {
      const types = entry.item.types ?? [];
      const isCurrency = entry.item.categoryNames.some((c) => /money|currency/i.test(c));
      if (!stackHint.isRatio && stackHint.qty > 1) {
        if (types.includes('ammo') || isCurrency) {
          if (textScore >= 0.72) stackBonus = 0.22;
        } else if (textScore < 0.9) {
          if (types.includes('ammoBox')) {
            stackBonus = -0.35;
          } else if (types.includes('gun') || types.includes('mods')) {
            stackBonus = -0.15;
          }
        }
      } else if (stackHint.isRatio) {
        if (
          types.includes('mods') ||
          types.includes('meds') ||
          types.includes('armor') ||
          types.includes('provisions') ||
          types.includes('keys') ||
          types.includes('ammoBox')
        ) {
          stackBonus = 0.18;
        } else if (types.includes('ammo')) {
          stackBonus = -0.3;
        } else if (types.includes('gun')) {
          stackBonus = -0.25;
        }
      }
    }

    const sortScore = textScore + dimBonus + colorBonus + stackBonus;
    scored.push({
      item: entry.item,
      score: Math.max(0, Math.min(1, sortScore)),
      sortScore,
    });
  }

  scored.sort((a, b) => b.sortScore - a.sortScore);
  const top: StashMatchCandidate[] = scored.slice(0, topK).map(({ item, score }) => ({ item, score }));

  if (top.length === 0) {
    return { bestMatch: null, confidence: 0, alternatives: [] };
  }

  return {
    bestMatch: top[0].item,
    confidence: Number(top[0].score.toFixed(3)),
    alternatives: top,
  };
}

/**
 * Generates broad visual-verification fallback candidates when OCR returns `"Unknown"`,
 * a single noisy character like `"7"`, or low confidence (`< 0.65`).
 * Filters by exact/rotated slot dimensions and prioritizes surviving OCR characters,
 * matching rarity color, stack badge type, container loot categories, and active Flea items.
 */
export function getFallbackVisualCandidates(params: {
  slotWidth: number;
  slotHeight: number;
  rarityColor: EftRarityColor;
  stackHint?: StackCountHint;
  ocrText: string;
  isContainer: boolean;
  containerCategory?: ContainerCategory;
  index: IndexedStashItem[];
  limit?: number;
}): TarkovItem[] {
  const {
    slotWidth,
    slotHeight,
    rarityColor,
    stackHint,
    ocrText,
    isContainer,
    containerCategory = 'any',
    index,
    limit = 40,
  } = params;

  const normOcr = normalizeOcrText(ocrText).replace(/[^A-Z0-9]/g, '');
  const ocrChars = Array.from(new Set(normOcr.split('')));

  const ranked: Array<{ item: TarkovItem; priority: number }> = [];

  for (const entry of index) {
    const it = entry.item;
    if (containerCategory !== 'any' && !isItemEligibleForContainer(it, containerCategory)) {
      continue;
    }
    const iw = it.width || 1;
    const ih = it.height || 1;
    const types = it.types ?? [];
    if (stackHint && !stackHint.isRatio && stackHint.qty > 1) {
      const isStackable = types.includes('ammo') || it.categoryNames.some((c) => /money|currency/i.test(c));
      if (!isStackable) continue;
    }
    const dimExact =
      (iw === slotWidth && ih === slotHeight) || (iw === slotHeight && ih === slotWidth);
    if (!dimExact) continue;

    let priority = 0;

    // Surviving OCR character hints (e.g. "7" surfaces 7mm, 5-7, MP7, SP7, Mk17)
    if (ocrChars.length > 0) {
      let charHits = 0;
      for (const ch of ocrChars) {
        if (entry.normShort.includes(ch)) charHits += 1;
      }
      priority += charHits * 4;
      if (normOcr.length >= 2 && entry.normShort.includes(normOcr)) priority += 6;
    }

    if (rarityColor && rarityColor !== 'default' && rarityColor !== 'black') {
      if (entry.bgColor === rarityColor) priority += 2.5;
    }

    if (stackHint) {
      if (!stackHint.isRatio && stackHint.qty > 1) {
        if (types.includes('ammo')) priority += 6;
        else if (types.includes('ammoBox')) priority -= 4;
      } else if (stackHint.isRatio) {
        if (types.includes('mods') || types.includes('meds') || types.includes('provisions') || types.includes('ammoBox')) {
          priority += 4;
        }
        if (types.includes('ammo') || types.includes('gun')) priority -= 4;
      }
    }

    if (isContainer) {
      if (types.includes('barter') || types.includes('provisions') || types.includes('meds') || types.includes('keys')) {
        priority += 2;
      }
    }

    if ((it.lastOfferCount ?? 0) > 0) priority += 1.5;
    if ((it.lastLowPrice ?? 0) > 0) priority += 1;

    ranked.push({ item: it, priority });
  }

  ranked.sort((a, b) => b.priority - a.priority);
  return ranked.slice(0, limit).map((r) => r.item);
}

/**
 * Returns ALL eligible catalog items matching exact or rotated `(slotWidth, slotHeight)`
 * for restrictive container categories (`junk`, `ammo`, `meds`, `mags`, `food`), enabling
 * exhaustive visual icon search even when bright art obscures OCR completely (e.g. HDD, DVD).
 */
export function getAllVisualCandidatesForSlot(params: {
  slotWidth: number;
  slotHeight: number;
  containerCategory: ContainerCategory;
  index: IndexedStashItem[];
}): TarkovItem[] {
  const { slotWidth, slotHeight, containerCategory, index } = params;
  if (containerCategory === 'any') return [];
  const out: TarkovItem[] = [];
  for (const entry of index) {
    const it = entry.item;
    if (!isItemEligibleForContainer(it, containerCategory)) continue;
    const iw = it.width || 1;
    const ih = it.height || 1;
    if ((iw === slotWidth && ih === slotHeight) || (iw === slotHeight && ih === slotWidth)) {
      out.push(it);
    }
  }
  return out;
}
