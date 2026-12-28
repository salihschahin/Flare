import type { MapExtract, Vec3 } from '../types/tarkov';
import type { QuestMapSpot } from './questMapMarkers';

export interface RouteWaypoint {
  id: string;
  kind: 'start' | 'objective' | 'extract';
  label: string;
  sublabel?: string;
  position: Vec3;
  taskId?: string;
  objectiveIds?: string[];
  extractId?: string;
  legDistanceMeters: number;
  cumulativeMeters: number;
}

export interface OptimalRaidRoute {
  waypoints: RouteWaypoint[];
  totalDistanceMeters: number;
  estimatedMinutes: number;
  selectedExtractId: string | null;
  selectedExtractName: string | null;
  objectiveCount: number;
  algorithm: 'held-karp' | 'nearest-2opt' | 'direct';
}

function dist2D(a: Pick<Vec3, 'x' | 'z'>, b: Pick<Vec3, 'x' | 'z'>): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * Computes average tactical travel time across a map distance.
 * ~4.2 m/s (~250 m/min) accounts for mixed walk/sprint, cover checks, and brief objective interactions.
 */
function estimateMinutes(distanceMeters: number, objectiveStops: number): number {
  const travelMins = distanceMeters / 250;
  const stopMins = objectiveStops * 0.65;
  return Math.max(0.5, travelMins + stopMins);
}

function solveHeldKarp(
  startPos: Vec3 | null,
  points: Vec3[],
  endPos: Vec3 | null
): { order: number[]; totalDist: number } {
  const n = points.length;
  if (n === 0) {
    return {
      order: [],
      totalDist: startPos && endPos ? dist2D(startPos, endPos) : 0,
    };
  }
  if (n === 1) {
    let d = 0;
    if (startPos) d += dist2D(startPos, points[0]);
    if (endPos) d += dist2D(points[0], endPos);
    return { order: [0], totalDist: d };
  }

  const size = 1 << n;
  const INF = 1e18;
  const dp = new Float64Array(size * n);
  const parent = new Int32Array(size * n);
  dp.fill(INF);
  parent.fill(-1);

  const pairDist: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 0 : dist2D(points[i], points[j])))
  );

  for (let i = 0; i < n; i++) {
    const mask = 1 << i;
    dp[mask * n + i] = startPos ? dist2D(startPos, points[i]) : 0;
  }

  for (let mask = 1; mask < size; mask++) {
    for (let last = 0; last < n; last++) {
      if ((mask & (1 << last)) === 0) continue;
      const curCost = dp[mask * n + last];
      if (curCost >= INF) continue;

      for (let next = 0; next < n; next++) {
        if ((mask & (1 << next)) !== 0) continue;
        const nextMask = mask | (1 << next);
        const cand = curCost + pairDist[last][next];
        const idx = nextMask * n + next;
        if (cand < dp[idx]) {
          dp[idx] = cand;
          parent[idx] = last;
        }
      }
    }
  }

  const fullMask = size - 1;
  let bestEnd = 0;
  let bestTotal = INF;
  for (let i = 0; i < n; i++) {
    const endCost = endPos ? dist2D(points[i], endPos) : 0;
    const total = dp[fullMask * n + i] + endCost;
    if (total < bestTotal) {
      bestTotal = total;
      bestEnd = i;
    }
  }

  const order: number[] = [];
  let mask = fullMask;
  let cur = bestEnd;
  while (cur !== -1) {
    order.push(cur);
    const prev = parent[mask * n + cur];
    mask ^= 1 << cur;
    cur = prev;
  }
  order.reverse();

  return { order, totalDist: bestTotal };
}

function tourCost(
  startPos: Vec3 | null,
  points: Vec3[],
  order: number[],
  endPos: Vec3 | null
): number {
  let d = 0;
  if (order.length === 0) {
    return startPos && endPos ? dist2D(startPos, endPos) : 0;
  }
  if (startPos) d += dist2D(startPos, points[order[0]]);
  for (let i = 0; i < order.length - 1; i++) {
    d += dist2D(points[order[i]], points[order[i + 1]]);
  }
  if (endPos) d += dist2D(points[order[order.length - 1]], endPos);
  return d;
}

