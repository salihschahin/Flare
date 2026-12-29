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
      <div className="shrink-0 px-5 pt-4 pb-3 border-b border-[#1d232c] bg-[#0f1318] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
            {gameMode === 'pve' ? 'PvE Market Data' : 'PvP Market Data'}
          </div>
          <h1 className="text-lg font-bold text-[#e6e2d6] tracking-tight">Economy Hub</h1>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-md bg-[#0b0d10] border border-[#1d232c]">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#d2af78] text-[#0b0d10]'
                    : 'text-[#9aa2b1] hover:text-[#e6e2d6] hover:bg-[#13171d]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-hidden">
        {activeTab === 'compare' && <PriceCompareTab focusItemId={focusItemId} />}
        {activeTab === 'keep-sell' && <KeepOrSellTab focusItemId={focusItemId} />}
        {activeTab === 'crafts-barters' && <CraftsBartersTab />}
        {activeTab === 'loot-tiers' && <LootTiersTab />}
      </div>
    </div>
  );
}
