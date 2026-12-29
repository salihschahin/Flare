import { matchStoryChapterName } from '../data/storyChapters';
import { getBridge } from '../services/bridge';
import type { StoryObjectiveProgress, TarkovTask, TarkovTrader } from '../types/tarkov';

export type QuestScanStatus =
  | 'completed'
  | 'ready'
  | 'active'
  | 'available'
  | 'failed'
  | 'locked'
  | 'unknown';
export type QuestScreenshotScanMode = 'auto' | 'completed' | 'active';
export type TasksScreenKind =
  | 'eft_story'
  | 'eft_side'
  | 'eft_operational'
  | 'eft_trader_tasks'
  | 'generic';

export interface OperationalTaskScanMatch {
  title: string;
  cadence: 'daily' | 'weekly';
  detectedStatus: 'active' | 'completed' | 'failed';
  timeRemainingMs: number | null;
  timeLabel: string | null;
  location?: string;
  rawLine: string;
}

export interface QuestOcrMatch {
  taskId: string;
  taskName: string;
  traderId: string;
  traderName: string;
  confidence: number;
  rawLine: string;
  cleanedTitle: string;
  detectedStatus: QuestScanStatus;
  traderHint: string | null;
}

export interface StoryChapterScanMatch {
  chapterId: string;
  title: string;
  knownCatalogMatch: boolean;
  confidence: number;
  detectedStatus: 'active' | 'completed' | 'failed' | 'unknown';
  mainObjectives: StoryObjectiveProgress[];
  optionalObjectives: StoryObjectiveProgress[];
}

export interface UnlistedTaskScanMatch {
  rawTitle: string;
  detectedStatus: QuestScanStatus;
  rawLine: string;
}

export interface QuestScreenshotScanResult {
  screenKind: TasksScreenKind;
  matches: QuestOcrMatch[];
  unlistedMatches: UnlistedTaskScanMatch[];
  operationalMatches: OperationalTaskScanMatch[];
  storyChapter: StoryChapterScanMatch | null;
  rowsDetected: number;
  rawLines: string[];
  imageWidth: number;
  imageHeight: number;
}

const ROMAN_MAP: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

const TRADER_NAMES = [
  'btr driver',
  'peacekeeper',
  'lightkeeper',
  'therapist',
  'mechanic',
  'prapor',
  'ragman',
  'jaeger',
  'skier',
  'fence',
  'ref',
];

const MAP_NAMES = [
  'streets of tarkov',
  'the labyrinth',
  'any location',
  'ground zero',
  'interchange',
  'lighthouse',
  'shoreline',
  'the lab',
  'terminal',
  'customs',
  'factory',
  'reserve',
  'woods',
  'labs',
  'any',
];

const UI_HEADER_STOPWORDS = new Set([
  'quest',
  'quests',
  'trader',
  'traders',
  'type',
  'class',
  'location',
  'locations',
  'status',
  'progress',
  'tasks',
  'task',
  'character',
  'overall',
  'gear',
  'health',
  'skills',
  'map',
  'achievements',
  'prestige',
  'story',
  'side',
  'operational',
  'show completed',
  'show locked',
  'active',
  'activel',
  'completed',
  'complete',
  'ready to complete',
  'failed',
  'locked',
  'available',
  'objectives',
  'main objectives',
  'optional objectives',
  'rewards',
  'description',
  'search',
  'back',
]);

/**
 * Extracts a numeric part number from quest titles (e.g. "Part 2", "Part IV", "- 3").
 * Used to strictly prevent Part 1 from ever fuzzy-matching Part 2 or Part 10.
 */
