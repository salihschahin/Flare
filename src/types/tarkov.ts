export type GameMode = 'regular' | 'pve';

export interface PriceStats {
  lastOfferCount?: number | null;
  lastScan?: string | null;
  lastLowPrice?: number | null;
  avg24hPrice?: number | null;
  high24hPrice?: number | null;
  low24hPrice?: number | null;
  changeLast48h?: number | null;
  changeLast48hPercent?: number | null;
}

export interface TraderSellOffer {
  traderId: string;
  price: number;
  priceRUB: number;
  currency: string;
  currencyItem?: string;
}

export interface TraderBuyOffer {
  traderId: string;
  price: number;
  priceRUB: number;
  currency: string;
  minTraderLevel: number;
  taskUnlock?: string | null;
  buyLimit?: number | null;
}

export interface TarkovItem {
  id: string;
  name: string;
  shortName: string;
  normalizedName: string;
  description: string;
  width: number;
  height: number;
  weight: number;
  basePrice: number;
  types: string[];
  categories: string[];
  categoryNames: string[];
  wikiLink?: string;
  link?: string;
  iconLink?: string;
  gridImageLink?: string;
  baseImageLink?: string;
  inspectImageLink?: string;
  image512pxLink?: string;
  backgroundColor?: string;
  minLevelForFlea?: number;
  lastLowPrice: number | null;
  avg24hPrice: number | null;
  low24hPrice: number | null;
  high24hPrice: number | null;
  changeLast48h: number | null;
  changeLast48hPercent: number | null;
  lastOfferCount: number | null;
  lastScan: string | null;
  sellToTrader: TraderSellOffer[];
  buyFromTrader: TraderBuyOffer[];
}

export interface TraderLevel {
  id: string;
  level: number;
  requiredPlayerLevel: number;
  requiredReputation: number;
  requiredCommerce: number;
  payRate: number;
}

