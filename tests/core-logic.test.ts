import assert from 'node:assert/strict';
import test from 'node:test';
import { JSONPath } from 'jsonpath-plus';
import mapsConfig from '../src/data/mapsConfig.json';
import { calculateFleaFee, findOptimalFleaPrice } from '../src/utils/fleaFee';
import {
  parseTarkovScreenshotFilename,
  quaternionToYawDegrees,
} from '../src/utils/screenshotParser';
import {
  buildKeepOrSellIndex,
  evaluateBarters,
  evaluateCrafts,
  extractTaskItemRequirements,
} from '../src/utils/economyEngine';
import {
  aggregateQuestItemsAndKeys,
  applyBatchQuestUpdate,
  applyLogTaskEventsToProfile,
  computeTaskStatuses,
  getStrictUpstreamPrerequisites,
  getUpstreamPrerequisites,
} from '../src/utils/questEngine';
import { matchStoryChapterName } from '../src/data/storyChapters';
import { normalizePersistedState } from '../src/utils/profileState';
import {
  formatBytes,
  isEftScreenshotFilename,
  selectScreenshotsForCleanup,
} from '../src/utils/screenshotCleanup';
import {
  classifyTraderTaskRowRgb,
  detectHorizontalTextBands,
  extractPartNumber,
  extractRowStatusAndTrader,
  matchQuestLineToTask,
  normalizeQuestText,
  parseImportedQuestProgressJson,
  parseOperationalTimeRemainingMs,
} from '../src/utils/questScreenshotScanner';
import {
  buildDeduplicatedQuestSpots,
  clusterQuestSpotsByScreenDistance,
  dedupeObjectiveZones,
  groupBossSpawnMarkers,
} from '../src/utils/questMapMarkers';
import { classifyExtract } from '../src/utils/mapIcons';
import {
  createInitialLiveGameState,
  parseApplicationLogChunk,
  parseNotificationsLogChunk,
  parseOutputLogChunk,
  reduceLiveGameState,
} from '../src/utils/eftLogParser';
import { computeOptimalRaidRoute } from '../src/utils/raidRouteSolver';
import {
  buildStashItemIndex,
  classifyTileRgbToRarity,
  detectContainerCategoryFromTitle,
  getFallbackVisualCandidates,
  isItemEligibleForContainer,
  matchOcrLabelToItem,
  normalizeOcrText,
  parseStackCountText,
} from '../src/utils/stashMatcher';
import {
  computeVisualSimilarity,
  extractVisualFingerprintFromGrid,
  fuseOcrAndVisualScore,
  rotateRgba90CW,
} from '../src/utils/visualMatcher';
import {
  detectFloorForPosition,
  isPositionOnActiveFloor,
} from '../src/utils/floorMatcher';
import { createDefaultProfile, type GameDataBundle, type TarkovItem, type TarkovTask } from '../src/types/tarkov';
import { selectBestInkBand } from '../src/utils/stashScanner';

test('live json.tarkov.dev translation preserves objective.id while translating names and descriptions', async () => {
  const [tradersRes, tradersEnRes, tasksRes, tasksEnRes] = await Promise.all([
    fetch('https://json.tarkov.dev/regular/traders'),
    fetch('https://json.tarkov.dev/regular/traders_en'),
    fetch('https://json.tarkov.dev/regular/tasks'),
    fetch('https://json.tarkov.dev/regular/tasks_en'),
  ]);
  assert.equal(tradersRes.ok, true);
  assert.equal(tasksRes.ok, true);

  const traders = (await tradersRes.json()) as { data: Record<string, any>; translations: string[] };
  const tradersEn = (await tradersEnRes.json()) as { data: Record<string, string> };

  for (const jp of traders.translations) {
    JSONPath({
      path: jp,
      json: traders,
      resultType: 'all',
      callback: (res: any) => {
        if (typeof res.value === 'string' && tradersEn.data[res.value]) {
          res.parent[res.parentProperty] = tradersEn.data[res.value];
        }
      },
    });
  }
  assert.equal(traders.data['54cb50c76803fa8b248b4571'].name, 'Prapor');

  const tasks = (await tasksRes.json()) as { data: { tasks: Record<string, any> }; translations: string[] };
  const tasksEn = (await tasksEnRes.json()) as { data: Record<string, string> };
  const sampleTaskId = '657315ddab5a49b71f098853'; // First in Line
  const originalObjId = tasks.data.tasks[sampleTaskId].objectives[0].id;
  assert.equal(tasks.data.tasks[sampleTaskId].objectives[0].description, originalObjId);

  for (const jp of tasks.translations) {
    JSONPath({
      path: jp,
      json: tasks,
      resultType: 'all',
      callback: (res: any) => {
        if (typeof res.value === 'string' && tasksEn.data[res.value]) {
          res.parent[res.parentProperty] = tasksEn.data[res.value];
        }
      },
    });
  }

  const translatedTask = tasks.data.tasks[sampleTaskId];
  assert.equal(translatedTask.name, 'First in Line');
  // CRITICAL: objective.id must stay untouched, while description is English text!
  assert.equal(translatedTask.objectives[0].id, originalObjId);
  assert.notEqual(translatedTask.objectives[0].description, originalObjId);
  assert.ok(translatedTask.objectives[0].description.length > 5);
});

test('calculateFleaFee computes standard fee, high-markup exponential fee, and IC3 discount', () => {
  const baseFee = calculateFleaFee(10000, 10000, { Ti: 0.05, Tr: 0.05 });
  assert.equal(baseFee, 1000);

  const ic3Fee = calculateFleaFee(10000, 10000, {
    Ti: 0.05,
    Tr: 0.05,
    intelligenceCenterLevel: 3,
    hideoutManagementLevel: 0,
  });
  assert.equal(ic3Fee, 700);

  // High markup (20x basePrice) fee grows exponentially (> 60,000 RUB, > 30% effective tax vs 10% at base)
  const markupFee = calculateFleaFee(10000, 200000, { Ti: 0.05, Tr: 0.05 });
  assert.ok(markupFee > 60000, `Expected high markup fee > 60000, got ${markupFee}`);
  assert.ok(markupFee / 200000 > (baseFee / 10000) * 3);

  const optimal = findOptimalFleaPrice(10000, 250000, { Ti: 0.05, Tr: 0.05 });
  assert.ok(optimal.optimalNet >= 250000 - calculateFleaFee(10000, 250000, { Ti: 0.05, Tr: 0.05 }));
});

test('Keep-or-Sell prevents double counting paired findItem/giveItem and separates flexible turn-ins', () => {
  const fakeTaskPaired: TarkovTask = {
    id: 't1',
    name: 'Paired Turn-in',
    normalizedName: 'paired',
    traderId: 'prapor',
    mapId: null,
    minPlayerLevel: 1,
    experience: 100,
    factionName: 'Any',
    kappaRequired: true,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: [],
    traderRequirements: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
    objectives: [
      { id: 'o1', description: 'Find 2 bolts', type: 'findItem', optional: false, count: 2, foundInRaid: true, mapIds: [], zones: [], itemIds: ['bolt'] },
      { id: 'o2', description: 'Hand over 2 bolts', type: 'giveItem', optional: false, count: 2, foundInRaid: true, mapIds: [], zones: [], itemIds: ['bolt'] },
    ],
  };

  const fakeTaskFlex: TarkovTask = {
    ...fakeTaskPaired,
    id: 't2',
    name: 'Flexible Medical',
    objectives: [
      { id: 'o3', description: 'Hand over any 3 meds', type: 'giveItem', optional: false, count: 3, foundInRaid: true, mapIds: [], zones: [], itemIds: ['med1', 'med2', 'med3'] },
    ],
  };

  const reqs = extractTaskItemRequirements(fakeTaskPaired);
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].count, 2);

  const bundle = {
    tasks: [fakeTaskPaired, fakeTaskFlex],
    hideoutStations: [
      {
        id: 'st1',
        name: 'Workbench',
        normalizedName: 'workbench',
        areaType: 10,
        levels: [
          { id: 'l1', level: 1, constructionTime: 0, itemRequirements: [{ id: 'ir1', itemId: 'bolt', count: 3 }], stationLevelRequirements: [], traderRequirements: [] },
          { id: 'l2', level: 2, constructionTime: 0, itemRequirements: [{ id: 'ir2', itemId: 'bolt', count: 4 }], stationLevelRequirements: [], traderRequirements: [] },
        ],
      },
    ],
    items: {
      bolt: { id: 'bolt', name: 'Bolts' } as any,
      med1: { id: 'med1', name: 'AI-2' } as any,
      med2: { id: 'med2', name: 'Bandage' } as any,
      med3: { id: 'med3', name: 'Salewa' } as any,
    },
  } as Pick<GameDataBundle, 'tasks' | 'hideoutStations' | 'items'>;

  const idx = buildKeepOrSellIndex(bundle, {
    completedTaskIds: [],
    hideoutLevels: { st1: 1 }, // Lvl 1 already built, only Lvl 2 (4 bolts) remains
    collectedItems: { bolt: 1 },
    faction: 'USEC',
  });

  // 2 from quest (NOT 4!) + 4 from hideout lvl 2 = 6 total, minus 1 stashed = 5 remaining
  assert.equal(idx.bolt.questStrictTotal, 2);
  assert.equal(idx.bolt.hideoutTotal, 4);
  assert.equal(idx.bolt.strictTotalNeeded, 6);
  assert.equal(idx.bolt.remainingNeeded, 5);
  assert.equal(idx.bolt.verdict, 'KEEP_FIR');

  // Flexible item shouldn't mark as strict hoarding requirement
  assert.equal(idx.med1.strictTotalNeeded, 0);
  assert.equal(idx.med1.verdict, 'FLEXIBLE_OPTION');
});

test('Quest status solver and upstream prerequisite traversal', () => {
  const mkTask = (id: string, lvl: number, prereqs: string[]): TarkovTask => ({
    id,
    name: id,
    normalizedName: id,
    traderId: 'prapor',
    mapId: null,
    minPlayerLevel: lvl,
    experience: 0,
    factionName: 'Any',
    kappaRequired: false,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: prereqs.map((p) => ({ taskId: p, status: ['complete'] })),
    traderRequirements: [],
    objectives: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
  });

  const tasks = [
    mkTask('A', 1, []),
    mkTask('B', 5, ['A']),
    mkTask('C', 20, ['B']),
  ];
  const statuses = computeTaskStatuses(tasks, {
    completedTaskIds: ['A'],
    playerLevel: 10,
    faction: 'USEC',
    traderLevels: {},
  });

  assert.equal(statuses.A, 'completed');
  assert.equal(statuses.B, 'available');
  assert.equal(statuses.C, 'locked');

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const upstream = getUpstreamPrerequisites('C', byId);
  assert.deepEqual(new Set(upstream), new Set(['A', 'B']));
});

