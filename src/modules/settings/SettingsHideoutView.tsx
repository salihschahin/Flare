import { useEffect, useState } from 'react';
import {
  Camera,
  Download,
  FolderOpen,
  Home,
  Radio,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { getBridge } from '../../services/bridge';
import { useApp } from '../../state/AppContext';
import type { ScreenshotCleanupAction, ScreenshotCleanupScope } from '../../types/tarkov';
import { formatBytes } from '../../utils/screenshotCleanup';

export function SettingsHideoutView() {
  const {
    bundle,
    gameMode,
    profile,
    persistedState,
    updateProfile,
    setHideoutLevel,
    setTraderLevel,
    setCustomFolders,
    updateScreenshotCleanupConfig,
    screenshotCleanupStats,
    refreshScreenshotCleanupStats,
    runScreenshotCleanupNow,
    resetCurrentProfile,
    replacePersistedState,
    watcherStatus,
    setWatcherStatus,
    logWatcherStatus,
    setLogWatcherStatus,
    syncTasksFromEftLogs,
    showToast,
  } = useApp();
  const [confirmReset, setConfirmReset] = useState(false);
  const [syncingLogs, setSyncingLogs] = useState(false);
  const [cleaningScreenshots, setCleaningScreenshots] = useState(false);

  useEffect(() => {
    refreshScreenshotCleanupStats();
  }, [refreshScreenshotCleanupStats]);

  if (!bundle) return null;

  const cleanupCfg = persistedState.screenshotCleanup;

  const bridge = getBridge();
  const coreTraders = Object.values(bundle.traders).filter((t) =>
    ['prapor', 'therapist', 'skier', 'peacekeeper', 'mechanic', 'ragman', 'jaeger', 'ref'].includes(
      t.normalizedName
    )
  );

  const handleChooseFolder = async () => {
    const res = await bridge.chooseScreenshotsFolder();
    setWatcherStatus(res.status);
    if (res.changed) {
      setCustomFolders({ customScreenshotsDir: res.status.isCustom ? res.status.directory : null });
      showToast(`Watching ${res.status.directory}`, 'success');
    }
  };

  const handleResetFolder = async () => {
    const status = await bridge.resetScreenshotsFolder();
    setWatcherStatus(status);
    setCustomFolders({ customScreenshotsDir: null });
    showToast('Reset to default EFT Screenshots directory', 'info');
  };

  const handleChooseLogsFolder = async () => {
    const res = await bridge.chooseLogsFolder();
    setLogWatcherStatus(res.status);
    if (res.changed) {
      setCustomFolders({ customLogsDir: res.status.isCustom ? res.status.directory : null });
      showToast(`Watching logs at ${res.status.directory}`, 'success');
    }
  };

  const handleResetLogsFolder = async () => {
    const status = await bridge.resetLogsFolder();
    setLogWatcherStatus(status);
    setCustomFolders({ customLogsDir: null });
    showToast('Reset to auto-detected EFT Logs directory', 'info');
  };

  const handleExport = async () => {
    const res = await bridge.exportBackup(persistedState);
    if (res.ok) showToast(`Backup exported to ${res.filePath}`, 'success');
  };

  const handleImport = async () => {
    const res = await bridge.importBackup();
    if (res.ok && res.state) {
      replacePersistedState(res.state);
      const [ws, lws] = await Promise.all([
        bridge.getWatcherStatus(),
        bridge.getLogWatcherStatus(),
      ]);
      setWatcherStatus(ws);
      setLogWatcherStatus(lws);
      showToast(`Imported backup from ${res.filePath}`, 'success');
    } else if (!res.canceled && res.error) {
      showToast(`Import failed: ${res.error}`, 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto p-7 space-y-7 max-w-[1380px] mx-auto">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#f2ede0] tracking-tight">Hideout &amp; Settings</h1>
          <p className="text-xs text-[#8e98aa] mt-1">
            {gameMode === 'pve' ? 'PvE' : 'PvP'} profile, station levels, watchers, and backups
          </p>
        </div>
      </div>

      {/* Player Faction, Hideout Mgmt & Traders */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <section className="rounded-xl bg-[#111622] border border-[#1e2636] p-5 space-y-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#e5a95c] flex items-center gap-2">
            <Users className="w-4 h-4" /> PMC Profile ({gameMode === 'pve' ? 'PvE' : 'PvP'})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-[#656e7d] mb-1">
                PMC Level
              </label>
              <input
                type="number"
                min={1}
                max={79}
                value={profile.playerLevel}
                onChange={(e) =>
                  updateProfile((p) => ({
                    ...p,
                    playerLevel: Math.max(1, Math.min(79, Number.parseInt(e.target.value, 10) || 1)),
                  }))
                }
                className="w-full h-9 px-3 rounded bg-[#0b0d10] border border-[#2d3542] font-mono-num text-sm text-[#e6e2d6]"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-[#656e7d] mb-1">
                Faction
              </label>
              <div className="flex h-9 p-0.5 rounded bg-[#0b0d10] border border-[#2d3542]">
                {(['USEC', 'BEAR'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => updateProfile((p) => ({ ...p, faction: f }))}
                    className={`flex-1 rounded text-xs font-bold ${
                      profile.faction === f ? 'bg-[#d2af78] text-[#0b0d10]' : 'text-[#9aa2b1]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-[#656e7d] mb-1">
                Hideout Mgmt (0-51)
              </label>
              <input
                type="number"
                min={0}
                max={51}
                value={profile.hideoutManagementLevel}
                onChange={(e) =>
                  updateProfile((p) => ({
                    ...p,
                    hideoutManagementLevel: Math.max(
                      0,
                      Math.min(51, Number.parseInt(e.target.value, 10) || 0)
                    ),
                  }))
                }
                className="w-full h-9 px-3 rounded bg-[#0b0d10] border border-[#2d3542] font-mono-num text-sm text-[#e6e2d6]"
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="text-[10px] uppercase tracking-wider text-[#656e7d]">
              Trader Loyalty Levels (affects barter & craft input prices)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {coreTraders.map((t) => {
                const lvl = profile.traderLevels[t.id] ?? 1;
                return (
                  <div
                    key={t.id}
                    className="rounded bg-[#0b0d10] border border-[#1d232c] p-2 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center gap-2">
                      {t.imageLink && (
                        <img src={t.imageLink} alt="" className="w-6 h-6 rounded-full object-cover" />
                      )}
                      <span className="text-xs font-semibold text-[#e6e2d6] truncate">{t.name}</span>
                    </div>
                    <div className="flex gap-1">
                      {[1, 2, 3, 4].map((n) => (
                        <button
                          key={n}
                          onClick={() => setTraderLevel(t.id, n)}
                          className={`flex-1 py-0.5 rounded text-[10px] font-bold ${
                            lvl === n
                              ? 'bg-[#d2af78] text-[#0b0d10]'
                              : 'bg-[#13171d] text-[#656e7d] hover:text-[#e6e2d6]'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Screenshot Watcher + Backups */}
        <section className="space-y-4">
          <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-2">
              <Camera className="w-4 h-4" /> EFT Screenshot Position Watcher
            </h2>
            <p className="text-[11px] text-[#9aa2b1]">
              Watches your local Escape from Tarkov screenshots folder. Press your in-game{' '}
              <span className="text-[#ebe7dc] font-semibold">EFT Screenshot key</span> in raid to drop your live position &amp; heading pin on the map (100% ToS-safe).
            </p>
            <div className="rounded-lg bg-[#e5a95c]/10 border border-[#e5a95c]/30 px-3 py-2 text-[11px] text-[#d8cfc0] leading-relaxed">
              <span className="font-semibold text-[#f0be7a]">Tip — Avoid Windows PrintScreen conflict:</span>{' '}
              Windows often intercepts <kbd className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#2a3548] text-[#ebe7dc]">PrintScreen</kbd> for Snipping Tool. In Escape from Tarkov, open{' '}
              <span className="font-semibold text-[#ebe7dc]">Settings → Controls → Make Screenshot</span> and rebind it to another key (such as{' '}
              <kbd className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#2a3548] text-[#ebe7dc]">F12</kbd> or{' '}
              <kbd className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#2a3548] text-[#ebe7dc]">Scroll Lock</kbd>) so screenshots save cleanly for Flare.
            </div>
            <div className="rounded bg-[#0b0d10] border border-[#1d232c] px-3 py-2 text-[11px] font-mono-num text-[#e6e2d6] break-all">
              {watcherStatus?.directory ?? 'Not configured'}
            </div>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span
                className={`text-[11px] font-semibold ${
                  watcherStatus?.watching ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {watcherStatus?.watching
                  ? '● Watching live for new screenshots'
                  : `○ Not watching${watcherStatus?.error ? `: ${watcherStatus.error}` : ''}`}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={handleChooseFolder}
                  className="h-8 px-3 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs font-semibold text-[#e6e2d6] flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#d2af78]" /> Browse Folder
                </button>
                {watcherStatus?.isCustom && (
                  <button
                    onClick={handleResetFolder}
                    className="h-8 px-3 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs text-[#9aa2b1] flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Default
                  </button>
                )}
              </div>
            </div>

            {/* Interval Screenshot Dumping / Auto-Cleanup */}
            <div className="pt-3.5 border-t border-[#1e2636] space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-[#f2ede0]">Auto Screenshot Cleanup</span>
                  {screenshotCleanupStats && (
                    <span className="px-2 py-0.5 rounded-full bg-[#0b0e15] border border-[#1e2636] text-[10.5px] font-mono-num text-[#98a2b3]">
                      {screenshotCleanupStats.fileCount} EFT files · {formatBytes(screenshotCleanupStats.totalBytes)}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => updateScreenshotCleanupConfig({ enabled: !cleanupCfg.enabled })}
                  className={`h-7 px-3 rounded-lg border text-[11px] font-semibold transition-colors ${
                    cleanupCfg.enabled
                      ? 'bg-emerald-500/18 border-emerald-500/45 text-emerald-300'
                      : 'bg-[#0b0e15] border-[#263144] text-[#8e98aa] hover:text-[#ebe7dc]'
                  }`}
                >
                  {cleanupCfg.enabled ? 'Enabled' : 'Off'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="block text-[10.5px] text-[#8e98aa]">Dump Interval / Max Age</span>
                  <select
                    value={cleanupCfg.intervalMinutes}
                    onChange={(e) =>
                      updateScreenshotCleanupConfig({
                        intervalMinutes: Number.parseInt(e.target.value, 10) || 30,
                      })
                    }
                    className="w-full h-8.5 px-2.5 rounded-lg bg-[#0b0e15] border border-[#242e40] text-xs text-[#ebe7dc]"
                  >
                    <option value={5}>Every 5 minutes</option>
                    <option value={15}>Every 15 minutes</option>
                    <option value={30}>Every 30 minutes</option>
                    <option value={60}>Every 1 hour</option>
                    <option value={180}>Every 3 hours</option>
                    <option value={1440}>Every 24 hours</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[10.5px] text-[#8e98aa]">Keep Newest Screenshots</span>
                  <select
                    value={cleanupCfg.keepLatestCount}
                    onChange={(e) =>
                      updateScreenshotCleanupConfig({
                        keepLatestCount: Number.parseInt(e.target.value, 10) || 0,
                      })
                    }
                    className="w-full h-8.5 px-2.5 rounded-lg bg-[#0b0e15] border border-[#242e40] text-xs text-[#ebe7dc]"
                  >
                    <option value={0}>Keep none (dump all)</option>
                    <option value={1}>Keep latest 1</option>
                    <option value={3}>Keep latest 3</option>
                    <option value={5}>Keep latest 5</option>
                    <option value={10}>Keep latest 10</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[10.5px] text-[#8e98aa]">Target Files</span>
                  <select
                    value={cleanupCfg.scope}
                    onChange={(e) =>
                      updateScreenshotCleanupConfig({
                        scope: e.target.value as ScreenshotCleanupScope,
                      })
                    }
                    className="w-full h-8.5 px-2.5 rounded-lg bg-[#0b0e15] border border-[#242e40] text-xs text-[#ebe7dc]"
                  >
                    <option value="all">All EFT Screenshots</option>
                    <option value="raid_pins_only">Raid Pin Screenshots Only</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[10.5px] text-[#8e98aa]">Removal Action</span>
                  <select
                    value={cleanupCfg.action}
                    onChange={(e) =>
                      updateScreenshotCleanupConfig({
                        action: e.target.value as ScreenshotCleanupAction,
                      })
                    }
                    className="w-full h-8.5 px-2.5 rounded-lg bg-[#0b0e15] border border-[#242e40] text-xs text-[#ebe7dc]"
                  >
                    <option value="trash">Move to Recycle Bin (Safe)</option>
                    <option value="delete">Delete Permanently</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center justify-between flex-wrap gap-2 pt-0.5">
                <span className="text-[11px] text-[#7c869a]">
                  {screenshotCleanupStats?.lastCleanupAt
                    ? `Last cleaned ${new Date(screenshotCleanupStats.lastCleanupAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (${screenshotCleanupStats.lastDeletedCount} removed)`
                    : 'Only touches EFT-named screenshots — personal images are ignored.'}
                </span>
                <button
                  type="button"
                  disabled={
                    cleaningScreenshots ||
                    !watcherStatus?.exists ||
                    (screenshotCleanupStats?.eligibleCount ?? 0) === 0
                  }
                  onClick={async () => {
                    setCleaningScreenshots(true);
                    try {
                      await runScreenshotCleanupNow();
                    } finally {
                      setCleaningScreenshots(false);
                    }
                  }}
                  className="h-8 px-3 rounded-lg bg-[#161c28] hover:bg-[#1f2838] border border-[#283347] text-xs font-semibold text-[#ebe7dc] flex items-center gap-1.5 disabled:opacity-45 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 text-[#e5a95c]" />
                  <span>
                    {cleaningScreenshots
                      ? 'Cleaning...'
                      : `Clean Now${screenshotCleanupStats && screenshotCleanupStats.eligibleCount > 0 ? ` (${screenshotCleanupStats.eligibleCount})` : ''}`}
                  </span>
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-2">
              <Radio className="w-4 h-4" /> EFT Live Game Logs Watcher
            </h2>
            <p className="text-[11px] text-[#9aa2b1]">
              Monitors EFT&apos;s own local session logs (100% ToS-safe) to detect live raid state, map name, and accepted/completed quests automatically.
            </p>
            <div className="rounded bg-[#0b0d10] border border-[#1d232c] px-3 py-2 text-[11px] font-mono-num text-[#e6e2d6] break-all">
              {logWatcherStatus?.directory ?? 'Not detected'}
            </div>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span
                className={`text-[11px] font-semibold ${
                  logWatcherStatus?.watching ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {logWatcherStatus?.watching
                  ? '● Watching live game logs'
                  : `○ Not watching${logWatcherStatus?.error ? `: ${logWatcherStatus.error}` : ''}`}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={async () => {
                    setSyncingLogs(true);
                    try {
                      await syncTasksFromEftLogs();
                    } finally {
                      setSyncingLogs(false);
                    }
                  }}
                  disabled={syncingLogs}
                  className="h-8 px-3 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-xs font-semibold text-emerald-300 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingLogs ? 'animate-spin' : ''}`} /> Sync Quests
                </button>
                <button
                  onClick={handleChooseLogsFolder}
                  className="h-8 px-3 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs font-semibold text-[#e6e2d6] flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#d2af78]" /> Browse Folder
                </button>
                {logWatcherStatus?.isCustom && (
                  <button
                    onClick={handleResetLogsFolder}
                    className="h-8 px-3 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs text-[#9aa2b1] flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Auto
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#d2af78]">
              Local Profile Backup & Restore
            </h2>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleExport}
                className="h-9 px-3.5 rounded bg-[#d2af78] hover:bg-[#e4c591] text-[#0b0d10] text-xs font-bold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Export JSON Backup
              </button>
              <button
                onClick={handleImport}
                className="h-9 px-3.5 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#e6e2d6] text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-sky-400" /> Import JSON Backup
              </button>
              {!confirmReset ? (
                <button
                  onClick={() => setConfirmReset(true)}
                  className="h-9 px-3.5 rounded bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Reset {gameMode === 'pve' ? 'PvE' : 'PvP'}
                </button>
              ) : (
                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    onClick={() => {
                      resetCurrentProfile();
                      setConfirmReset(false);
                    }}
                    className="h-9 px-3 rounded bg-rose-600 text-white text-xs font-bold"
                  >
                    Confirm Wipe
                  </button>
                  <button
                    onClick={() => setConfirmReset(false)}
                    className="h-9 px-3 rounded bg-[#1a2029] text-[#9aa2b1] text-xs"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Hideout Station Levels Grid */}
      <section className="rounded-xl bg-[#111622] border border-[#1e2636] p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#e5a95c] flex items-center gap-2">
            <Home className="w-4 h-4" /> Hideout Station Levels
          </h2>
          <span className="text-xs text-[#8e98aa]">
            Automatically updates Keep-or-Sell items, unlocked crafts, and Intelligence Center 3 Flea discount.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {bundle.hideoutStations.map((station) => {
            const currentLvl = profile.hideoutLevels[station.id] ?? 0;
            const maxLvl = Math.max(...station.levels.map((l) => l.level), 1);
            return (
              <div
                key={station.id}
                className="rounded-xl bg-[#0b0e15] border border-[#1e2636] p-3 flex flex-col gap-2.5"
              >
                <div className="flex items-center gap-2.5">
                  {station.imageLink && (
                    <img
                      src={station.imageLink}
                      alt=""
                      className="w-8 h-8 object-contain rounded-lg bg-[#141a26] p-0.5 shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-[#ebe7dc] truncate">{station.name}</div>
                    <div className="text-[10.5px] text-[#667085]">
                      {currentLvl === 0 ? 'Not built' : `Level ${currentLvl} / ${maxLvl}`}
                    </div>
                  </div>
                </div>
                <div className="flex gap-1">
                  {[0, ...Array.from({ length: maxLvl }, (_, i) => i + 1)].map((lvl) => (
                    <button
                      key={lvl}
                      onClick={() => setHideoutLevel(station.id, lvl)}
                      className={`flex-1 py-1 rounded-md text-[10.5px] font-bold transition-colors ${
                        currentLvl === lvl
                          ? lvl === 0
                            ? 'bg-[#283245] text-[#ebe7dc]'
                            : 'bg-[#e5a95c] text-[#090b10]'
                          : 'bg-[#141a26] text-[#667085] hover:text-[#ebe7dc]'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
