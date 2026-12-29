import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { FlareLogo } from './components/FlareLogo';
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
import { scanTasksScreenshot } from './utils/questScreenshotScanner';

function AppShell() {
  const { activeView, setActiveView, bundle, loadingData, dataError, refreshAllData, gameMode, toast } = useApp();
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

  // Headless automated Tasks Screenshot Scanner audit (active ONLY when launched with --audit-tasks)
  useEffect(() => {
    if (!window.location.search.includes('auditTasks=1') || !bundle || auditStartedRef.current) return;
    auditStartedRef.current = true;
    (async () => {
      try {
        const files = ((window as unknown as { __AUDIT_TASKS_FILES__?: Array<{ path: string; label: string }> }).__AUDIT_TASKS_FILES__) ?? [];
        const bridge = getBridge();
        console.log(`[audit-tasks] START files=${files.length} tasks=${bundle.tasks.length}`);
        for (const f of files) {
          const dataUrl = await bridge.readScreenshotAsDataUrl(f.path);
          if (!dataUrl) {
            console.log(`[audit-tasks] FILE ${f.label} -> READ_FAILED`);
            continue;
          }
          const res = await scanTasksScreenshot({
            dataUrl,
            tasks: bundle.tasks,
            traders: bundle.traders,
            scanMode: 'auto',
          });
          console.log(
            `[audit-tasks] FILE ${f.label} kind=${res.screenKind} ${res.imageWidth}x${res.imageHeight} rows=${res.rowsDetected} matched=${res.matches.length} op=${res.operationalMatches.length} unlisted=${res.unlistedMatches.length} story=${res.storyChapter ? res.storyChapter.title : 'none'}`
          );
          if (res.operationalMatches.length > 0) {
            console.log(
              `[audit-tasks]   OPERATIONAL: ${res.operationalMatches.map((o) => `${o.title}[${o.cadence},${o.detectedStatus},${o.timeLabel ?? 'no-timer'}]`).join(', ')}`
            );
          }
          if (res.storyChapter) {
            console.log(
              `[audit-tasks]   STORY: ${res.storyChapter.title} (${res.storyChapter.detectedStatus}, conf=${res.storyChapter.confidence}) main=${res.storyChapter.mainObjectives.length} opt=${res.storyChapter.optionalObjectives.length}`
            );
            for (const o of res.storyChapter.mainObjectives) {
              console.log(`[audit-tasks]     MAIN[${o.completed ? 'x' : ' '}]: ${o.text}`);
            }
            for (const o of res.storyChapter.optionalObjectives) {
              console.log(`[audit-tasks]     OPT[${o.completed ? 'x' : ' '}]: ${o.text}`);
            }
          }
          if (res.matches.length > 0) {
            console.log(
              `[audit-tasks]   MATCHED: ${res.matches.map((m) => `${m.taskName}[${m.detectedStatus},${m.confidence}]`).join(', ')}`
            );
          }
          if (res.unlistedMatches.length > 0) {
            console.log(
              `[audit-tasks]   UNLISTED: ${res.unlistedMatches.map((u) => `${u.rawTitle}[${u.detectedStatus}]`).join(', ')}`
            );
          }
          console.log(`[audit-tasks]   RAW: ${res.rawLines.join(' || ').slice(0, 600)}`);
        }
        console.log('[audit-tasks] DONE OK');
      } catch (err) {
        console.log(`[audit-tasks] DONE ERROR ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [bundle]);

  // Headless real-Chromium DOM scroll verification (active ONLY when launched with --audit-scroll)
  useEffect(() => {
    if (!window.location.search.includes('auditScroll=1') || !bundle || auditStartedRef.current) return;
    auditStartedRef.current = true;
    (async () => {
      try {
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        setActiveView('quests');
        await wait(250);
        const itemsBtn = Array.from(document.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Items & Keys')
        );
        if (!itemsBtn) throw new Error('Items & Keys tab button not found');
        itemsBtn.click();
        await wait(250);
        const allBtn = Array.from(document.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('All Remaining Quests')
        );
        if (allBtn) {
          allBtn.click();
          await wait(250);
        }
        const scrollEl = document.querySelector('[data-testid="quest-items-scroll"]') as HTMLElement | null;
        if (!scrollEl) throw new Error('quest-items-scroll element not found');
        const style = window.getComputedStyle(scrollEl);
        const beforeTop = scrollEl.scrollTop;
        scrollEl.scrollTop = 400;
        const afterTop = scrollEl.scrollTop;
        console.log(
          `[audit-scroll] QuestItemsChecklist clientHeight=${scrollEl.clientHeight} scrollHeight=${scrollEl.scrollHeight} overflowY=${style.overflowY} scrollTop=${beforeTop}->${afterTop}`
        );
        if (scrollEl.scrollHeight <= scrollEl.clientHeight || afterTop <= 0) {
          throw new Error(
            `Not scrollable! clientHeight=${scrollEl.clientHeight}, scrollHeight=${scrollEl.scrollHeight}, afterTop=${afterTop}`
          );
        }
        console.log('[audit-scroll] DONE OK');
      } catch (err) {
        console.log(`[audit-scroll] DONE ERROR ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [bundle, setActiveView]);

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden bg-[#090b10] text-[#ebe7dc] ${
        winState.isMaximized ? '' : 'border border-[#1e2636]'
      }`}
    >
      <TopCommandBar isMaximized={winState.isMaximized} isAlwaysOnTop={winState.isAlwaysOnTop} />
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <SidebarNav />
        <main className="flex-1 min-h-0 overflow-hidden relative tactical-bg">
          {loadingData && !bundle ? (
            <div className="h-full flex flex-col items-center justify-center gap-5 text-center px-6">
              <FlareLogo size="lg" pulse />
              <div className="space-y-1.5">
                <div className="text-base font-bold text-[#f2ede0] tracking-tight">
                  Launching Flare
                </div>
                <div className="text-xs text-[#98a2b3]">
                  Syncing {gameMode === 'pve' ? 'PvE' : 'PvP'} market & quest data from json.tarkov.dev...
                </div>
                <div className="text-[11px] text-[#667085] max-w-sm">
                  Items, live Flea prices, quests, maps, hideout, crafts, and barters are cached locally for instant startup.
                </div>
              </div>
            </div>
          ) : dataError && !bundle ? (
            <div className="h-full flex flex-col items-center justify-center gap-4 text-center px-6">
              <div className="w-12 h-12 rounded-full bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="max-w-md">
                <div className="text-sm font-bold text-[#ebe7dc]">Failed to load Tarkov data</div>
                <div className="text-xs text-[#98a2b3] mt-1">{dataError}</div>
              </div>
              <button
                onClick={refreshAllData}
                className="h-9 px-4 rounded-lg bg-[#e5a95c] text-[#090b10] text-xs font-bold flex items-center gap-2 hover:bg-[#f0be7a]"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Sync
              </button>
            </div>
          ) : (
            <div className="h-full min-h-0 overflow-y-auto">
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
          className={`fixed bottom-5 right-5 z-[9999] px-4 py-2.5 rounded-xl border text-xs font-semibold shadow-2xl transition-all ${
            toast.tone === 'success'
              ? 'bg-[#0f1f18] border-emerald-500/50 text-emerald-300'
              : toast.tone === 'warning'
                ? 'bg-[#211a0c] border-amber-500/50 text-amber-300'
                : toast.tone === 'error'
                  ? 'bg-[#241013] border-rose-500/50 text-rose-300'
                  : 'bg-[#121721] border-[#e5a95c]/50 text-[#ebe7dc]'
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