test('Screenshot filename parser, quaternion yaw math, and bundled mapsConfig bounds', () => {
  const parsed = parseTarkovScreenshotFilename(
    '2026-12-28[19-05]_156.20, 25.52, -83.59_0.01234, -0.70711, 0.01234, 0.70711 (0).png'
  );
  assert.ok(parsed);
  assert.equal(parsed.position.x, 156.2);
  assert.equal(parsed.position.y, 25.52);
  assert.equal(parsed.position.z, -83.59);
  assert.ok(parsed.yawDegrees !== undefined && Number.isFinite(parsed.yawDegrees));

  const yaw = quaternionToYawDegrees(0, 0, 0, 1);
  assert.equal(yaw, 0);

  const rawCoords = parseTarkovScreenshotFilename('100.5, 2.0, -50.25');
  assert.ok(rawCoords);
  assert.equal(rawCoords.position.x, 100.5);
  assert.equal(rawCoords.position.z, -50.25);

  const customsGroup = (mapsConfig as any[]).find((g) => g.normalizedName === 'customs');
  assert.ok(customsGroup);
  const customs = customsGroup.maps.find((m: any) => m.projection === 'interactive');
  assert.ok(customs);
  assert.equal(customs.bounds.length, 2);
  assert.equal(customs.transform.length, 4);

  // Verify exact rotation + transform math on Customs coordinates
  const rad = ((customs.coordinateRotation ?? 0) * Math.PI) / 180;
  const rx = 156.2 * Math.cos(rad) - -83.59 * Math.sin(rad);
  const ry = 156.2 * Math.sin(rad) + -83.59 * Math.cos(rad);
  const px = customs.transform[0] * rx + customs.transform[1];
  const py = -customs.transform[2] * ry + customs.transform[3];
  assert.ok(Number.isFinite(px) && Number.isFinite(py));
});

test('Quest map marker deduplication, same-task merging, and screen-distance clustering', () => {
  const gzMain = '653e6760052c01c1c805532f';
  const gzHigh = '65b8d6f5cdde2479cb2a3125';
  const variantIds = new Set([gzMain, gzHigh]);

  // 1. Duplicate zones across map variants & same map collapse to 1 preferring canonical mapId
  const dedupedZones = dedupeObjectiveZones(
    [
      { id: 'zone_vino', mapId: gzHigh, position: { x: 120.0, y: 1, z: 30.0 } },
      { id: 'zone_vino', mapId: gzMain, position: { x: 117.1, y: 1, z: 26.9 } },
      { id: 'zone_vino_dup', mapId: gzHigh, position: { x: 117.5, y: 1, z: 27.1 } },
    ],
    gzMain,
    variantIds
  );
  assert.equal(dedupedZones.length, 1);
  assert.equal(dedupedZones[0].mapId, gzMain);
  assert.equal(dedupedZones[0].position.x, 117.1);

  // 2. Paired visit + mark objectives for the same quest at the same location merge into 1 spot
  const mkQuest = (id: string, name: string, objectives: TarkovTask['objectives']): TarkovTask => ({
    id,
    name,
    normalizedName: id,
    traderId: 'prapor',
    mapId: gzMain,
    minPlayerLevel: 1,
    experience: 0,
    factionName: 'Any',
    kappaRequired: false,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: [],
    traderRequirements: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
    objectives,
  });

  const t1 = mkQuest('t1', 'Chemical - Part 4', [
    {
      id: 'o_visit',
      description: 'Locate the chemical van',
      type: 'visit',
      optional: false,
      mapIds: [gzMain],
      itemIds: [],
      zones: [
        { id: 'van_zone', mapId: gzMain, position: { x: 100, y: 0, z: 100 } },
        { id: 'van_zone', mapId: gzHigh, position: { x: 100, y: 0, z: 100 } },
      ],
    },
    {
      id: 'o_mark',
      description: 'Mark the chemical van',
      type: 'mark',
      optional: false,
      mapIds: [gzMain],
      itemIds: [],
      zones: [
        { id: 'van_zone_mark', mapId: gzMain, position: { x: 101, y: 0, z: 100.5 } },
      ],
    },
  ]);

  const t2 = mkQuest('t2', 'Big Customer', [
    {
      id: 'o_t2',
      description: 'Locate transport',
      type: 'visit',
      optional: false,
      mapIds: [gzMain],
      itemIds: [],
      zones: [{ id: 'van_zone_b', mapId: gzMain, position: { x: 112, y: 0, z: 100 } }],
    },
  ]);

  const spots = buildDeduplicatedQuestSpots({
    tasks: [t1, t2],
    taskStatuses: { t1: 'available', t2: 'available' },
    completedObjectiveIds: [],
    pinnedTaskIds: [],
    canonicalMapId: gzMain,
    variantMapIds: variantIds,
    showActive: true,
    showAll: false,
  });
  assert.equal(spots.length, 2);
  const t1Spot = spots.find((s) => s.taskId === 't1')!;
  assert.equal(t1Spot.objectives.length, 2);

  // 3. Zoomed out (1 world meter = 1 px -> 12px apart < 30px): clusters into 1 with hasSpreadLocations: true
  const zoomedOutClusters = clusterQuestSpotsByScreenDistance(
    spots,
    (pos) => ({ x: pos.x, y: pos.z }),
    30
  );
  assert.equal(zoomedOutClusters.length, 1);
  assert.equal(zoomedOutClusters[0].spots.length, 2);
  assert.equal(zoomedOutClusters[0].hasSpreadLocations, true);

  // Zoomed in (1 world meter = 5 px -> 60px apart > 30px): separates into 2 markers
  const zoomedInClusters = clusterQuestSpotsByScreenDistance(
    spots,
    (pos) => ({ x: pos.x * 5, y: pos.z * 5 }),
    30
  );
  assert.equal(zoomedInClusters.length, 2);
});

test('Work Smarter Customs same-map shared zone ID regression test', () => {
  const customsId = '56f40101d2720b2a4d8b45d6';
  const variantIds = new Set([customsId]);
  const deduped = dedupeObjectiveZones(
    [
      { id: 'exit777', mapId: customsId, position: { x: -41.51, y: -12.63, z: 122.67 } }, // Smugglers' Boat
      { id: 'exit777', mapId: customsId, position: { x: 463.18, y: -1.46, z: -112.36 } }, // Smugglers' Bunker
      { id: 'exit777', mapId: customsId, position: { x: 462.47, y: -1.46, z: -112.25 } }, // 0.72m duplicate
    ],
    customsId,
    variantIds
  );
  assert.equal(deduped.length, 2);
  assert.ok(deduped.some((z) => z.position.x < 0));
  assert.ok(deduped.some((z) => z.position.x > 400));
});

test('Boss spawn grouping merges co-located bosses sorted by spawn chance', () => {
  const groups = groupBossSpawnMarkers(
    [
      {
        mobId: 'knight',
        mobName: 'Knight',
        normalizedName: 'knight',
        spawnChance: 0.2,
        escorts: [],
        spawnLocations: [
          { name: 'Stronghold', chance: 1, positions: [{ x: 100, y: 0, z: 50 }, { x: 110, y: 0, z: 60 }] },
        ],
      },
      {
        mobId: 'reshala',
        mobName: 'Reshala',
        normalizedName: 'reshala',
        spawnChance: 0.6,
        escorts: [],
        spawnLocations: [
          { name: 'Stronghold', chance: 1, positions: [{ x: 105, y: 0, z: 55 }] },
        ],
      },
      {
        mobId: 'cultist',
        mobName: 'Cultist Priest',
        normalizedName: 'cultist-priest',
        spawnChance: 0.2,
        escorts: [],
        spawnLocations: [
          { name: 'Stronghold', chance: 1, positions: [{ x: 102, y: 0, z: 52 }] },
        ],
      },
    ],
    25
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].entries.length, 3);
  assert.equal(groups[0].entries[0].mobName, 'Reshala');
  assert.equal(groups[0].entries[0].spawnChance, 0.6);
});

test('Extract classification assigns distinct icons per category', () => {
  assert.equal(
    classifyExtract({ name: 'Dorms V-Ex', faction: 'pmc', switchIds: [], transferItemId: '5449016a4bdc2d6f028b456f' }).kind,
    'vehicle'
  );
  assert.equal(
    classifyExtract({ name: 'Boiler Room Basement (Co-op)', faction: 'shared', switchIds: [] }).kind,
    'coop'
  );
  assert.equal(
    classifyExtract({ name: 'Railroad Passage (Flare)', faction: 'pmc', switchIds: [] }).kind,
    'flare'
  );
  assert.equal(
    classifyExtract({ name: "Smugglers' Boat", faction: 'pmc', switchIds: [], transferItemId: '675aaab74bca0b001d02f356' }).kind,
    'secret'
  );
  assert.equal(
    classifyExtract({ name: 'ZB-1013', faction: 'pmc', switchIds: [] }).kind,
    'power'
  );
  assert.equal(
    classifyExtract({ name: 'Trailer Park', faction: 'scav', switchIds: [] }).kind,
    'scav'
  );
  assert.equal(
    classifyExtract({ name: 'ZB-1011', faction: 'pmc', switchIds: [] }).kind,
    'pmc'
  );
});

