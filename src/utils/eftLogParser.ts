import type { GameMode, LiveGameState, LiveTaskLogEvent } from '../types/tarkov';

const MAP_TOKEN_RULES: Array<[RegExp, string]> = [
  [/bigmap|customs/i, 'customs'],
  [/woods/i, 'woods'],
  [/factory_day|factory_night|factory4|factory/i, 'factory'],
  [/shopping_mall|interchange/i, 'interchange'],
  [/shoreline/i, 'shoreline'],
  [/rezerv|reserve/i, 'reserve'],
  [/lighthouse/i, 'lighthouse'],
  [/tarkovstreets|city_preset|\/city\.bundle|\bcity\b|streets/i, 'streets-of-tarkov'],
  [/laboratory|\blabs\b/i, 'the-lab'],
  [/sandbox|ground[_ -]?zero/i, 'ground-zero'],
  [/labyrinth/i, 'the-labyrinth'],
  [/terminal/i, 'terminal'],
  [/icebreaker/i, 'icebreaker'],
];

/**
 * Converts an EFT log scene preset path (e.g. `maps/shopping_mall.bundle`) or
 * `Location:` nameId (e.g. `factory4_day`, `bigmap`, `Sandbox_high`) to the
 * canonical map key used by `mapsConfig.json`.
 */
export function resolveMapKeyFromLogToken(token: string | null | undefined): string | null {
  if (!token) return null;
  const cleaned = token.trim();
  if (!cleaned) return null;
  for (const [pattern, key] of MAP_TOKEN_RULES) {
    if (pattern.test(cleaned)) return key;
  }
  return null;
}

export function parseLogTimestampMs(dateStr: string, timeStr: string): number {
  const iso = `${dateStr}T${timeStr}`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export type ParsedAppLogEvent =
  | {
      kind: 'session_mode';
      mode: GameMode;
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'loading_map';
      rawLocation: string;
      mapKey: string | null;
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'matching';
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'matching_completed';
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'match_found';
      rawLocation: string;
      mapKey: string | null;
      raidMode: 'Online' | 'Local' | null;
      raidId: string | null;
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'raid_starting';
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'raid_started';
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'matching_aborted';
      timestamp: string;
      timeMs: number;
    }
  | {
      kind: 'menus';
      timestamp: string;
      timeMs: number;
    };

const LINE_PREFIX_RE =
  /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3})(?: [+-]\d{2}:\d{2})?\|(.+)$/;

