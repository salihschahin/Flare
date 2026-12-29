import { useState } from 'react';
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
import { FUTURE_MODULE_SLOTS } from '../registry';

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

  if (!bundle) return null;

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
    <div className="h-full overflow-y-auto p-5 space-y-6 max-w-[1380px] mx-auto">
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
          {gameMode === 'pve' ? 'PvE Profile & App Configuration' : 'PvP Profile & App Configuration'}
        </div>
        <h1 className="text-xl font-bold text-[#e6e2d6] tracking-tight">Hideout & Settings</h1>
      </div>

      {/* Player Faction, Hideout Mgmt & Traders */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-2">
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
              Watches your local Escape from Tarkov screenshots folder. Press <kbd className="px-1 py-0.5 rounded bg-[#0b0d10] border border-[#2d3542] text-[#e6e2d6]">PrintScreen</kbd> in raid to drop your live position & heading pin on the map (100% ToS-safe).
            </p>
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
      <section className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-2">
            <Home className="w-4 h-4" /> Hideout Station Levels
          </h2>
          <span className="text-[11px] text-[#9aa2b1]">
            Automatically updates Keep-or-Sell items, unlocked crafts, and Intelligence Center 3 Flea Fee discount.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {bundle.hideoutStations.map((station) => {
            const currentLvl = profile.hideoutLevels[station.id] ?? 0;
            const maxLvl = Math.max(...station.levels.map((l) => l.level), 1);
            return (
              <div
                key={station.id}
                className="rounded-md bg-[#0b0d10] border border-[#1d232c] p-2.5 flex flex-col gap-2"
              >
                <div className="flex items-center gap-2.5">
                  {station.imageLink && (
                    <img
                      src={station.imageLink}
                      alt=""
                      className="w-8 h-8 object-contain rounded bg-[#13171d] p-0.5 shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-[#e6e2d6] truncate">{station.name}</div>
                    <div className="text-[10px] text-[#656e7d]">
                      {currentLvl === 0 ? 'Not built' : `Built Level ${currentLvl} / ${maxLvl}`}
                    </div>
                  </div>
                </div>
                <div className="flex gap-1">
                  {[0, ...Array.from({ length: maxLvl }, (_, i) => i + 1)].map((lvl) => (
                    <button
                      key={lvl}
                      onClick={() => setHideoutLevel(station.id, lvl)}
                      className={`flex-1 py-1 rounded text-[10px] font-bold transition-colors ${
                        currentLvl === lvl
                          ? lvl === 0
                            ? 'bg-[#2d3542] text-[#e6e2d6]'
                            : 'bg-[#d2af78] text-[#0b0d10]'
                          : 'bg-[#13171d] text-[#656e7d] hover:text-[#e6e2d6]'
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

      {/* Modular Expansion Architecture Preview */}
      <section className="rounded-lg bg-[#13171d] border border-dashed border-[#2d3542] p-4 space-y-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#9aa2b1]">
            Ready-to-Build Expansion Slots
          </h2>
          <p className="text-[11px] text-[#656e7d] mt-0.5">
            Registered in <code className="text-[#d2af78]">src/modules/registry.ts</code> — new tools plug directly into the sidebar and shared data/profile context.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {FUTURE_MODULE_SLOTS.map((slot) => {
            const Icon = slot.icon;
            return (
              <div
                key={slot.id}
                className="rounded-md bg-[#0b0d10] border border-[#1d232c] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <Icon className="w-4 h-4 text-[#d2af78]/70" />
                  <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#13171d] text-[#656e7d]">
                    {slot.etaLabel}
                  </span>
                </div>
                <div className="text-xs font-bold text-[#e6e2d6]">{slot.label}</div>
                <div className="text-[10px] text-[#656e7d] leading-snug">{slot.description}</div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
