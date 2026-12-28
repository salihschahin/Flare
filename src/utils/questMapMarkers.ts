import type { MapBossSpawn, TarkovTask, TaskZone, Vec3 } from '../types/tarkov';
import type { TaskStatus } from './questEngine';

export interface QuestSpotObjective {
  objectiveId: string;
  description: string;
  type: string;
}

export interface QuestMapSpot {
  id: string;
  taskId: string;
  taskName: string;
  traderId: string;
  status: TaskStatus;
  isActive: boolean;
  isPinned: boolean;
  position: Vec3;
  outline?: Vec3[];
  zoneId?: string;
  objectives: QuestSpotObjective[];
}

export interface QuestMarkerCluster {
  id: string;
  position: Vec3;
  spots: QuestMapSpot[];
  hasActive: boolean;
  hasPinned: boolean;
  hasSpreadLocations: boolean;
  boundsPositions: Vec3[];
}

export interface GroupedBossEntry {
  mobId: string;
  mobName: string;
  spawnChance: number;
  imagePortraitLink?: string;
  locationName: string;
  escorts: MapBossSpawn['escorts'];
}

export interface GroupedBossMarker {
  id: string;
  position: Vec3;
  locationNames: string[];
  entries: GroupedBossEntry[];
}

function dist2D(a: Pick<Vec3, 'x' | 'z'>, b: Pick<Vec3, 'x' | 'z'>): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * Deduplicates zones belonging to a single objective:
 * - Cross-variant duplicates (a.mapId !== b.mapId, e.g. Ground Zero vs Ground Zero 21+)
 *   are collapsed when they share the same non-empty normalized `zone.id` (canonical map wins).
 * - Same-map zones (e.g. `Work Smarter` having 3 zones all named `exit777` on Customs — two at
 *   Smugglers' Bunker 0.72m apart and one at Smugglers' Boat 520m away) are deduplicated strictly
 *   by world proximity (< proximityMeters), preserving genuinely distinct locations.
 */
export function dedupeObjectiveZones(
  zones: TaskZone[],
  canonicalMapId: string,
  variantMapIds: Set<string>,
  proximityMeters = 8
): TaskZone[] {
  const filtered = zones.filter((z) => variantMapIds.has(z.mapId));
  if (filtered.length <= 1) return filtered;

  // Prefer canonical map zones first
  const sorted = [...filtered].sort((a, b) => {
    const aCanon = a.mapId === canonicalMapId ? 0 : 1;
    const bCanon = b.mapId === canonicalMapId ? 0 : 1;
    return aCanon - bCanon;
  });

  const kept: TaskZone[] = [];

  for (const zone of sorted) {
    const normId = zone.id?.trim().toLowerCase();

    // Collapse cross-variant duplicate sharing the same zone ID
    if (normId) {
      const isCrossVariantDup = kept.some(
        (existing) =>
          existing.mapId !== zone.mapId &&
          existing.id?.trim().toLowerCase() === normId
      );
      if (isCrossVariantDup) continue;
    }

    // Collapse same-map or cross-variant duplicates within proximityMeters
    const tooClose = kept.some((existing) => dist2D(existing.position, zone.position) < proximityMeters);
    if (tooClose) continue;

    kept.push(zone);
  }

  return kept;
}

/**
 * Builds deduplicated quest spots for a map.
 * - Deduplicates repeated zones inside each objective (cross-variant & proximity duplicates).
 * - Merges co-located objectives belonging to the same task (e.g. visit + mark at the same van)
 *   into a single QuestMapSpot listing all objectives together.
 */
