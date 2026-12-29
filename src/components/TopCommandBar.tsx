import { useEffect, useState } from 'react';
import {
  ChevronDown,
  Copy,
  Minus,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  User,
  X,
  Zap,
} from 'lucide-react';
import { getBridge } from '../services/bridge';
import { useApp } from '../state/AppContext';
import { FlareLogo } from './FlareLogo';
import { PopoverMenu } from './PopoverMenu';

function formatRelativeTime(ts: number | undefined): string {
  if (!ts) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

export function TopCommandBar({
  isMaximized,
  isAlwaysOnTop,
}: {
  isMaximized: boolean;
  isAlwaysOnTop: boolean;
}) {
  const {
    gameMode,
    switchGameMode,
    profile,
    updateProfile,
    icLevel,
    setIcLevelQuick,
    bundle,
    loadingData,
    refreshingPrices,
    refreshLivePrices,
    setSearchOpen,
  } = useApp();

  const bridge = getBridge();
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 15000);
    return () => window.clearInterval(id);
  }, []);

  const setLevel = (lvl: number) => {
    const clamped = Math.max(1, Math.min(79, lvl));
    updateProfile((prev) => ({ ...prev, playerLevel: clamped }));
  };

  return (
    <header
      onDoubleClick={() => {
        if (bridge.isElectron) bridge.windowToggleMaximize();
      }}
      className="app-drag h-[52px] shrink-0 border-b border-[#1b2230] bg-[#0c1017] pl-4 pr-0 flex items-center justify-between gap-4 select-none"
    >
      {/* Left: Flare Brand + Search */}
      <div className="flex items-center gap-4 min-w-0">
        <div className="flex items-center gap-2.5 pr-4 border-r border-[#1b2230]">
          <FlareLogo size="sm" />
          <div className="hidden sm:flex items-center gap-2">
            <span className="text-[15px] font-bold tracking-tight text-[#f2ede0]">Flare</span>
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                gameMode === 'pve'
                  ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                  : 'bg-[#e5a95c] shadow-[0_0_6px_rgba(229,169,92,0.9)]'
              }`}
              title={gameMode === 'pve' ? 'PvE Profile' : 'PvP Profile'}
            />
          </div>
        </div>

        <button
          onClick={() => setSearchOpen(true)}
          className="app-no-drag h-[34px] px-3 rounded-lg bg-[#111621] hover:bg-[#161c2a] border border-[#1e2636] hover:border-[#e5a95c]/40 text-[#98a2b3] hover:text-[#ebe7dc] transition-all flex items-center gap-2.5 text-xs min-w-[200px] lg:min-w-[300px]"
        >
          <Search className="w-3.5 h-3.5 text-[#e5a95c] shrink-0" />
          <span className="flex-1 text-left truncate">Search items, quests, maps...</span>
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono-num rounded bg-[#0c1017] border border-[#263144] text-[#8a94a6]">
            Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Right: Calm Mode / Profile / Sync + Native Window Buttons */}
      <div className="flex items-center gap-2.5 h-full">
        {/* PvP / PvE Pill */}
        <div className="app-no-drag flex items-center p-0.5 rounded-lg bg-[#090c12] border border-[#1e2636]">
          <button
            onClick={() => switchGameMode('regular')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-bold tracking-wide transition-all ${
              gameMode === 'regular'
                ? 'bg-[#e5a95c] text-[#090b10]'
                : 'text-[#8a94a6] hover:text-[#ebe7dc]'
            }`}
          >
            PvP
          </button>
          <button
            onClick={() => switchGameMode('pve')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-bold tracking-wide transition-all ${
              gameMode === 'pve'
                ? 'bg-emerald-500 text-[#090b10]'
                : 'text-[#8a94a6] hover:text-[#ebe7dc]'
            }`}
          >
            PvE
          </button>
        </div>

        {/* Unified PMC Profile Popover (Level + Faction + IC3) */}
        <PopoverMenu
          align="right"
          widthClass="w-64"
          className="app-no-drag"
          trigger={({ open, toggle }) => (
            <button
              onClick={toggle}
              className={`h-[34px] px-3 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors ${
                open
                  ? 'bg-[#171e2c] border-[#e5a95c]/50 text-[#f2ede0]'
                  : 'bg-[#111621] hover:bg-[#161c2a] border-[#1e2636] text-[#d9d4c7]'
              }`}
              title="PMC Level, Faction & Intelligence Center"
            >
              <User className="w-3.5 h-3.5 text-[#e5a95c]" />
              <span className="font-mono-num font-semibold">Lvl {profile.playerLevel}</span>
              {icLevel >= 3 && (
                <Zap className="w-3 h-3 text-[#e5a95c]" aria-label="Intelligence Center 3 active" />
              )}
              <ChevronDown className={`w-3.5 h-3.5 text-[#667085] transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          )}
        >
          {() => (
            <div className="p-3.5 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#ebe7dc]">PMC Level</span>
                <div className="flex items-center gap-1 rounded-lg bg-[#0b0e14] border border-[#242e40] p-0.5">
                  <button
                    onClick={() => setLevel(profile.playerLevel - 1)}
                    className="w-7 h-7 rounded-md hover:bg-[#1a2230] flex items-center justify-center text-[#98a2b3] hover:text-[#ebe7dc]"
                    title="Decrease player level"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={79}
                    value={profile.playerLevel}
                    onChange={(e) => setLevel(Number.parseInt(e.target.value, 10) || 1)}
                    className="w-10 bg-transparent text-center text-xs font-mono-num font-bold text-[#f2ede0] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    onClick={() => setLevel(profile.playerLevel + 1)}
                    className="w-7 h-7 rounded-md hover:bg-[#1a2230] flex items-center justify-center text-[#98a2b3] hover:text-[#ebe7dc]"
                    title="Increase player level"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#ebe7dc]">Faction</span>
                <div className="flex items-center p-0.5 rounded-lg bg-[#0b0e14] border border-[#242e40]">
                  {(['USEC', 'BEAR'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => updateProfile((p) => ({ ...p, faction: f }))}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                        profile.faction === f
                          ? 'bg-[#e5a95c] text-[#090b10]'
                          : 'text-[#8a94a6] hover:text-[#ebe7dc]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#1e2636]">
                <button
                  onClick={() => setIcLevelQuick(icLevel >= 3 ? 0 : 3)}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium flex items-center justify-between transition-colors ${
                    icLevel >= 3
                      ? 'bg-[#e5a95c]/15 border-[#e5a95c]/45 text-[#f0be7a]'
                      : 'bg-[#0b0e14] border-[#242e40] text-[#98a2b3] hover:text-[#ebe7dc]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Zap className="w-3.5 h-3.5" />
                    Intelligence Center 3
                  </span>
                  <span className="text-[11px] font-mono-num font-bold">
                    {icLevel >= 3 ? '-30% Fee' : 'Off'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </PopoverMenu>

        {/* Price Refresh */}
        <button
          onClick={refreshLivePrices}
          disabled={refreshingPrices || loadingData}
          className="app-no-drag h-[34px] px-2.5 rounded-lg bg-[#111621] hover:bg-[#161c2a] border border-[#1e2636] text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50"
          title={
            bundle?.staleOffline
              ? 'Using cached offline data — click to retry live sync'
              : 'Refresh live Flea Market prices'
          }
        >
          {bundle?.staleOffline ? (
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
          ) : (
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#e5a95c] ${refreshingPrices || loadingData ? 'animate-spin' : ''}`}
            />
          )}
          <span className="hidden lg:inline text-[#b8c0cf] font-mono-num text-[11px]">
            {loadingData
              ? 'Sync...'
              : refreshingPrices
                ? 'Updating...'
                : bundle?.staleOffline
                  ? 'Cached'
                  : formatRelativeTime(bundle?.pricesUpdatedAt)}
          </span>
        </button>

        {/* Native Window Controls */}
        <div className="app-no-drag flex items-center h-full ml-1 pl-1 border-l border-[#1b2230]">
          <button
            onClick={() => bridge.windowToggleAlwaysOnTop()}
            title={isAlwaysOnTop ? 'Unpin window from top' : 'Pin window Always-on-Top'}
            className={`h-full w-10 flex items-center justify-center transition-colors ${
              isAlwaysOnTop
                ? 'text-[#e5a95c] bg-[#e5a95c]/15 hover:bg-[#e5a95c]/25'
                : 'text-[#667085] hover:text-[#ebe7dc] hover:bg-white/5'
            }`}
          >
            <Pin className={`w-3.5 h-3.5 ${isAlwaysOnTop ? 'rotate-45' : ''} transition-transform`} />
          </button>
          <button
            onClick={() => bridge.windowMinimize()}
            title="Minimize"
            className="h-full w-10 flex items-center justify-center text-[#98a2b3] hover:text-[#ebe7dc] hover:bg-white/5 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => bridge.windowToggleMaximize()}
            title={isMaximized ? 'Restore' : 'Maximize'}
            className="h-full w-10 flex items-center justify-center text-[#98a2b3] hover:text-[#ebe7dc] hover:bg-white/5 transition-colors"
          >
            {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            onClick={() => bridge.windowClose()}
            title="Close"
            className="h-full w-11 flex items-center justify-center text-[#98a2b3] hover:text-white hover:bg-[#dc2626] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
