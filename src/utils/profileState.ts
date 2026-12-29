import {
  createDefaultPersistedState,
  createDefaultProfile,
  createDefaultScreenshotCleanupConfig,
  type OperationalTaskEntry,
  type PersistedAppState,
  type PlayerProfile,
  type ScreenshotCleanupConfig,
  type StashGridRegion,
  type StoryChapterProgress,
  type StoryObjectiveProgress,
} from '../types/tarkov';

function normalizeStoryObjectives(raw: unknown): StoryObjectiveProgress[] {
  if (!Array.isArray(raw)) return [];
  const out: StoryObjectiveProgress[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.text !== 'string' || !obj.text.trim()) continue;
    out.push({
      text: obj.text.trim(),
      completed: Boolean(obj.completed),
    });
  }
  return out;
}

function normalizeStoryChapters(raw: unknown): Record<string, StoryChapterProgress> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, StoryChapterProgress> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const entry = val as Record<string, unknown>;
    const chapterId =
      typeof entry.chapterId === 'string' && entry.chapterId.trim() ? entry.chapterId.trim() : key.trim();
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : '';
    if (!chapterId || !title) continue;
    const status =
      entry.status === 'active' || entry.status === 'completed' || entry.status === 'not_started'
        ? entry.status
        : 'not_started';
    out[chapterId] = {
      chapterId,
      title,
      status,
      mainObjectives: normalizeStoryObjectives(entry.mainObjectives),
      optionalObjectives: normalizeStoryObjectives(entry.optionalObjectives),
      updatedAt:
        typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now(),
    };
  }
  return out;
}

function normalizeOperationalTasks(raw: unknown): OperationalTaskEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: OperationalTaskEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    const title = typeof entry.title === 'string' ? entry.title.trim() : '';
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const cadence = entry.cadence === 'weekly' ? 'weekly' : 'daily';
    const status =
      entry.status === 'completed' || entry.status === 'failed' || entry.status === 'active'
        ? entry.status
        : 'active';
    const expiresAt =
      entry.expiresAt === null
        ? null
        : typeof entry.expiresAt === 'number' && Number.isFinite(entry.expiresAt)
          ? entry.expiresAt
          : null;
    out.push({
      id,
      title,
      cadence,
      traderName:
        typeof entry.traderName === 'string' && entry.traderName.trim() ? entry.traderName.trim() : undefined,
      location:
        typeof entry.location === 'string' && entry.location.trim() ? entry.location.trim() : undefined,
      status,
      expiresAt,
      notes: typeof entry.notes === 'string' && entry.notes.trim() ? entry.notes.trim() : undefined,
      updatedAt:
        typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now(),
    });
  }
  return out;
}

export function normalizeProfile(raw: unknown): PlayerProfile {
  const def = createDefaultProfile();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Record<string, unknown>;
  return {
    playerLevel:
      typeof r.playerLevel === 'number' && Number.isFinite(r.playerLevel)
        ? Math.max(1, Math.min(79, Math.round(r.playerLevel)))
        : def.playerLevel,
    faction: r.faction === 'BEAR' ? 'BEAR' : 'USEC',
    traderLevels: {
      ...def.traderLevels,
      ...(r.traderLevels && typeof r.traderLevels === 'object'
        ? (r.traderLevels as Record<string, number>)
        : {}),
    },
    completedTaskIds: Array.isArray(r.completedTaskIds)
      ? r.completedTaskIds.filter((x: unknown): x is string => typeof x === 'string')
      : [],
    completedObjectiveIds: Array.isArray(r.completedObjectiveIds)
      ? r.completedObjectiveIds.filter((x: unknown): x is string => typeof x === 'string')
      : [],
    activeTaskIds: Array.isArray(r.activeTaskIds)
      ? Array.from(new Set(r.activeTaskIds.filter((x: unknown): x is string => typeof x === 'string')))
      : [],
    pinnedTaskIds: Array.isArray(r.pinnedTaskIds)
      ? r.pinnedTaskIds.filter((x: unknown): x is string => typeof x === 'string')
      : [],
    collectedItems:
      r.collectedItems && typeof r.collectedItems === 'object'
        ? { ...(r.collectedItems as Record<string, number>) }
        : {},
    ownedKeyIds: Array.isArray(r.ownedKeyIds)
      ? r.ownedKeyIds.filter((x: unknown): x is string => typeof x === 'string')
      : [],
    hideoutLevels:
      r.hideoutLevels && typeof r.hideoutLevels === 'object'
        ? { ...(r.hideoutLevels as Record<string, number>) }
        : {},
    hideoutManagementLevel:
      typeof r.hideoutManagementLevel === 'number' && Number.isFinite(r.hideoutManagementLevel)
        ? Math.max(0, Math.min(51, Math.round(r.hideoutManagementLevel)))
        : 0,
    storyChapters: normalizeStoryChapters(r.storyChapters),
    operationalTasks: normalizeOperationalTasks(r.operationalTasks),
  };
}

