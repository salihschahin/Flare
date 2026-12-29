import type {
  GameDataBundle,
  GameMode,
  LiveTaskLogEvent,
  PlayerProfile,
  TarkovTask,
} from '../types/tarkov';
import { extractTaskItemRequirements } from './economyEngine';

export type TaskStatus = 'completed' | 'available' | 'level_locked' | 'locked' | 'wrong_faction';

export function computeTaskStatuses(
  tasks: TarkovTask[],
  profile: Pick<PlayerProfile, 'completedTaskIds' | 'playerLevel' | 'faction' | 'traderLevels'>
): Record<string, TaskStatus> {
  const completedSet = new Set(profile.completedTaskIds);
  const taskStatusMap: Record<string, TaskStatus> = {};

  // First pass: check completion and faction
  const isReqSatisfied = (reqTaskId: string, statuses: string[]): boolean => {
    const reqList = statuses.length ? statuses : ['complete'];
    return reqList.some((st) => {
      if (st === 'complete') return completedSet.has(reqTaskId);
      if (st === 'active') return completedSet.has(reqTaskId) || taskStatusMap[reqTaskId] === 'available';
      return completedSet.has(reqTaskId);
    });
  };

  for (const task of tasks) {
    if (completedSet.has(task.id)) {
      taskStatusMap[task.id] = 'completed';
    } else if (task.factionName !== 'Any' && task.factionName !== profile.faction) {
      taskStatusMap[task.id] = 'wrong_faction';
    } else {
      taskStatusMap[task.id] = 'locked';
    }
  }

  // Propagate availability in a couple passes for chained `active` requirements
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const task of tasks) {
      const current = taskStatusMap[task.id];
      if (current === 'completed' || current === 'wrong_faction') continue;

      const prereqsMet = task.taskRequirements.every((req) =>
        isReqSatisfied(req.taskId, req.status)
      );
      const traderReqsMet = (task.traderRequirements ?? []).every((req) => {
        if (req.requirementType && req.requirementType !== 'level') return true;
        const playerTraderLvl = profile.traderLevels[req.traderId] ?? 1;
        return playerTraderLvl >= (req.value ?? 1);
      });
      const next: TaskStatus =
        !prereqsMet || !traderReqsMet
          ? 'locked'
          : profile.playerLevel >= task.minPlayerLevel
            ? 'available'
            : 'level_locked';

      if (next !== current) {
        taskStatusMap[task.id] = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  return taskStatusMap;
}

/**
 * Returns all ancestor prerequisite task IDs (for 1-click "Complete with Prerequisites").
 */
export function getUpstreamPrerequisites(
  taskId: string,
  tasksById: Map<string, TarkovTask>
): string[] {
  const visited = new Set<string>();
  const stack: string[] = [];
  const root = tasksById.get(taskId);
  if (!root) return [];

  for (const req of root.taskRequirements) {
    stack.push(req.taskId);
  }

  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (visited.has(curId) || curId === taskId) continue;
    const cur = tasksById.get(curId);
    if (!cur) continue;
    visited.add(curId);
    for (const req of cur.taskRequirements) {
      if (!visited.has(req.taskId)) {
        stack.push(req.taskId);
      }
    }
  }

  return Array.from(visited);
}

/**
 * Returns only strictly required upstream prerequisite task IDs — i.e., tasks
 * whose completion (`status: ['complete']`, NOT `'active'`) is required before
 * `taskId` can even be accepted in-game.
 */
export function getStrictUpstreamPrerequisites(
  taskId: string,
  tasksById: Map<string, TarkovTask>
): string[] {
  const visited = new Set<string>();
  const stack: string[] = [];

  const enqueueStrict = (task: TarkovTask) => {
    for (const req of task.taskRequirements) {
      const statuses = req.status ?? [];
      const isStrictComplete =
        statuses.length === 0 || (statuses.includes('complete') && !statuses.includes('active'));
      if (isStrictComplete && !visited.has(req.taskId) && req.taskId !== taskId) {
        stack.push(req.taskId);
      }
    }
  };

  const root = tasksById.get(taskId);
  if (!root) return [];
  enqueueStrict(root);

  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (visited.has(curId) || curId === taskId) continue;
    const cur = tasksById.get(curId);
    if (!cur) continue;
    visited.add(curId);
    enqueueStrict(cur);
  }

  return Array.from(visited);
}

export interface ApplyLogTaskEventsResult {
  nextProfile: PlayerProfile;
  startedCount: number;
  finishedCount: number;
  inferredCompletedCount: number;
  skippedOtherModeCount: number;
}

/**
 * Applies chronological EFT notification log events to a player profile,
 * filtering by game mode (PvP vs PvE), preserving manual completions against
 * older `started` events, cleaning up pins on completion, and automatically
 * inferring strictly required upstream prerequisite completions.
 */