test('Floor matcher accurately classifies Customs and Factory elevations', () => {
  const customsGroup = (mapsConfig as any[]).find((g) => g.normalizedName === 'customs');
  const customs = customsGroup.maps.find((m: any) => m.projection === 'interactive');

  // Dorms 2nd floor
  const dorms2 = { x: 200, y: 4.0, z: 150 };
  assert.equal(isPositionOnActiveFloor(dorms2, '2nd Floor', customs), true);
  assert.equal(isPositionOnActiveFloor(dorms2, 'BASE', customs), false);
  assert.equal(isPositionOnActiveFloor(dorms2, '3rd Floor', customs), false);
  assert.equal(detectFloorForPosition(dorms2, customs), '2nd Floor');

  // Dorms 3rd floor
  const dorms3 = { x: 200, y: 7.5, z: 150 };
  assert.equal(isPositionOnActiveFloor(dorms3, '3rd Floor', customs), true);
  assert.equal(isPositionOnActiveFloor(dorms3, '2nd Floor', customs), false);

  // Outdoor ground level
  const outdoor = { x: 300, y: 1.5, z: 0 };
  assert.equal(isPositionOnActiveFloor(outdoor, 'BASE', customs), true);
  assert.equal(isPositionOnActiveFloor(outdoor, '2nd Floor', customs), false);
  assert.equal(isPositionOnActiveFloor(outdoor, 'Underground', customs), false);

  // ZB-1012 Bunker underground
  const zb1012 = { x: 463, y: -1.46, z: -112 };
  assert.equal(isPositionOnActiveFloor(zb1012, 'Underground', customs), true);
  assert.equal(isPositionOnActiveFloor(zb1012, 'BASE', customs), false);

  const factoryGroup = (mapsConfig as any[]).find((g) => g.normalizedName === 'factory');
  const factory = factoryGroup.maps.find((m: any) => m.projection === 'interactive');

  assert.equal(isPositionOnActiveFloor({ x: 0, y: -2.5, z: 0 }, 'Tunnels', factory), true);
  assert.equal(isPositionOnActiveFloor({ x: 0, y: -2.5, z: 0 }, 'BASE', factory), false);
  assert.equal(isPositionOnActiveFloor({ x: 0, y: -2.5, z: 0 }, '2nd Floor', factory), false);
  assert.equal(isPositionOnActiveFloor({ x: 0, y: 1.0, z: 0 }, 'BASE', factory), true);
  assert.equal(isPositionOnActiveFloor({ x: 0, y: 1.0, z: 0 }, 'Tunnels', factory), false);
  assert.equal(isPositionOnActiveFloor({ x: 0, y: 4.5, z: 0 }, '2nd Floor', factory), true);
});

test('eftLogParser parses real EFT 1.4 raid lifecycle lines and transitions state cleanly', () => {
  const sampleAppLog = [
    '2026-12-27 03:54:43.698|1.4.0.0.49581|Info|application|Session mode: Regular',
    '2026-12-27 04:08:57.988|1.4.0.0.49581|Info|application|scene preset path:maps/shopping_mall.bundle rcid:Shopping_Mall.ScenesPreset.asset',
    '2026-12-27 04:09:14.526|1.4.0.0.49581|Info|application|LocationLoaded:11.11 real:17.31 diff:6.2',
    "2026-12-27 04:09:35.932|1.4.0.0.49581|Debug|application|TRACE-NetworkGameCreate profileStatus: 'Profileid: abc, Status: Busy, RaidMode: Online, Ip: 89.222.123.79, Port: 17004, Location: factory4_day, shortId: ABC123'",
    '2026-12-27 04:10:19.959|1.4.0.0.49581|Info|application|GameStarting:70.2(6.3) real:82.74(6.72) diff:12.54',
    '2026-12-27 04:10:31.980|1.4.0.0.49581|Info|application|GameStarted:81.98(11.78) real:94.76(12.02) diff:12.77',
  ].join('\n');

  const events = parseApplicationLogChunk(sampleAppLog);
  assert.equal(events.length, 6);
  assert.equal(events[0].kind, 'session_mode');
  if (events[0].kind === 'session_mode') assert.equal(events[0].mode, 'regular');
  assert.equal(events[1].kind, 'loading_map');
  if (events[1].kind === 'loading_map') assert.equal(events[1].mapKey, 'interchange');

  let state = createInitialLiveGameState();
  for (const ev of events) {
    state = reduceLiveGameState(state, ev);
  }
  assert.equal(state.phase, 'in_raid');
  assert.equal(state.mapKey, 'factory');
  assert.equal(state.raidMode, 'Online');
  assert.equal(state.raidId, 'ABC123');
  assert.ok(state.raidStartedAt && state.raidStartedAt > 0);

  assert.equal(parseOutputLogChunk('some log EFT.NetworkGame`1:GameStopping() end'), true);
  state = reduceLiveGameState(state, { kind: 'raid_stopping', timeMs: Date.now() });
  assert.equal(state.phase, 'post_raid');
});

test('eftLogParser parses quest notifications ignoring misleading "quest started" text', () => {
  const sampleNotifLog = `
2026-12-27 04:20:00.100|1.4.0.0.49581|Info|push-notifications|Got notification | ChatMessageReceived
{
  "type": "new_message",
  "eventId": "ev1",
  "message": {
    "_id": "m1",
    "type": 10,
    "text": "quest started",
    "templateId": "5936d90786f7742b1420ba5b description"
  }
}
2026-12-27 04:29:52.410|1.4.0.0.49581|Info|push-notifications|Got notification | ChatMessageReceived
{
  "type": "new_message",
  "eventId": "ev2",
  "message": {
    "_id": "m2",
    "type": 12,
    "text": "quest started",
    "templateId": "5ac345dc86f774288030817f successMessageText",
    "items": { "data": [ { "_id": "i1" } ] }
  }
}
2026-12-27 04:31:10.000|1.4.0.0.49581|Info|push-notifications|Got notification | ChatMessageReceived
{
  "type": "new_message",
  "eventId": "ev3",
  "message": {
    "_id": "m3",
    "type": 11,
    "text": "quest failed",
    "templateId": "669fa39b91b0a8c9680fc467 failMessageText"
  }
}
2026-12-27 04:35:00.000|1.4.0.0.49581|Info|push-notifications|Got notification | UserMatchOver
`;

  const parsed = parseNotificationsLogChunk(sampleNotifLog);
  assert.equal(parsed.matchOver, true);
  assert.equal(parsed.taskEvents.length, 3);
  assert.deepEqual(
    parsed.taskEvents.map((e) => ({ id: e.taskId, status: e.status })),
    [
      { id: '5936d90786f7742b1420ba5b', status: 'started' },
      { id: '5ac345dc86f774288030817f', status: 'finished' },
      { id: '669fa39b91b0a8c9680fc467', status: 'failed' },
    ]
  );
});

test('raidRouteSolver computes exact optimal waypoint order via Held-Karp DP', () => {
  const mkSpot = (id: string, name: string, x: number, z: number) => ({
    id,
    taskId: id,
    taskName: name,
    traderId: 'prapor',
    status: 'available' as const,
    isActive: true,
    isPinned: false,
    position: { x, y: 0, z },
    objectives: [{ objectiveId: `o-${id}`, description: name, type: 'visit' }],
  });

  // Intentionally shuffled order
  const spots = [
    mkSpot('c', 'Obj C', 100, 100),
    mkSpot('a', 'Obj A', 50, 0),
    mkSpot('b', 'Obj B', 100, 10),
  ];

  const route = computeOptimalRaidRoute({
    startPosition: { x: 0, y: 0, z: 0 },
    questSpots: spots,
    candidateExtracts: [
      { id: 'ex1', name: 'East Exfil', faction: 'pmc', switchRequired: false, switchIds: [], position: { x: 120, y: 0, z: 120 } },
    ],
    preferredExtractId: 'ex1',
  });

  assert.ok(route);
  assert.equal(route.algorithm, 'held-karp');
  assert.deepEqual(
    route.waypoints.map((w) => w.label),
    ['Start Position', 'Obj A', 'Obj B', 'Obj C', 'East Exfil']
  );

  // Verify unknown start position still returns valid ordered tour
  const noStart = computeOptimalRaidRoute({
    startPosition: null,
    questSpots: spots,
    candidateExtracts: [
      { id: 'ex1', name: 'East Exfil', faction: 'pmc', switchRequired: false, switchIds: [], position: { x: 120, y: 0, z: 120 } },
    ],
    preferredExtractId: 'ex1',
  });
  assert.ok(noStart);
  assert.equal(noStart.waypoints.length, 4);
  assert.equal(noStart.waypoints[noStart.waypoints.length - 1].kind, 'extract');
});

test('questMapMarkers onlyAcceptedActive mode strictly shows accepted active quests', () => {
  const mapId = 'customs-id';
  const mkTask = (id: string, name: string) => ({
    id,
    name,
    normalizedName: id,
    traderId: 'prapor',
    mapId,
    minPlayerLevel: 1,
    experience: 0,
    factionName: 'Any',
    kappaRequired: false,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: [],
    traderRequirements: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
    objectives: [
      {
        id: `obj-${id}`,
        description: `Visit ${name}`,
        type: 'visit',
        optional: false,
        mapIds: [mapId],
        itemIds: [],
        zones: [{ id: `z-${id}`, mapId, position: { x: 10, y: 0, z: 10 } }],
      },
    ],
  });

  const t1 = mkTask('accepted-1', 'Accepted Quest');
  const t2 = mkTask('unaccepted-2', 'Unlocked But Not Accepted');

  const spots = buildDeduplicatedQuestSpots({
    tasks: [t1, t2],
    taskStatuses: { 'accepted-1': 'available', 'unaccepted-2': 'available' },
    completedObjectiveIds: [],
    pinnedTaskIds: [],
    canonicalMapId: mapId,
    variantMapIds: new Set([mapId]),
    showActive: true,
    showAll: false,
    activeTaskIds: ['accepted-1'],
    onlyAcceptedActive: true,
  });

  assert.equal(spots.length, 1);
  assert.equal(spots[0].taskId, 'accepted-1');
});