export function parseApplicationLogChunk(text: string): ParsedAppLogEvent[] {
  if (!text) return [];
  const events: ParsedAppLogEvent[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const m = LINE_PREFIX_RE.exec(rawLine);
    if (!m) continue;
    const dateStr = m[1];
    const timeStr = m[2];
    const body = m[3];
    const timestamp = `${dateStr} ${timeStr}`;
    const timeMs = parseLogTimestampMs(dateStr, timeStr);

    if (body.includes('Session mode:')) {
      const modeMatch = /Session mode:\s*([^\s|]+)/i.exec(body);
      if (modeMatch) {
        const rawMode = modeMatch[1].toLowerCase();
        if (rawMode === 'pve') {
          events.push({ kind: 'session_mode', mode: 'pve', timestamp, timeMs });
        } else if (rawMode === 'regular' || rawMode === 'pvp') {
          events.push({ kind: 'session_mode', mode: 'regular', timestamp, timeMs });
        }
      }
      continue;
    }

    if (body.includes('application|scene preset path:')) {
      const sceneMatch = /scene preset path:(maps\/[^\s|]+)/i.exec(body);
      if (sceneMatch) {
        const rawLocation = sceneMatch[1];
        events.push({
          kind: 'loading_map',
          rawLocation,
          mapKey: resolveMapKeyFromLogToken(rawLocation),
          timestamp,
          timeMs,
        });
      }
      continue;
    }

    if (body.includes('application|LocationLoaded:')) {
      events.push({ kind: 'matching', timestamp, timeMs });
      continue;
    }

    if (body.includes('application|MatchingCompleted:')) {
      events.push({ kind: 'matching_completed', timestamp, timeMs });
      continue;
    }

    if (body.includes('application|TRACE-NetworkGameCreate profileStatus')) {
      const locMatch = /Location:\s*([^,'|]+)/i.exec(body);
      const modeMatch = /RaidMode:\s*(Online|Local)/i.exec(body);
      const idMatch = /shortId:\s*([A-Z0-9]+)/i.exec(body);
      const rawLocation = locMatch ? locMatch[1].trim() : '';
      const raidMode = modeMatch
        ? (modeMatch[1].toLowerCase() === 'online' ? 'Online' : 'Local')
        : null;
      events.push({
        kind: 'match_found',
        rawLocation,
        mapKey: resolveMapKeyFromLogToken(rawLocation),
        raidMode,
        raidId: idMatch ? idMatch[1] : null,
        timestamp,
        timeMs,
      });
      continue;
    }

    if (body.includes('application|GameStarting:')) {
      events.push({ kind: 'raid_starting', timestamp, timeMs });
      continue;
    }

    if (body.includes('application|GameStarted:')) {
      events.push({ kind: 'raid_started', timestamp, timeMs });
      continue;
    }

    if (
      /Network game matching aborted|Matching aborted|Matching cancelled/i.test(body)
    ) {
      events.push({ kind: 'matching_aborted', timestamp, timeMs });
      continue;
    }

    if (
      body.includes('PrepareSelectedProfileLocally') ||
      /\|Select(?:ed)?Profile\|/i.test(body)
    ) {
      events.push({ kind: 'menus', timestamp, timeMs });
    }
  }

  return events;
}

const GAME_STOPPING_MARKER = 'EFT.NetworkGame`1:GameStopping()';

export function parseOutputLogChunk(text: string): boolean {
  return Boolean(text && text.includes(GAME_STOPPING_MARKER));
}

function extractBalancedJson(text: string, startBraceIndex: number): { json: string; endIndex: number } | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBraceIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { json: text.slice(startBraceIndex, i + 1), endIndex: i + 1 };
      }
    }
  }

  return null;
}

export interface ParsedNotificationsResult {
  taskEvents: LiveTaskLogEvent[];
  matchOver: boolean;
  remainder: string;
}

/**
 * Parses EFT `push-notifications_*.log` or `notifications_*.log` chunks.
 * IMPORTANT: EFT 1.4 sets `message.text` to `"quest started"` even for quest completion!
 * Status is ALWAYS derived from `message.type` (10=started, 11=failed, 12=finished)
 * and `message.templateId` suffix (`description`, `failMessageText`, `successMessageText`).
 */
export function parseNotificationsLogChunk(text: string): ParsedNotificationsResult {
  const taskEvents: LiveTaskLogEvent[] = [];
  let matchOver = false;
  let remainder = '';

  if (!text) return { taskEvents, matchOver, remainder };

  const headerRe =
    /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3})(?: [+-]\d{2}:\d{2})?\|[^|]*\|[^|]*\|[^|]*\|Got notification \| (ChatMessageReceived|UserMatchOver)/g;

  let m: RegExpExecArray | null;
  while ((m = headerRe.exec(text)) !== null) {
    const dateStr = m[1];
    const timeStr = m[2];
    const kind = m[3];
    const timestamp = `${dateStr} ${timeStr}`;
    const detectedAt = parseLogTimestampMs(dateStr, timeStr);

    if (kind === 'UserMatchOver') {
      matchOver = true;
      continue;
    }

    const searchFrom = m.index + m[0].length;
    const braceIdx = text.indexOf('{', searchFrom);
    if (braceIdx === -1) {
      // Wait for trailing JSON on next chunk if this looks like the very end of the file
      if (text.length - searchFrom < 64) {
        remainder = text.slice(m.index);
      }
      continue;
    }
    // Guard against skipping forward to a completely unrelated later notification
    const between = text.slice(searchFrom, braceIdx);
    if (between.includes('Got notification |')) {
      continue;
    }

    const extracted = extractBalancedJson(text, braceIdx);
    if (!extracted) {
      // Incomplete JSON block at EOF; carry over for next read
      remainder = text.slice(m.index);
      break;
    }

    headerRe.lastIndex = extracted.endIndex;

    try {
      const payload = JSON.parse(extracted.json) as {
        eventId?: string;
        message?: {
          _id?: string;
          type?: number;
          templateId?: string;
          dt?: number;
        };
      };
      const msg = payload?.message;
      if (!msg || typeof msg !== 'object') continue;
      const rawTemplate = typeof msg.templateId === 'string' ? msg.templateId.trim() : '';
      if (!rawTemplate) continue;

      const parts = rawTemplate.split(/\s+/);
      const taskId = parts[0];
      const suffix = (parts[1] ?? '').toLowerCase();

      if (!taskId || taskId.length < 12) continue;

      let status: 'started' | 'finished' | 'failed' | null = null;
      if (msg.type === 10 || suffix === 'description' || suffix.includes('started')) {
        status = 'started';
      } else if (msg.type === 11 || suffix === 'failmessagetext' || suffix.includes('fail')) {
        status = 'failed';
      } else if (msg.type === 12 || suffix === 'successmessagetext' || suffix.includes('success')) {
        status = 'finished';
      }

      if (!status) continue;

      const uniqueId = `${payload.eventId ?? msg._id ?? `${detectedAt}`}:${taskId}:${status}`;
      taskEvents.push({
        id: uniqueId,
        taskId,
        status,
        timestamp,
        detectedAt,
      });
    } catch {
      // ignore malformed JSON entry
    }
  }

  return { taskEvents, matchOver, remainder };
}

