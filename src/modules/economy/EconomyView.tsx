import { useEffect, useState } from 'react';
import { Coins, PackageCheck, Repeat2, Trophy } from 'lucide-react';
import { useApp } from '../../state/AppContext';
import { CraftsBartersTab } from './CraftsBartersTab';
import { KeepOrSellTab } from './KeepOrSellTab';
import { LootTiersTab } from './LootTiersTab';
import { PriceCompareTab } from './PriceCompareTab';

type EconomyTabId = 'compare' | 'keep-sell' | 'crafts-barters' | 'loot-tiers';

const TABS: Array<{ id: EconomyTabId; label: string; icon: typeof Coins }> = [
  { id: 'compare', label: 'Trader vs. Flea', icon: Coins },
  { id: 'keep-sell', label: 'Keep or Sell?', icon: PackageCheck },
  { id: 'crafts-barters', label: 'Crafts & Barters', icon: Repeat2 },
  { id: 'loot-tiers', label: 'Loot Tier List', icon: Trophy },
];

export function EconomyView() {
  const { economyDeepLink, clearEconomyDeepLink, gameMode } = useApp();
  const [activeTab, setActiveTab] = useState<EconomyTabId>('compare');
  const [focusItemId, setFocusItemId] = useState<string | null>(null);

  useEffect(() => {
    if (!economyDeepLink) return;
    setActiveTab(economyDeepLink.tab);
    if (economyDeepLink.itemId) {
      setFocusItemId(economyDeepLink.itemId);
    }
    clearEconomyDeepLink();
  }, [economyDeepLink?.nonce]);

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="shrink-0 px-6 py-4 border-b border-[#1c2432] bg-[#0d1119] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-bold text-[#f2ede0] tracking-tight">Economy</h1>
          <span className="px-2 py-0.5 rounded-full bg-[#151b26] border border-[#242e40] text-[11px] font-medium text-[#98a2b3]">
            {gameMode === 'pve' ? 'PvE Market' : 'PvP Market'}
          </span>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#090c12] border border-[#1e2636]">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#e5a95c] text-[#090b10]'
                    : 'text-[#8e98aa] hover:text-[#ebe7dc] hover:bg-[#141a25]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'compare' && <PriceCompareTab focusItemId={focusItemId} />}
        {activeTab === 'keep-sell' && <KeepOrSellTab focusItemId={focusItemId} />}
        {activeTab === 'crafts-barters' && <CraftsBartersTab />}
        {activeTab === 'loot-tiers' && <LootTiersTab />}
      </div>
    </div>
  );
}