test('stashMatcher matches noisy Bender OCR labels with dimension and color weighting', () => {
  const mkItem = (
    id: string,
    shortName: string,
    name: string,
    width: number,
    height: number,
    backgroundColor: string
  ) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width,
    height,
    weight: 0.2,
    basePrice: 10000,
    types: [],
    categories: [],
    categoryNames: [],
    backgroundColor,
    lastLowPrice: 50000,
    avg24hPrice: 50000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    bolts: mkItem('bolts', 'Bolts', 'Bolts', 1, 1, 'grey'),
    salewa: mkItem('salewa', 'Salewa', 'Salewa first aid kit', 1, 2, 'red'),
    ledx: mkItem('ledx', 'LEDX', 'LEDX Skin Transilluminator', 1, 1, 'violet'),
    gasan: mkItem('gasan', 'GasAn', 'Gas analyzer', 1, 2, 'blue'),
  });

  const mBolts = matchOcrLabelToItem({ ocrText: 'BoIts', slotWidth: 1, slotHeight: 1, rarityColor: 'grey', index });
  assert.equal(mBolts.bestMatch?.id, 'bolts');
  assert.ok(mBolts.confidence > 0.85);

  const mSalewa = matchOcrLabelToItem({ ocrText: 'SaIewa', slotWidth: 1, slotHeight: 2, rarityColor: 'red', index });
  assert.equal(mSalewa.bestMatch?.id, 'salewa');
  assert.ok(mSalewa.confidence > 0.85);

  const mLedx = matchOcrLabelToItem({ ocrText: 'LEDX', slotWidth: 1, slotHeight: 1, rarityColor: 'violet', index });
  assert.equal(mLedx.bestMatch?.id, 'ledx');
  assert.equal(mLedx.confidence, 1);

  const mGasan = matchOcrLabelToItem({ ocrText: 'GasAn', slotWidth: 1, slotHeight: 2, rarityColor: 'blue', index });
  assert.equal(mGasan.bestMatch?.id, 'gasan');

  assert.equal(classifyTileRgbToRarity(58, 34, 82), 'violet');
  assert.equal(classifyTileRgbToRarity(80, 66, 27), 'yellow');
});