function solveNearestTwoOpt(
  startPos: Vec3 | null,
  points: Vec3[],
  endPos: Vec3 | null
): { order: number[]; totalDist: number } {
  const n = points.length;
  const remaining = new Set<number>(Array.from({ length: n }, (_, i) => i));
  const order: number[] = [];

  let currentPos: Vec3 | null = startPos;
  if (!currentPos && n > 0) {
    // Start at the point farthest from the extract (or index 0)
    let seed = 0;
    if (endPos) {
      let maxD = -1;
      for (let i = 0; i < n; i++) {
        const d = dist2D(points[i], endPos);
        if (d > maxD) {
          maxD = d;
          seed = i;
        }
      }
    }
    order.push(seed);
    remaining.delete(seed);
    currentPos = points[seed];
  }

  while (remaining.size > 0) {
    let bestIdx = -1;
    let bestD = Infinity;
    for (const i of remaining) {
      const d = currentPos ? dist2D(currentPos, points[i]) : 0;
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    order.push(bestIdx);
    remaining.delete(bestIdx);
    currentPos = points[bestIdx];
  }

  // 2-opt local improvement
  let bestCost = tourCost(startPos, points, order, endPos);
  let improved = true;
  let guard = 0;
  while (improved && guard < 200) {
    improved = false;
    guard += 1;
    for (let i = 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const candidate = order.slice();
        let l = i;
        let r = j;
        while (l < r) {
          const tmp = candidate[l];
          candidate[l] = candidate[r];
          candidate[r] = tmp;
          l += 1;
          r -= 1;
        }
        const cost = tourCost(startPos, points, candidate, endPos);
        if (cost + 0.01 < bestCost) {
          bestCost = cost;
          order.splice(0, order.length, ...candidate);
          improved = true;
        }
      }
    }
  }

  return { order, totalDist: bestCost };
}

/**
 * Computes the globally optimal raid route (`Start -> Objective 1 -> ... -> Extract`).
 * Uses exact Held-Karp DP for <= 13 spots and Nearest-Neighbor + 2-Opt for larger tours.
 */