export function buildDeduplicatedQuestSpots(params: {
  tasks: TarkovTask[];
  taskStatuses: Record<string, TaskStatus>;
  completedObjectiveIds: string[];
  pinnedTaskIds: string[];
  canonicalMapId: string;
  variantMapIds: Set<string>;
  showActive: boolean;
  showAll: boolean;
  activeTaskIds?: string[];
  onlyAcceptedActive?: boolean;
  sameTaskMergeMeters?: number;
}): QuestMapSpot[] {
  const {
    tasks,
    taskStatuses,
    completedObjectiveIds,
    pinnedTaskIds,
    canonicalMapId,
    variantMapIds,
    showActive,
    showAll,
    activeTaskIds,
    onlyAcceptedActive = false,
    sameTaskMergeMeters = 4.5,
  } = params;

  if (!showActive && !showAll) return [];

  const completedObjSet = new Set(completedObjectiveIds);
  const pinnedSet = new Set(pinnedTaskIds);
  const activeTaskIdSet = new Set(activeTaskIds ?? []);
  const seenObjIds = new Set<string>();
  const spots: QuestMapSpot[] = [];

  for (const task of tasks) {
    const status = taskStatuses[task.id];
    if (status === 'completed' || status === 'wrong_faction') continue;
    const isActive = onlyAcceptedActive
      ? activeTaskIdSet.has(task.id)
      : status === 'available';
    if (!showAll && !(showActive && isActive)) continue;

    const isPinned = pinnedSet.has(task.id);
    const taskSpots: QuestMapSpot[] = [];

    for (const obj of task.objectives) {
      if (obj.optional || completedObjSet.has(obj.id)) continue;
      if (seenObjIds.has(obj.id)) continue;

      const uniqueZones = dedupeObjectiveZones(obj.zones, canonicalMapId, variantMapIds);
      if (uniqueZones.length === 0) continue;
      seenObjIds.add(obj.id);

      for (const zone of uniqueZones) {
        const existing = taskSpots.find((s) => dist2D(s.position, zone.position) <= sameTaskMergeMeters);
        if (existing) {
          if (!existing.objectives.some((o) => o.objectiveId === obj.id)) {
            existing.objectives.push({
              objectiveId: obj.id,
              description: obj.description,
              type: obj.type,
            });
          }
          if (!existing.outline && zone.outline && zone.outline.length >= 3) {
            existing.outline = zone.outline;
          }
          if (!existing.zoneId && zone.id) {
            existing.zoneId = zone.id;
          }
        } else {
          taskSpots.push({
            id: `${task.id}:${zone.id || obj.id}:${Math.round(zone.position.x)},${Math.round(zone.position.z)}`,
            taskId: task.id,
            taskName: task.name,
            traderId: task.traderId,
            status,
            isActive,
            isPinned,
            position: { ...zone.position },
            outline: zone.outline && zone.outline.length >= 3 ? zone.outline : undefined,
            zoneId: zone.id || undefined,
            objectives: [
              {
                objectiveId: obj.id,
                description: obj.description,
                type: obj.type,
              },
            ],
          });
        }
      }
    }

    spots.push(...taskSpots);
  }

  return spots;
}

/**
 * Clusters quest spots that would visually overlap in screen pixels at the current zoom level.
 * When spots are physically separated (> 4.5m in world space), `hasSpreadLocations` is true so
 * clicking the cluster can zoom in to separate them cleanly.
 */
