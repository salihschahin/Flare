import { Camera, Compass, Radio } from 'lucide-react';
import { CORE_MODULES, FUTURE_MODULE_SLOTS } from '../modules/registry';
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

  return (
    <aside className="w-16 lg:w-56 shrink-0 border-r border-[#1d232c] bg-gradient-to-b from-[#0e1218] to-[#0a0d11] flex flex-col justify-between select-none">
      <nav className="p-2.5 space-y-1">
        <div className="hidden lg:block px-2.5 pt-1 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#5e6878]">
          Ground Level
        </div>
        {CORE_MODULES.map((mod) => {
          const Icon = mod.icon;
          const isActive = activeView === mod.id;
          return (
            <button
              key={mod.id}
              onClick={() => setActiveView(mod.id)}
              title={mod.label}
              className={`relative w-full flex items-center gap-3 px-2.5 py-2.5 rounded-md text-left transition-all border overflow-hidden ${
                isActive
                  ? 'bg-gradient-to-r from-[#d2af78]/18 via-[#d2af78]/8 to-transparent border-[#d2af78]/35 text-[#f0e4cb]'
                  : 'border-transparent text-[#9aa2b1] hover:text-[#e6e2d6] hover:bg-[#151a22]'
              }`}
            >
              {isActive && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#d2af78] shadow-[0_0_10px_rgba(210,175,120,0.9)]" />
              )}
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#d2af78]' : 'text-[#656e7d]'}`} />
              <div className="hidden lg:block min-w-0">
                <div className="text-xs font-semibold tracking-wide truncate">{mod.label}</div>
                <div className="text-[10px] text-[#656e7d] truncate">{mod.shortDesc}</div>
              </div>
            </button>
          );
        })}

        <div className="hidden lg:block px-2.5 pt-5 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#5e6878]">
          Expansion Slots
        </div>
        <div className="hidden lg:block space-y-1">
          {FUTURE_MODULE_SLOTS.slice(0, 3).map((slot) => {
            const Icon = slot.icon;
            return (
              <div
                key={slot.id}
                className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[#4d5563] border border-dashed border-[#1f2632]/80 bg-[#0b0e13]/40"
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px] truncate flex-1">{slot.label}</span>
                <span className="text-[9px] uppercase tracking-wider px-1 py-0.5 rounded bg-[#13171d] text-[#656e7d]">
                  Soon
                </span>
              </div>
            );
          })}
        </div>
      </nav>

      {/* Live Raid + Screenshot Watcher Telemetry Cards */}
      <div className="p-2.5 border-t border-[#1d232c] space-y-2">
        <button
          onClick={() => setActiveView('live')}
          className="w-full tactical-card rounded-md border border-[#1f2632] hover:border-emerald-500/45 px-2.5 py-2 flex items-center gap-2 text-left transition-colors"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              liveGameState.phase === 'in_raid'
                ? 'bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                : liveGameState.phase === 'matching' || liveGameState.phase === 'loading_map' || liveGameState.phase === 'starting'
                  ? 'bg-amber-400 animate-pulse'
                  : liveGameState.phase === 'menus'
                    ? 'bg-sky-400'
                    : 'bg-[#5e6878]'
            }`}
          />
          <div className="hidden lg:block min-w-0 flex-1">
            <div className="text-[10.5px] font-bold text-[#e6e2d6] truncate uppercase tracking-wide">
              {liveGameState.phase === 'in_raid'
                ? `In Raid${liveGameState.mapKey ? ` · ${liveGameState.mapKey}` : ''}`
                : liveGameState.phase === 'matching'
                  ? 'Matching...'
                  : liveGameState.phase === 'loading_map'
                    ? 'Loading Map...'
                    : liveGameState.phase === 'starting'
                      ? 'Starting Raid...'
                      : liveGameState.phase === 'menus'
                        ? 'In Stash / Menus'
                        : 'EFT Offline'}
            </div>
          </div>
          <Radio className="w-3.5 h-3.5 text-[#656e7d] lg:hidden shrink-0" />
        </button>

        <div className="tactical-card rounded-md border border-[#1f2632] p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                watcherStatus?.watching
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                  : watcherStatus?.exists
                    ? 'bg-amber-400'
                    : 'bg-[#656e7d]'
              }`}
            />
            <div className="hidden lg:block min-w-0">
              <div className="text-[11px] font-bold text-[#e6e2d6] truncate">
                {watcherStatus?.watching ? 'Watcher Active' : 'Watcher Inactive'}
              </div>
              <div className="text-[10px] text-[#656e7d] truncate" title={watcherStatus?.directory}>
                {watcherStatus?.watching ? 'Press PrintScreen in raid' : watcherStatus?.error ?? 'Check folder in Config'}
              </div>
            </div>
            <Camera className="w-3.5 h-3.5 text-[#9aa2b1] lg:hidden shrink-0" />
          </div>

          {activePin && (
            <button
              onClick={() => {
                if (activePin.suggestedMapKey) {
                  navigateToMap({ mapKey: activePin.suggestedMapKey, position: activePin.position });
                } else {
                  setActiveView('maps');
                }
              }}
              className="hidden lg:flex w-full items-center gap-2 px-2 py-1.5 rounded bg-[#d2af78]/12 hover:bg-[#d2af78]/22 border border-[#d2af78]/35 text-[10px] text-[#e4c591] transition-colors"
            >
              <Compass className="w-3 h-3 shrink-0 text-[#d2af78]" />
              <span className="font-mono-num truncate">
                X:{activePin.position.x.toFixed(0)} Z:{activePin.position.z.toFixed(0)}
              </span>
            </button>
          )}

          <button
            onClick={async () => {
              const pins = await loadLatestScreenshots();
              if (pins[0]?.suggestedMapKey) {
                navigateToMap({ mapKey: pins[0].suggestedMapKey, position: pins[0].position });
              }
            }}
            className="hidden lg:flex w-full items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-[#1a202b] hover:bg-[#232b38] border border-[#2d3646] text-[10px] font-semibold text-[#e6e2d6] transition-colors"
          >
            <Camera className="w-3 h-3 text-[#d2af78]" />
            <span>Load Latest Pin</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
