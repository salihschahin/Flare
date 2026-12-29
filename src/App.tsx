import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { SidebarNav } from './components/SidebarNav';
import { TopCommandBar } from './components/TopCommandBar';
import { DashboardView } from './modules/dashboard/DashboardView';
import { EconomyView } from './modules/economy/EconomyView';
import { LiveRaidView } from './modules/live/LiveRaidView';
import { MapsView } from './modules/maps/MapsView';
import { QuestsView } from './modules/quests/QuestsView';
import { SettingsHideoutView } from './modules/settings/SettingsHideoutView';
import { StashScannerView } from './modules/stash/StashScannerView';
import { getBridge } from './services/bridge';
import { AppProvider, useApp } from './state/AppContext';
import { buildStashItemIndex } from './utils/stashMatcher';
import { scanStashImage, type StashScanMode } from './utils/stashScanner';

function AppShell() {
  const { activeView, bundle, loadingData, dataError, refreshAllData, gameMode, toast } = useApp();
  const [winState, setWinState] = useState({ isMaximized: false, isAlwaysOnTop: false });
  const auditStartedRef = useRef(false);

  useEffect(() => {
    const bridge = getBridge();
    bridge.windowGetState().then(setWinState).catch(() => {});
    return bridge.onWindowStateChanged(setWinState);
  }, []);

  // Headless automated Stash Scanner audit (active ONLY when launched with --audit-stash)
  useEffect(() => {
    if (!window.location.search.includes('auditStash=1') || !bundle || auditStartedRef.current) return;
    auditStartedRef.current = true;
    (async () => {
      try {
        const files = ((window as unknown as { __AUDIT_STASH_FILES__?: Array<{ path: string; mode: StashScanMode; label: string }> }).__AUDIT_STASH_FILES__) ?? [];
        const bridge = getBridge();
        const index = buildStashItemIndex(bundle.items);
        console.log(`[audit-stash] START files=${files.length} catalog=${index.length}`);
        for (const f of files) {
          const dataUrl = await bridge.readScreenshotAsDataUrl(f.path);
          if (!dataUrl) {
            console.log(`[audit-stash] FILE ${f.label} -> READ_FAILED (${f.path})`);
            continue;
          }
          const res = await scanStashImage({ dataUrl, scanMode: f.mode, index });
          const matched = res.entries.filter((e) => e.item && e.matchConfidence >= 0.48);
          const reviews = res.entries.filter((e) => !e.item || e.matchConfidence < 0.48);
          const gridDesc = res.detectedGrids.map((g) => g.label).join(' | ');
          const matchedNames = matched.map((e) => `${e.item!.shortName}(${e.tile.wSlots}x${e.tile.hSlots}${e.qty > 1 ? ` x${e.qty}` : ''})`).join(', ');
          const reviewDesc = reviews.map((e) => `"${e.ocrText}"(${e.tile.wSlots}x${e.tile.hSlots})`).join(', ');
          console.log(`[audit-stash] FILE ${f.label} [${f.mode}] ${res.imageWidth}x${res.imageHeight} grids=[${gridDesc}] slots=${res.entries.length} matched=${matched.length} reviews=${reviews.length}`);
          console.log(`[audit-stash]   MATCHED: ${matchedNames.slice(0, 1800)}`);
          if (reviews.length > 0) {
            console.log(`[audit-stash]   REVIEWS: ${reviewDesc.slice(0, 600)}`);
          }
          // Check PP ammo explicitly for ammo page
          if (f.label.includes('Ammo')) {
            const ppEntries = res.entries.filter((e) => e.item?.shortName === 'PP' || (e.tile.row === 0 && e.tile.col >= 5 && e.tile.col <= 7));
            console.log(`[audit-stash]   ROW0_5_7: ${ppEntries.map((e) => `c${e.tile.col}:ocr="${e.ocrText}"->${e.item?.shortName ?? 'NONE'}(qty=${e.qty},conf=${e.matchConfidence},vis=${e.visualConfidence ?? 0})`).join(' | ')}`);
          }
        }
        console.log('[audit-stash] DONE OK');
      } catch (err) {
        console.log(`[audit-stash] DONE ERROR ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [bundle]);

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden bg-[#0a0c10] text-[#e6e2d6] ${
        winState.isMaximized ? '' : 'border border-[#232b36]'
      }`}
    >
      <TopCommandBar isMaximized={winState.isMaximized} isAlwaysOnTop={winState.isAlwaysOnTop} />
      <div className="flex-1 flex overflow-hidden">
        <SidebarNav />
        <main className="flex-1 overflow-hidden relative tactical-bg">
          {loadingData && !bundle ? (
            <div className="h-full flex flex-col items-center justify-center gap-4 text-center px-6">
              <div className="relative w-16 h-16 rounded-xl bg-gradient-to-b from-[#171c25] to-[#0c0f14] border border-[#d2af78]/50 flex items-center justify-center shadow-[0_0_28px_rgba(210,175,120,0.2)]">
                <svg viewBox="0 0 24 24" className="w-9 h-9 animate-pulse" fill="none">
                  <circle cx="12" cy="12" r="5.5" stroke="#d2af78" strokeWidth="1.5" />
                  <line x1="12" y1="2.5" x2="12" y2="7.5" stroke="#e4c591" strokeWidth="1.5" strokeLinecap="round" />
                  <line x1="12" y1="16.5" x2="12" y2="21.5" stroke="#e4c591" strokeWidth="1.5" strokeLinecap="round" />
                  <line x1="2.5" y1="12" x2="7.5" y2="12" stroke="#e4c591" strokeWidth="1.5" strokeLinecap="round" />
                  <line x1="16.5" y1="12" x2="21.5" y2="12" stroke="#e4c591" strokeWidth="1.5" strokeLinecap="round" />
                  <circle cx="12" cy="12" r="1.8" fill="#22c55e" />
                </svg>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-black uppercase tracking-[0.2em] text-[#d2af78]">
                  Establishing Uplink
                </div>
                <div className="text-sm font-semibold text-[#e6e2d6]">
                  Syncing {gameMode === 'pve' ? 'PvE' : 'PvP'} intel from json.tarkov.dev...
                </div>
                <div className="text-xs text-[#656e7d] max-w-sm">
                  Items, live Flea prices, quests, maps, hideout, crafts, and barters. Cached locally for instant launch.
                </div>
              </div>
            </div>
          ) : dataError && !bundle ? (
            <div className="h-full flex flex-col items-center justify-center gap-4 text-center px-6">
              <div className="w-12 h-12 rounded-full bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="max-w-md">
                <div className="text-sm font-bold text-[#e6e2d6]">Failed to load Tarkov data</div>
                <div className="text-xs text-[#9aa2b1] mt-1">{dataError}</div>
              </div>
              <button
                onClick={refreshAllData}
                className="h-9 px-4 rounded bg-[#d2af78] text-[#0b0d10] text-xs font-bold flex items-center gap-2 hover:bg-[#e4c591]"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Sync
              </button>
            </div>
          ) : (
            <div className="h-full overflow-y-auto">
              {activeView === 'dashboard' && <DashboardView />}
              {activeView === 'live' && (
                <div className="h-full">
                  <LiveRaidView />
                </div>
              )}
              {activeView === 'economy' && (
                <div className="h-full">
                  <EconomyView />
                </div>
              )}
              {activeView === 'stash' && (
                <div className="h-full">
                  <StashScannerView />
                </div>
              )}
              {activeView === 'maps' && (
                <div className="h-full">
                  <MapsView />
                </div>
              )}
              {activeView === 'quests' && (
                <div className="h-full">
                  <QuestsView />
                </div>
              )}
              {activeView === 'settings' && (
                <div className="h-full">
                  <SettingsHideoutView />
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <GlobalSearchModal />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-[9999] px-4 py-2.5 rounded-md border text-xs font-semibold shadow-2xl transition-all ${
            toast.tone === 'success'
              ? 'bg-[#0f1f18] border-emerald-500/50 text-emerald-300'
              : toast.tone === 'warning'
                ? 'bg-[#211a0c] border-amber-500/50 text-amber-300'
                : toast.tone === 'error'
                  ? 'bg-[#241013] border-rose-500/50 text-rose-300'
                  : 'bg-[#13171d] border-[#d2af78]/50 text-[#e6e2d6]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
export default App;