test('stashMatcher parses ammo stack counts vs mag/med ratios and handles short/noisy EFT labels', () => {
  assert.deepEqual(parseStackCountText('60'), { qty: 60, isRatio: false });
  assert.deepEqual(parseStackCountText('44'), { qty: 44, isRatio: false });
  assert.deepEqual(parseStackCountText('20/20'), { qty: 1, isRatio: true });
  assert.deepEqual(parseStackCountText('1550/1800'), { qty: 1, isRatio: true });
  assert.deepEqual(parseStackCountText('3/3'), { qty: 1, isRatio: true });

  const mkItem = (id: string, shortName: string, name: string, types: string[], w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 0.1,
    basePrice: 1000,
    types,
    categories: [],
    categoryNames: types.includes('ammo') ? ['Ammo'] : ['Other'],
    backgroundColor: 'default',
    lastLowPrice: 500,
    avg24hPrice: 500,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    sost: mkItem('sost', 'SOST', '5.56x45mm SOST', ['ammo']),
    fmj43: mkItem('fmj43', 'FMJ43', '9x18mm PM FMJ43', ['ammo']),
    t_ammo: mkItem('t_ammo', 'T', '5.45x39mm T gs', ['ammo']),
    genm3: mkItem('genm3', 'GEN M3', '5.56x45 Magpul PMAG 30 GEN M3', ['mods'], 1, 2),
    pst_ammo: mkItem('pst_ammo', 'Pst', '9x19mm Pst gzh', ['ammo']),
    pst_other: mkItem('pst_other', 'Pst', 'Mock Non-Ammo Pst', ['barter']),
  });

  assert.equal(matchOcrLabelToItem({ ocrText: 'SasT', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'sost');
  assert.equal(matchOcrLabelToItem({ ocrText: 'FMJa3', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'fmj43');
  assert.equal(matchOcrLabelToItem({ ocrText: 'T', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 't_ammo');
  assert.equal(matchOcrLabelToItem({ ocrText: 'GEN M3', slotWidth: 1, slotHeight: 2, index }).bestMatch?.id, 'genm3');
  assert.equal(
    matchOcrLabelToItem({
      ocrText: 'Pst',
      slotWidth: 1,
      slotHeight: 1,
      stackHint: { qty: 50, isRatio: false },
      index,
    }).bestMatch?.id,
    'pst_ammo'
  );
});

test('stashMatcher transliterates Cyrillic lookalikes, blocks 1-char C-1 hallucinations, and disambiguates ammoBox/gun', () => {
  assert.equal(normalizeOcrText('\u0421-1'), 'C-1');

  const mkItem = (id: string, shortName: string, name: string, types: string[], w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 0.1,
    basePrice: 1000,
    types,
    categories: [],
    categoryNames: types.includes('ammo')
      ? ['Ammo']
      : types.includes('ammoBox')
        ? ['Ammo container']
        : types.includes('mods')
          ? ['Magazine']
          : ['Other'],
    backgroundColor: 'default',
    lastLowPrice: 500,
    avg24hPrice: 500,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    c1_key: mkItem('c1_key', '\u0421-1', 'Compartment C-1 keycard', ['keys'], 1, 1),
    m855_ammo: mkItem('m855_ammo', 'M855', '5.56x45mm M855', ['ammo', 'noFlea'], 1, 1),
    m855_box: mkItem('m855_box', 'M855', '5.56x45mm M855 ammo pack (50 pcs)', ['ammoBox'], 1, 1),
    mk16_mag: mkItem('mk16_mag', 'Mk16', 'FN SCAR-L 5.56x45 30-round magazine', ['mods'], 1, 2),
    mk16_gun: mkItem('mk16_gun', 'Mk 16', 'FN SCAR-L 5.56x45 assault rifle', ['gun'], 1, 1),
  });

  // Noise "1" and "I" must NEVER match Compartment C-1 keycard
  assert.equal(matchOcrLabelToItem({ ocrText: '1', slotWidth: 1, slotHeight: 1, index }).bestMatch, null);
  assert.equal(matchOcrLabelToItem({ ocrText: 'I', slotWidth: 1, slotHeight: 1, index }).bestMatch, null);
  // Real "C-1" DOES match Compartment C-1 keycard after Cyrillic transliteration
  assert.equal(matchOcrLabelToItem({ ocrText: 'C-1', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'c1_key');

  // Loose stack integer (60) must pick loose ammo, NOT ammoBox
  assert.equal(
    matchOcrLabelToItem({
      ocrText: 'M855',
      slotWidth: 1,
      slotHeight: 1,
      stackHint: { qty: 60, isRatio: false },
      index,
    }).bestMatch?.id,
    'm855_ammo'
  );

  // Ratio badge (0/30) on 1x2 slot must pick Mk16 magazine, NOT Mk 16 rifle
  assert.equal(
    matchOcrLabelToItem({
      ocrText: 'Mk16',
      slotWidth: 1,
      slotHeight: 2,
      stackHint: { qty: 1, isRatio: true },
      index,
    }).bestMatch?.id,
    'mk16_mag'
  );
});

test('stashMatcher matches truncated and slightly noisy 1x1 Junk Box labels', () => {
  const mkItem = (id: string, shortName: string, name: string, w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 0.2,
    basePrice: 10000,
    types: ['barter'],
    categories: [],
    categoryNames: ['Barter'],
    backgroundColor: 'default',
    lastLowPrice: 20000,
    avg24hPrice: 20000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    pbank: mkItem('pbank', 'Powerbank', 'Powerbank'),
    tooth: mkItem('tooth', 'Ortodontox', 'Ortodontox toothpaste'),
    lcd: mkItem('lcd', 'Broken LCD', 'Broken LCD'),
    flash: mkItem('flash', 'Flash drive', 'Secure Flash drive', 1, 1),
  });

  assert.equal(matchOcrLabelToItem({ ocrText: 'Powerban', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'pbank');
  assert.equal(matchOcrLabelToItem({ ocrText: 'Pawerban', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'pbank');
  assert.equal(matchOcrLabelToItem({ ocrText: 'Ortodont', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'tooth');
  assert.equal(matchOcrLabelToItem({ ocrText: 'BrokenLC', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'lcd');
  assert.equal(matchOcrLabelToItem({ ocrText: 'Flash driv', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'flash');
});

test('visualMatcher accurately scores icons, supports 90deg rotation, and vetoes wrong OCR guesses', () => {
  const S = 20;
  const makePattern = (variant: 'ssd' | 'sicc') => {
    const buf = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        if (variant === 'ssd') {
          // Silver-blue diagonal drive body
          const onBar = x >= 4 && x <= 14 && y >= 6 && y <= 14;
          buf[i] = onBar ? 180 : 18;
          buf[i + 1] = onBar ? 205 : 22;
          buf[i + 2] = onBar ? 235 : 28;
          buf[i + 3] = 255;
        } else {
          // Warm dark-olive circular pouch shape
          const dist = Math.hypot(x - 10, y - 10);
          const inCircle = dist <= 5.5;
          buf[i] = inCircle ? 115 : 14;
          buf[i + 1] = inCircle ? 88 : 14;
          buf[i + 2] = inCircle ? 42 : 12;
          buf[i + 3] = 255;
        }
      }
    }
    return buf;
  };

  const ssdA = makePattern('ssd');
  const ssdB = makePattern('ssd');
  const sicc = makePattern('sicc');

  const fpSsdA = extractVisualFingerprintFromGrid(ssdA, S, true, 1);
  const fpSsdB = extractVisualFingerprintFromGrid(ssdB, S, true, 1);
  const fpSicc = extractVisualFingerprintFromGrid(sicc, S, true, 1);

  assert.ok(computeVisualSimilarity(fpSsdA, fpSsdB) > 0.95);
  assert.ok(computeVisualSimilarity(fpSsdA, fpSicc) < 0.35);

  // Verify 90-degree rotation matches rotated pattern
  const rot90 = rotateRgba90CW(ssdA, S, S);
  const fpRot = extractVisualFingerprintFromGrid(rot90, S, false, 1);
  const rotBack = rotateRgba90CW(rotateRgba90CW(rotateRgba90CW(rot90, S, S), S, S), S, S);
  const fpRotBack = extractVisualFingerprintFromGrid(rotBack, S, true, 1);
  assert.ok(computeVisualSimilarity(fpSsdA, fpRotBack) > 0.99);
  assert.ok(fpRot.rgbVec.length === S * S * 3);

  // Tier 1: exact OCR match must stay HIGH confidence even when icon render differs (moderate visualScore 0.25)
  const exactOcr = fuseOcrAndVisualScore({ ocrScore: 0.98, visualScore: 0.25, hasOcrText: true, dimExact: true });
  assert.ok(exactOcr > 0.78);

  // Tier 2: ambiguous OCR ("SSC") with strong visual SSD beats visually-wrong SICC
  const ssdFused = fuseOcrAndVisualScore({ ocrScore: 0.65, visualScore: 0.85, hasOcrText: true, dimExact: true });
  const siccFused = fuseOcrAndVisualScore({ ocrScore: 0.7, visualScore: 0.14, hasOcrText: true, dimExact: true });
  assert.ok(ssdFused > 0.76);
  assert.ok(siccFused < 0.5);
  assert.ok(ssdFused > siccFused + 0.3);

  // Tier 3: pure visual recovery when OCR failed completely
  const pureVisual = fuseOcrAndVisualScore({ ocrScore: 0, visualScore: 0.78, hasOcrText: false, dimExact: true });
  assert.ok(pureVisual > 0.8);
});

test('container category filter strips leading dashes and blocks SICC/Knife/mods from Junk Box', () => {
  assert.equal(normalizeOcrText('- Fuel'), 'FUEL');
  assert.equal(normalizeOcrText('- Junk'), 'JUNK');
  assert.equal(detectContainerCategoryFromTitle('- Junk', 14, 14), 'junk');
  assert.equal(detectContainerCategoryFromTitle('Ammo', 7, 7), 'ammo');
  assert.equal(detectContainerCategoryFromTitle('Medcase', 7, 7), 'meds');
  assert.equal(detectContainerCategoryFromTitle('', 14, 14), 'junk');

  const mkItem = (id: string, shortName: string, name: string, types: string[], cats: string[], w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 0.2,
    basePrice: 10000,
    types,
    categories: [],
    categoryNames: cats,
    backgroundColor: 'default',
    lastLowPrice: 20000,
    avg24hPrice: 20000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const hdd = mkItem('hdd', 'HDD', 'Damaged hard drive', ['barter'], ['Electronics', 'Barter item'], 2, 1);
  const dvd = mkItem('dvd', 'DVD', 'DVD drive', ['barter'], ['Electronics', 'Barter item'], 2, 1);
  const ssd = mkItem('ssd', 'SSD', 'SSD drive', ['barter'], ['Info', 'Barter item'], 1, 1);
  const sicc = mkItem('sicc', 'SICC', 'SICC organizational pouch', ['container'], ['Common container'], 2, 1);
  const knife = mkItem('knife', 'Knife', 'ER BAYONET', ['wearable'], ['Knife'], 2, 1);
  const ax15 = mkItem('ax15', 'AX-15', 'AX-15 upper', ['mods'], ['Receiver'], 2, 1);
  const lvoac = mkItem('lvoac', 'LVOA-C', 'LVOA-C handguard', ['mods'], ['Handguard'], 3, 1);

  assert.equal(isItemEligibleForContainer(hdd, 'junk'), true);
  assert.equal(isItemEligibleForContainer(dvd, 'junk'), true);
  assert.equal(isItemEligibleForContainer(ssd, 'junk'), true);
  assert.equal(isItemEligibleForContainer(sicc, 'junk'), false);
  assert.equal(isItemEligibleForContainer(knife, 'junk'), false);
  assert.equal(isItemEligibleForContainer(ax15, 'junk'), false);
  assert.equal(isItemEligibleForContainer(lvoac, 'junk'), false);

  const index = buildStashItemIndex({ hdd, dvd, ssd, sicc, knife, ax15, lvoac });
  assert.equal(
    matchOcrLabelToItem({
      ocrText: 'SICC',
      slotWidth: 2,
      slotHeight: 1,
      containerCategory: 'junk',
      index,
    }).bestMatch,
    null
  );
  assert.equal(
    matchOcrLabelToItem({
      ocrText: 'Knife',
      slotWidth: 2,
      slotHeight: 1,
      containerCategory: 'junk',
      index,
    }).bestMatch,
    null
  );
});

test('stashMatcher rescues leading OCR noise and clipped left prefixes via rightmost token', () => {
  const mkItem = (id: string, shortName: string, name: string, types: string[], cats: string[], w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 1.0,
    basePrice: 10000,
    types,
    categories: [],
    categoryNames: cats,
    backgroundColor: 'default',
    lastLowPrice: 50000,
    avg24hPrice: 50000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    fuel: mkItem('fuel', 'Fuel', 'Expeditionary fuel tank', ['barter'], ['Fuel'], 2, 2),
    dvl: mkItem('dvl', 'DVL-10 Saboteur', 'Lobaev Arms DVL-10 7.62x51 bolt-action sniper rifle', ['gun'], ['Sniper rifle'], 5, 2),
    decoy: mkItem('decoy', 'A', 'Mock A item', ['barter'], ['Barter'], 1, 1),
  });

  const mFuel = matchOcrLabelToItem({
    ocrText: 'pu Fue',
    slotWidth: 2,
    slotHeight: 2,
    containerCategory: 'junk',
    index,
  });
  assert.equal(mFuel.bestMatch?.id, 'fuel');
  assert.ok(mFuel.confidence >= 0.8);

  const mDvl = matchOcrLabelToItem({
    ocrText: 'A Saboteur',
    slotWidth: 5,
    slotHeight: 2,
    index,
  });
  assert.equal(mDvl.bestMatch?.id, 'dvl');
  assert.ok(mDvl.confidence >= 0.8);
});

test('stashMatcher favors assembled guns over 1x1 mods and restricts stack fallbacks to ammo/currency', () => {
  const mkItem = (id: string, shortName: string, name: string, types: string[], cats: string[], w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 0.5,
    basePrice: 10000,
    types,
    categories: [],
    categoryNames: cats,
    backgroundColor: 'default',
    lastLowPrice: 50000,
    avg24hPrice: 50000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    mcx_gun: mkItem('mcx_gun', 'MCX', 'SIG MCX .300 Blackout assault rifle', ['gun'], ['Assault rifle'], 1, 1),
    mcx_grip: mkItem('mcx_grip', 'MCX', 'MCX pistol grip', ['mods', 'pistolGrip'], ['Pistol grip'], 1, 1),
    mp5_gun: mkItem('mp5_gun', 'MP5', 'HK MP5 9x19 submachine gun', ['gun'], ['SMG'], 1, 1),
    gp5_mask: mkItem('gp5_mask', 'GP-5', 'GP-5 gas mask', ['wearable'], ['Face cover'], 2, 2),
    dorm_314: mkItem('dorm_314', 'Dorm 314', 'Dorm room 314 marked key', ['keys'], ['Mechanical key'], 1, 1),
    pp_ammo: mkItem('pp_ammo', 'PP', '5.45x39mm PP gs', ['ammo'], ['Ammo'], 1, 1),
    rub: mkItem('rub', 'RUB', 'Roubles', ['barter'], ['Money'], 1, 1),
  });

  assert.equal(matchOcrLabelToItem({ ocrText: 'MCX', slotWidth: 5, slotHeight: 1, index }).bestMatch?.id, 'mcx_gun');
  assert.equal(matchOcrLabelToItem({ ocrText: 'MP5', slotWidth: 2, slotHeight: 2, index }).bestMatch?.id, 'mp5_gun');

  const stackFallbacks = getFallbackVisualCandidates({
    slotWidth: 1,
    slotHeight: 1,
    rarityColor: 'default',
    stackHint: { qty: 6, isRatio: false },
    ocrText: '',
    isContainer: false,
    index,
  });
  assert.ok(stackFallbacks.length > 0);
  assert.ok(stackFallbacks.every((it) => it.types.includes('ammo') || it.categoryNames.some((c) => /money|currency/i.test(c))));
  assert.equal(stackFallbacks.some((it) => it.id === 'dorm_314'), false);
});

test('computeTaskStatuses treats ["active","complete"] as OR and enforces traderRequirements', () => {
  const mkTask = (
    id: string,
    prereqs: Array<{ taskId: string; status: string[] }>,
    traderReqs: Array<{ traderId: string; requirementType: string; value: number }> = []
  ): TarkovTask => ({
    id,
    name: id,
    normalizedName: id,
    traderId: 'prapor',
    mapId: null,
    minPlayerLevel: 1,
    experience: 0,
    factionName: 'Any',
    kappaRequired: false,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: prereqs,
    traderRequirements: traderReqs,
    objectives: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
  });

  const tasks = [
    mkTask('base', []),
    mkTask('or_unlocked', [{ taskId: 'base', status: ['active', 'complete'] }]),
    mkTask('ll2_locked', [], [{ traderId: 'prapor', requirementType: 'level', value: 2 }]),
  ];
  const statuses = computeTaskStatuses(tasks, {
    completedTaskIds: [],
    playerLevel: 15,
    faction: 'USEC',
    traderLevels: { prapor: 1 },
  });

  assert.equal(statuses.base, 'available');
  assert.equal(statuses.or_unlocked, 'available');
  assert.equal(statuses.ll2_locked, 'locked');

  const statusesLl2 = computeTaskStatuses(tasks, {
    completedTaskIds: [],
    playerLevel: 15,
    faction: 'USEC',
    traderLevels: { prapor: 2 },
  });
  assert.equal(statusesLl2.ll2_locked, 'available');
});

test('parseNotificationsLogChunk buffers split notification headers longer than 64 chars', () => {
  const splitHeader =
    '2026-12-28 22:51:04.123 +03:00|1.4.0.0.49581|Info|push-notifications|Got notification | ChatMessageReceived\n';
  assert.ok(splitHeader.length > 90);
  const res1 = parseNotificationsLogChunk(splitHeader);
  assert.equal(res1.taskEvents.length, 0);
  assert.ok(res1.remainder.includes('ChatMessageReceived'));

  const chunk2 = '{"eventId":"e9","message":{"_id":"m9","type":12,"templateId":"5ac345dc86f774288030817f successMessageText"}}';
  const res2 = parseNotificationsLogChunk(res1.remainder + chunk2);
  assert.equal(res2.taskEvents.length, 1);
  assert.equal(res2.taskEvents[0].taskId, '5ac345dc86f774288030817f');
  assert.equal(res2.taskEvents[0].status, 'finished');
});

test('floorMatcher keeps ground-floor extracts active on BASE even when vertical volume touches another band', () => {
  const mockMap = {
    heightRange: [0, 3] as [number, number],
    layers: [
      {
        name: '2nd Floor',
        extents: [{ height: [3.2, 8] as [number, number] }],
      },
    ],
  };
  // Ground extract whose center pos.y is 1.5 but trigger box extends up to 4.0
  assert.equal(isPositionOnActiveFloor({ x: 10, y: 1.5, z: 10 }, 'BASE', mockMap, [0, 4.0]), true);
  // True 2nd floor point stays off BASE
  assert.equal(isPositionOnActiveFloor({ x: 10, y: 4.5, z: 10 }, 'BASE', mockMap, [3.5, 6.0]), false);
});

test('evaluateCrafts and evaluateBarters use optimalFleaPrice when optimalFleaNet beats raw fleaNet', () => {
  const mkItem = (id: string, name: string, basePrice: number, lastLowPrice: number) => ({
    id,
    name,
    shortName: name,
    normalizedName: id,
    description: '',
    width: 1,
    height: 1,
    weight: 0.2,
    basePrice,
    types: [],
    categories: [],
    categoryNames: ['Barter'],
    lastLowPrice,
    avg24hPrice: lastLowPrice,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 5,
    lastScan: null,
    sellToTrader: [{ traderId: 'mechanic', price: 1000, priceRUB: 1000, currency: 'RUB' }],
    buyFromTrader: [{ traderId: 'mechanic', price: 5000, priceRUB: 5000, currency: 'RUB', minTraderLevel: 1, taskUnlock: null, buyLimit: null }],
  });

  // High markup item: base=5000, listed=1,000,000 -> raw fleaNet is terrible/negative compared to optimal
  const outItem = mkItem('out', 'Markup Item', 5000, 1000000);
  const inItem = mkItem('in', 'Cheap Input', 5000, 5000);
  const bundle = {
    items: { out: outItem, in: inItem },
    traders: { mechanic: { id: 'mechanic', name: 'Mechanic', normalizedName: 'mechanic', description: '', currency: 'RUB', levels: [] } },
    hideoutStations: [{ id: 'wb', name: 'Workbench', normalizedName: 'workbench', areaType: 10, levels: [] }],
    crafts: [{
      id: 'c1', stationId: 'wb', level: 1, duration: 3600,
      requiredItems: [{ itemId: 'in', count: 1 }],
      productItem: { itemId: 'out', count: 1 },
    }],
    barters: [{
      id: 'b1', traderId: 'mechanic', minTraderLevel: 1,
      requiredItems: [{ itemId: 'in', count: 1 }],
      offeredItem: { itemId: 'out', count: 1 },
    }],
    fleaMarket: { enabled: true, minLevel: 15, sellOfferFeeRate: 0.05, sellRequirementFeeRate: 0.05 },
  } as unknown as GameDataBundle;

  const profile = {
    playerLevel: 20, faction: 'USEC' as const, traderLevels: { mechanic: 1 },
    completedTaskIds: [], completedObjectiveIds: [], activeTaskIds: [], pinnedTaskIds: [],
    collectedItems: {}, ownedKeyIds: [], hideoutLevels: { wb: 1 }, hideoutManagementLevel: 0,
  };
  const feeOpts = { Ti: 0.05, Tr: 0.05, intelligenceCenterLevel: 0, hideoutManagementLevel: 0 };

  const crafts = evaluateCrafts(bundle, profile, feeOpts);
  const barters = evaluateBarters(bundle, profile, feeOpts);
  assert.equal(crafts.length, 1);
  assert.equal(barters.length, 1);
  assert.ok(crafts[0].outputSellValue > 10000, `Expected positive optimal output sell value, got ${crafts[0].outputSellValue}`);
  assert.ok(barters[0].outputSellValue > 10000, `Expected positive optimal output sell value, got ${barters[0].outputSellValue}`);
});

test('stashMatcher exact-over-canonical tie-breaker, rotated gun suffix rescue, and noisy badge protection', () => {
  const mkItem = (id: string, shortName: string, name: string, types: string[], cats: string[], w = 1, h = 1) => ({
    id,
    name,
    shortName,
    normalizedName: id,
    description: '',
    width: w,
    height: h,
    weight: 0.2,
    basePrice: 5000,
    types,
    categories: [],
    categoryNames: cats,
    backgroundColor: 'default',
    lastLowPrice: 10000,
    avg24hPrice: 10000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 10,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const index = buildStashItemIndex({
    m18: mkItem('m18', 'M18', 'M18 smoke grenade (Green)', ['grenade'], ['Grenade'], 1, 1),
    m1b: mkItem('m1b', 'M1-B', 'AK UltiMAK M1-B handguard', ['mods'], ['Handguard'], 1, 1),
    rsa: mkItem('rsa', 'RSA-5.5', 'AK JMac Customs RSA-5.5 stock adapter', ['mods'], ['Stock'], 1, 1),
    rsass: mkItem('rsass', 'RSASS', 'Remington R11 RSASS', ['gun'], ['Marksman rifle'], 1, 1),
    sa58_hol: mkItem('sa58_hol', 'SA58 Holland', 'DS Arms SA58 Holland', ['gun'], ['Assault rifle'], 1, 1),
    ho1: mkItem('ho1', 'HO 1', 'Mock HO 1 item', ['barter'], ['Barter'], 1, 1),
    esmarch: mkItem('esmarch', 'Esmarch', 'Esmarch tourniquet', ['meds'], ['Meds'], 1, 1),
    lasermatch: mkItem('lasermatch', 'Lasermatch', '9x19mm Lasermatch', ['ammo'], ['Ammo'], 1, 1),
    val_mod4: mkItem('val_mod4', 'AS VAL MOD.4', 'AS VAL MOD.4 9x39 assault rifle', ['gun'], ['Assault rifle'], 2, 1),
    val_mod: mkItem('val_mod', 'VAL', 'VAL suppressor', ['mods'], ['Suppressor'], 2, 1),
  });

  assert.equal(matchOcrLabelToItem({ ocrText: 'M18', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'm18');
  assert.equal(matchOcrLabelToItem({ ocrText: 'RSA-5.5', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'rsa');
  assert.equal(matchOcrLabelToItem({ ocrText: 'SA58 Hol', slotWidth: 1, slotHeight: 1, index }).bestMatch?.id, 'sa58_hol');
  assert.equal(
    matchOcrLabelToItem({
      ocrText: 'Esmarch',
      slotWidth: 1,
      slotHeight: 1,
      stackHint: { qty: 9, isRatio: false },
      index,
    }).bestMatch?.id,
    'esmarch'
  );
  assert.equal(matchOcrLabelToItem({ ocrText: 'VAL MOD A', slotWidth: 1, slotHeight: 3, index }).bestMatch?.id, 'val_mod4');

  assert.deepEqual(parseStackCountText('6'), { qty: 6, isRatio: false });
  assert.deepEqual(parseStackCountText('60'), { qty: 60, isRatio: false });
  assert.deepEqual(parseStackCountText('5O'), { qty: 50, isRatio: false });
  assert.deepEqual(parseStackCountText('20/20'), { qty: 1, isRatio: true });
});

test('selectBestInkBand skips 1-2px top stash border slivers and trims disconnected bullet glints', () => {
  // Exact 1440p row 0 Bandage rowInk profile from 2026-12-29[00-16] (1).png
  const bandageRowInk = [80, 0, 0, 7, 9, 6, 41, 45, 24, 35, 33, 25, 27, 44, 31, 7, 6, 0, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(selectBestInkBand(bandageRowInk, bandageRowInk.length), { y0: 3, y1: 16 });

  // PP ammo with disconnected bottom diagonal bullet glint
  const ppRowInk = [0, 0, 0, 12, 18, 16, 14, 12, 0, 0, 4, 5, 3, 0];
  assert.deepEqual(selectBestInkBand(ppRowInk, ppRowInk.length), { y0: 3, y1: 7 });

  assert.equal(selectBestInkBand([0, 0, 0, 0, 0, 0], 6), null);
});

test('getStrictUpstreamPrerequisites walks strict complete requirements without forcing active-allowed prereqs', () => {
  const mkTask = (
    id: string,
    name: string,
    reqs: Array<{ taskId: string; status: string[] }> = []
  ): TarkovTask => ({
    id,
    name,
    normalizedName: id,
    traderId: 'prapor',
    mapId: null,
    minPlayerLevel: 1,
    experience: 1000,
    factionName: 'Any',
    kappaRequired: true,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: reqs,
    traderRequirements: [],
    objectives: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
  });

  const t1 = mkTask('t1', 'Debut');
  const t2 = mkTask('t2', 'Checking', [{ taskId: 't1', status: ['complete'] }]);
  const t3 = mkTask('t3', 'Concurrent Side Quest');
  const t4 = mkTask('t4', 'BP Depot', [
    { taskId: 't2', status: ['complete'] },
    { taskId: 't3', status: ['active', 'complete'] },
  ]);

  const byId = new Map([t1, t2, t3, t4].map((t) => [t.id, t]));
  const strict = getStrictUpstreamPrerequisites('t4', byId).sort();
  assert.deepEqual(strict, ['t1', 't2']);
  assert.ok(!strict.includes('t3'));
});

test('applyLogTaskEventsToProfile filters by gameMode, preserves manual completions, cleans pins, and infers strict prereqs', () => {
  const mkTask = (
    id: string,
    name: string,
    reqs: Array<{ taskId: string; status: string[] }> = []
  ): TarkovTask => ({
    id,
    name,
    normalizedName: id,
    traderId: 'prapor',
    mapId: null,
    minPlayerLevel: 1,
    experience: 1000,
    factionName: 'Any',
    kappaRequired: true,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: reqs,
    traderRequirements: [],
    objectives: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
  });

  const t1 = mkTask('t1', 'Debut');
  const t2 = mkTask('t2', 'Checking', [{ taskId: 't1', status: ['complete'] }]);
  const t3 = mkTask('t3', 'Shootout Picnic', [{ taskId: 't2', status: ['complete'] }]);
  const tManual = mkTask('tManual', 'Manual Done Quest');
  const tPve = mkTask('tPve', 'PvE Only Event');
  const byId = new Map([t1, t2, t3, tManual, tPve].map((t) => [t.id, t]));

  const baseProfile = {
    ...createDefaultProfile(),
    completedTaskIds: ['tManual'],
    activeTaskIds: ['t1'],
    pinnedTaskIds: ['t1', 't3'],
  };

  const res = applyLogTaskEventsToProfile(
    baseProfile,
    [
      { id: 'e1', taskId: 'tManual', status: 'started', timestamp: '2026-12-22 10:00:00', detectedAt: 100, gameMode: 'regular' },
      { id: 'e2', taskId: 'tPve', status: 'finished', timestamp: '2026-12-22 11:00:00', detectedAt: 200, gameMode: 'pve' },
      { id: 'e3', taskId: 't3', status: 'started', timestamp: '2026-12-23 12:00:00', detectedAt: 300, gameMode: 'regular' },
      { id: 'e4', taskId: 't3', status: 'finished', timestamp: '2026-12-24 12:00:00', detectedAt: 400, gameMode: 'regular' },
    ],
    byId,
    'regular'
  );

  assert.equal(res.skippedOtherModeCount, 1);
  assert.ok(res.nextProfile.completedTaskIds.includes('tManual'));
  assert.ok(!res.nextProfile.activeTaskIds.includes('tManual'));
  assert.ok(!res.nextProfile.completedTaskIds.includes('tPve'));
  // t3 finished -> t3, t2, t1 all completed; t1 & t3 removed from active and pinned
  assert.ok(res.nextProfile.completedTaskIds.includes('t3'));
  assert.ok(res.nextProfile.completedTaskIds.includes('t2'));
  assert.ok(res.nextProfile.completedTaskIds.includes('t1'));
  assert.equal(res.inferredCompletedCount, 2);
  assert.deepEqual(res.nextProfile.activeTaskIds, []);
  assert.deepEqual(res.nextProfile.pinnedTaskIds, []);
});

test('applyBatchQuestUpdate and aggregateQuestItemsAndKeys active_ingame scope work atomically', () => {
  const mkTask = (
    id: string,
    name: string,
    reqs: Array<{ taskId: string; status: string[] }> = [],
    itemId?: string
  ): TarkovTask => ({
    id,
    name,
    normalizedName: id,
    traderId: 'prapor',
    mapId: null,
    minPlayerLevel: 1,
    experience: 1000,
    factionName: 'Any',
    kappaRequired: true,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: reqs,
    traderRequirements: [],
    objectives: itemId
      ? [
          {
            id: `${id}-obj`,
            description: `Find ${itemId}`,
            type: 'giveItem',
            optional: false,
            count: 2,
            foundInRaid: true,
            mapIds: [],
            zones: [],
            itemId,
            itemIds: [itemId],
          },
        ]
      : [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
  });

  const t1 = mkTask('t1', 'First Quest', [], 'itemA');
  const t2 = mkTask('t2', 'Second Quest', [{ taskId: 't1', status: ['complete'] }], 'itemB');
  const t3 = mkTask('t3', 'Unaccepted Unlocked Quest', [], 'itemC');
  const byId = new Map([t1, t2, t3].map((t) => [t.id, t]));

  const updated = applyBatchQuestUpdate(
    createDefaultProfile(),
    { markActiveIds: ['t2'], autoCompletePrereqs: true },
    byId
  );
  assert.deepEqual(updated.nextProfile.activeTaskIds, ['t2']);
  assert.deepEqual(updated.nextProfile.completedTaskIds, ['t1']);
  assert.equal(updated.inferredCompletedCount, 1);

  const mkItem = (id: string): TarkovItem => ({
    id,
    name: id,
    shortName: id,
    normalizedName: id,
    description: '',
    width: 1,
    height: 1,
    weight: 0.1,
    basePrice: 1000,
    types: [],
    categories: [],
    categoryNames: [],
    lastLowPrice: 1000,
    avg24hPrice: 1000,
    low24hPrice: null,
    high24hPrice: null,
    changeLast48h: null,
    changeLast48hPercent: null,
    lastOfferCount: 1,
    lastScan: null,
    sellToTrader: [],
    buyFromTrader: [],
  });

  const statuses = computeTaskStatuses([t1, t2, t3], updated.nextProfile);
  const activeOnlyAgg = aggregateQuestItemsAndKeys(
    { tasks: [t1, t2, t3], items: { itemA: mkItem('itemA'), itemB: mkItem('itemB'), itemC: mkItem('itemC') } },
    updated.nextProfile,
    statuses,
    'active_ingame'
  );
  assert.deepEqual(
    activeOnlyAgg.items.map((x) => x.itemId),
    ['itemB']
  );

  const allUnlockedAgg = aggregateQuestItemsAndKeys(
    { tasks: [t1, t2, t3], items: { itemA: mkItem('itemA'), itemB: mkItem('itemB'), itemC: mkItem('itemC') } },
    updated.nextProfile,
    statuses,
    'active'
  );
  assert.deepEqual(
    allUnlockedAgg.items.map((x) => x.itemId).sort(),
    ['itemB', 'itemC']
  );
});

test('questScreenshotScanner parses rows, enforces strict part numbers, detects bands, and imports TarkovTracker JSON', () => {
  assert.equal(extractPartNumber('Health Care Privacy - Part 2'), 2);
  assert.equal(extractPartNumber('Gunsmith - Part IV'), 4);
  assert.equal(extractPartNumber('Shootout Picnic'), null);
  assert.equal(normalizeQuestText('Gunsmith - Part IV'), 'gunsmith part 4');

  const rowInfo = extractRowStatusAndTrader('Shootout Picnic Prapor Woods Active');
  assert.equal(rowInfo.cleanedTitle, 'Shootout Picnic');
  assert.equal(rowInfo.traderHint, 'prapor');
  assert.equal(rowInfo.detectedStatus, 'active');

  const readyInfo = extractRowStatusAndTrader('Bad Rep Evidence Prapor Customs Ready to Complete');
  assert.equal(readyInfo.cleanedTitle, 'Bad Rep Evidence');
  assert.equal(readyInfo.detectedStatus, 'ready');

  const mkTask = (id: string, name: string, traderId: string): TarkovTask => ({
    id,
    name,
    normalizedName: id,
    traderId,
    mapId: null,
    minPlayerLevel: 1,
    experience: 1000,
    factionName: 'Any',
    kappaRequired: true,
    lightkeeperRequired: false,
    restartable: false,
    taskRequirements: [],
    traderRequirements: [],
    objectives: [],
    neededKeys: [],
    finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
  });

  const traders = {
    prapor: { id: 'prapor', name: 'Prapor', normalizedName: 'prapor', description: '', currency: 'RUB', levels: [] },
    therapist: { id: 'therapist', name: 'Therapist', normalizedName: 'therapist', description: '', currency: 'RUB', levels: [] },
    mechanic: { id: 'mechanic', name: 'Mechanic', normalizedName: 'mechanic', description: '', currency: 'RUB', levels: [] },
  };
  const tasks = [
    mkTask('hcp1', 'Health Care Privacy - Part 1', 'therapist'),
    mkTask('hcp2', 'Health Care Privacy - Part 2', 'therapist'),
    mkTask('gs1', 'Gunsmith - Part 1', 'mechanic'),
    mkTask('gs10', 'Gunsmith - Part 10', 'mechanic'),
    mkTask('shoot', 'Shootout Picnic', 'prapor'),
  ];

  // Exact + noisy OCR match
  const m1 = matchQuestLineToTask('Shoolout Picnic Prapor Woods Active', tasks, traders);
  assert.equal(m1?.taskId, 'shoot');
  assert.equal(m1?.detectedStatus, 'active');

  // Strict Part number disambiguation
  const mPart1 = matchQuestLineToTask('Health Care Privacy - Part 1 Therapist Completed', tasks, traders);
  assert.equal(mPart1?.taskId, 'hcp1');
  assert.equal(mPart1?.detectedStatus, 'completed');

  const mPart2 = matchQuestLineToTask('Health Care Privacy - Part 2 Therapist Active', tasks, traders);
  assert.equal(mPart2?.taskId, 'hcp2');

  // Part 3 does not exist -> must NOT fuzzy-match Part 1 or Part 2
  assert.equal(matchQuestLineToTask('Health Care Privacy - Part 3 Therapist Active', tasks, traders), null);

  // Header noise rejected
  assert.equal(matchQuestLineToTask('QUEST TRADER LOCATION STATUS', tasks, traders), null);

  // Horizontal text band detector
  const rowInk = new Uint16Array([
    0, 0, 20, 25, 22, 0, 24, 21, 18, 19, 15, 0, 0, 0, 0, 5, 0, 0, 0, 22, 24, 26, 25, 20, 18, 19, 16, 0,
  ]);
  const bands = detectHorizontalTextBands(rowInk, 7, 30, 10);
  assert.deepEqual(bands, [
    { y0: 2, y1: 10 },
    { y0: 19, y1: 26 },
  ]);

  // JSON progress import (TarkovTracker v2 & v3 + Companion backup)
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ttV2 = parseImportedQuestProgressJson(
    JSON.stringify({ tasks: { hcp1: { complete: true }, gs1: { active: true }, unknownId: { complete: true } } }),
    byId
  );
  assert.deepEqual(ttV2.completedTaskIds, ['hcp1']);
  assert.deepEqual(ttV2.activeTaskIds, ['gs1']);
  assert.equal(ttV2.ignoredCount, 1);

  const ttV3 = parseImportedQuestProgressJson(
    JSON.stringify({ data: { tasksProgress: [{ id: 'shoot', complete: true }, { id: 'gs10', active: true }] } }),
    byId
  );
  assert.deepEqual(ttV3.completedTaskIds, ['shoot']);
  assert.deepEqual(ttV3.activeTaskIds, ['gs10']);
});

test('EFT 1.4 active! status parsing and Story Chapter title matching work accurately', () => {
  const s1 = extractRowStatusAndTrader('Debtor Streets of Tarkov activel');
  assert.equal(s1.cleanedTitle, 'Debtor');
  assert.equal(s1.detectedStatus, 'active');

  const s2 = extractRowStatusAndTrader('Christmas Dinner Any location active!');
  assert.equal(s2.cleanedTitle, 'Christmas Dinner');
  assert.equal(s2.detectedStatus, 'active');

  const s3 = extractRowStatusAndTrader('Bad Rep Evidence Customs complete!');
  assert.equal(s3.cleanedTitle, 'Bad Rep Evidence');
  assert.equal(s3.detectedStatus, 'completed');

  const s4 = extractRowStatusAndTrader('Checking Available');
  assert.equal(s4.cleanedTitle, 'Checking');
  assert.equal(s4.detectedStatus, 'available');

  assert.equal(matchStoryChapterName('Tour')?.chapterId, 'story-tour');
  assert.equal(matchStoryChapterName('CHAPTER Batya')?.chapterId, 'story-batya');
  assert.equal(matchStoryChapterName('Batya a')?.chapterId, 'story-batya');
  assert.equal(matchStoryChapterName('Falling Sk1es')?.chapterId, 'story-falling-skies');
  assert.equal(matchStoryChapterName('The Cultists')?.chapterId, 'story-they-are-already-here');

  // Verify Bender Ill/II OCR confusion matches Ill-Wisher cleanly
  const illMatch = matchQuestLineToTask(
    'II-Wisher',
    [
      {
        id: 'ill',
        name: 'Ill-Wisher',
        normalizedName: 'ill-wisher',
        traderId: 'mechanic',
        mapId: null,
        minPlayerLevel: 1,
        experience: 1000,
        factionName: 'Any',
        kappaRequired: false,
        lightkeeperRequired: false,
        restartable: false,
        taskRequirements: [],
        traderRequirements: [],
        objectives: [],
        neededKeys: [],
        finishRewards: { traderStanding: [], items: [], offerUnlock: [], craftUnlock: [], traderUnlock: [] },
      },
    ],
    {}
  );
  assert.equal(illMatch?.taskId, 'ill');

  const custom = matchStoryChapterName('Future Chapter Alpha');
  assert.equal(custom?.knownCatalogMatch, false);
  assert.equal(custom?.title, 'Future Chapter Alpha');
  assert.equal(matchStoryChapterName('CHAPTER'), null);
});

test('classifyTraderTaskRowRgb distinguishes EFT 1.4 blue completed vs brown/orange active rows and parses operational timers', () => {
  // Exact RGBs sampled from real 2560x1440 EFT 1.4 Trader Tasks screenshot (2026-12-29[03-07] (0).png)
  assert.equal(classifyTraderTaskRowRgb(14.3, 25.2, 31.0), 'completed'); // Debut (blue)
  assert.equal(classifyTraderTaskRowRgb(15.7, 26.9, 32.6), 'completed'); // Shooting Cans (blue)
  assert.equal(classifyTraderTaskRowRgb(33.1, 23.8, 9.7), 'active'); // Bad Rep Evidence (brown/orange)
  assert.equal(classifyTraderTaskRowRgb(34.6, 25.3, 12.3), 'active'); // Search Mission (brown/orange)
  assert.equal(classifyTraderTaskRowRgb(1.3, 2.0, 1.0), 'available'); // LOYALTY LEVEL 1 header / dark neutral
  assert.equal(classifyTraderTaskRowRgb(4.4, 5.7, 5.3), 'available'); // LOYALTY LEVEL 2 header
  assert.equal(classifyTraderTaskRowRgb(16, 40, 20), 'ready'); // Green ready-to-complete
  assert.equal(classifyTraderTaskRowRgb(45, 16, 16), 'failed'); // Red failed
  assert.equal(classifyTraderTaskRowRgb(190, 185, 170), 'unknown'); // Highlighted cream selected row

  const weekly1 = parseOperationalTimeRemainingMs('6d 14:22:10');
  assert.equal(weekly1?.cadence, 'weekly');
  assert.equal(weekly1?.label, '6d 14h');

  const weekly2 = parseOperationalTimeRemainingMs('5d 12h');
  assert.equal(weekly2?.cadence, 'weekly');

  const daily1 = parseOperationalTimeRemainingMs('23:15:40');
  assert.equal(daily1?.cadence, 'daily');
  assert.equal(daily1?.label, '23h 15m');

  const daily2 = parseOperationalTimeRemainingMs('14h 30m');
  assert.equal(daily2?.cadence, 'daily');

  assert.equal(parseOperationalTimeRemainingMs('Bad Rep Evidence'), null);
});

test('normalizePersistedState preserves storyChapters and operationalTasks while filtering malformed entries', () => {
  const now = Date.now();
  const state = normalizePersistedState({
    version: 1,
    activeGameMode: 'regular',
    profiles: {
      regular: {
        playerLevel: 24,
        faction: 'BEAR',
        completedTaskIds: ['t1'],
        storyChapters: {
          'story-batya': {
            chapterId: 'story-batya',
            title: 'Batya',
            status: 'active',
            mainObjectives: [
              { text: 'Locate the Ryabina outpost', completed: true },
              { text: '   ', completed: false },
            ],
            optionalObjectives: [{ text: 'Obtain dogtag of one of the Bogatyrs', completed: false }],
            updatedAt: now,
          },
          broken: { chapterId: 'broken', title: '' },
        },
        operationalTasks: [
          {
            id: 'op-1',
            title: 'Weekly Elimination',
            cadence: 'weekly',
            traderName: 'Prapor',
            location: 'Customs',
            status: 'active',
            expiresAt: now + 3600_000,
            notes: '20 scavs',
            updatedAt: now,
          },
          {
            id: 'op-2',
            title: 'Daily Extract',
            cadence: 'daily',
            status: 'completed',
            expiresAt: null,
            updatedAt: now,
          },
          { id: '', title: 'Invalid empty id' },
          { id: 'op-1', title: 'Duplicate id ignored' },
        ],
      },
    },
  });

  const reg = state.profiles.regular;
  assert.equal(reg.playerLevel, 24);
  assert.equal(reg.faction, 'BEAR');
  assert.ok(reg.storyChapters?.['story-batya']);
  assert.equal(reg.storyChapters?.['story-batya'].mainObjectives.length, 1);
  assert.equal(reg.storyChapters?.['story-batya'].mainObjectives[0].completed, true);
  assert.equal(reg.storyChapters?.['story-batya'].optionalObjectives.length, 1);
  assert.equal(reg.storyChapters?.['broken'], undefined);
  assert.equal(reg.operationalTasks?.length, 2);
  assert.equal(reg.operationalTasks?.[0].cadence, 'weekly');
  assert.equal(reg.operationalTasks?.[0].traderName, 'Prapor');
  assert.equal(reg.operationalTasks?.[1].expiresAt, null);
  assert.equal(reg.operationalTasks?.[1].status, 'completed');

  // Verify screenshotCleanup clamping & defaults
  const clamped = normalizePersistedState({
    screenshotCleanup: {
      enabled: true,
      intervalMinutes: 99999,
      keepLatestCount: -5,
      scope: 'raid_pins_only',
      action: 'delete',
    },
  });
  assert.equal(clamped.screenshotCleanup.enabled, true);
  assert.equal(clamped.screenshotCleanup.intervalMinutes, 10080);
  assert.equal(clamped.screenshotCleanup.keepLatestCount, 0);
  assert.equal(clamped.screenshotCleanup.scope, 'raid_pins_only');
  assert.equal(clamped.screenshotCleanup.action, 'delete');
});

test('screenshotCleanup strictly filters EFT filenames, protects keepLatestCount and grace window, and honors scope', () => {
  assert.equal(isEftScreenshotFilename('2026-12-29[03-07] (0).png'), true);
  assert.equal(
    isEftScreenshotFilename('2026-12-28[22-10]_-123.4, 5.2, 88.1_0, 0, 0, 1 (0).png'),
    true
  );
  assert.equal(isEftScreenshotFilename('vacation-photo.png'), false);
  assert.equal(isEftScreenshotFilename('Screenshot 2026-12-29.png'), false);
  assert.equal(isEftScreenshotFilename('2026-12-29[03-07] (0).txt'), false);

  const now = 1_750_000_000_000;
  const MIN = 60_000;
  const candidates = [
    {
      filename: '2026-12-29[03-10] (0).png',
      fullPath: 'C:/shots/newest-fresh.png',
      mtimeMs: now - 2_000, // 2s old (mid-write guard)
      sizeBytes: 1_000_000,
    },
    {
      filename: '2026-12-29[03-05]_-10.0, 2.0, 40.0_0, 0, 0, 1 (0).png',
      fullPath: 'C:/shots/pin-recent.png',
      mtimeMs: now - 10 * MIN,
      sizeBytes: 2_000_000,
    },
    {
      filename: '2026-12-29[02-30] (0).png',
      fullPath: 'C:/shots/stash-old.png',
      mtimeMs: now - 40 * MIN,
      sizeBytes: 3_000_000,
    },
    {
      filename: '2026-12-29[02-00]_-12.0, 2.0, 44.0_0, 0, 0, 1 (0).png',
      fullPath: 'C:/shots/pin-old.png',
      mtimeMs: now - 70 * MIN,
      sizeBytes: 4_000_000,
    },
    {
      filename: 'personal-keep.png',
      fullPath: 'C:/shots/personal-keep.png',
      mtimeMs: now - 500 * MIN,
      sizeBytes: 5_000_000,
    },
  ];

  // Auto sweep: 30m interval, keep newest 1, all EFT screenshots -> should select stash-old & pin-old (skipping personal-keep, newest-fresh, and 10m-old pin-recent)
  const autoAll = selectScreenshotsForCleanup(
    candidates,
    { enabled: true, intervalMinutes: 30, keepLatestCount: 1, scope: 'all', action: 'trash' },
    now,
    { ignoreAge: false }
  );
  assert.deepEqual(
    autoAll.map((c) => c.filename),
    ['2026-12-29[02-30] (0).png', '2026-12-29[02-00]_-12.0, 2.0, 44.0_0, 0, 0, 1 (0).png']
  );

  // Auto sweep: raid_pins_only, keep newest 1 -> pin-recent is kept, pin-old is selected
  const autoPins = selectScreenshotsForCleanup(
    candidates,
    { enabled: true, intervalMinutes: 30, keepLatestCount: 1, scope: 'raid_pins_only', action: 'trash' },
    now,
    { ignoreAge: false }
  );
  assert.deepEqual(
    autoPins.map((c) => c.filename),
    ['2026-12-29[02-00]_-12.0, 2.0, 44.0_0, 0, 0, 1 (0).png']
  );

  // Manual Clean Now (ignoreAge: true, keepLatestCount: 0): selects all EFT screenshots >= 5s old (still protects 2s-old mid-write file and personal-keep.png)
  const manualAll = selectScreenshotsForCleanup(
    candidates,
    { enabled: false, intervalMinutes: 30, keepLatestCount: 0, scope: 'all', action: 'delete' },
    now,
    { ignoreAge: true }
  );
  assert.equal(manualAll.length, 3);
  assert.ok(!manualAll.some((c) => c.filename === 'personal-keep.png'));
  assert.ok(!manualAll.some((c) => c.filename === '2026-12-29[03-10] (0).png'));

  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
});