export function normalizeStashGrid(raw: unknown): StashGridRegion | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const x = Number(r.x);
  const y = Number(r.y);
  const width = Number(r.width);
  const height = Number(r.height);
  const cols = Number(r.cols);
  const rows = Number(r.rows);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0.05 ||
    height <= 0.05
  ) {
    return null;
  }
  return {
    x: Math.max(0, Math.min(0.95, x)),
    y: Math.max(0, Math.min(0.95, y)),
    width: Math.max(0.05, Math.min(1, width)),
    height: Math.max(0.05, Math.min(1, height)),
    cols: Number.isFinite(cols) ? Math.max(1, Math.min(20, Math.round(cols))) : 10,
    rows: Number.isFinite(rows) ? Math.max(1, Math.min(40, Math.round(rows))) : 12,
  };
}

export function normalizeScreenshotCleanupConfig(raw: unknown): ScreenshotCleanupConfig {
  const def = createDefaultScreenshotCleanupConfig();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Record<string, unknown>;
  return {
    enabled: Boolean(r.enabled),
    intervalMinutes:
      typeof r.intervalMinutes === 'number' && Number.isFinite(r.intervalMinutes)
        ? Math.max(1, Math.min(10080, Math.round(r.intervalMinutes)))
        : def.intervalMinutes,
    keepLatestCount:
      typeof r.keepLatestCount === 'number' && Number.isFinite(r.keepLatestCount)
        ? Math.max(0, Math.min(100, Math.round(r.keepLatestCount)))
        : def.keepLatestCount,
    scope: r.scope === 'raid_pins_only' ? 'raid_pins_only' : 'all',
    action: r.action === 'delete' ? 'delete' : 'trash',
  };
}

export function normalizePersistedState(raw: unknown): PersistedAppState {
  if (!raw || typeof raw !== 'object') return createDefaultPersistedState();
  const r = raw as Record<string, unknown>;
  const profiles = (r.profiles && typeof r.profiles === 'object' ? r.profiles : {}) as Record<string, unknown>;
  return {
    version: 1,
    activeGameMode: r.activeGameMode === 'pve' ? 'pve' : 'regular',
    customScreenshotsDir:
      typeof r.customScreenshotsDir === 'string' && r.customScreenshotsDir.trim()
        ? r.customScreenshotsDir.trim()
        : null,
    customLogsDir:
      typeof r.customLogsDir === 'string' && r.customLogsDir.trim() ? r.customLogsDir.trim() : null,
    stashGridCalibration: normalizeStashGrid(r.stashGridCalibration),
    screenshotCleanup: normalizeScreenshotCleanupConfig(r.screenshotCleanup),
    profiles: {
      regular: normalizeProfile(profiles.regular),
      pve: normalizeProfile(profiles.pve),
    },
  };
}