export function applyLogTaskEventsToProfile(
  profile: PlayerProfile,
  events: LiveTaskLogEvent[],
  tasksById: Map<string, TarkovTask>,
  gameMode: GameMode
): ApplyLogTaskEventsResult {
  const active = new Set(profile.activeTaskIds);
  const completed = new Set(profile.completedTaskIds);
  const pinned = new Set(profile.pinnedTaskIds);

  let startedCount = 0;
  let finishedCount = 0;
  let inferredCompletedCount = 0;
  let skippedOtherModeCount = 0;

  const inferStrictPrereqs = (taskId: string) => {
    const prereqs = getStrictUpstreamPrerequisites(taskId, tasksById);
    for (const pid of prereqs) {
      if (!completed.has(pid)) {
        completed.add(pid);
        active.delete(pid);
        pinned.delete(pid);
        inferredCompletedCount += 1;
      }
    }
  };

  const ordered = [...events].sort((a, b) => a.detectedAt - b.detectedAt);

  for (const ev of ordered) {
    if (ev.gameMode != null && ev.gameMode !== gameMode) {
      skippedOtherModeCount += 1;
      continue;
    }
    if (tasksById.size > 0 && !tasksById.has(ev.taskId)) continue;

    if (ev.status === 'started') {
      if (!completed.has(ev.taskId)) {
        if (!active.has(ev.taskId)) {
          startedCount += 1;
        }
        active.add(ev.taskId);
      }
      inferStrictPrereqs(ev.taskId);
    } else if (ev.status === 'finished') {
      active.delete(ev.taskId);
      pinned.delete(ev.taskId);
      if (!completed.has(ev.taskId)) {
        finishedCount += 1;
      }
      completed.add(ev.taskId);
      inferStrictPrereqs(ev.taskId);
    } else if (ev.status === 'failed') {
      active.delete(ev.taskId);
    }
  }

  return {
    nextProfile: {
      ...profile,
      activeTaskIds: Array.from(active),
      completedTaskIds: Array.from(completed),
      pinnedTaskIds: Array.from(pinned),
    },
    startedCount,
    finishedCount,
    inferredCompletedCount,
    skippedOtherModeCount,
  };
}

export interface QuestBatchUpdateInput {
  markCompletedIds?: string[];
  markActiveIds?: string[];
  unmarkActiveIds?: string[];
  unmarkCompletedIds?: string[];
  autoCompletePrereqs?: boolean;
}

export interface QuestBatchUpdateResult {
  nextProfile: PlayerProfile;
  addedCompletedCount: number;
  addedActiveCount: number;
  inferredCompletedCount: number;
}

/**
 * Atomically applies bulk quest status updates (used by Tasks Screenshot Scanner,
 * Quick Catch-Up checklist, and JSON progress import).
 */
export function applyBatchQuestUpdate(
  profile: PlayerProfile,
  update: QuestBatchUpdateInput,
  tasksById: Map<string, TarkovTask>
): QuestBatchUpdateResult {
  const active = new Set(profile.activeTaskIds);
  const completed = new Set(profile.completedTaskIds);
  const pinned = new Set(profile.pinnedTaskIds);

  for (const id of update.unmarkCompletedIds ?? []) {
    completed.delete(id);
  }
  for (const id of update.unmarkActiveIds ?? []) {
    active.delete(id);
  }

  let addedActiveCount = 0;
  let addedCompletedCount = 0;
  let inferredCompletedCount = 0;
  const shouldInferPrereqs = update.autoCompletePrereqs !== false;

  const inferPrereqsFor = (taskId: string) => {
    if (!shouldInferPrereqs) return;
    for (const pid of getStrictUpstreamPrerequisites(taskId, tasksById)) {
      if (!completed.has(pid)) {
        completed.add(pid);
        active.delete(pid);
        pinned.delete(pid);
        inferredCompletedCount += 1;
      }
    }
  };

  for (const id of update.markActiveIds ?? []) {
    if (tasksById.size > 0 && !tasksById.has(id)) continue;
    completed.delete(id);
    if (!active.has(id)) {
      addedActiveCount += 1;
    }
    active.add(id);
    inferPrereqsFor(id);
  }

  for (const id of update.markCompletedIds ?? []) {
    if (tasksById.size > 0 && !tasksById.has(id)) continue;
    active.delete(id);
    pinned.delete(id);
    if (!completed.has(id)) {
      addedCompletedCount += 1;
    }
    completed.add(id);
    inferPrereqsFor(id);
  }

  return {
    nextProfile: {
      ...profile,
      activeTaskIds: Array.from(active),
      completedTaskIds: Array.from(completed),
      pinnedTaskIds: Array.from(pinned),
    },
    addedCompletedCount,
    addedActiveCount,
    inferredCompletedCount,
  };
}

/**
 * Returns direct prerequisite and downstream tasks for visual tree rendering.
 */
