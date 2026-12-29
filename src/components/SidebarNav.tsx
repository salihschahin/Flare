import { Camera, Compass, Radio } from 'lucide-react';
import { CORE_MODULES } from '../modules/registry';
import { useApp } from '../state/AppContext';

export function SidebarNav() {
  const {
    activeView,
    setActiveView,
    watcherStatus,
    liveGameState,
    activePin,
    loadLatestScreenshots,
    navigateToMap,
  } = useApp();

  const liveLabel =
    liveGameState.phase === 'in_raid'
      ? `In Raid${liveGameState.mapKey ? ` · ${liveGameState.mapKey}` : ''}`
      : liveGameState.phase === 'matching'
        ? 'Matching...'
        : liveGameState.phase === 'loading_map'
          ? 'Loading Map...'
          : liveGameState.phase === 'starting'
            ? 'Starting Raid...'
            : liveGameState.phase === 'menus'
              ? 'In Stash'
              : 'EFT Offline';

  return (
    <aside className="w-16 lg:w-52 shrink-0 border-r border-[#1b2230] bg-[#0c1017] flex flex-col justify-between select-none">
      <nav className="px-2.5 py-4 space-y-1">
        {CORE_MODULES.map((mod) => {
          const Icon = mod.icon;
          const isActive = activeView === mod.id;
          return (
            <button
              key={mod.id}
              onClick={() => setActiveView(mod.id)}
              title={mod.shortDesc}
              className={`relative w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                isActive
                  ? 'bg-[#e5a95c]/14 text-[#f5e7cf]'
                  : 'text-[#8e98aa] hover:text-[#ebe7dc] hover:bg-[#141a25]'
              }`}
            >
              {isActive && (
                <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-[#e5a95c]" />
              )}
              <Icon
                className={`w-[17px] h-[17px] shrink-0 ${
                  isActive ? 'text-[#e5a95c]' : 'text-[#667085]'
                }`}
              />
              <span className="hidden lg:block text-[13px] font-medium truncate">{mod.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Unified Calm Status Footer */}
      <div className="p-3 border-t border-[#1b2230]">
        <div className="rounded-xl bg-[#10151f] border border-[#1c2432] p-2 space-y-1">
          <button
            onClick={() => setActiveView('live')}
            title={`Live status: ${liveLabel}`}
            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#171f2e] flex items-center gap-2.5 text-left transition-colors"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                liveGameState.phase === 'in_raid'
                  ? 'bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                  : liveGameState.phase === 'matching' ||
                      liveGameState.phase === 'loading_map' ||
                      liveGameState.phase === 'starting'
                    ? 'bg-amber-400 animate-pulse'
                    : liveGameState.phase === 'menus'
                      ? 'bg-sky-400'
                      : 'bg-[#566073]'
              }`}
            />
            <span className="hidden lg:block text-xs font-medium text-[#d8d3c8] truncate flex-1">
              {liveLabel}
            </span>
            <Radio className="w-3.5 h-3.5 text-[#667085] lg:hidden shrink-0" />
          </button>

          <div className="flex items-center gap-1">
            <button
              onClick={() => {
                if (activePin?.suggestedMapKey) {
                  navigateToMap({ mapKey: activePin.suggestedMapKey, position: activePin.position });
                } else {
                  setActiveView('maps');
                }
              }}
              title={
                activePin
                  ? `Jump to latest pin X:${activePin.position.x.toFixed(0)} Z:${activePin.position.z.toFixed(0)}`
                  : watcherStatus?.watching
                    ? `Watching ${watcherStatus.directory}`
                    : watcherStatus?.error ?? 'Check Screenshots folder in Settings'
              }
              className="flex-1 min-w-0 px-2 py-1.5 rounded-lg hover:bg-[#171f2e] flex items-center gap-2.5 text-left transition-colors"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  watcherStatus?.watching
                    ? 'bg-emerald-400'
                    : watcherStatus?.exists
                      ? 'bg-amber-400'
                      : 'bg-[#566073]'
                }`}
              />
              {activePin ? (
                <span className="hidden lg:flex items-center gap-1 text-[11px] font-mono-num text-[#e5a95c] truncate">
                  <Compass className="w-3 h-3 shrink-0" />
                  {activePin.position.x.toFixed(0)}, {activePin.position.z.toFixed(0)}
                </span>
              ) : (
                <span className="hidden lg:block text-xs text-[#8e98aa] truncate">
                  {watcherStatus?.watching ? 'Pin Watcher' : 'Watcher Off'}
                </span>
              )}
            </button>

            <button
              onClick={async () => {
                const pins = await loadLatestScreenshots();
                if (pins[0]?.suggestedMapKey) {
                  navigateToMap({ mapKey: pins[0].suggestedMapKey, position: pins[0].position });
                }
              }}
              title="Load latest raid screenshot pin"
              className="hidden lg:flex w-7 h-7 rounded-lg hover:bg-[#1c2536] items-center justify-center text-[#8e98aa] hover:text-[#e5a95c] transition-colors shrink-0"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