export interface TarkovTrader {
  id: string;
  name: string;
  description: string;
  normalizedName: string;
  currency: string;
  resetTime?: string;
  discount?: number;
  imageLink?: string;
  levels: TraderLevel[];
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TaskZone {
  id: string;
  name?: string;
  mapId: string;
  position: Vec3;
  outline?: Vec3[];
  top?: number;
  bottom?: number;
}

export interface TaskObjective {
  id: string;
  description: string;
  type: string;
  optional: boolean;
  count?: number;
  foundInRaid?: boolean;
  mapIds: string[];
  zones: TaskZone[];
  itemId?: string;
  itemIds: string[];
  markerItemId?: string;
  questItemId?: string;
  questItemName?: string;
  questItemIcon?: string;
}

export interface TaskRequirement {
  taskId: string;
  status: string[];
}

export interface TraderRequirement {
  id?: string;
  requirementType: string;
  compareMethod?: string;
  value: number;
  traderId: string;
}

export interface NeededKeyGroup {
  mapId: string;
  keyIds: string[];
}

export interface TaskRewardItem {
  itemId: string;
  count: number;
}

export interface TaskRewardStanding {
  traderId: string;
  standing: number;
}

export interface TaskRewardOfferUnlock {
  traderId: string;
  itemId: string;
  level?: number;
}

export interface TaskRewardCraftUnlock {
  stationId: string;
  level?: number;
  itemId: string;
  count: number;
}

export interface TaskRewards {
  traderStanding: TaskRewardStanding[];
  items: TaskRewardItem[];
  offerUnlock: TaskRewardOfferUnlock[];
  craftUnlock: TaskRewardCraftUnlock[];
  traderUnlock: string[];
}

export interface TarkovTask {
  id: string;
  name: string;
  normalizedName: string;
  traderId: string;
  mapId: string | null;
  wikiLink?: string;
  taskImageLink?: string;
  minPlayerLevel: number;
  experience: number;
  factionName: string;
  kappaRequired: boolean;
  lightkeeperRequired: boolean;
  restartable: boolean;
  taskRequirements: TaskRequirement[];
  traderRequirements: TraderRequirement[];
  objectives: TaskObjective[];
  neededKeys: NeededKeyGroup[];
  finishRewards: TaskRewards;
}

export interface MapExtract {
  id: string;
  name: string;
  faction: string;
  switchRequired: boolean;
  switchIds: string[];
  position: Vec3;
  outline?: Vec3[];
  top?: number;
  bottom?: number;
  transferItemId?: string | null;
  transferItemCount?: number | null;
}

export interface MapTransit {
  id: string;
  description: string;
  targetMapId: string;
  position: Vec3;
  outline?: Vec3[];
  top?: number;
  bottom?: number;
}

export interface MapLock {
  id: string;
  lockType: string;
  keyId: string;
  needsPower: boolean;
  position: Vec3;
}

export interface MapSpawn {
  position: Vec3;
  sides: string[];
  categories: string[];
  zoneName?: string;
}

export interface MapBossSpawnLocation {
  name: string;
  chance: number;
  spawnKey?: string;
  positions: Vec3[];
}

export interface MapBossSpawn {
  mobId: string;
  mobName: string;
  normalizedName: string;
  imagePortraitLink?: string;
  spawnChance: number;
  spawnLocations: MapBossSpawnLocation[];
  escorts: Array<{ mobId: string; mobName: string; amount?: Array<{ count: number; chance: number }> }>;
}

export interface MapSwitch {
  id: string;
  name: string;
  position: Vec3;
  activates: Array<{ targetName?: string; kind: 'extract' | 'switch' | 'other' }>;
}

export interface TarkovMap {
  id: string;
  name: string;
  normalizedName: string;
  nameId: string;
  description: string;
  wiki?: string;
  enemies: string[];
  raidDuration?: number;
  players?: string;
  minPlayerLevel?: number;
  maxPlayerLevel?: number;
  coordinateToCardinalRotation?: number;
  extracts: MapExtract[];
  transits: MapTransit[];
  locks: MapLock[];
  spawns: MapSpawn[];
  bosses: MapBossSpawn[];
  switches: MapSwitch[];
}

export interface HideoutItemReq {
  id: string;
  itemId: string;
  count: number;
  foundInRaid?: boolean;
}

export interface HideoutStationReq {
  id: string;
  stationId: string;
  level: number;
}

export interface HideoutTraderReq {
  id: string;
  traderId: string;
  level: number;
}

export interface HideoutLevel {
  id: string;
  level: number;
  constructionTime: number;
  description?: string;
  itemRequirements: HideoutItemReq[];
  stationLevelRequirements: HideoutStationReq[];
  traderRequirements: HideoutTraderReq[];
}

export interface HideoutStation {
  id: string;
  name: string;
  normalizedName: string;
  areaType: number;
  imageLink?: string;
  levels: HideoutLevel[];
}

export interface RecipeItem {
  itemId: string;
  count: number;
}

export interface HideoutCraft {
  id: string;
  stationId: string;
  level: number;
  duration: number;
  requiredItems: RecipeItem[];
  productItem: RecipeItem;
  taskUnlock?: string | null;
}

export interface TraderBarter {
  id: string;
  traderId: string;
  minTraderLevel: number;
  taskUnlock?: string | null;
  buyLimit?: number | null;
  restockAmount?: number | null;
  requiredItems: RecipeItem[];
  offeredItem: RecipeItem;
}

export interface FleaMarketConfig {
  name: string;
  enabled: boolean;
  minPlayerLevel: number;
  sellOfferFeeRate: number;
  sellRequirementFeeRate: number;
  foundInRaidRequired: boolean;
}

export interface GameDataBundle {
  schemaVersion: number;
  gameMode: GameMode;
  fetchedAt: number;
  pricesUpdatedAt: number;
  fromCache?: boolean;
  staleOffline?: boolean;
  fleaMarket: FleaMarketConfig;
  items: Record<string, TarkovItem>;
  traders: Record<string, TarkovTrader>;
  tasks: TarkovTask[];
  maps: TarkovMap[];
  hideoutStations: HideoutStation[];
  crafts: HideoutCraft[];
  barters: TraderBarter[];
  categories: Record<string, string>;
}

export interface StoryObjectiveProgress {
  text: string;
  completed: boolean;
}

export interface StoryChapterProgress {
  chapterId: string;
  title: string;
  status: 'not_started' | 'active' | 'completed';
  mainObjectives: StoryObjectiveProgress[];
  optionalObjectives: StoryObjectiveProgress[];
  updatedAt: number;
}

export interface OperationalTaskEntry {
  id: string;
  title: string;
  cadence: 'daily' | 'weekly';
  traderName?: string;
  location?: string;
  status: 'active' | 'completed' | 'failed';
  expiresAt: number | null;
  notes?: string;
  updatedAt: number;
}

export interface PlayerProfile {
  playerLevel: number;
  faction: 'USEC' | 'BEAR';
  traderLevels: Record<string, number>;
  completedTaskIds: string[];
  completedObjectiveIds: string[];
  activeTaskIds: string[];
  pinnedTaskIds: string[];
  collectedItems: Record<string, number>;
  ownedKeyIds: string[];
  hideoutLevels: Record<string, number>;
  hideoutManagementLevel: number;
  storyChapters?: Record<string, StoryChapterProgress>;
  operationalTasks?: OperationalTaskEntry[];
}

export interface StashGridRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
}

export type ScreenshotCleanupScope = 'all' | 'raid_pins_only';
export type ScreenshotCleanupAction = 'trash' | 'delete';

export interface ScreenshotCleanupConfig {
  enabled: boolean;
  intervalMinutes: number;
  keepLatestCount: number;
  scope: ScreenshotCleanupScope;
  action: ScreenshotCleanupAction;
}

export interface ScreenshotFolderStats {
  fileCount: number;
  totalBytes: number;
  eligibleCount: number;
  lastCleanupAt: number | null;
  lastDeletedCount: number;
  lastFreedBytes: number;
}

export interface ScreenshotCleanupResult {
  ok: boolean;
  deletedCount: number;
  freedBytes: number;
  skippedCount: number;
  errors: string[];
  ranAt: number;
}