export function getTaskChainNeighbors(
  taskId: string,
  tasks: TarkovTask[],
  tasksById: Map<string, TarkovTask>
): {
  grandParents: TarkovTask[];
  parents: TarkovTask[];
  children: TarkovTask[];
  grandChildren: TarkovTask[];
} {
  const task = tasksById.get(taskId);
  if (!task) return { grandParents: [], parents: [], children: [], grandChildren: [] };

  const parentIds = new Set(task.taskRequirements.map((r) => r.taskId));
  const parents = Array.from(parentIds)
    .map((id) => tasksById.get(id))
    .filter((t): t is TarkovTask => Boolean(t));

  const grandParentIds = new Set<string>();
  for (const p of parents) {
    for (const req of p.taskRequirements) {
      if (req.taskId !== taskId && !parentIds.has(req.taskId)) {
        grandParentIds.add(req.taskId);
      }
    }
  }
  const grandParents = Array.from(grandParentIds)
    .map((id) => tasksById.get(id))
    .filter((t): t is TarkovTask => Boolean(t));

  const children = tasks.filter((t) => t.taskRequirements.some((r) => r.taskId === taskId));
  const childIds = new Set(children.map((c) => c.id));

  const grandChildrenMap = new Map<string, TarkovTask>();
  for (const c of children) {
    for (const t of tasks) {
      if (t.id !== taskId && !childIds.has(t.id) && t.taskRequirements.some((r) => r.taskId === c.id)) {
        grandChildrenMap.set(t.id, t);
      }
    }
  }

  return {
    grandParents,
    parents,
    children,
    grandChildren: Array.from(grandChildrenMap.values()),
  };
}

export interface AggregatedQuestItem {
  itemId: string;
  totalCount: number;
  firCount: number;
  isFlexible: boolean;
  optionCount: number;
  tasks: Array<{ taskId: string; taskName: string; count: number; foundInRaid: boolean; objectiveType: string }>;
}

export interface AggregatedQuestKey {
  keyId: string;
  mapIds: string[];
  tasks: Array<{ taskId: string; taskName: string; traderId: string; status: TaskStatus }>;
}

export function aggregateQuestItemsAndKeys(
  bundle: Pick<GameDataBundle, 'tasks' | 'items'>,
  profile: PlayerProfile,
  statuses: Record<string, TaskStatus>,
  filterMode: 'active_ingame' | 'active' | 'pinned' | 'all_remaining' | 'kappa'
): {
  items: AggregatedQuestItem[];
  flexibleGroups: Array<{
    taskId: string;
    taskName: string;
    count: number;
    foundInRaid: boolean;
    itemIds: string[];
  }>;
  keys: AggregatedQuestKey[];
} {
  const itemMap = new Map<string, AggregatedQuestItem>();
  const flexibleGroups: Array<{
    taskId: string;
    taskName: string;
    count: number;
    foundInRaid: boolean;
    itemIds: string[];
  }> = [];
  const keyMap = new Map<string, AggregatedQuestKey>();
  const pinnedSet = new Set(profile.pinnedTaskIds);
  const activeInGameSet = new Set(profile.activeTaskIds);

  for (const task of bundle.tasks) {
    const status = statuses[task.id];
    if (status === 'completed' || status === 'wrong_faction') continue;
    if (filterMode === 'active_ingame' && !activeInGameSet.has(task.id)) continue;
    if (filterMode === 'active' && status !== 'available') continue;
    if (filterMode === 'pinned' && !pinnedSet.has(task.id)) continue;
    if (filterMode === 'kappa' && !task.kappaRequired) continue;

    for (const req of extractTaskItemRequirements(task)) {
      if (req.isFlexible) {
        flexibleGroups.push({
          taskId: task.id,
          taskName: task.name,
          count: req.count,
          foundInRaid: req.foundInRaid,
          itemIds: req.itemIds.filter((id) => Boolean(bundle.items[id])),
        });
        continue;
      }

      const itemId = req.itemIds[0];
      if (!bundle.items[itemId]) continue;
      let agg = itemMap.get(itemId);
      if (!agg) {
        agg = {
          itemId,
          totalCount: 0,
          firCount: 0,
          isFlexible: false,
          optionCount: 1,
          tasks: [],
        };
        itemMap.set(itemId, agg);
      }
      agg.totalCount += req.count;
      if (req.foundInRaid) agg.firCount += req.count;
      agg.tasks.push({
        taskId: task.id,
        taskName: task.name,
        count: req.count,
        foundInRaid: req.foundInRaid,
        objectiveType: req.objectiveType,
      });
    }

    for (const nk of task.neededKeys) {
      for (const keyId of nk.keyIds) {
        if (!bundle.items[keyId]) continue;
        let kAgg = keyMap.get(keyId);
        if (!kAgg) {
          kAgg = { keyId, mapIds: [], tasks: [] };
          keyMap.set(keyId, kAgg);
        }
        if (nk.mapId && !kAgg.mapIds.includes(nk.mapId)) {
          kAgg.mapIds.push(nk.mapId);
        }
        if (!kAgg.tasks.some((t) => t.taskId === task.id)) {
          kAgg.tasks.push({
            taskId: task.id,
            taskName: task.name,
            traderId: task.traderId,
            status,
          });
        }
      }
    }
  }

  return {
    items: Array.from(itemMap.values()).sort((a, b) => b.totalCount - a.totalCount),
    flexibleGroups,
    keys: Array.from(keyMap.values()).sort((a, b) => b.tasks.length - a.tasks.length),
  };
}