export function extractPartNumber(text: string): number | null {
  const lower = text
    .toLowerCase()
    .replace(/[–—−]/g, '-')
    .replace(/['’`]/g, '')
    .trim();

  const partMatch = /\b(?:part|pt\.?)\s*(\d{1,2}|i{1,3}|iv|vi{0,3}|ix|x)\b/i.exec(lower);
  if (partMatch) {
    const token = partMatch[1].toLowerCase();
    if (/^\d+$/.test(token)) return Number(token);
    if (ROMAN_MAP[token] !== undefined) return ROMAN_MAP[token];
  }

  const dashNum = /-\s*(\d{1,2})\s*$/.exec(lower);
  if (dashNum) {
    return Number(dashNum[1]);
  }

  return null;
}

export function normalizeQuestText(raw: string): string {
  let s = raw
    .replace(/[’‘`]/g, "'")
    .replace(/[–—−]/g, ' ')
    .toLowerCase();

  // Normalize "pt." / "part iv" -> "part 4"
  s = s.replace(/\b(?:part|pt\.?)\s*(i{1,3}|iv|vi{0,3}|ix|x)\b/g, (_m, r: string) => {
    const num = ROMAN_MAP[r.toLowerCase()];
    return num ? `part ${num}` : `part ${r}`;
  });
  s = s.replace(/\bpt\.?\s*(\d{1,2})\b/g, 'part $1');

  s = s
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

export interface ExtractedRowInfo {
  cleanedTitle: string;
  detectedStatus: QuestScanStatus;
  traderHint: string | null;
}

/**
 * Strips trailing EFT table columns (status badge including EFT 1.4 `active!`/`activel`,
 * progress fraction/percent, map name, trader name) from a single OCR row line
 * and returns the isolated quest title alongside any detected status and trader hint.
 */
export function extractRowStatusAndTrader(rawLine: string): ExtractedRowInfo {
  let work = rawLine.replace(/[|[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
  let detectedStatus: QuestScanStatus = 'unknown';
  let traderHint: string | null = null;

  // Tolerate `!` OCR'd as `l`, `i`, `1`, or trailing punctuation (EFT 1.4 renders `active!`)
  const statusPatterns: Array<[RegExp, QuestScanStatus]> = [
    [/\bready\s+to\s+complet\w*(?:[l1i]\b|!)?/i, 'ready'],
    [/\bready\s+to\s+turn\s+in(?:[l1i]\b|!)?/i, 'ready'],
    [/\bcompleted(?:[l1i]\b|!)?/i, 'completed'],
    [/\bcomplete(?:[l1i]\b|!)?/i, 'completed'],
    [/\bsuccess\w*(?:[l1i]\b|!)?/i, 'completed'],
    [/\bfailed(?:[l1i]\b|!)?/i, 'failed'],
    [/\blocked(?:[l1i]\b|!)?/i, 'locked'],
    [/\bactive(?:[l1i]\b|!)?/i, 'active'],
    [/\bstarted(?:[l1i]\b|!)?/i, 'active'],
    [/\bavailable(?:[l1i]\b|!)?/i, 'available'],
    [/\bnew\b/i, 'available'],
  ];

  for (const [re, st] of statusPatterns) {
    if (re.test(work)) {
      if (detectedStatus === 'unknown') {
        detectedStatus = st;
      }
      work = work.replace(re, ' ');
    }
  }

  work = work.replace(/\s*!+\s*$/g, '').trim();

  work = work.replace(/\s+\d{1,3}\s*%\s*$/g, '');
  work = work.replace(/\s+\d{1,3}\s*\/\s*\d{1,3}\s*$/g, '');

  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    work = work
      .replace(/\s+\d{1,3}\s*%\s*$/g, '')
      .replace(/\s+\d{1,3}\s*\/\s*\d{1,3}\s*$/g, '')
      .trim();

    for (const trader of TRADER_NAMES) {
      const re = new RegExp(`(?:^|\\s)${trader.replace(/\s+/g, '\\s+')}$`, 'i');
      if (re.test(work) && work.trim().length > trader.length + 2) {
        traderHint = traderHint ?? trader;
        work = work.replace(re, '').trim();
        changed = true;
        break;
      }
    }

    for (const mapName of MAP_NAMES) {
      const re = new RegExp(`(?:^|\\s)${mapName.replace(/\s+/g, '\\s+')}$`, 'i');
      if (re.test(work) && work.trim().length > mapName.length + 2) {
        work = work.replace(re, '').trim();
        changed = true;
        break;
      }
    }

    if (!changed) break;
  }

  work = work
    .replace(/^[^a-zA-Z0-9]+/, '')
    .replace(/\s*!\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    cleanedTitle: work,
    detectedStatus,
    traderHint,
  };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function tokenF1(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  let matched = 0;
  const used = new Uint8Array(bTokens.length);
  for (const at of aTokens) {
    let bestIdx = -1;
    let bestSim = 0;
    for (let j = 0; j < bTokens.length; j++) {
      if (used[j]) continue;
      const bt = bTokens[j];
      if (at === bt) {
        bestIdx = j;
        bestSim = 1;
        break;
      }
      const maxLen = Math.max(at.length, bt.length);
      if (maxLen >= 2) {
        const atEye = at.replace(/[il1]/g, 'l');
        const btEye = bt.replace(/[il1]/g, 'l');
        const d = Math.min(levenshtein(at, bt), levenshtein(atEye, btEye));
        const sim = 1 - d / maxLen;
        if (sim >= 0.65 && sim > bestSim) {
          bestSim = sim;
          bestIdx = j;
        }
      }
    }
    if (bestIdx >= 0) {
      used[bestIdx] = 1;
      matched += bestSim;
    }
  }
  const prec = matched / aTokens.length;
  const rec = matched / bTokens.length;
  return prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
}

/**
 * Matches a single OCR line from EFT's Tasks screen to the best matching quest in `tasks`.
 * Enforces strict part-number compatibility and rejects UI headers or ambiguous matches.
 */
export function matchQuestLineToTask(
  rawLine: string,
  tasks: TarkovTask[],
  tradersById: Record<string, TarkovTrader>,
  statusOverride?: QuestScanStatus
): QuestOcrMatch | null {
  const { cleanedTitle, detectedStatus, traderHint } = extractRowStatusAndTrader(rawLine);
  const normLine = normalizeQuestText(cleanedTitle);
  if (normLine.length < 3) return null;
  if (UI_HEADER_STOPWORDS.has(normLine)) return null;

  const linePart = extractPartNumber(cleanedTitle);
  const lineTokens = normLine.split(' ').filter((t) => t.length > 0);
  if (lineTokens.length === 0) return null;

  let bestTask: TarkovTask | null = null;
  let bestScore = 0;
  let secondScore = 0;

  for (const task of tasks) {
    const taskNorm = normalizeQuestText(task.name);
    if (!taskNorm) continue;

    // Strict part-number guard: "Part 1" never matches "Part 2" or "Part 10"
    const taskPart = extractPartNumber(task.name);
    if (linePart !== null || taskPart !== null) {
      if (linePart !== taskPart) continue;
    }

    let score = 0;
    if (normLine === taskNorm) {
      score = 1.0;
    } else {
      const maxLen = Math.max(normLine.length, taskNorm.length);
      const minLen = Math.min(normLine.length, taskNorm.length);
      const dist = Math.min(
        levenshtein(normLine, taskNorm),
        levenshtein(normLine.replace(/[il1]/g, 'l'), taskNorm.replace(/[il1]/g, 'l'))
      );
      const editSim = 1 - dist / maxLen;

      const taskTokens = taskNorm.split(' ').filter((t) => t.length > 0);
      const tokSim = tokenF1(lineTokens, taskTokens);

      score = editSim * 0.55 + tokSim * 0.45;

      if (minLen >= 6 && (taskNorm.startsWith(normLine) || normLine.startsWith(taskNorm))) {
        const cov = minLen / maxLen;
        if (cov >= 0.72) {
          score = Math.max(score, 0.8 + cov * 0.14);
        }
      } else if (minLen >= 8 && (taskNorm.includes(normLine) || normLine.includes(taskNorm))) {
        const cov = minLen / maxLen;
        if (cov >= 0.75) {
          score = Math.max(score, 0.76 + cov * 0.14);
        }
      }
    }

    const traderName = tradersById[task.traderId]?.name ?? '';
    if (traderHint && traderName && traderName.toLowerCase() === traderHint.toLowerCase()) {
      score = Math.min(1.0, score + 0.07);
    }

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestTask = task;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  if (!bestTask || bestScore < 0.72) return null;
  if (bestScore < 0.9 && bestScore - secondScore < 0.04) return null;

  const finalStatus =
    statusOverride && statusOverride !== 'unknown' ? statusOverride : detectedStatus;

  return {
    taskId: bestTask.id,
    taskName: bestTask.name,
    traderId: bestTask.traderId,
    traderName: tradersById[bestTask.traderId]?.name ?? 'Trader',
    confidence: Number(bestScore.toFixed(3)),
    rawLine,
    cleanedTitle,
    detectedStatus: finalStatus,
    traderHint,
  };
}

/**
 * Classifies an EFT 1.4 `TRADERS -> [Trader] -> TASKS` row's background RGB color:
 * - Steel blue (`B > R + 8`, `G > R + 4`, e.g. `RGB(15, 26, 32)`) -> `'completed'`
 * - Warm brown/orange (`R > B + 10`, `R > G + 4`, e.g. `RGB(33, 24, 10)`) -> `'active'`
 * - Green -> `'ready'`
 * - Red -> `'failed'`
 * - Dark neutral charcoal (section header / unaccepted) -> `'available'`
 * - Bright cream selected row (`luma >= 115`) -> `'unknown'` (resolve from right detail badge)
 */
export function classifyTraderTaskRowRgb(r: number, g: number, b: number): QuestScanStatus {
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  if (luma >= 115) return 'unknown';

  // Blue = Completed (EFT 1.4 `Debut` / `Shooting Cans`: RGB ~ 14..16, 25..27, 31..33)
  if (b - r >= 8 && b >= 20 && g >= r + 4) return 'completed';

  // Brown / Orange = Ongoing Active (EFT 1.4: RGB ~ 32..36, 23..26, 9..13)
  if (r - b >= 10 && r >= 22 && r >= g + 4 && g >= b + 4) return 'active';

  // Green = Ready to turn in
  if (g - r >= 8 && g - b >= 8 && g >= 24) return 'ready';

  // Red = Failed
  if (r - g >= 14 && r - b >= 14 && r >= 28) return 'failed';

  // Dark neutral charcoal = Unaccepted quest or section header
  if (Math.max(r, g, b) < 24 || (Math.abs(r - b) <= 6 && Math.abs(r - g) <= 6)) {
    return 'available';
  }

  return 'unknown';
}

export interface ParsedOperationalTimer {
  ms: number;
  cadence: 'daily' | 'weekly';
  label: string;
}

/**
 * Parses an EFT Daily/Weekly operational task countdown timer from OCR text
 * (e.g. `6d 14:22:10`, `5d 12h`, `23:15:40`, `14h 30m`).
 */
export function parseOperationalTimeRemainingMs(rawText: string): ParsedOperationalTimer | null {
  if (!rawText) return null;
  const s = rawText.replace(/\s+/g, ' ').trim();

  // Pattern 1: "6d 14:22:10" or "6d 14:22"
  const dayClock = /(\d{1,2})\s*d(?:ays?)?\s+(\d{1,2})\s*[:.]\s*(\d{2})(?:\s*[:.]\s*(\d{2}))?/i.exec(s);
  if (dayClock) {
    const days = Number(dayClock[1]);
    const hrs = Number(dayClock[2]);
    const mins = Number(dayClock[3]);
    const secs = Number(dayClock[4] ?? 0);
    const ms = (((days * 24 + hrs) * 60 + mins) * 60 + secs) * 1000;
    if (ms > 0) {
      return {
        ms,
        cadence: ms > 24 * 3600 * 1000 ? 'weekly' : 'daily',
        label: `${days}d ${hrs}h`,
      };
    }
  }

  // Pattern 2: "5d 12h" or "6d"
  const dayHr = /(\d{1,2})\s*d(?:ays?)?(?:\s*(\d{1,2})\s*h(?:rs?|ours?)?)?\b/i.exec(s);
  if (dayHr && Number(dayHr[1]) >= 1 && Number(dayHr[1]) <= 14) {
    const days = Number(dayHr[1]);
    const hrs = Number(dayHr[2] ?? 0);
    const ms = (days * 24 + hrs) * 3600 * 1000;
    return {
      ms,
      cadence: 'weekly',
      label: hrs > 0 ? `${days}d ${hrs}h` : `${days}d`,
    };
  }

  // Pattern 3: "23:15:40" (HH:MM:SS)
  const hms = /(\d{1,3})\s*[:.]\s*(\d{2})\s*[:.]\s*(\d{2})/.exec(s);
  if (hms) {
    const hrs = Number(hms[1]);
    const mins = Number(hms[2]);
    const secs = Number(hms[3]);
    if (mins < 60 && secs < 60 && hrs <= 240) {
      const ms = ((hrs * 60 + mins) * 60 + secs) * 1000;
      if (ms > 0) {
        return {
          ms,
          cadence: ms > 24 * 3600 * 1000 ? 'weekly' : 'daily',
          label: `${hrs}h ${mins}m`,
        };
      }
    }
  }

  // Pattern 4: "14h 30m"
  const hm = /(\d{1,3})\s*h(?:rs?|ours?)?\s*(\d{1,2})\s*m(?:ins?)?\b/i.exec(s);
  if (hm) {
    const hrs = Number(hm[1]);
    const mins = Number(hm[2]);
    const ms = (hrs * 60 + mins) * 60 * 1000;
    if (ms > 0) {
      return {
        ms,
        cadence: ms > 24 * 3600 * 1000 ? 'weekly' : 'daily',
        label: `${hrs}h ${mins}m`,
      };
    }
  }

  return null;
}

const TRADER_SECTION_HEADER_RE =
  /^(?:loyalty\s+level\s*\d*|daily(?:\s+tasks?)?|weekly(?:\s+tasks?)?|operational(?:\s+tasks?)?|show\s+completed|show\s+locked)$/i;

/**
 * Finds horizontal text bands from a per-row ink-pixel projection array.
 * Bridges 1–2px vertical gaps inside characters and filters out noise bands.
 */
export function detectHorizontalTextBands(
  rowInk: Uint16Array,
  minHeight: number,
  maxHeight: number,
  minInk: number
): Array<{ y0: number; y1: number }> {
  const bands: Array<{ y0: number; y1: number }> = [];
  const h = rowInk.length;
  let y = 0;

  while (y < h) {
    if (rowInk[y] < minInk) {
      y++;
      continue;
    }
    const y0 = y;
    let y1 = y;
    let gap = 0;
    y++;
    while (y < h) {
      if (rowInk[y] >= minInk) {
        y1 = y;
        gap = 0;
      } else {
        gap++;
        if (gap > 2) break;
      }
      y++;
    }
    const bh = y1 - y0 + 1;
    if (bh >= minHeight && bh <= maxHeight) {
      bands.push({ y0, y1 });
    }
  }

  return bands;
}

export interface ImportedQuestProgressResult {
  completedTaskIds: string[];
  activeTaskIds: string[];
  format: string;
  ignoredCount: number;
}

/**
 * Parses exported quest progress JSON from TarkovTracker (v2/v3), our own
 * companion backup format, or simple `{ completedTaskIds, activeTaskIds }` files.
 */
export function parseImportedQuestProgressJson(
  rawText: string,
  tasksById: Map<string, TarkovTask>,
  preferredMode: 'regular' | 'pve' = 'regular'
): ImportedQuestProgressResult {
  const parsed = JSON.parse(rawText) as Record<string, any>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON root must be an object');
  }

  const rawCompleted: string[] = [];
  const rawActive: string[] = [];
  let format = 'Custom JSON';

  if (parsed.profiles && typeof parsed.profiles === 'object') {
    const prof = parsed.profiles[preferredMode] ?? parsed.profiles.regular ?? parsed.profiles.pve;
    if (prof && typeof prof === 'object') {
      format = 'Companion Backup JSON';
      if (Array.isArray(prof.completedTaskIds)) {
        for (const id of prof.completedTaskIds) if (typeof id === 'string') rawCompleted.push(id);
      }
      if (Array.isArray(prof.activeTaskIds)) {
        for (const id of prof.activeTaskIds) if (typeof id === 'string') rawActive.push(id);
      }
    }
  } else if (Array.isArray(parsed.completedTaskIds) || Array.isArray(parsed.activeTaskIds)) {
    format = 'Quest IDs JSON';
    if (Array.isArray(parsed.completedTaskIds)) {
      for (const id of parsed.completedTaskIds) if (typeof id === 'string') rawCompleted.push(id);
    }
    if (Array.isArray(parsed.activeTaskIds)) {
      for (const id of parsed.activeTaskIds) if (typeof id === 'string') rawActive.push(id);
    }
  } else if (
    Array.isArray(parsed.tasksProgress) ||
    (parsed.data && Array.isArray(parsed.data.tasksProgress))
  ) {
    format = 'TarkovTracker Progress JSON';
    const list: any[] = Array.isArray(parsed.tasksProgress)
      ? parsed.tasksProgress
      : parsed.data.tasksProgress;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') continue;
      if (entry.complete === true) {
        rawCompleted.push(entry.id);
      } else if (entry.active === true || entry.status === 'active') {
        rawActive.push(entry.id);
      }
    }
  } else if (parsed.tasks && typeof parsed.tasks === 'object' && !Array.isArray(parsed.tasks)) {
    format = 'TarkovTracker Tasks Map';
    for (const [id, val] of Object.entries<any>(parsed.tasks)) {
      if (!val || typeof val !== 'object') continue;
      if (val.complete === true || val.completed === true) {
        rawCompleted.push(id);
      } else if (val.active === true) {
        rawActive.push(id);
      }
    }
  } else {
    throw new Error(
      'Unrecognized JSON format. Supported: TarkovTracker export, Companion backup, or { completedTaskIds, activeTaskIds }.'
    );
  }

  const completedSet = new Set<string>();
  const activeSet = new Set<string>();
  let ignoredCount = 0;

  for (const id of rawCompleted) {
    if (tasksById.size === 0 || tasksById.has(id)) {
      completedSet.add(id);
    } else {
      ignoredCount += 1;
    }
  }
  for (const id of rawActive) {
    if (completedSet.has(id)) continue;
    if (tasksById.size === 0 || tasksById.has(id)) {
      activeSet.add(id);
    } else {
      ignoredCount += 1;
    }
  }

  return {
    completedTaskIds: Array.from(completedSet),
    activeTaskIds: Array.from(activeSet),
    format,
    ignoredCount,
  };
}

// ============================================================================
// Renderer Canvas + Offline Electron OCR Pipeline (browser-only helpers below)
// ============================================================================

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode Tasks screenshot image'));
    img.src = dataUrl;
  });
}

function buildContrastTextStrip(
  srcCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  isLightRow: boolean,
  scale = 2.4
): string {
  const cw = Math.max(4, Math.round(sw));
  const ch = Math.max(4, Math.round(sh));
  const tmp = document.createElement('canvas');
  tmp.width = cw;
  tmp.height = ch;
  const tctx = tmp.getContext('2d');
  if (!tctx) return '';
  tctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, cw, ch);

  const imgData = tctx.getImageData(0, 0, cw, ch);
  const data = imgData.data;

  let minV = 255;
  let maxV = 0;
  const vals = new Uint8Array(cw * ch);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const v = isLightRow
      ? Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
      : Math.max(data[i], data[i + 1], data[i + 2]);
    vals[p] = v;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const span = Math.max(24, maxV - minV);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const norm = Math.max(0, Math.min(1, (vals[p] - minV) / span));
    const out = isLightRow
      ? Math.round(Math.pow(norm, 0.85) * 255)
      : Math.round((1 - Math.pow(norm, 0.9)) * 255);
    data[i] = out;
    data[i + 1] = out;
    data[i + 2] = out;
    data[i + 3] = 255;
  }
  tctx.putImageData(imgData, 0, 0);

  const pad = 10;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.round(cw * scale) + pad * 2;
  outCanvas.height = Math.round(ch * scale) + pad * 2;
  const octx = outCanvas.getContext('2d');
  if (!octx) return '';
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(tmp, pad, pad, Math.round(cw * scale), Math.round(ch * scale));
  return outCanvas.toDataURL('image/png');
}

function sampleRegionAvgLuma(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number
): number {
  const cw = Math.max(2, Math.round(w));
  const ch = Math.max(2, Math.round(h));
  const d = ctx.getImageData(Math.round(x0), Math.round(y0), cw, ch).data;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < d.length; i += 16) {
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    count++;
  }
  return count > 0 ? sum / count : 0;
}

function inspectStatusBoxColor(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number
): QuestScanStatus {
  const cw = Math.max(4, Math.round(w));
  const ch = Math.max(4, Math.round(h));
  const d = ctx.getImageData(Math.round(x0), Math.round(y0), cw, ch).data;
  let amberPx = 0;
  let greenPx = 0;
  let cyanPx = 0;
  let redPx = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (g > 95 && g - r > 22 && g - b > 16) {
      greenPx++;
    } else if (r > 120 && r - g > 48 && r - b > 48) {
      redPx++;
    } else if (b > 110 && g > 95 && b - r > 26) {
      cyanPx++;
    } else if (r > 110 && g > 60 && r - b > 45 && g - b > 20) {
      amberPx++;
    }
  }
  if (greenPx >= 14 && greenPx > amberPx && greenPx > redPx) return 'completed';
  if (redPx >= 14 && redPx > greenPx && redPx > amberPx) return 'failed';
  if (cyanPx >= 14 && cyanPx > greenPx) return 'active';
  if (amberPx >= 12) return 'active';
  return 'unknown';
}

function detectEftTasksScreenKind(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): TasksScreenKind {
  if (w / Math.max(1, h) < 1.35) return 'generic';
  const storyTabL = sampleRegionAvgLuma(ctx, w * 0.015, h * 0.048, w * 0.057, h * 0.03);
  const sideTabL = sampleRegionAvgLuma(ctx, w * 0.088, h * 0.048, w * 0.052, h * 0.03);
  const opTabL = sampleRegionAvgLuma(ctx, w * 0.155, h * 0.048, w * 0.105, h * 0.03);

  if (storyTabL > 135 && storyTabL - sideTabL > 28 && storyTabL - opTabL > 28) return 'eft_story';
  if (sideTabL > 135 && sideTabL - storyTabL > 28 && sideTabL - opTabL > 28) return 'eft_side';
  if (opTabL > 135 && opTabL - sideTabL > 28 && opTabL - storyTabL > 28) return 'eft_operational';

  // Detect TRADERS -> [Trader] -> TASKS via bottom nav bar (`CHARACTER` vs `TRADERS`)
  const charTabL = sampleRegionAvgLuma(ctx, w * 0.41, h * 0.975, w * 0.068, h * 0.021);
  const tradersTabL = sampleRegionAvgLuma(ctx, w * 0.486, h * 0.975, w * 0.062, h * 0.021);
  if (tradersTabL > 100 && tradersTabL - charTabL > 22) return 'eft_trader_tasks';

  return 'generic';
}

async function scanEftStoryScreen(params: {
  fullCanvas: HTMLCanvasElement;
  fctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  scanMode: QuestScreenshotScanMode;
  onProgress?: (pct: number, label: string) => void;
}): Promise<QuestScreenshotScanResult> {
  const { fullCanvas, fctx, w, h, scanMode, onProgress } = params;
  const scaleY = h / 1080;
  const scaleX = w / 1920;
  const padY = Math.max(4, Math.round(5 * scaleY));

  onProgress?.(20, 'Detected EFT Story Chapter screen — extracting title & objectives...');

  // 1. Tightly crop pure-white Chapter Title inside x=[0.086..0.345], y=[0.148..0.194]
  // Stop at the first wide horizontal gap (>= 36px scaled) so banner artwork never bleeds into OCR
  const tX0 = Math.floor(w * 0.086);
  const tY0 = Math.floor(h * 0.148);
  const tW = Math.floor(w * 0.26);
  const tH = Math.floor(h * 0.048);
  const tData = fctx.getImageData(tX0, tY0, tW, tH).data;
  const colWhite = new Uint16Array(tW);
  for (let x = 0; x < tW; x++) {
    let cnt = 0;
    for (let y = 0; y < tH; y++) {
      const idx = (y * tW + x) * 4;
      const r = tData[idx];
      const g = tData[idx + 1];
      const b = tData[idx + 2];
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      if (maxCh > 155 && maxCh - minCh < 42) cnt++;
    }
    colWhite[x] = cnt;
  }

  let minTx = -1;
  let maxTx = -1;
  let gapRun = 0;
  const maxWordGap = Math.max(24, Math.round(36 * scaleX));
  for (let x = 0; x < tW; x++) {
    if (colWhite[x] >= 2) {
      if (minTx === -1) minTx = x;
      maxTx = x;
      gapRun = 0;
    } else if (minTx !== -1) {
      gapRun++;
      if (gapRun >= maxWordGap) break;
    }
  }

  let minTy = tH;
  let maxTy = 0;
  if (minTx !== -1 && maxTx >= minTx) {
    for (let y = 0; y < tH; y++) {
      for (let x = minTx; x <= maxTx; x++) {
        const idx = (y * tW + x) * 4;
        const r = tData[idx];
        const g = tData[idx + 1];
        const b = tData[idx + 2];
        const maxCh = Math.max(r, g, b);
        const minCh = Math.min(r, g, b);
        if (maxCh > 155 && maxCh - minCh < 42) {
          if (y < minTy) minTy = y;
          if (y > maxTy) maxTy = y;
        }
      }
    }
  }

  const hasTightTitle = minTx !== -1 && maxTx >= minTx && minTy <= maxTy;
  const titleCropX = hasTightTitle ? Math.max(0, tX0 + minTx - Math.round(8 * scaleX)) : tX0;
  const titleCropY = hasTightTitle ? Math.max(0, tY0 + minTy - Math.round(5 * scaleY)) : tY0;
  const titleCropW = hasTightTitle
    ? Math.min(w - titleCropX, maxTx - minTx + Math.round(18 * scaleX))
    : Math.floor(w * 0.14);
  const titleCropH = hasTightTitle
    ? Math.min(h - titleCropY, maxTy - minTy + Math.round(12 * scaleY))
    : tH;

  const ocrRequests: Array<{ id: string; pngDataUrl: string }> = [];
  const titlePng = buildContrastTextStrip(
    fullCanvas,
    titleCropX,
    titleCropY,
    titleCropW,
    titleCropH,
    false,
    2.4
  );
  if (titlePng) ocrRequests.push({ id: 'story_title', pngDataUrl: titlePng });

  // 2. Status box x=[0.585..0.662], y=[0.130..0.190]
  const stX = Math.floor(w * 0.585);
  const stY = Math.floor(h * 0.13);
  const stW = Math.floor(w * 0.077);
  const stH = Math.floor(h * 0.06);
  const statusColor = inspectStatusBoxColor(fctx, stX, stY, stW, stH);
  const statusPng = buildContrastTextStrip(fullCanvas, stX, stY, stW, stH, false, 2.4);
  if (statusPng) ocrRequests.push({ id: 'story_status', pngDataUrl: statusPng });

  // 3. Scan objectives area y=[0.30..0.88], x=[0.078..0.645]
  const objRoiX = Math.floor(w * 0.078);
  const objRoiY = Math.floor(h * 0.3);
  const objRoiW = Math.floor(w * 0.568);
  const objRoiH = Math.floor(h * 0.58);
  const objImg = fctx.getImageData(objRoiX, objRoiY, objRoiW, objRoiH);
  const od = objImg.data;

  const rowInk = new Uint16Array(objRoiH);
  const scanEndX = Math.floor(objRoiW * 0.85);
  for (let y = 0; y < objRoiH; y++) {
    let ink = 0;
    for (let x = 0; x < scanEndX; x += 2) {
      const idx = (y * objRoiW + x) * 4;
      const maxCh = Math.max(od[idx], od[idx + 1], od[idx + 2]);
      if (maxCh > 125) ink++;
    }
    rowInk[y] = ink * 2;
  }

  const bands = detectHorizontalTextBands(
    rowInk,
    Math.max(8, Math.round(9 * scaleY)),
    Math.max(32, Math.round(36 * scaleY)),
    Math.max(8, Math.round(10 * scaleX))
  );

  // Classify each band by left anchor: section header (~8.0%..9.5%) vs checkbox objective (~9.8%..11.1%)
  const hdrRelX0 = Math.max(0, Math.floor(w * 0.08) - objRoiX);
  const hdrRelX1 = Math.max(hdrRelX0 + 2, Math.floor(w * 0.095) - objRoiX);
  const chkRelX0 = Math.max(0, Math.floor(w * 0.098) - objRoiX);
  const chkRelX1 = Math.max(chkRelX0 + 2, Math.floor(w * 0.111) - objRoiX);
  const chkInX0 = Math.max(0, Math.floor(w * 0.102) - objRoiX);
  const chkInX1 = Math.max(chkInX0 + 1, Math.floor(w * 0.108) - objRoiX);

  const bandMeta: Array<{
    idx: number;
    kind: 'header' | 'objective';
    checked: boolean;
  }> = [];

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    let hdrPx = 0;
    let chkPx = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = hdrRelX0; x <= hdrRelX1 && x < objRoiW; x++) {
        const idx = (y * objRoiW + x) * 4;
        if (Math.max(od[idx], od[idx + 1], od[idx + 2]) > 118) hdrPx++;
      }
      for (let x = chkRelX0; x <= chkRelX1 && x < objRoiW; x++) {
        const idx = (y * objRoiW + x) * 4;
        if (Math.max(od[idx], od[idx + 1], od[idx + 2]) > 118) chkPx++;
      }
    }

    const absY0 = Math.max(0, objRoiY + b.y0 - padY);
    const absY1 = Math.min(h - 1, objRoiY + b.y1 + padY);
    const bh = absY1 - absY0 + 1;

    if (hdrPx >= 4) {
      const png = buildContrastTextStrip(
        fullCanvas,
        Math.floor(w * 0.078),
        absY0,
        Math.floor(w * 0.24),
        bh,
        false,
        2.4
      );
      if (png) {
        ocrRequests.push({ id: `sb_${i}`, pngDataUrl: png });
        bandMeta.push({ idx: i, kind: 'header', checked: false });
      }
    } else if (chkPx >= 8) {
      // Check interior of the checkbox square for filled checkmark
      const padInY = Math.max(2, Math.round(3 * scaleY));
      let brightIn = 0;
      let totalIn = 0;
      for (let y = b.y0 + padInY; y <= b.y1 - padInY; y++) {
        for (let x = chkInX0; x <= chkInX1 && x < objRoiW; x++) {
          const idx = (y * objRoiW + x) * 4;
          if (Math.max(od[idx], od[idx + 1], od[idx + 2]) > 130) brightIn++;
          totalIn++;
        }
      }
      const checked = totalIn > 0 && brightIn / totalIn >= 0.28;
      const png = buildContrastTextStrip(
        fullCanvas,
        Math.floor(w * 0.113),
        absY0,
        Math.floor(w * 0.53),
        bh,
        false,
        2.4
      );
      if (png) {
        ocrRequests.push({ id: `sb_${i}`, pngDataUrl: png });
        bandMeta.push({ idx: i, kind: 'objective', checked });
      }
    }
  }

  onProgress?.(45, `Running offline OCR on Story Chapter (${ocrRequests.length} strips)...`);
  const ocrResults = await getBridge().ocrRecognizeBatch(ocrRequests);
  const textById = new Map(ocrResults.map((r) => [r.id, (r.text ?? '').trim()]));

  const rawTitle = textById.get('story_title') ?? '';
  const rawStatus = textById.get('story_status') ?? '';
  const rawLines: string[] = [];
  if (rawTitle) rawLines.push(`CHAPTER: ${rawTitle}`);
  if (rawStatus) rawLines.push(`STATUS: ${rawStatus}`);

  const mainObjectives: StoryObjectiveProgress[] = [];
  const optionalObjectives: StoryObjectiveProgress[] = [];
  let section: 'none' | 'main' | 'optional' = 'none';

  for (const bm of bandMeta) {
    const txt = (textById.get(`sb_${bm.idx}`) ?? '').replace(/\s+/g, ' ').trim();
    if (!txt) continue;
    rawLines.push(txt);
    if (bm.kind === 'header') {
      const low = txt.toLowerCase();
      if (low.includes('optional')) section = 'optional';
      else if (low.includes('main')) section = 'main';
    } else if (bm.kind === 'objective' && txt.length >= 6) {
      if (section === 'optional') {
        optionalObjectives.push({ text: txt, completed: bm.checked });
      } else if (section === 'main') {
        mainObjectives.push({ text: txt, completed: bm.checked });
      }
    }
  }

  const chapterMatch = matchStoryChapterName(rawTitle);
  const statusParsed = extractRowStatusAndTrader(rawStatus).detectedStatus;
  let detectedStatus: StoryChapterScanMatch['detectedStatus'] = 'unknown';
  if (scanMode === 'completed') detectedStatus = 'completed';
  else if (scanMode === 'active') detectedStatus = 'active';
  else if (statusParsed === 'completed' || statusParsed === 'ready') detectedStatus = 'completed';
  else if (statusParsed === 'active') detectedStatus = 'active';
  else if (statusParsed === 'failed') detectedStatus = 'failed';
  else if (statusColor === 'completed') detectedStatus = 'completed';
  else if (statusColor === 'failed') detectedStatus = 'failed';
  else if (statusColor === 'active') detectedStatus = 'active';
  else detectedStatus = 'active';

  onProgress?.(100, 'Done');
  return {
    screenKind: 'eft_story',
    matches: [],
    unlistedMatches: [],
    operationalMatches: [],
    storyChapter: chapterMatch
      ? {
          chapterId: chapterMatch.chapterId,
          title: chapterMatch.title,
          knownCatalogMatch: chapterMatch.knownCatalogMatch,
          confidence: chapterMatch.confidence,
          detectedStatus,
          mainObjectives,
          optionalObjectives,
        }
      : null,
    rowsDetected: bands.length,
    rawLines,
    imageWidth: w,
    imageHeight: h,
  };
}

async function scanEftSideScreen(params: {
  fullCanvas: HTMLCanvasElement;
  fctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  tasks: TarkovTask[];
  traders: Record<string, TarkovTrader>;
  scanMode: QuestScreenshotScanMode;
  onProgress?: (pct: number, label: string) => void;
}): Promise<QuestScreenshotScanResult> {
  const { fullCanvas, fctx, w, h, tasks, traders, scanMode, onProgress } = params;
  const scaleY = h / 1080;
  const scaleX = w / 1920;
  const padY = Math.max(4, Math.round(5 * scaleY));

  // Scan ONLY the clean Task title column (x=13.3%..39.8%), skipping Trader portraits (1.6%..7.6%)!
  const taskX0 = Math.floor(w * 0.133);
  const taskX1 = Math.floor(w * 0.398);
  const taskW = taskX1 - taskX0;
  const roiY = Math.floor(h * 0.128);
  const roiH = Math.floor(h * 0.828);

  const taskImg = fctx.getImageData(taskX0, roiY, taskW, roiH);
  const td = taskImg.data;
  const rowInk = new Uint16Array(roiH);
  const rowIsLight = new Uint8Array(roiH);
  const sampleStep = Math.max(2, Math.floor(taskW / 40));

  for (let y = 0; y < roiH; y++) {
    const samples: number[] = [];
    for (let x = 0; x < taskW; x += sampleStep) {
      const idx = (y * taskW + x) * 4;
      samples.push(Math.round(0.299 * td[idx] + 0.587 * td[idx + 1] + 0.114 * td[idx + 2]));
    }
    samples.sort((a, b) => a - b);
    const bgL = samples[Math.floor(samples.length / 2)] ?? 18;
    const isLight = bgL >= 115;
    rowIsLight[y] = isLight ? 1 : 0;

    let ink = 0;
    for (let x = 0; x < taskW; x += 2) {
      const idx = (y * taskW + x) * 4;
      if (isLight) {
        const luma = 0.299 * td[idx] + 0.587 * td[idx + 1] + 0.114 * td[idx + 2];
        if (luma < bgL - 32) ink++;
      } else {
        const maxCh = Math.max(td[idx], td[idx + 1], td[idx + 2]);
        if (maxCh > bgL + 30) ink++;
      }
    }
    rowInk[y] = ink * 2;
  }

  const bands = detectHorizontalTextBands(
    rowInk,
    Math.max(8, Math.round(9 * scaleY)),
    Math.max(34, Math.round(38 * scaleY)),
    Math.max(8, Math.round(10 * scaleX))
  );

  onProgress?.(25, `Detected ${bands.length} SIDE quest rows...`);
  if (bands.length === 0) {
    return {
      screenKind: 'eft_side',
      matches: [],
      unlistedMatches: [],
      operationalMatches: [],
      storyChapter: null,
      rowsDetected: 0,
      rawLines: [],
      imageWidth: w,
      imageHeight: h,
    };
  }

  const statusX0 = Math.floor(w * 0.478);
  const statusW = Math.floor(w * 0.078);
  const ocrRequests: Array<{ id: string; pngDataUrl: string }> = [];
  const rowMeta: Array<{ idx: number; boxColor: QuestScanStatus }> = [];

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    let lightRows = 0;
    for (let y = b.y0; y <= b.y1; y++) if (rowIsLight[y]) lightRows++;
    const isLight = lightRows > (b.y1 - b.y0 + 1) / 2;

    const absY0 = Math.max(0, roiY + b.y0 - padY);
    const absY1 = Math.min(h - 1, roiY + b.y1 + padY);
    const titlePng = buildContrastTextStrip(
      fullCanvas,
      taskX0,
      absY0,
      taskW,
      absY1 - absY0 + 1,
      isLight,
      2.4
    );

    const ym = roiY + Math.round((b.y0 + b.y1) / 2);
    const stHalfH = Math.max(16, Math.round(20 * scaleY));
    const stY0 = Math.max(0, ym - stHalfH);
    const stH = Math.min(h - stY0, stHalfH * 2);
    const boxColor = inspectStatusBoxColor(fctx, statusX0, stY0, statusW, stH);
    const statusPng = buildContrastTextStrip(fullCanvas, statusX0, stY0, statusW, stH, false, 2.2);

    if (titlePng) ocrRequests.push({ id: `s${i}_t`, pngDataUrl: titlePng });
    if (statusPng) ocrRequests.push({ id: `s${i}_s`, pngDataUrl: statusPng });
    rowMeta.push({ idx: i, boxColor });
  }

  onProgress?.(45, `Running offline OCR on ${bands.length} SIDE quest rows...`);
  const ocrResults = await getBridge().ocrRecognizeBatch(ocrRequests);
  const textById = new Map(ocrResults.map((r) => [r.id, (r.text ?? '').trim()]));

  onProgress?.(85, 'Matching SIDE quests against Tarkov catalog...');
  const rawLines: string[] = [];
  const bestByTaskId = new Map<string, QuestOcrMatch>();
  const unlistedMatches: UnlistedTaskScanMatch[] = [];
  const seenUnlisted = new Set<string>();

  for (const rm of rowMeta) {
    const titleText = textById.get(`s${rm.idx}_t`) ?? '';
    const statusText = textById.get(`s${rm.idx}_s`) ?? '';
    if (!titleText || titleText.length < 3) continue;
    const combined = statusText ? `${titleText} | ${statusText}` : titleText;
    rawLines.push(combined);

    const parsedStatus = extractRowStatusAndTrader(statusText).detectedStatus;
    const effectiveStatus: QuestScanStatus =
      scanMode === 'completed'
        ? 'completed'
        : scanMode === 'active'
          ? 'active'
          : parsedStatus !== 'unknown'
            ? parsedStatus
            : rm.boxColor;

    if (scanMode === 'auto' && effectiveStatus === 'locked') continue;

    const matched = matchQuestLineToTask(titleText, tasks, traders, effectiveStatus);
    if (matched) {
      const existing = bestByTaskId.get(matched.taskId);
      if (!existing || matched.confidence > existing.confidence) {
        bestByTaskId.set(matched.taskId, { ...matched, rawLine: combined });
      }
    } else {
      const cleaned = extractRowStatusAndTrader(titleText).cleanedTitle;
      const norm = normalizeQuestText(cleaned);
      if (
        norm.length >= 4 &&
        !UI_HEADER_STOPWORDS.has(norm) &&
        effectiveStatus !== 'unknown' &&
        !seenUnlisted.has(norm)
      ) {
        seenUnlisted.add(norm);
        unlistedMatches.push({
          rawTitle: cleaned,
          detectedStatus: effectiveStatus,
          rawLine: combined,
        });
      }
    }
  }

  onProgress?.(100, 'Done');
  return {
    screenKind: 'eft_side',
    matches: Array.from(bestByTaskId.values()),
    unlistedMatches,
    operationalMatches: [],
    storyChapter: null,
    rowsDetected: bands.length,
    rawLines,
    imageWidth: w,
    imageHeight: h,
  };
}

/**
 * Scanner for `CHARACTER -> TASKS -> OPERATIONAL` (Daily & Weekly timed quests).
 * Routes every row cleanly into `operationalMatches` so timed tasks never mix with Side Quests.
 */
async function scanEftOperationalScreen(params: {
  fullCanvas: HTMLCanvasElement;
  fctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  scanMode: QuestScreenshotScanMode;
  onProgress?: (pct: number, label: string) => void;
}): Promise<QuestScreenshotScanResult> {
  const { fullCanvas, fctx, w, h, scanMode, onProgress } = params;
  const scaleY = h / 1080;
  const scaleX = w / 1920;
  const padY = Math.max(4, Math.round(5 * scaleY));

  const taskX0 = Math.floor(w * 0.133);
  const taskX1 = Math.floor(w * 0.398);
  const taskW = taskX1 - taskX0;
  const roiY = Math.floor(h * 0.128);
  const roiH = Math.floor(h * 0.828);

  const taskImg = fctx.getImageData(taskX0, roiY, taskW, roiH);
  const td = taskImg.data;
  const rowInk = new Uint16Array(roiH);
  for (let y = 0; y < roiH; y++) {
    let ink = 0;
    for (let x = 0; x < taskW; x += 2) {
      const idx = (y * taskW + x) * 4;
      if (Math.max(td[idx], td[idx + 1], td[idx + 2]) > 75) ink++;
    }
    rowInk[y] = ink * 2;
  }

  const bands = detectHorizontalTextBands(
    rowInk,
    Math.max(8, Math.round(9 * scaleY)),
    Math.max(34, Math.round(38 * scaleY)),
    Math.max(8, Math.round(10 * scaleX))
  );

  onProgress?.(25, `Detected ${bands.length} Operational (Daily/Weekly) rows...`);
  if (bands.length === 0) {
    return {
      screenKind: 'eft_operational',
      matches: [],
      unlistedMatches: [],
      operationalMatches: [],
      storyChapter: null,
      rowsDetected: 0,
      rawLines: [],
      imageWidth: w,
      imageHeight: h,
    };
  }

  const locX0 = Math.floor(w * 0.4);
  const locW = Math.floor(w * 0.078);
  const statusX0 = Math.floor(w * 0.478);
  const statusW = Math.floor(w * 0.078);
  const progX0 = Math.floor(w * 0.556);
  const progW = Math.floor(w * 0.105);

  const ocrRequests: Array<{ id: string; pngDataUrl: string }> = [];
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const absY0 = Math.max(0, roiY + b.y0 - padY);
    const absY1 = Math.min(h - 1, roiY + b.y1 + padY);
    const bh = absY1 - absY0 + 1;
    const ym = roiY + Math.round((b.y0 + b.y1) / 2);
    const halfH = Math.max(18, Math.round(22 * scaleY));
    const wideY0 = Math.max(0, ym - halfH);
    const wideH = Math.min(h - wideY0, halfH * 2);

    const titlePng = buildContrastTextStrip(fullCanvas, taskX0, absY0, taskW, bh, false, 2.4);
    const locPng = buildContrastTextStrip(fullCanvas, locX0, wideY0, locW, wideH, false, 2.0);
    const stPng = buildContrastTextStrip(fullCanvas, statusX0, wideY0, statusW, wideH, false, 2.2);
    const tmPng = buildContrastTextStrip(fullCanvas, progX0, wideY0, progW, wideH, false, 2.0);
    if (titlePng) ocrRequests.push({ id: `op${i}_t`, pngDataUrl: titlePng });
    if (locPng) ocrRequests.push({ id: `op${i}_l`, pngDataUrl: locPng });
    if (stPng) ocrRequests.push({ id: `op${i}_s`, pngDataUrl: stPng });
    if (tmPng) ocrRequests.push({ id: `op${i}_p`, pngDataUrl: tmPng });
  }

  onProgress?.(45, `Running offline OCR on ${bands.length} Operational rows...`);
  const ocrResults = await getBridge().ocrRecognizeBatch(ocrRequests);
  const textById = new Map(ocrResults.map((r) => [r.id, (r.text ?? '').trim()]));

  const rawLines: string[] = [];
  const operationalMatches: OperationalTaskScanMatch[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < bands.length; i++) {
    const titleRaw = textById.get(`op${i}_t`) ?? '';
    const locRaw = textById.get(`op${i}_l`) ?? '';
    const stRaw = textById.get(`op${i}_s`) ?? '';
    const progRaw = textById.get(`op${i}_p`) ?? '';
    if (!titleRaw || titleRaw.length < 3) continue;

    const cleanedTitle = extractRowStatusAndTrader(titleRaw).cleanedTitle;
    const norm = normalizeQuestText(cleanedTitle);
    if (norm.length < 3 || UI_HEADER_STOPWORDS.has(norm) || seen.has(norm)) continue;
    seen.add(norm);

    const combined = [titleRaw, locRaw, stRaw, progRaw].filter(Boolean).join(' | ');
    rawLines.push(combined);

    const parsedTimer = parseOperationalTimeRemainingMs(`${progRaw} ${stRaw} ${titleRaw}`);
    const parsedSt = extractRowStatusAndTrader(stRaw).detectedStatus;
    const detectedStatus: 'active' | 'completed' | 'failed' =
      scanMode === 'completed'
        ? 'completed'
        : scanMode === 'active'
          ? 'active'
          : parsedSt === 'completed' || parsedSt === 'ready'
            ? 'completed'
            : parsedSt === 'failed'
              ? 'failed'
              : 'active';

    const cadence: 'daily' | 'weekly' =
      parsedTimer?.cadence ?? (/week/i.test(combined) ? 'weekly' : 'daily');

    operationalMatches.push({
      title: cleanedTitle,
      cadence,
      detectedStatus,
      timeRemainingMs: parsedTimer?.ms ?? null,
      timeLabel: parsedTimer?.label ?? null,
      location: locRaw || undefined,
      rawLine: combined,
    });
  }

  onProgress?.(100, 'Done');
  return {
    screenKind: 'eft_operational',
    matches: [],
    unlistedMatches: [],
    operationalMatches,
    storyChapter: null,
    rowsDetected: bands.length,
    rawLines,
    imageWidth: w,
    imageHeight: h,
  };
}

/**
 * Dedicated scanner for `TRADERS -> [Trader] -> TASKS` (where EFT's "Show completed"
 * checkbox lives). Uses exact EFT 1.4 row background colors:
 * - Blue rows (`RGB ~ 15,26,32`) -> Completed (`DONE`)
 * - Brown/Orange rows (`RGB ~ 33,24,10`) -> Active (`ACTIVE`)
 * - Dark neutral charcoal -> Section headers (`LOYALTY LEVEL 1/2`) or Unaccepted (skipped in Auto)
 * Also detects Daily / Weekly timed tasks and routes them into `operationalMatches`.
 */
async function scanEftTraderTasksScreen(params: {
  fullCanvas: HTMLCanvasElement;
  fctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  tasks: TarkovTask[];
  traders: Record<string, TarkovTrader>;
  scanMode: QuestScreenshotScanMode;
  onProgress?: (pct: number, label: string) => void;
}): Promise<QuestScreenshotScanResult> {
  const { fullCanvas, fctx, w, h, tasks, traders, scanMode, onProgress } = params;
  const scaleY = h / 1080;
  const scaleX = w / 1920;
  const padY = Math.max(4, Math.round(5 * scaleY));

  // Left quest list starts below `[x] Show completed [ ] Show locked` at y=33.5%, ends at y=95.5%
  const titleX0 = Math.floor(w * 0.024);
  const titleX1 = Math.floor(w * 0.24);
  const titleW = titleX1 - titleX0;
  const roiY = Math.floor(h * 0.335);
  const roiH = Math.floor(h * 0.62);

  const listImg = fctx.getImageData(titleX0, roiY, titleW, roiH);
  const td = listImg.data;
  const rowInk = new Uint16Array(roiH);
  const rowIsLight = new Uint8Array(roiH);
  const sampleStep = Math.max(2, Math.floor(titleW / 32));

  for (let y = 0; y < roiH; y++) {
    const samples: number[] = [];
    for (let x = 0; x < titleW; x += sampleStep) {
      const idx = (y * titleW + x) * 4;
      samples.push(Math.round(0.299 * td[idx] + 0.587 * td[idx + 1] + 0.114 * td[idx + 2]));
    }
    samples.sort((a, b) => a - b);
    const bgL = samples[Math.floor(samples.length / 2)] ?? 20;
    const isLight = bgL >= 115;
    rowIsLight[y] = isLight ? 1 : 0;

    let ink = 0;
    for (let x = 0; x < titleW; x += 2) {
      const idx = (y * titleW + x) * 4;
      if (isLight) {
        const luma = 0.299 * td[idx] + 0.587 * td[idx + 1] + 0.114 * td[idx + 2];
        if (luma < bgL - 28) ink++;
      } else {
        const maxCh = Math.max(td[idx], td[idx + 1], td[idx + 2]);
        if (maxCh > Math.max(85, bgL + 42)) ink++;
      }
    }
    rowInk[y] = ink * 2;
  }

  const bands = detectHorizontalTextBands(
    rowInk,
    Math.max(7, Math.round(8 * scaleY)),
    Math.max(32, Math.round(36 * scaleY)),
    Math.max(8, Math.round(10 * scaleX))
  );

  onProgress?.(25, `Detected ${bands.length} Trader Tasks rows...`);
  if (bands.length === 0) {
    return {
      screenKind: 'eft_trader_tasks',
      matches: [],
      unlistedMatches: [],
      operationalMatches: [],
      storyChapter: null,
      rowsDetected: 0,
      rawLines: [],
      imageWidth: w,
      imageHeight: h,
    };
  }

  // Sample background RGB strip on right half of the left column (x=16.5%..27.8%) for exact blue vs orange classification
  const bgX0 = Math.floor(w * 0.165);
  const bgW = Math.floor(w * 0.113);
  const bgImg = fctx.getImageData(bgX0, roiY, bgW, roiH).data;

  // Timer strip on far right of the left column (x=21.2%..28.8%) for Daily/Weekly countdown timers
  const timerX0 = Math.floor(w * 0.212);
  const timerW = Math.floor(w * 0.076);
  const timerImg = fctx.getImageData(timerX0, roiY, timerW, roiH).data;

  const ocrRequests: Array<{ id: string; pngDataUrl: string }> = [];
  const rowMeta: Array<{
    idx: number;
    colorStatus: QuestScanStatus;
    isLight: boolean;
    hasTimerInk: boolean;
  }> = [];

  let anyLightRow = false;

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const ym = Math.round((b.y0 + b.y1) / 2);

    // Collect clean background pixels across ym-4..ym+4 (ignoring bright text/timer pixels maxCh >= 85)
    const rVals: number[] = [];
    const gVals: number[] = [];
    const bVals: number[] = [];
    let lightPx = 0;
    let totalPx = 0;
    for (let dy = -4; dy <= 4; dy += 2) {
      const ry = Math.max(0, Math.min(roiH - 1, ym + dy));
      for (let x = 0; x < bgW; x += 4) {
        const idx = (ry * bgW + x) * 4;
        const r = bgImg[idx];
        const g = bgImg[idx + 1];
        const bl = bgImg[idx + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * bl;
        totalPx++;
        if (luma >= 115) {
          lightPx++;
        } else if (Math.max(r, g, bl) < 85) {
          rVals.push(r);
          gVals.push(g);
          bVals.push(bl);
        }
      }
    }

    const isLight = totalPx > 0 && lightPx / totalPx >= 0.55;
    if (isLight) anyLightRow = true;

    let colorStatus: QuestScanStatus = 'unknown';
    if (!isLight && rVals.length > 0) {
      rVals.sort((a, c) => a - c);
      gVals.sort((a, c) => a - c);
      bVals.sort((a, c) => a - c);
      const mid = Math.floor(rVals.length / 2);
      colorStatus = classifyTraderTaskRowRgb(rVals[mid], gVals[mid], bVals[mid]);
    }

    // Check if there is bright timer text on the far right edge of this row
    let timerInkPx = 0;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = 0; x < timerW; x += 2) {
        const idx = (y * timerW + x) * 4;
        if (Math.max(timerImg[idx], timerImg[idx + 1], timerImg[idx + 2]) > 105) {
          timerInkPx++;
        }
      }
    }
    const hasTimerInk = timerInkPx >= 12;

    const absY0 = Math.max(0, roiY + b.y0 - padY);
    const absY1 = Math.min(h - 1, roiY + b.y1 + padY);
    const bh = absY1 - absY0 + 1;
    const titlePng = buildContrastTextStrip(fullCanvas, titleX0, absY0, titleW, bh, isLight, 2.4);
    if (titlePng) ocrRequests.push({ id: `tr${i}_t`, pngDataUrl: titlePng });

    if (hasTimerInk) {
      const timerPng = buildContrastTextStrip(fullCanvas, timerX0, absY0, timerW, bh, isLight, 2.4);
      if (timerPng) ocrRequests.push({ id: `tr${i}_tm`, pngDataUrl: timerPng });
    }

    rowMeta.push({ idx: i, colorStatus, isLight, hasTimerInk });
  }

  // If any row is selected (bright cream highlight), also OCR the top-right status box (x=91.5%..98.8%, y=22.5%..26.5%)
  let topRightColorStatus: QuestScanStatus = 'unknown';
  if (anyLightRow) {
    const srX = Math.floor(w * 0.915);
    const srY = Math.floor(h * 0.225);
    const srW = Math.floor(w * 0.073);
    const srH = Math.floor(h * 0.042);
    topRightColorStatus = inspectStatusBoxColor(fctx, srX, srY, srW, srH);
    const srPng = buildContrastTextStrip(fullCanvas, srX, srY, srW, srH, false, 2.2);
    if (srPng) ocrRequests.push({ id: 'tr_selected_status', pngDataUrl: srPng });
  }

  onProgress?.(45, `Running offline OCR on ${bands.length} Trader Tasks rows...`);
  const ocrResults = await getBridge().ocrRecognizeBatch(ocrRequests);
  const textById = new Map(ocrResults.map((r) => [r.id, (r.text ?? '').trim()]));

  const selectedStatusText = textById.get('tr_selected_status') ?? '';
  const selectedParsedStatus = extractRowStatusAndTrader(selectedStatusText).detectedStatus;
  const resolvedSelectedStatus: QuestScanStatus =
    selectedParsedStatus !== 'unknown' ? selectedParsedStatus : topRightColorStatus;

  onProgress?.(85, 'Matching Trader Tasks against Tarkov catalog...');
  const rawLines: string[] = [];
  const bestByTaskId = new Map<string, QuestOcrMatch>();
  const unlistedMatches: UnlistedTaskScanMatch[] = [];
  const operationalMatches: OperationalTaskScanMatch[] = [];
  const seenUnlisted = new Set<string>();
  const seenOp = new Set<string>();
  let currentOpSection: 'daily' | 'weekly' | null = null;

  for (const rm of rowMeta) {
    const titleText = textById.get(`tr${rm.idx}_t`) ?? '';
    const timerText = rm.hasTimerInk ? textById.get(`tr${rm.idx}_tm`) ?? '' : '';
    if (!titleText || titleText.length < 3) continue;

    const cleanCheck = titleText.replace(/[^a-zA-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (TRADER_SECTION_HEADER_RE.test(cleanCheck)) {
      const lowHdr = cleanCheck.toLowerCase();
      if (lowHdr.includes('weekly')) currentOpSection = 'weekly';
      else if (lowHdr.includes('daily')) currentOpSection = 'daily';
      else currentOpSection = null;
      continue;
    }

    const rowStatus = rm.isLight ? resolvedSelectedStatus : rm.colorStatus;
    const combined = [titleText, timerText, `[${rowStatus}]`].filter(Boolean).join(' | ');
    rawLines.push(combined);

    // Check if this row is a timed Daily / Weekly operational task
    const parsedTimer = parseOperationalTimeRemainingMs(`${timerText} ${titleText}`);
    if (parsedTimer || currentOpSection) {
      const cleanedTitle = extractRowStatusAndTrader(titleText).cleanedTitle;
      const normOp = normalizeQuestText(cleanedTitle);
      if (normOp.length >= 3 && !UI_HEADER_STOPWORDS.has(normOp) && !seenOp.has(normOp)) {
        seenOp.add(normOp);
        const opStatus: 'active' | 'completed' | 'failed' =
          scanMode === 'completed'
            ? 'completed'
            : scanMode === 'active'
              ? 'active'
              : rowStatus === 'completed' || rowStatus === 'ready'
                ? 'completed'
                : rowStatus === 'failed'
                  ? 'failed'
                  : 'active';
        operationalMatches.push({
          title: cleanedTitle,
          cadence: parsedTimer?.cadence ?? currentOpSection ?? 'daily',
          detectedStatus: opStatus,
          timeRemainingMs: parsedTimer?.ms ?? null,
          timeLabel: parsedTimer?.label ?? null,
          rawLine: combined,
        });
      }
      continue;
    }

    const effectiveStatus: QuestScanStatus =
      scanMode === 'completed' ? 'completed' : scanMode === 'active' ? 'active' : rowStatus;

    // Skip unaccepted Available or Locked quests in Auto mode on Trader Tasks screens
    if (scanMode === 'auto' && (effectiveStatus === 'locked' || effectiveStatus === 'available')) {
      continue;
    }

    const matched = matchQuestLineToTask(titleText, tasks, traders, effectiveStatus);
    if (matched) {
      const existing = bestByTaskId.get(matched.taskId);
      if (!existing || matched.confidence > existing.confidence) {
        bestByTaskId.set(matched.taskId, { ...matched, rawLine: combined });
      }
    } else {
      const cleaned = extractRowStatusAndTrader(titleText).cleanedTitle;
      const norm = normalizeQuestText(cleaned);
      if (
        norm.length >= 4 &&
        !UI_HEADER_STOPWORDS.has(norm) &&
        (effectiveStatus === 'completed' || effectiveStatus === 'active' || effectiveStatus === 'ready') &&
        !seenUnlisted.has(norm)
      ) {
        seenUnlisted.add(norm);
        unlistedMatches.push({
          rawTitle: cleaned,
          detectedStatus: effectiveStatus,
          rawLine: combined,
        });
      }
    }
  }

  onProgress?.(100, 'Done');
  return {
    screenKind: 'eft_trader_tasks',
    matches: Array.from(bestByTaskId.values()),
    unlistedMatches,
    operationalMatches,
    storyChapter: null,
    rowsDetected: bands.length,
    rawLines,
    imageWidth: w,
    imageHeight: h,
  };
}

export async function scanTasksScreenshot(params: {
  dataUrl: string;
  tasks: TarkovTask[];
  traders: Record<string, TarkovTrader>;
  scanMode: QuestScreenshotScanMode;
  onProgress?: (pct: number, label: string) => void;
}): Promise<QuestScreenshotScanResult> {
  const { dataUrl, tasks, traders, scanMode, onProgress } = params;
  onProgress?.(5, 'Decoding Tasks screenshot...');

  const img = await loadImageFromDataUrl(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = w;
  fullCanvas.height = h;
  const fctx = fullCanvas.getContext('2d', { willReadFrequently: true });
  if (!fctx) {
    return {
      screenKind: 'generic',
      matches: [],
      unlistedMatches: [],
      operationalMatches: [],
      storyChapter: null,
      rowsDetected: 0,
      rawLines: [],
      imageWidth: w,
      imageHeight: h,
    };
  }
  fctx.drawImage(img, 0, 0);

  const screenKind = detectEftTasksScreenKind(fctx, w, h);
  if (screenKind === 'eft_story') {
    return scanEftStoryScreen({ fullCanvas, fctx, w, h, scanMode, onProgress });
  }
  if (screenKind === 'eft_side') {
    return scanEftSideScreen({ fullCanvas, fctx, w, h, tasks, traders, scanMode, onProgress });
  }
  if (screenKind === 'eft_operational') {
    return scanEftOperationalScreen({ fullCanvas, fctx, w, h, scanMode, onProgress });
  }
  if (screenKind === 'eft_trader_tasks') {
    return scanEftTraderTasksScreen({ fullCanvas, fctx, w, h, tasks, traders, scanMode, onProgress });
  }

  // Generic / Trader -> Tasks / Cropped screenshot fallback
  const isFullScreen = w / Math.max(1, h) >= 1.35;
  let roiX = isFullScreen ? Math.floor(w * 0.008) : 0;
  const roiY = isFullScreen ? Math.floor(h * 0.095) : 0;
  let roiW = isFullScreen ? Math.floor(w * 0.56) : w;
  const roiH = isFullScreen ? Math.floor(h * 0.85) : h;

  const scaleY = h / 1080;
  const scaleX = w / 1920;

  // Auto-skip dense portrait/icon columns on the left edge if >60% of rows are bright there
  if (roiW >= 400) {
    const probeW = Math.floor(roiW * 0.12);
    const probeData = fctx.getImageData(roiX, roiY, probeW, roiH).data;
    let brightRows = 0;
    for (let y = 0; y < roiH; y += 4) {
      let rowBright = 0;
      for (let x = 0; x < probeW; x += 4) {
        const idx = (y * probeW + x) * 4;
        if (Math.max(probeData[idx], probeData[idx + 1], probeData[idx + 2]) > 65) rowBright++;
      }
      if (rowBright > probeW / 12) brightRows++;
    }
    if (brightRows / Math.max(1, roiH / 4) > 0.58) {
      const shift = Math.floor(roiW * 0.18);
      roiX += shift;
      roiW -= shift;
    }
  }

  const roiImg = fctx.getImageData(roiX, roiY, roiW, roiH);
  const rd = roiImg.data;

  const rowInk = new Uint16Array(roiH);
  const rowIsLight = new Uint8Array(roiH);
  const titleScanMaxX = isFullScreen ? Math.floor(roiW * 0.62) : roiW;
  const sampleStep = Math.max(2, Math.floor(roiW / 64));

  for (let y = 0; y < roiH; y++) {
    const samples: number[] = [];
    for (let x = 0; x < roiW; x += sampleStep) {
      const idx = (y * roiW + x) * 4;
      samples.push(Math.round(0.299 * rd[idx] + 0.587 * rd[idx + 1] + 0.114 * rd[idx + 2]));
    }
    samples.sort((a, b) => a - b);
    const bgL = samples[Math.floor(samples.length / 2)] ?? 20;
    const isLight = bgL >= 115;
    rowIsLight[y] = isLight ? 1 : 0;

    let ink = 0;
    for (let x = 0; x < titleScanMaxX; x++) {
      const idx = (y * roiW + x) * 4;
      if (isLight) {
        const luma = 0.299 * rd[idx] + 0.587 * rd[idx + 1] + 0.114 * rd[idx + 2];
        if (luma < bgL - 32) ink++;
      } else {
        const maxCh = Math.max(rd[idx], rd[idx + 1], rd[idx + 2]);
        if (maxCh > bgL + 30) ink++;
      }
    }
    rowInk[y] = ink;
  }

  const bands = detectHorizontalTextBands(
    rowInk,
    Math.max(6, Math.round(8 * scaleY)),
    Math.max(36, Math.round(46 * scaleY)),
    Math.max(10, Math.round(14 * scaleX))
  );

  onProgress?.(20, `Detected ${bands.length} candidate quest rows...`);
  if (bands.length === 0) {
    return {
      screenKind: 'generic',
      matches: [],
      unlistedMatches: [],
      operationalMatches: [],
      storyChapter: null,
      rowsDetected: 0,
      rawLines: [],
      imageWidth: w,
      imageHeight: h,
    };
  }

  const padY = Math.max(3, Math.round(4 * scaleY));
  const ocrRequests: Array<{ id: string; pngDataUrl: string }> = [];
  const rowMeta: Array<{ idx: number; boxColor: QuestScanStatus }> = [];

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const y0 = Math.max(0, b.y0 - padY);
    const y1 = Math.min(roiH - 1, b.y1 + padY);
    let lightRows = 0;
    for (let y = b.y0; y <= b.y1; y++) if (rowIsLight[y]) lightRows++;
    const isLight = lightRows > (b.y1 - b.y0 + 1) / 2;

    const fullPng = buildContrastTextStrip(
      fullCanvas,
      roiX,
      roiY + y0,
      roiW,
      y1 - y0 + 1,
      isLight
    );
    const boxColor = inspectStatusBoxColor(
      fctx,
      roiX + Math.floor(roiW * 0.72),
      roiY + y0,
      Math.floor(roiW * 0.28),
      y1 - y0 + 1
    );
    if (fullPng) ocrRequests.push({ id: `g${i}`, pngDataUrl: fullPng });
    rowMeta.push({ idx: i, boxColor });
  }

  onProgress?.(45, `Running offline OCR on ${ocrRequests.length} text strips...`);
  const ocrResults = await getBridge().ocrRecognizeBatch(ocrRequests);
  const textById = new Map(ocrResults.map((r) => [r.id, (r.text ?? '').trim()]));

  const rawLines: string[] = [];
  const bestByTaskId = new Map<string, QuestOcrMatch>();

  for (const rm of rowMeta) {
    const text = textById.get(`g${rm.idx}`) ?? '';
    if (!text || text.length < 3) continue;
    rawLines.push(text);
    const statusOverride: QuestScanStatus | undefined =
      scanMode === 'completed' ? 'completed' : scanMode === 'active' ? 'active' : undefined;
    const matched = matchQuestLineToTask(text, tasks, traders, statusOverride);
    if (!matched) continue;
    const finalStatus =
      statusOverride ??
      (matched.detectedStatus !== 'unknown' ? matched.detectedStatus : rm.boxColor);
    if (scanMode === 'auto' && finalStatus === 'locked') continue;
    const existing = bestByTaskId.get(matched.taskId);
    if (!existing || matched.confidence > existing.confidence) {
      bestByTaskId.set(matched.taskId, { ...matched, detectedStatus: finalStatus });
    }
  }

  onProgress?.(100, 'Done');
  return {
    screenKind: 'generic',
    matches: Array.from(bestByTaskId.values()),
    unlistedMatches: [],
    operationalMatches: [],
    storyChapter: null,
    rowsDetected: bands.length,
    rawLines,
    imageWidth: w,
    imageHeight: h,
  };
}