export function clusterQuestSpotsByScreenDistance(
  spots: QuestMapSpot[],
  toPixel: (pos: Vec3) => { x: number; y: number },
  thresholdPx = 34
): QuestMarkerCluster[] {
  if (spots.length === 0) return [];

  const sorted = [...spots].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return a.taskName.localeCompare(b.taskName);
  });

  interface MutableCluster {
    spots: QuestMapSpot[];
    sumPxX: number;
    sumPxY: number;
    sumX: number;
    sumY: number;
    sumZ: number;
  }

  const clusters: MutableCluster[] = [];

  for (const spot of sorted) {
    const px = toPixel(spot.position);
    if (!Number.isFinite(px.x) || !Number.isFinite(px.y)) {
      continue;
    }

    let target: MutableCluster | null = null;
    let bestDist = thresholdPx;

    for (const c of clusters) {
      const cx = c.sumPxX / c.spots.length;
      const cy = c.sumPxY / c.spots.length;
      const d = Math.hypot(px.x - cx, px.y - cy);
      if (d < bestDist) {
        bestDist = d;
        target = c;
      }
    }

    if (target) {
      target.spots.push(spot);
      target.sumPxX += px.x;
      target.sumPxY += px.y;
      target.sumX += spot.position.x;
      target.sumY += spot.position.y;
      target.sumZ += spot.position.z;
    } else {
      clusters.push({
        spots: [spot],
        sumPxX: px.x,
        sumPxY: px.y,
        sumX: spot.position.x,
        sumY: spot.position.y,
        sumZ: spot.position.z,
      });
    }
  }

  return clusters.map((c, idx) => {
    const count = c.spots.length;
    let maxWorldDist = 0;
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const d = dist2D(c.spots[i].position, c.spots[j].position);
        if (d > maxWorldDist) maxWorldDist = d;
      }
    }

    return {
      id: `cluster-${idx}-${c.spots.map((s) => s.taskId).join('-')}`,
      position: {
        x: c.sumX / count,
        y: c.sumY / count,
        z: c.sumZ / count,
      },
      spots: c.spots,
      hasActive: c.spots.some((s) => s.isActive),
      hasPinned: c.spots.some((s) => s.isPinned),
      hasSpreadLocations: count > 1 && maxWorldDist > 4.5,
      boundsPositions: c.spots.map((s) => s.position),
    };
  });
}

/**
 * Computes true spawn centroids for each boss spawn location and groups co-located bosses
 * (e.g. Reshala, Knight, and Cultist Priest at Customs Stronghold) into a single high-visibility
 * stacked card so their names never pile on top of one another.
 */
export function groupBossSpawnMarkers(
  bosses: MapBossSpawn[],
  mergeMeters = 25
): GroupedBossMarker[] {
  interface MutableBossGroup {
    sumX: number;
    sumY: number;
    sumZ: number;
    count: number;
    locationNames: Set<string>;
    entries: GroupedBossEntry[];
  }

  const groups: MutableBossGroup[] = [];

  for (const boss of bosses) {
    for (const loc of boss.spawnLocations) {
      if (!loc.positions || loc.positions.length === 0) continue;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (const p of loc.positions) {
        sx += p.x;
        sy += p.y;
        sz += p.z;
      }
      const centroid: Vec3 = {
        x: sx / loc.positions.length,
        y: sy / loc.positions.length,
        z: sz / loc.positions.length,
      };

      const existing = groups.find(
        (g) => dist2D({ x: g.sumX / g.count, z: g.sumZ / g.count }, centroid) <= mergeMeters
      );

      const entry: GroupedBossEntry = {
        mobId: boss.mobId,
        mobName: boss.mobName,
        spawnChance: boss.spawnChance,
        imagePortraitLink: boss.imagePortraitLink,
        locationName: loc.name,
        escorts: boss.escorts,
      };

      if (existing) {
        existing.sumX += centroid.x;
        existing.sumY += centroid.y;
        existing.sumZ += centroid.z;
        existing.count += 1;
        if (loc.name) existing.locationNames.add(loc.name);
        if (!existing.entries.some((e) => e.mobId === boss.mobId)) {
          existing.entries.push(entry);
        }
      } else {
        groups.push({
          sumX: centroid.x,
          sumY: centroid.y,
          sumZ: centroid.z,
          count: 1,
          locationNames: new Set(loc.name ? [loc.name] : []),
          entries: [entry],
        });
      }
    }
  }

  return groups.map((g, idx) => ({
    id: `boss-group-${idx}`,
    position: {
      x: g.sumX / g.count,
      y: g.sumY / g.count,
      z: g.sumZ / g.count,
    },
    locationNames: Array.from(g.locationNames),
    entries: g.entries.sort((a, b) => b.spawnChance - a.spawnChance),
  }));
}