export function createInitialLiveGameState(): LiveGameState {
  return {
    gameRunning: false,
    phase: 'offline',
    sessionMode: null,
    mapKey: null,
    rawLocation: null,
    raidMode: null,
    raidId: null,
    raidStartedAt: null,
    phaseUpdatedAt: Date.now(),
    logsDirectory: null,
    activeSessionFolder: null,
    watching: false,
  };
}

export function reduceLiveGameState(
  current: LiveGameState,
  event: ParsedAppLogEvent | { kind: 'raid_stopping' | 'match_over'; timeMs: number }
): LiveGameState {
  switch (event.kind) {
    case 'session_mode':
      return {
        ...current,
        sessionMode: event.mode,
      };
    case 'loading_map':
      return {
        ...current,
        phase: 'loading_map',
        rawLocation: event.rawLocation,
        mapKey: event.mapKey ?? current.mapKey,
        raidMode: null,
        raidId: null,
        raidStartedAt: null,
        phaseUpdatedAt: event.timeMs,
      };
    case 'matching':
    case 'matching_completed':
      return {
        ...current,
        phase: current.phase === 'in_raid' || current.phase === 'starting' ? current.phase : 'matching',
        phaseUpdatedAt: event.timeMs,
      };
    case 'match_found':
      return {
        ...current,
        phase: 'matching',
        rawLocation: event.rawLocation || current.rawLocation,
        mapKey: event.mapKey ?? current.mapKey,
        raidMode: event.raidMode ?? current.raidMode,
        raidId: event.raidId ?? current.raidId,
        phaseUpdatedAt: event.timeMs,
      };
    case 'raid_starting':
      return {
        ...current,
        phase: 'starting',
        phaseUpdatedAt: event.timeMs,
      };
    case 'raid_started':
      return {
        ...current,
        phase: 'in_raid',
        raidStartedAt: event.timeMs,
        phaseUpdatedAt: event.timeMs,
      };
    case 'matching_aborted':
      return {
        ...current,
        phase: 'menus',
        mapKey: null,
        rawLocation: null,
        raidMode: null,
        raidId: null,
        raidStartedAt: null,
        phaseUpdatedAt: event.timeMs,
      };
    case 'raid_stopping':
    case 'match_over':
      return {
        ...current,
        phase: 'post_raid',
        raidStartedAt: null,
        phaseUpdatedAt: event.timeMs,
      };
    case 'menus':
      return {
        ...current,
        phase: 'menus',
        mapKey: null,
        rawLocation: null,
        raidMode: null,
        raidId: null,
        raidStartedAt: null,
        phaseUpdatedAt: event.timeMs,
      };
    default:
      return current;
  }
}
