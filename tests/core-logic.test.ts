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
  extractTaskItemRequirements,
} from '../src/utils/economyEngine';
import {
  computeTaskStatuses,
  getUpstreamPrerequisites,
} from '../src/utils/questEngine';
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
  matchOcrLabelToItem,
} from '../src/utils/stashMatcher';
import {
  detectFloorForPosition,
  isPositionOnActiveFloor,
} from '../src/utils/floorMatcher';
import type { GameDataBundle, TarkovTask } from '../src/types/tarkov';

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
