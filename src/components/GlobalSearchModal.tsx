import { useEffect, useMemo, useRef, useState } from 'react';
import { Coins, Map as MapIcon, ScrollText, Search, X } from 'lucide-react';
import { ItemTile } from './ItemTile';
import { useApp } from '../state/AppContext';
import { evaluateItemEconomy, formatRubles } from '../utils/economyEngine';
import { getCanonicalMapKey, getInteractiveMapConfigs } from '../utils/mapProjection';

export function GlobalSearchModal() {
  const {
    searchOpen,
    setSearchOpen,
    bundle,
    feeOptions,
    keepOrSellIndex,
    navigateToEconomy,
    navigateToQuest,
    navigateToMap,
  } = useApp();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, setSearchOpen]);

  const interactiveKeys = useMemo(() => new Set(getInteractiveMapConfigs().map((m) => m.key)), []);

  const results = useMemo(() => {
    if (!bundle) return { items: [], tasks: [], maps: [] };
    const q = query.trim().toLowerCase();

    const maps = bundle.maps
      .filter((m) => interactiveKeys.has(getCanonicalMapKey(m.normalizedName)))
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.normalizedName.includes(q))
      .slice(0, 6);

    const tasks = bundle.tasks
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .slice(0, 8);

    const allItems = Object.values(bundle.items);
    const items = allItems
      .filter((it) => {
        if (!q) return it.avg24hPrice !== null && it.avg24hPrice > 100000;
        return it.name.toLowerCase().includes(q) || it.shortName.toLowerCase().includes(q);
      })
      .slice(0, 12)
      .map((it) => evaluateItemEconomy(it, bundle.fleaMarket, feeOptions));

    return { items, tasks, maps };
  }, [bundle, query, feeOptions, interactiveKeys]);

  if (!searchOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start justify-center pt-[10vh] px-4"
      onClick={() => setSearchOpen(false)}
    >
      <div
        className="w-full max-w-2xl rounded-lg bg-[#13171d] border border-[#2d3542] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#1d232c]">
          <Search className="w-4 h-4 text-[#d2af78]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to item price, quest, or map..."
            className="flex-1 bg-transparent text-sm text-[#e6e2d6] placeholder-[#656e7d] outline-none"
          />
          <button
            onClick={() => setSearchOpen(false)}
            className="p-1 rounded hover:bg-[#1d232c] text-[#9aa2b1]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-3">
          {results.items.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-widest text-[#656e7d] flex items-center gap-1.5">
                <Coins className="w-3 h-3" /> Items & Economy
              </div>
              <div className="space-y-0.5">
                {results.items.map((ev) => {
                  const demand = keepOrSellIndex[ev.item.id];
                  return (
                    <button
                      key={ev.item.id}
                      onClick={() => {
                        navigateToEconomy({ itemId: ev.item.id, tab: 'compare' });
                        setSearchOpen(false);
                      }}
                      className="w-full flex items-center gap-3 px-2.5 py-2 rounded hover:bg-[#1a2029] text-left transition-colors"
                    >
                      <ItemTile item={ev.item} size="sm" firBadge={demand?.verdict === 'KEEP_FIR'} />
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium text-[#e6e2d6] truncate">{ev.item.name}</div>
                        <div className="text-[10px] text-[#656e7d]">
                          Best: {ev.recommendedAction} · {formatRubles(ev.effectiveSellValue)} ({formatRubles(ev.effectivePerSlot)}/slot)
                        </div>
                      </div>
                      {demand && demand.remainingNeeded > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            demand.verdict === 'KEEP_FIR'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-sky-500/20 text-sky-300'
                          }`}
                        >
                          {demand.verdict === 'KEEP_FIR' ? 'FIR' : 'KEEP'} ×{demand.remainingNeeded}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {results.tasks.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-widest text-[#656e7d] flex items-center gap-1.5">
                <ScrollText className="w-3 h-3" /> Quests
              </div>
              <div className="space-y-0.5">
                {results.tasks.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      navigateToQuest(t.id);
                      setSearchOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded hover:bg-[#1a2029] text-left transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#e6e2d6] truncate">{t.name}</div>
                      <div className="text-[10px] text-[#656e7d]">
                        {bundle?.traders[t.traderId]?.name ?? 'Trader'} · Lvl {t.minPlayerLevel}+
                      </div>
                    </div>
                    <div className="flex gap-1">
                      {t.kappaRequired && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#d2af78]/20 text-[#d2af78]">
                          Kappa
                        </span>
                      )}
                      {t.lightkeeperRequired && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/20 text-violet-300">
                          LK
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.maps.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-widest text-[#656e7d] flex items-center gap-1.5">
                <MapIcon className="w-3 h-3" /> Locations
              </div>
              <div className="grid grid-cols-2 gap-1 px-1">
                {results.maps.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      navigateToMap({ mapKey: getCanonicalMapKey(m.normalizedName) });
                      setSearchOpen(false);
                    }}
                    className="flex items-center justify-between px-2.5 py-2 rounded hover:bg-[#1a2029] text-xs text-[#e6e2d6] transition-colors"
                  >
                    <span className="truncate">{m.name}</span>
                    <span className="text-[10px] text-[#656e7d]">{m.raidDuration ? `${m.raidDuration}m` : ''}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.items.length === 0 && results.tasks.length === 0 && results.maps.length === 0 && (
            <div className="py-10 text-center text-xs text-[#656e7d]">No results for "{query}".</div>
          )}
        </div>
      </div>
    </div>
  );
}