export function computeOptimalRaidRoute(params: {
  startPosition: Vec3 | null;
  questSpots: QuestMapSpot[];
  candidateExtracts: MapExtract[];
  preferredExtractId?: string | null;
}): OptimalRaidRoute | null {
  const { startPosition, questSpots, candidateExtracts, preferredExtractId } = params;

  const pmcExtracts = candidateExtracts.filter(
    (e) => e.faction === 'pmc' || e.faction === 'shared'
  );
  const allExtractsPool = pmcExtracts.length > 0 ? pmcExtracts : candidateExtracts;

  let eligibleExtracts: MapExtract[] = [];
  if (preferredExtractId) {
    const picked = candidateExtracts.find((e) => e.id === preferredExtractId);
    if (picked) eligibleExtracts = [picked];
  }
  if (eligibleExtracts.length === 0) {
    if (startPosition && allExtractsPool.length > 1) {
      // Estimate map span from extracts and quest spots to honor EFT's opposite-side PMC extract rule
      let minX = startPosition.x;
      let maxX = startPosition.x;
      let minZ = startPosition.z;
      let maxZ = startPosition.z;
      for (const e of allExtractsPool) {
        minX = Math.min(minX, e.position.x);
        maxX = Math.max(maxX, e.position.x);
        minZ = Math.min(minZ, e.position.z);
        maxZ = Math.max(maxZ, e.position.z);
      }
      for (const s of questSpots) {
        minX = Math.min(minX, s.position.x);
        maxX = Math.max(maxX, s.position.x);
        minZ = Math.min(minZ, s.position.z);
        maxZ = Math.max(maxZ, s.position.z);
      }
      const span = Math.hypot(maxX - minX, maxZ - minZ);
      const minOppositeDist = span * 0.25;
      const farExtracts = allExtractsPool.filter(
        (e) => dist2D(startPosition, e.position) >= minOppositeDist
      );
      eligibleExtracts = farExtracts.length > 0 ? farExtracts : allExtractsPool;
    } else {
      eligibleExtracts = allExtractsPool;
    }
  }

  if (questSpots.length === 0) {
    if (startPosition && eligibleExtracts.length > 0) {
      // Pick closest eligible extract
      let bestEx = eligibleExtracts[0];
      let bestD = dist2D(startPosition, bestEx.position);
      for (const e of eligibleExtracts.slice(1)) {
        const d = dist2D(startPosition, e.position);
        if (d < bestD) {
          bestD = d;
          bestEx = e;
        }
      }
      return {
        waypoints: [
          {
            id: 'start',
            kind: 'start',
            label: 'Spawn / Current Position',
            position: { ...startPosition },
            legDistanceMeters: 0,
            cumulativeMeters: 0,
          },
          {
            id: `extract-${bestEx.id}`,
            kind: 'extract',
            label: bestEx.name,
            sublabel: bestEx.switchRequired ? 'Requires power/switch' : bestEx.faction.toUpperCase(),
            position: { ...bestEx.position },
            extractId: bestEx.id,
            legDistanceMeters: bestD,
            cumulativeMeters: bestD,
          },
        ],
        totalDistanceMeters: bestD,
        estimatedMinutes: estimateMinutes(bestD, 0),
        selectedExtractId: bestEx.id,
        selectedExtractName: bestEx.name,
        objectiveCount: 0,
        algorithm: 'direct',
      };
    }
    return null;
  }

  const points = questSpots.map((s) => s.position);
  const useExact = points.length <= 13;
  const solver = useExact ? solveHeldKarp : solveNearestTwoOpt;

  let bestOrder: number[] = [];
  let bestDist = Infinity;
  let bestExtract: MapExtract | null = null;

  if (eligibleExtracts.length === 0) {
    const solved = solver(startPosition, points, null);
    bestOrder = solved.order;
    bestDist = solved.totalDist;
  } else {
    for (const ex of eligibleExtracts) {
      const solved = solver(startPosition, points, ex.position);
      if (solved.totalDist < bestDist) {
        bestDist = solved.totalDist;
        bestOrder = solved.order;
        bestExtract = ex;
      }
    }
  }

  const waypoints: RouteWaypoint[] = [];
  let cumulative = 0;
  let prevPos: Vec3 | null = null;

  if (startPosition) {
    waypoints.push({
      id: 'start',
      kind: 'start',
      label: 'Start Position',
      position: { ...startPosition },
      legDistanceMeters: 0,
      cumulativeMeters: 0,
    });
    prevPos = startPosition;
  }

  for (let i = 0; i < bestOrder.length; i++) {
    const spot = questSpots[bestOrder[i]];
    const leg = prevPos ? dist2D(prevPos, spot.position) : 0;
    cumulative += leg;
    waypoints.push({
      id: `obj-${spot.id}`,
      kind: 'objective',
      label: spot.taskName,
      sublabel: spot.objectives.map((o) => o.description).join(' · '),
      position: { ...spot.position },
      taskId: spot.taskId,
      objectiveIds: spot.objectives.map((o) => o.objectiveId),
      legDistanceMeters: leg,
      cumulativeMeters: cumulative,
    });
    prevPos = spot.position;
  }

  if (bestExtract) {
    const leg = prevPos ? dist2D(prevPos, bestExtract.position) : 0;
    cumulative += leg;
    waypoints.push({
      id: `extract-${bestExtract.id}`,
      kind: 'extract',
      label: bestExtract.name,
      sublabel: bestExtract.switchRequired
        ? 'Requires power / switch'
        : bestExtract.faction.toUpperCase(),
      position: { ...bestExtract.position },
      extractId: bestExtract.id,
      legDistanceMeters: leg,
      cumulativeMeters: cumulative,
    });
  }

  return {
    waypoints,
    totalDistanceMeters: cumulative,
    estimatedMinutes: estimateMinutes(cumulative, questSpots.length),
    selectedExtractId: bestExtract?.id ?? null,
    selectedExtractName: bestExtract?.name ?? null,
    objectiveCount: questSpots.length,
    algorithm: useExact ? 'held-karp' : 'nearest-2opt',
  };
}
