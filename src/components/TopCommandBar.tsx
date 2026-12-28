import { useEffect, useState } from 'react';
import {
  Copy,
  Minus,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  X,
  Zap,
} from 'lucide-react';
import { getBridge } from '../services/bridge';
import { useApp } from '../state/AppContext';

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
      className="app-drag h-12 shrink-0 border-b border-[#1d232c] bg-gradient-to-b from-[#13171f] to-[#0d1016] pl-3.5 pr-0 flex items-center justify-between gap-3 select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      {/* Left: Brand Logo + Search */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5 pr-3 border-r border-[#1f2632]">
          {/* Inline Tactical Crosshair Emblem matching build/icon.ico */}
          <div className="w-7 h-7 rounded-md bg-gradient-to-b from-[#171c25] to-[#0c0f14] border border-[#d2af78]/50 flex items-center justify-center shadow-[0_0_10px_rgba(210,175,120,0.18)] shrink-0">
            <svg viewBox="0 0 24 24" className="w-4.5 h-4.5" fill="none">
              <circle cx="12" cy="12" r="5.5" stroke="#d2af78" strokeWidth="1.6" />
              <line x1="12" y1="2.5" x2="12" y2="7.5" stroke="#e4c591" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="12" y1="16.5" x2="12" y2="21.5" stroke="#e4c591" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="2.5" y1="12" x2="7.5" y2="12" stroke="#e4c591" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="16.5" y1="12" x2="21.5" y2="12" stroke="#e4c591" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="12" cy="12" r="1.7" fill="#22c55e" />
            </svg>
          </div>
          <div className="hidden sm:block leading-none">
            <div className="text-[11px] font-black tracking-[0.18em] text-[#e6d1a8] uppercase flex items-center gap-1.5">
              Tarkov Companion
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  gameMode === 'pve'
                    ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                    : 'bg-[#d2af78] shadow-[0_0_6px_rgba(210,175,120,0.9)]'
                }`}
              />
            </div>
            <div className="text-[9px] text-[#656e7d] uppercase tracking-[0.14em] mt-0.5">
              Tactical Desktop v1.0
            </div>
          </div>
        </div>

        <button
          onClick={() => setSearchOpen(true)}
          className="app-no-drag h-8 px-2.5 rounded-md bg-[#0b0e13]/90 hover:bg-[#161b24] border border-[#1f2632] hover:border-[#d2af78]/40 text-[#9aa2b1] hover:text-[#e6e2d6] transition-all flex items-center gap-2 text-xs min-w-[180px] lg:min-w-[270px]"
        >
          <Search className="w-3.5 h-3.5 text-[#d2af78] shrink-0" />
          <span className="flex-1 text-left truncate">Search items, quests, maps...</span>
          <kbd className="px-1.5 py-0.5 text-[9px] font-mono-num rounded bg-[#13171f] border border-[#2a3240] text-[#9aa2b1]">
            Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Right: Controls + Native Window Buttons */}
      <div className="flex items-center gap-2 h-full">
        {/* PvP / PvE Toggle */}
        <div className="app-no-drag flex items-center p-0.5 rounded-md bg-[#090b0f] border border-[#1f2632]">
          <button
            onClick={() => switchGameMode('regular')}
            className={`px-2.5 py-1 rounded text-[10px] font-black tracking-widest uppercase transition-all ${
              gameMode === 'regular'
                ? 'bg-[#d2af78] text-[#0b0d10] gold-glow'
                : 'text-[#9aa2b1] hover:text-[#e6e2d6]'
            }`}
          >
            PvP
          </button>
          <button
            onClick={() => switchGameMode('pve')}
            className={`px-2.5 py-1 rounded text-[10px] font-black tracking-widest uppercase transition-all ${
              gameMode === 'pve'
                ? 'bg-emerald-500 text-[#0b0d10] emerald-glow'
                : 'text-[#9aa2b1] hover:text-[#e6e2d6]'
            }`}
          >
            PvE
          </button>
        </div>

        {/* Player Level Stepper */}
        <div className="app-no-drag hidden md:flex items-center gap-1 h-8 px-2 rounded-md bg-[#0b0e13]/90 border border-[#1f2632]">
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#656e7d] mr-0.5">LVL</span>
          <button
            onClick={() => setLevel(profile.playerLevel - 1)}
            className="w-5 h-5 rounded hover:bg-[#1d232c] flex items-center justify-center text-[#9aa2b1] hover:text-[#e6e2d6]"
            title="Decrease player level"
          >
            <Minus className="w-3 h-3" />
          </button>
          <input
            type="number"
            min={1}
            max={79}
            value={profile.playerLevel}
            onChange={(e) => setLevel(Number.parseInt(e.target.value, 10) || 1)}
            className="w-7 bg-transparent text-center text-xs font-mono-num font-bold text-[#e6e2d6] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <button
            onClick={() => setLevel(profile.playerLevel + 1)}
            className="w-5 h-5 rounded hover:bg-[#1d232c] flex items-center justify-center text-[#9aa2b1] hover:text-[#e6e2d6]"
            title="Increase player level"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>

        {/* IC3 Quick Fee Discount Toggle */}
        <button
          onClick={() => setIcLevelQuick(icLevel >= 3 ? 0 : 3)}
          title="Toggle Intelligence Center Level 3 (-30% Flea Market fee discount)"
          className={`app-no-drag hidden xl:flex items-center gap-1 h-8 px-2.5 rounded-md border text-[11px] font-semibold transition-all ${
            icLevel >= 3
              ? 'bg-[#d2af78]/15 border-[#d2af78]/50 text-[#d2af78]'
              : 'bg-[#0b0e13]/90 border-[#1f2632] text-[#656e7d] hover:text-[#9aa2b1]'
          }`}
        >
          <Zap className="w-3 h-3" />
          <span>IC3 {icLevel >= 3 ? '-30%' : 'OFF'}</span>
        </button>

        {/* Price Refresh */}
        <button
          onClick={refreshLivePrices}
          disabled={refreshingPrices || loadingData}
          className="app-no-drag h-8 px-2.5 rounded-md bg-[#0b0e13]/90 hover:bg-[#161b24] border border-[#1f2632] hover:border-[#2d3542] text-[11px] flex items-center gap-1.5 transition-colors disabled:opacity-50"
          title="Refresh live Flea Market prices from json.tarkov.dev"
        >
          <RefreshCw
            className={`w-3 h-3 text-[#d2af78] ${refreshingPrices || loadingData ? 'animate-spin' : ''}`}
          />
          <span className="hidden lg:inline text-[#d4d0c5] font-mono-num">
            {loadingData
              ? 'Sync...'
              : refreshingPrices
                ? 'Updating...'
                : formatRelativeTime(bundle?.pricesUpdatedAt)}
          </span>
        </button>

        {bundle?.staleOffline && (
          <div
            className="app-no-drag h-8 px-2 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-semibold flex items-center gap-1"
            title="Using cached offline data"
          >
            <ShieldCheck className="w-3 h-3" />
            <span>Cached</span>
          </div>
        )}

        {/* Window Controls Divider + Native Buttons */}
        <div className="app-no-drag flex items-center h-full ml-1 pl-1 border-l border-[#1d232c]">
          <button
            onClick={() => bridge.windowToggleAlwaysOnTop()}
            title={isAlwaysOnTop ? 'Unpin window from top' : 'Pin window Always-on-Top'}
            className={`h-full w-10 flex items-center justify-center transition-colors ${
              isAlwaysOnTop
                ? 'text-[#d2af78] bg-[#d2af78]/15 hover:bg-[#d2af78]/25'
                : 'text-[#656e7d] hover:text-[#e6e2d6] hover:bg-white/5'
            }`}
          >
            <Pin className={`w-3.5 h-3.5 ${isAlwaysOnTop ? 'rotate-45' : ''} transition-transform`} />
          </button>
          <button
            onClick={() => bridge.windowMinimize()}
            title="Minimize"
            className="h-full w-10 flex items-center justify-center text-[#9aa2b1] hover:text-[#e6e2d6] hover:bg-white/5 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => bridge.windowToggleMaximize()}
            title={isMaximized ? 'Restore' : 'Maximize'}
            className="h-full w-10 flex items-center justify-center text-[#9aa2b1] hover:text-[#e6e2d6] hover:bg-white/5 transition-colors"
          >
            {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            onClick={() => bridge.windowClose()}
            title="Close"
            className="h-full w-11 flex items-center justify-center text-[#9aa2b1] hover:text-white hover:bg-[#dc2626] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
