import { ArrowRightLeft, Navigation, X } from 'lucide-react';
import { useApp } from '../../state/AppContext';
import type { TarkovMap, Vec3 } from '../../types/tarkov';
import { classifyExtract } from '../../utils/mapIcons';
import { getCanonicalMapKey, getInteractiveMapConfig } from '../../utils/mapProjection';

interface ExtractsTransitsDrawerProps {
  mapEntity: TarkovMap;
  onClose: () => void;
  onFocusPosition: (pos: Vec3) => void;
  onSelectMapKey: (mapKey: string) => void;
}

export function ExtractsTransitsDrawer({
  mapEntity,
  onClose,
  onFocusPosition,
  onSelectMapKey,
}: ExtractsTransitsDrawerProps) {
  const { bundle } = useApp();
  if (!bundle) return null;

  const mapsById = new Map(bundle.maps.map((m) => [m.id, m]));

  return (
    <div className="w-[380px] shrink-0 h-full border-l border-[#1d232c] bg-[#0e1116] flex flex-col overflow-hidden">
      <div className="shrink-0 px-4 py-3 border-b border-[#1d232c] bg-[#13171d] flex items-center justify-between">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
            Exfil & Transit Reference
          </div>
          <div className="text-sm font-bold text-[#e6e2d6]">{mapEntity.name}</div>
        </div>
        <button onClick={onClose} className="p-1.5 rounded hover:bg-[#1a2029] text-[#9aa2b1]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
        {/* Map-to-Map Transits */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
            <ArrowRightLeft className="w-3.5 h-3.5" /> Transits from {mapEntity.name} ({mapEntity.transits.length})
          </h3>
          {mapEntity.transits.length === 0 ? (
            <div className="text-xs text-[#656e7d] px-2">No transits available from this location.</div>
          ) : (
            <div className="space-y-1.5">
              {mapEntity.transits.map((tr) => {
                const target = mapsById.get(tr.targetMapId);
                const targetKey = target ? getCanonicalMapKey(target.normalizedName) : null;
                const canJump = Boolean(targetKey && getInteractiveMapConfig(targetKey));
                return (
                  <div
                    key={tr.id}
                    className="rounded-md bg-[#13171d] border border-sky-500/25 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#e6e2d6] truncate">
                        → {target?.name ?? 'Unknown Map'}
                      </div>
                      <div className="text-[10px] text-[#9aa2b1] truncate">{tr.description}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onFocusPosition(tr.position)}
                        className="px-2 py-1 rounded bg-[#1a2029] hover:bg-[#252d3a] text-[10px] text-[#e6e2d6]"
                        title="Show transit on map"
                      >
                        <Navigation className="w-3 h-3" />
                      </button>
                      {canJump && targetKey && (
                        <button
                          onClick={() => onSelectMapKey(targetKey)}
                          className="px-2 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-[10px] font-semibold text-sky-300"
                        >
                          Open
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* All Extracts */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
            All Extraction Points ({mapEntity.extracts.length})
          </h3>
          <div className="space-y-1.5">
            {mapEntity.extracts.map((ex) => {
              const reqItem = ex.transferItemId ? bundle.items[ex.transferItemId] : null;
              const meta = classifyExtract(ex, mapEntity.switches);
              return (
                <button
                  key={ex.id}
                  onClick={() => onFocusPosition(ex.position)}
                  className="w-full rounded-md bg-[#13171d] hover:bg-[#1a2029] border border-[#1d232c] p-2.5 text-left space-y-1 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-5 h-5 rounded flex items-center justify-center shrink-0"
                        style={{ background: meta.bg, border: `1px solid ${meta.border}` }}
                        dangerouslySetInnerHTML={{ __html: meta.svg }}
                      />
                      <span className="text-xs font-semibold text-[#e6e2d6] truncate">{ex.name}</span>
                    </div>
                    <span
                      className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0"
                      style={{ color: meta.color, background: meta.bg, border: `1px solid ${meta.border}` }}
                    >
                      {ex.faction}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-[#9aa2b1] pl-7">
                    <span style={{ color: meta.color }} className="font-semibold">
                      {meta.label}
                    </span>
                    {reqItem && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                        Requires: {reqItem.shortName}
                        {ex.transferItemCount && ex.transferItemCount > 1 ? ` ×${ex.transferItemCount}` : ''}
                      </span>
                    )}
                    <span className="font-mono-num text-[#656e7d]">
                      X:{ex.position.x.toFixed(0)} Z:{ex.position.z.toFixed(0)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