export interface PersistedAppState {
  version: 1;
  activeGameMode: GameMode;
  customScreenshotsDir: string | null;
  customLogsDir: string | null;
  stashGridCalibration: StashGridRegion | null;
  screenshotCleanup: ScreenshotCleanupConfig;
  profiles: Record<GameMode, PlayerProfile>;
}

export type LiveRaidPhase =
  | 'offline'
  | 'menus'
  | 'loading_map'
  | 'matching'
  | 'starting'
  | 'in_raid'
  | 'post_raid';

export interface LiveTaskLogEvent {
  id: string;
  taskId: string;
  status: 'started' | 'finished' | 'failed';
  timestamp: string;
  detectedAt: number;
  gameMode?: GameMode | null;
}

export interface TaskHistorySyncResult {
  events: LiveTaskLogEvent[];
  sessionsScanned: number;
  earliestSessionDate: string | null;
  latestSessionDate: string | null;
  directory?: string | null;
  canceled?: boolean;
}

export interface LiveGameState {
  gameRunning: boolean;
  phase: LiveRaidPhase;
  sessionMode: GameMode | null;
  mapKey: string | null;
  rawLocation: string | null;
  raidMode: 'Online' | 'Local' | null;
  raidId: string | null;
  raidStartedAt: number | null;
  phaseUpdatedAt: number;
  logsDirectory: string | null;
  activeSessionFolder: string | null;
  watching: boolean;
  isSimulated?: boolean;
  error?: string;
}

export interface LogWatcherStatus {
  watching: boolean;
  directory: string | null;
  detectedDirectory: string | null;
  isCustom: boolean;
  exists: boolean;
  activeSessionFolder: string | null;
  error?: string;
}

export interface RawScreenshotFile {
  filename: string;
  filePath: string;
  mtimeMs: number;
  hasRaidCoords: boolean;
}

export interface ParsedScreenshotPin {
  id: string;
  filename: string;
  filePath?: string;
  timestamp: string;
  detectedAt: number;
  position: Vec3;
  quaternion?: { x: number; y: number; z: number; w: number };
  yawDegrees?: number;
  suggestedMapKey?: string | null;
  source: 'watcher' | 'scan' | 'manual' | 'test';
}

export interface WatcherStatus {
  watching: boolean;
  directory: string;
  defaultDirectory: string;
  isCustom: boolean;
  exists: boolean;
  error?: string;
}

export interface PriceUpdatePayload {
  gameMode: GameMode;
  pricesUpdatedAt: number;
  prices: Record<string, PriceStats>;
}

export type AppViewId = 'dashboard' | 'live' | 'economy' | 'stash' | 'maps' | 'quests' | 'settings';

export interface MapDeepLinkTarget {
  mapKey: string;
  position?: Vec3;
  objectiveId?: string;
  taskId?: string;
  layer?: 'pmc' | 'quest' | 'lock' | 'extract' | 'transit' | 'boss';
  nonce: number;
}

export interface EconomyDeepLinkTarget {
  itemId: string;
  tab: 'compare' | 'keep-sell' | 'crafts-barters' | 'loot-tiers';
  nonce: number;
}

export interface QuestDeepLinkTarget {
  taskId: string;
  nonce: number;
}

export const DEFAULT_TRADER_LEVELS: Record<string, number> = {
  '54cb50c76803fa8b248b4571': 1, // Prapor
  '54cb57776803fa99248b456e': 1, // Therapist
  '579dc571d53a0658a154fbec': 1, // Fence
  '58330581ace78e27b8b10cee': 1, // Skier
  '5935c25fb3acc3127c3d8cd9': 1, // Peacekeeper
  '5a7c2eca46aef81a7ca2145d': 1, // Mechanic
  '5ac3b934156ae10c4430e83c': 1, // Ragman
  '5c0647fdd443bc2504c2d371': 1, // Jaeger
  '6617beeaa9cfa777ca915b7c': 1, // Ref
};

export function createDefaultProfile(): PlayerProfile {
  return {
    playerLevel: 15,
    faction: 'USEC',
    traderLevels: { ...DEFAULT_TRADER_LEVELS },
    completedTaskIds: [],
    completedObjectiveIds: [],
    activeTaskIds: [],
    pinnedTaskIds: [],
    collectedItems: {},
    ownedKeyIds: [],
    hideoutLevels: {},
    hideoutManagementLevel: 0,
    storyChapters: {},
    operationalTasks: [],
  };
}

export function createDefaultScreenshotCleanupConfig(): ScreenshotCleanupConfig {
  return {
    enabled: false,
    intervalMinutes: 30,
    keepLatestCount: 3,
    scope: 'all',
    action: 'trash',
  };
}

export function createDefaultPersistedState(): PersistedAppState {
  return {
    version: 1,
    activeGameMode: 'regular',
    customScreenshotsDir: null,
    customLogsDir: null,
    stashGridCalibration: null,
    screenshotCleanup: createDefaultScreenshotCleanupConfig(),
    profiles: {
      regular: createDefaultProfile(),
      pve: createDefaultProfile(),
    },
  };
}
