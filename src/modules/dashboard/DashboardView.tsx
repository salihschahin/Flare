import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Coins,
  Compass,
  Map as MapIcon,
  ScrollText,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { useApp } from '../../state/AppContext';
import {
  evaluateBarters,
  evaluateCrafts,
  evaluateItemEconomy,
  formatRubles,
} from '../../utils/economyEngine';
import { getCanonicalMapEntity, getVariantMapIds } from '../../utils/mapProjection';

const QUICK_LAUNCH_MAPS = [
  'customs',
  'woods',
  'ground-zero',
  'shoreline',
  'interchange',
  'reserve',
  'streets-of-tarkov',
  'lighthouse',
];

export function DashboardView() {
  const {
    bundle,
    profile,
    gameMode,
    taskStatuses,
    keepOrSellIndex,
    feeOptions,
    activePin,
    navigateToEconomy,
    navigateToQuest,
    navigateToMap,
    setActiveView,
  } = useApp();
  const [quickQuery, setQuickQuery] = useState('');

  const stats = useMemo(() => {
    if (!bundle) return null;
    let activeCount = 0;
    let completedCount = 0;
    let kappaTotal = 0;
    let kappaDone = 0;
    let lkTotal = 0;
    let lkDone = 0;

    for (const t of bundle.tasks) {
      const st = taskStatuses[t.id];
      if (st === 'wrong_faction') continue;
      if (st === 'available') activeCount++;
      if (st === 'completed') completedCount++;
      if (t.kappaRequired) {
        kappaTotal++;
        if (st === 'completed') kappaDone++;
      }
      if (t.lightkeeperRequired) {
        lkTotal++;
        if (st === 'completed') lkDone++;
      }
    }

    const activeTasks = bundle.tasks
      .filter((t) => taskStatuses[t.id] === 'available')
      .sort((a, b) => Number(profile.pinnedTaskIds.includes(b.id)) - Number(profile.pinnedTaskIds.includes(a.id)))
      .slice(0, 6);

    const topCrafts = evaluateCrafts(bundle, profile, feeOptions)
      .filter((c) => !c.missingInputPrice && c.netProfitSell > 0)
      .sort((a, b) => b.profitPerHour - a.profitPerHour)
      .slice(0, 5);

    const topBarters = evaluateBarters(bundle, profile, feeOptions)
      .filter((b) => !b.missingInputPrice && b.netProfitSell > 0)
      .sort((a, b) => b.netProfitSell - a.netProfitSell)
      .slice(0, 5);

    const mapCards = QUICK_LAUNCH_MAPS.map((key) => {
      const entity = getCanonicalMapEntity(key, bundle.maps);
      const ids = getVariantMapIds(key, bundle.maps);
      const activeOnMap = bundle.tasks.filter(
        (t) =>
          taskStatuses[t.id] === 'available' &&
          ((t.mapId && ids.has(t.mapId)) ||
            t.objectives.some((o) => o.mapIds.some((id) => ids.has(id)) || o.zones.some((z) => ids.has(z.mapId))))
      ).length;
      return {
        key,
        name: entity?.name ?? key,
        duration: entity?.raidDuration,
        activeOnMap,
      };
    });

    return {
      activeCount,
      completedCount,
      kappaTotal,
      kappaDone,
      lkTotal,
      lkDone,
      activeTasks,
      topCrafts,
      topBarters,
      mapCards,
    };
  }, [bundle, profile, taskStatuses, feeOptions]);

  const quickResults = useMemo(() => {
    if (!bundle || !quickQuery.trim()) return [];
    const q = quickQuery.trim().toLowerCase();
    return Object.values(bundle.items)
      .filter((it) => it.name.toLowerCase().includes(q) || it.shortName.toLowerCase().includes(q))
      .slice(0, 6)
      .map((it) => ({
        eval: evaluateItemEconomy(it, bundle.fleaMarket, feeOptions),
        demand: keepOrSellIndex[it.id],
      }));
  }, [bundle, quickQuery, feeOptions, keepOrSellIndex]);

  if (!bundle || !stats) return null;

  const kappaPct = stats.kappaTotal > 0 ? Math.round((stats.kappaDone / stats.kappaTotal) * 100) : 0;
  const lkPct = stats.lkTotal > 0 ? Math.round((stats.lkDone / stats.lkTotal) * 100) : 0;

  return (
    <div className="p-5 space-y-5 max-w-[1440px] mx-auto">
      {/* Header Banner */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#d2af78]">
            {gameMode === 'pve' ? 'PvE Zone Intelligence' : 'PvP Live Economy & Raid Ops'}
          </div>
          <h1 className="text-2xl font-black text-[#f0ece0] tracking-tight mt-0.5">
            Command Center
          </h1>
          <p className="text-xs text-[#9aa2b1] mt-1 font-mono-num">
            {Object.keys(bundle.items).length.toLocaleString()} items · {bundle.tasks.length} tasks ·{' '}
            {bundle.crafts.length} crafts · {bundle.barters.length} barters synced live
          </p>
        </div>

        {/* Quick Item Lookup */}
        <div className="relative w-full lg:w-[410px]">
          <div className="tactical-card flex items-center gap-2.5 h-10 px-3 rounded-md border border-[#2a3340] focus-within:border-[#d2af78]/70 transition-colors">
            <Search className="w-4 h-4 text-[#d2af78] shrink-0" />
            <input
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Quick price & Keep/Sell lookup (e.g. LEDX, Bolts)..."
              className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
            />
          </div>
          {quickResults.length > 0 && (
            <div className="absolute right-0 left-0 top-11 z-30 rounded-md bg-[#13171f] border border-[#2d3542] shadow-2xl overflow-hidden divide-y divide-[#1d232c]">
              {quickResults.map(({ eval: ev, demand }) => (
                <button
                  key={ev.item.id}
                  onClick={() => navigateToEconomy({ itemId: ev.item.id, tab: 'compare' })}
                  className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-[#1a202b] text-left transition-colors"
                >
                  <ItemTile item={ev.item} size="sm" firBadge={demand?.verdict === 'KEEP_FIR'} />
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-[#e6e2d6] truncate">{ev.item.name}</div>
                    <div className="text-[10px] text-[#9aa2b1]">
                      Sell: <span className="text-[#d2af78] font-bold">{ev.recommendedAction}</span>{' '}
                      <span className="font-mono-num">{formatRubles(ev.effectiveSellValue)}</span> ·{' '}
                      <span className="font-mono-num">{formatRubles(ev.effectivePerSlot)}/slot</span>
                    </div>
                  </div>
                  {demand && demand.remainingNeeded > 0 ? (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        demand.verdict === 'KEEP_FIR'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {demand.verdict === 'KEEP_FIR' ? 'KEEP FIR' : 'KEEP'} ×{demand.remainingNeeded}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 shrink-0">
                      SELL
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <button
          onClick={() => setActiveView('quests')}
          className="tactical-card tactical-card-interactive text-left rounded-lg border border-[#1f2632] p-4 group"
        >
          <div className="flex items-center justify-between text-[#9aa2b1]">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em]">Active Quests</span>
            <ScrollText className="w-4 h-4 text-[#d2af78]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-mono-num font-black text-[#f0ece0]">{stats.activeCount}</span>
            <span className="text-xs text-[#656e7d]">{stats.completedCount} completed</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-[#d2af78] flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
            Open Quest Helper <ArrowRight className="w-3 h-3" />
          </div>
        </button>

        <div className="tactical-card rounded-lg border border-[#1f2632] p-4">
          <div className="flex items-center justify-between text-[#9aa2b1]">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em]">Kappa Progress</span>
            <Sparkles className="w-4 h-4 text-[#d2af78]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-mono-num font-black text-[#f0ece0]">
              {stats.kappaDone}
              <span className="text-sm font-semibold text-[#656e7d]"> / {stats.kappaTotal}</span>
            </span>
            <span className="text-xs font-mono-num text-[#d2af78] font-bold">{kappaPct}%</span>
          </div>
          <div className="mt-2.5 h-1.5 rounded-full bg-[#090b0f] overflow-hidden border border-[#1f2632]">
            <div
              className="h-full bg-gradient-to-r from-[#b89358] to-[#e8cb92] transition-all"
              style={{ width: `${kappaPct}%` }}
            />
          </div>
        </div>

        <div className="tactical-card rounded-lg border border-[#1f2632] p-4">
          <div className="flex items-center justify-between text-[#9aa2b1]">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em]">Lightkeeper</span>
            <CheckCircle2 className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-mono-num font-black text-[#f0ece0]">
              {stats.lkDone}
              <span className="text-sm font-semibold text-[#656e7d]"> / {stats.lkTotal}</span>
            </span>
            <span className="text-xs font-mono-num text-violet-300 font-bold">{lkPct}%</span>
          </div>
          <div className="mt-2.5 h-1.5 rounded-full bg-[#090b0f] overflow-hidden border border-[#1f2632]">
            <div
              className="h-full bg-gradient-to-r from-violet-600 to-violet-400 transition-all"
              style={{ width: `${lkPct}%` }}
            />
          </div>
        </div>

        <button
          onClick={() => {
            if (activePin?.suggestedMapKey) {
              navigateToMap({ mapKey: activePin.suggestedMapKey, position: activePin.position });
            } else {
              setActiveView('maps');
            }
          }}
          className="tactical-card tactical-card-interactive text-left rounded-lg border border-[#1f2632] p-4 group"
        >
          <div className="flex items-center justify-between text-[#9aa2b1]">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em]">Live Map Pin</span>
            <Camera className="w-4 h-4 text-emerald-400" />
          </div>
          {activePin ? (
            <>
              <div className="mt-2 text-sm font-mono-num font-bold text-[#e6e2d6]">
                X:{activePin.position.x.toFixed(1)} Z:{activePin.position.z.toFixed(1)}
              </div>
              <div className="mt-1 text-[11px] text-emerald-300 flex items-center gap-1">
                <Compass className="w-3 h-3" />
                {activePin.suggestedMapKey ? `Jump to ${activePin.suggestedMapKey}` : 'Open tactical map'}
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 text-sm font-bold text-[#e6e2d6]">Ready for PrintScreen</div>
              <div className="mt-1 text-[11px] text-[#9aa2b1] flex items-center gap-1">
                <MapIcon className="w-3 h-3 text-[#d2af78]" /> Open Interactive Maps
              </div>
            </>
          )}
        </button>
      </div>

      {/* Quick Raid Prep Map Launcher Strip */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9aa2b1] flex items-center gap-1.5">
            <MapIcon className="w-3.5 h-3.5 text-[#d2af78]" /> Quick Raid Prep Launch
          </div>
          <button onClick={() => setActiveView('maps')} className="text-[11px] text-[#d2af78] hover:underline">
            All Locations →
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
          {stats.mapCards.map((mc) => (
            <button
              key={mc.key}
              onClick={() => navigateToMap({ mapKey: mc.key })}
              className="tactical-card tactical-card-interactive rounded-md border border-[#1f2632] px-3 py-2.5 text-left flex flex-col gap-1 group"
            >
              <div className="text-xs font-bold text-[#e6e2d6] group-hover:text-[#d2af78] truncate transition-colors">
                {mc.name}
              </div>
              <div className="flex items-center justify-between text-[10px]">
                <span
                  className={`font-mono-num font-bold ${
                    mc.activeOnMap > 0 ? 'text-[#d2af78]' : 'text-[#656e7d]'
                  }`}
                >
                  {mc.activeOnMap} {mc.activeOnMap === 1 ? 'quest' : 'quests'}
                </span>
                {mc.duration && <span className="font-mono-num text-[#656e7d]">{mc.duration}m</span>}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Top Crafts */}
        <section className="tactical-card rounded-lg border border-[#1f2632] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1d232c] flex items-center justify-between bg-[#0f131a]/60">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#e6e2d6]">
                Top Crafts (₽ / Hr)
              </h2>
            </div>
            <button
              onClick={() => navigateToEconomy({ itemId: '', tab: 'crafts-barters' })}
              className="text-[11px] text-[#d2af78] hover:underline"
            >
              View All
            </button>
          </div>
          <div className="divide-y divide-[#1d232c]/80">
            {stats.topCrafts.map((c) => (
              <button
                key={c.craft.id}
                onClick={() => navigateToEconomy({ itemId: c.productItem.id, tab: 'compare' })}
                className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[#1a202b] text-left transition-colors"
              >
                <ItemTile item={c.productItem} size="md" />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-[#e6e2d6] truncate">
                    {c.productItem.shortName}
                    {c.productCount > 1 && <span className="text-[#d2af78]"> ×{c.productCount}</span>}
                  </div>
                  <div className="text-[10px] text-[#656e7d] truncate">
                    {c.stationName} Lvl {c.craft.level} · Cost {formatRubles(c.totalInputCost)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono-num font-bold text-emerald-400">
                    {formatRubles(c.profitPerHour)}/h
                  </div>
                  <div className="text-[10px] font-mono-num text-[#9aa2b1]">
                    {formatRubles(c.netProfitSell, true)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Top Barters */}
        <section className="tactical-card rounded-lg border border-[#1f2632] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1d232c] flex items-center justify-between bg-[#0f131a]/60">
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-[#d2af78]" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#e6e2d6]">
                Best Trader Barters
              </h2>
            </div>
            <button
              onClick={() => navigateToEconomy({ itemId: '', tab: 'crafts-barters' })}
              className="text-[11px] text-[#d2af78] hover:underline"
            >
              View All
            </button>
          </div>
          <div className="divide-y divide-[#1d232c]/80">
            {stats.topBarters.map((b) => (
              <button
                key={b.barter.id}
                onClick={() => navigateToEconomy({ itemId: b.offeredItem.id, tab: 'compare' })}
                className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[#1a202b] text-left transition-colors"
              >
                <ItemTile item={b.offeredItem} size="md" />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-[#e6e2d6] truncate">
                    {b.offeredItem.shortName}
                    {b.offeredCount > 1 && <span className="text-[#d2af78]"> ×{b.offeredCount}</span>}
                  </div>
                  <div className="text-[10px] text-[#656e7d] truncate">
                    {b.traderName} LL{b.barter.minTraderLevel} · Cost {formatRubles(b.totalInputCost)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono-num font-bold text-emerald-400">
                    {formatRubles(b.netProfitSell, true)}
                  </div>
                  <div className="text-[10px] text-[#656e7d]">{b.unlocked ? 'Unlocked' : 'Locked'}</div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Active Quests Snapshot */}
        <section className="tactical-card rounded-lg border border-[#1f2632] overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-[#1d232c] flex items-center justify-between bg-[#0f131a]/60">
            <div className="flex items-center gap-2">
              <ScrollText className="w-4 h-4 text-[#d2af78]" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#e6e2d6]">
                Priority Quests
              </h2>
            </div>
            <button onClick={() => setActiveView('quests')} className="text-[11px] text-[#d2af78] hover:underline">
              Tracker
            </button>
          </div>
          <div className="divide-y divide-[#1d232c]/80">
            {stats.activeTasks.map((t) => {
              const isPinned = profile.pinnedTaskIds.includes(t.id);
              const trader = bundle.traders[t.traderId];
              return (
                <button
                  key={t.id}
                  onClick={() => navigateToQuest(t.id)}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-[#1a202b] text-left transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#e6e2d6] truncate flex items-center gap-1.5">
                      {isPinned && <span className="text-[#d2af78]">★</span>}
                      {t.name}
                    </div>
                    <div className="text-[10px] text-[#656e7d]">
                      {trader?.name ?? 'Trader'} · {t.objectives.length} objectives · Lvl {t.minPlayerLevel}+
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    {t.kappaRequired && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#d2af78]/15 text-[#d2af78]">
                        K
                      </span>
                    )}
                    {t.lightkeeperRequired && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-violet-500/20 text-violet-300">
                        LK
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
            {stats.activeTasks.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-[#656e7d]">
                No available quests at your current level.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
