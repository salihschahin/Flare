import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ClipboardPaste,
  Download,
  ImagePlus,
  Minus,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ItemTile } from '../../components/ItemTile';
import { getBridge } from '../../services/bridge';
import { useApp } from '../../state/AppContext';
import type { StashGridRegion, TarkovItem } from '../../types/tarkov';
import { evaluateItemEconomy, formatRubles } from '../../utils/economyEngine';
import { buildStashItemIndex } from '../../utils/stashMatcher';
import {
  estimateDefaultStashGrid,
  generateDemoStashDataUrl,
  scanStashImage,
  type DetectedStashGrid,
  type ScannedStashEntry,
  type StashScanMode,
  type StashScanProgress,
} from '../../utils/stashScanner';

type VerdictKey = 'keep_fir' | 'keep' | 'sell_flea' | 'sell_trader' | 'review';
type SortMode = 'total_desc' | 'per_slot_desc' | 'verdict' | 'name';

interface EvaluatedRow {
  entryIds: string[];
  primaryEntry: ScannedStashEntry;
  item: TarkovItem | null;
  qty: number;
  verdict: VerdictKey;
  fleaNetUnit: number;
  traderUnit: number;
  traderName: string;
  bestUnitValue: number;
  totalValue: number;
  perSlot: number;
  reasons: string[];
}

function verdictMeta(v: VerdictKey) {
  switch (v) {
    case 'keep_fir':
      return {
        label: 'KEEP (FIR)',
        badge: 'bg-amber-500/20 border-amber-500/60 text-amber-300',
        box: 'border-amber-400 bg-amber-400/15',
        order: 0,
      };
    case 'keep':
      return {
        label: 'KEEP',
        badge: 'bg-sky-500/20 border-sky-500/60 text-sky-300',
        box: 'border-sky-400 bg-sky-400/15',
        order: 1,
      };
    case 'sell_flea':
      return {
        label: 'SELL FLEA',
        badge: 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300',
        box: 'border-emerald-400 bg-emerald-400/15',
        order: 2,
      };
    case 'sell_trader':
      return {
        label: 'SELL TRADER',
        badge: 'bg-teal-500/20 border-teal-500/60 text-teal-300',
        box: 'border-teal-400 bg-teal-400/15',
        order: 3,
      };
    default:
      return {
        label: 'REVIEW',
        badge: 'bg-rose-500/20 border-rose-500/60 border-dashed text-rose-300',
        box: 'border-rose-400 border-dashed bg-rose-500/15',
        order: 4,
      };
  }
}

export function StashScannerView() {
  const {
    bundle,
    feeOptions,
    keepOrSellIndex,
    persistedState,
    setStashGridCalibration,
    latestRawScreenshot,
    showToast,
  } = useApp();

  const bridge = useMemo(() => getBridge(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoScannedPathRef = useRef<string | null>(null);

  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageDims, setImageDims] = useState<{ w: number; h: number }>({ w: 1920, h: 1080 });
  const [imageName, setImageName] = useState<string>('');
  const [grid, setGrid] = useState<StashGridRegion | null>(persistedState.stashGridCalibration);
  const [detectedGrids, setDetectedGrids] = useState<DetectedStashGrid[]>([]);
  const [scanMode, setScanMode] = useState<StashScanMode>('all');
  const [appendMode, setAppendMode] = useState<boolean>(false);
  const [scannedPages, setScannedPages] = useState<number>(0);
  const [calibrating, setCalibrating] = useState<boolean>(false);
  const [autoScanEnabled, setAutoScanEnabled] = useState<boolean>(true);
  const [scanning, setScanning] = useState<boolean>(false);
  const [progress, setProgress] = useState<StashScanProgress | null>(null);
  const [entries, setEntries] = useState<ScannedStashEntry[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [filterVerdict, setFilterVerdict] = useState<'all' | VerdictKey>('all');
  const [sortMode, setSortMode] = useState<SortMode>('total_desc');
  const [groupDuplicates, setGroupDuplicates] = useState<boolean>(true);
  const [addItemOpen, setAddItemOpen] = useState<boolean>(false);
  const [itemSearch, setItemSearch] = useState<string>('');

  const itemIndex = useMemo(() => {
    if (!bundle) return [];
    return buildStashItemIndex(bundle.items);
  }, [bundle]);

  const runScan = useCallback(
    async (dataUrl: string, displayName: string, overrideGrid?: StashGridRegion | null) => {
      if (!bundle || itemIndex.length === 0) return;
      setScanning(true);
      setImageDataUrl(dataUrl);
      setImageName(displayName);
      setSelectedEntryId(null);
      try {
        const res = await scanStashImage({
          dataUrl,
          grid: overrideGrid !== undefined ? overrideGrid : persistedState.stashGridCalibration,
          scanMode,
          index: itemIndex,
          onProgress: (p) => setProgress(p),
        });
        const pageTag = appendMode ? scannedPages + 1 : 1;
        const taggedEntries = res.entries.map((e) => ({
          ...e,
          id: appendMode ? `p${pageTag}-${e.id}` : e.id,
          sourceLabel: appendMode ? `Page ${pageTag} · ${e.sourceLabel}` : e.sourceLabel,
        }));
        if (appendMode) {
          setEntries((prev) => [...prev, ...taggedEntries]);
          setScannedPages((p) => p + 1);
        } else {
          setEntries(taggedEntries);
          setScannedPages(1);
        }
        setGrid(res.grid);
        setDetectedGrids(res.detectedGrids);
        setImageDims({ w: res.imageWidth, h: res.imageHeight });
        const matched = res.entries.filter((e) => e.item && e.matchConfidence >= 0.48).length;
        showToast(
          `${appendMode ? `Appended page ${pageTag}: ` : 'Scanned '}${res.entries.length} slots across ${res.detectedGrids.length} grid${res.detectedGrids.length > 1 ? 's' : ''} (${matched} matched)`,
          matched > 0 ? 'success' : 'warning'
        );
      } catch (err) {
        showToast(`Stash scan failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        setScanning(false);
      }
    },
    [bundle, itemIndex, persistedState.stashGridCalibration, scanMode, appendMode, scannedPages, showToast]
  );

  // Auto-scan newly captured non-raid EFT PrintScreen screenshots when enabled
  useEffect(() => {
    if (!autoScanEnabled || !latestRawScreenshot || latestRawScreenshot.hasRaidCoords) return;
    if (autoScannedPathRef.current === latestRawScreenshot.filePath) return;
    autoScannedPathRef.current = latestRawScreenshot.filePath;

    (async () => {
      const dataUrl = await bridge.readScreenshotAsDataUrl(latestRawScreenshot.filePath);
      if (dataUrl) {
        await runScan(dataUrl, latestRawScreenshot.filename);
      }
    })();
  }, [autoScanEnabled, latestRawScreenshot, bridge, runScan]);

  // Global Ctrl+V clipboard image paste support while on Stash Scanner tab
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              runScan(reader.result, `Clipboard_${new Date().toLocaleTimeString()}.png`);
            }
          };
          reader.readAsDataURL(blob);
          e.preventDefault();
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [runScan]);

  const handleScanLatestScreenshot = async () => {
    const files = await bridge.listRecentScreenshotFiles(15);
    const stashShot = files.find((f) => !f.hasRaidCoords) ?? files[0];
    if (!stashShot) {
      showToast('No screenshots found in EFT Screenshots folder.', 'warning');
      return;
    }
    const dataUrl = await bridge.readScreenshotAsDataUrl(stashShot.filePath);
    if (!dataUrl) {
      showToast(`Could not read ${stashShot.filename}`, 'error');
      return;
    }
    autoScannedPathRef.current = stashShot.filePath;
    await runScan(dataUrl, stashShot.filename);
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        runScan(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDemoStash = () => {
    if (!bundle) return;
    const demoUrl = generateDemoStashDataUrl(bundle);
    runScan(demoUrl, 'Demo_Stash_1920x1080.png', estimateDefaultStashGrid(1920, 1080));
  };

  // Evaluate each entry against player's exact Quest, Kappa, Lightkeeper & Hideout progression
  const evaluatedEntryMap = useMemo(() => {
    const map = new Map<string, EvaluatedRow>();
    if (!bundle) return map;

    for (const entry of entries) {
      if (!entry.item || entry.matchConfidence < 0.48) {
        map.set(entry.id, {
          entryIds: [entry.id],
          primaryEntry: entry,
          item: entry.item,
          qty: entry.qty,
          verdict: 'review',
          fleaNetUnit: 0,
          traderUnit: 0,
          traderName: '—',
          bestUnitValue: 0,
          totalValue: 0,
          perSlot: 0,
          reasons: entry.ocrText ? [`OCR read: "${entry.ocrText}"`] : ['Unrecognized label — click to assign'],
        });
        continue;
      }

      const item = entry.item;
      const econ = evaluateItemEconomy(item, bundle.fleaMarket, feeOptions);
      const demand = keepOrSellIndex[item.id];
      const remainingNeed = demand?.remainingNeeded ?? 0;
      const needFir = (demand?.firTotalNeeded ?? 0) > 0 && remainingNeed > 0;
      const traderName = econ.bestTraderId ? (bundle.traders[econ.bestTraderId]?.name ?? 'Trader') : '—';

      let verdict: VerdictKey = 'sell_trader';
      if (remainingNeed > 0) {
        verdict = needFir ? 'keep_fir' : 'keep';
      } else if (econ.recommendedAction === 'FLEA' && econ.fleaNet > 0) {
        verdict = 'sell_flea';
      } else {
        verdict = 'sell_trader';
      }

      const reasons: string[] = [];
      if (demand && remainingNeed > 0) {
        for (const r of demand.taskSources) {
          reasons.push(`${r.taskName} (${r.count}x${r.foundInRaid ? ' FIR' : ''}${r.kappaRequired ? ' · Kappa' : ''}${r.lightkeeperRequired ? ' · LK' : ''})`);
        }
        for (const h of demand.hideoutSources) {
          reasons.push(`${h.stationName} L${h.level} (${h.count}x${h.foundInRaid ? ' FIR' : ''})`);
        }
      } else if (econ.recommendedAction === 'FLEA') {
        reasons.push('Safe to sell on Flea (beats traders after fee)');
      } else {
        reasons.push(`Best sold to ${traderName}`);
      }

      const bestUnit = Math.max(econ.fleaNet, econ.bestTraderPriceRUB);
      const slots = Math.max(1, (item.width || 1) * (item.height || 1));

      map.set(entry.id, {
        entryIds: [entry.id],
        primaryEntry: entry,
        item,
        qty: entry.qty,
        verdict,
        fleaNetUnit: econ.fleaNet,
        traderUnit: econ.bestTraderPriceRUB,
        traderName,
        bestUnitValue: bestUnit,
        totalValue: bestUnit * entry.qty,
        perSlot: bestUnit / slots,
        reasons,
      });
    }
    return map;
  }, [bundle, entries, feeOptions, keepOrSellIndex]);

  const sheetRows = useMemo(() => {
    const rawRows = Array.from(evaluatedEntryMap.values());
    let rows: EvaluatedRow[];

    if (!groupDuplicates) {
      rows = rawRows;
    } else {
      const grouped = new Map<string, EvaluatedRow>();
      for (const r of rawRows) {
        if (!r.item || r.verdict === 'review') {
          grouped.set(r.primaryEntry.id, r);
          continue;
        }
        const existing = grouped.get(r.item.id);
        if (existing) {
          existing.entryIds.push(...r.entryIds);
          existing.qty += r.qty;
          existing.totalValue = existing.bestUnitValue * existing.qty;
        } else {
          grouped.set(r.item.id, { ...r, entryIds: [...r.entryIds] });
        }
      }
      rows = Array.from(grouped.values());
    }

    if (filterVerdict !== 'all') {
      rows = rows.filter((r) => r.verdict === filterVerdict);
    }

    rows.sort((a, b) => {
      if (sortMode === 'total_desc') return b.totalValue - a.totalValue;
      if (sortMode === 'per_slot_desc') return b.perSlot - a.perSlot;
      if (sortMode === 'verdict') return verdictMeta(a.verdict).order - verdictMeta(b.verdict).order || b.totalValue - a.totalValue;
      return (a.item?.name ?? a.primaryEntry.ocrText).localeCompare(b.item?.name ?? b.primaryEntry.ocrText);
    });

    return rows;
  }, [evaluatedEntryMap, groupDuplicates, filterVerdict, sortMode]);

  const kpis = useMemo(() => {
    let totalValue = 0;
    let sellFleaSum = 0;
    let sellTraderSum = 0;
    let keepSum = 0;
    let keepCount = 0;
    let sellCount = 0;
    let reviewCount = 0;
    for (const r of evaluatedEntryMap.values()) {
      totalValue += r.totalValue;
      if (r.verdict === 'sell_flea') {
        sellFleaSum += r.totalValue;
        sellCount += r.qty;
      } else if (r.verdict === 'sell_trader') {
        sellTraderSum += r.totalValue;
        sellCount += r.qty;
      } else if (r.verdict === 'keep' || r.verdict === 'keep_fir') {
        keepSum += r.totalValue;
        keepCount += r.qty;
      } else {
        reviewCount += 1;
      }
    }
    return {
      totalValue,
      sellTotal: sellFleaSum + sellTraderSum,
      sellFleaSum,
      sellTraderSum,
      keepSum,
      keepCount,
      sellCount,
      reviewCount,
    };
  }, [evaluatedEntryMap]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) ?? null,
    [entries, selectedEntryId]
  );

  const searchMatches = useMemo(() => {
    if (!bundle) return [];
    const q = itemSearch.trim().toLowerCase();
    if (!q) return [];
    return Object.values(bundle.items)
      .filter((it) => it.shortName.toLowerCase().includes(q) || it.name.toLowerCase().includes(q))
      .slice(0, 12);
  }, [bundle, itemSearch]);

  const assignItemToEntry = (entryId: string, item: TarkovItem) => {
    setEntries((prev) =>
      prev.map((e) =>
        e.id === entryId ? { ...e, item, matchConfidence: 1.0 } : e
      )
    );
    setItemSearch('');
  };

  const adjustEntryQty = (entryIds: string[], delta: number) => {
    const firstId = entryIds[0];
    setEntries((prev) =>
      prev.map((e) =>
        e.id === firstId ? { ...e, qty: Math.max(1, e.qty + delta) } : e
      )
    );
  };

  const deleteEntries = (entryIds: string[]) => {
    const removeSet = new Set(entryIds);
    setEntries((prev) => prev.filter((e) => !removeSet.has(e.id)));
    if (selectedEntryId && removeSet.has(selectedEntryId)) setSelectedEntryId(null);
  };

  const addManualItem = (item: TarkovItem) => {
    const newEntry: ScannedStashEntry = {
      id: `manual-${Date.now()}`,
      sourceLabel: 'Manual Entry',
      tile: {
        id: `manual-${Date.now()}`,
        gridId: 'manual',
        sourceLabel: 'Manual Entry',
        col: 0,
        row: 0,
        wSlots: item.width || 1,
        hSlots: item.height || 1,
        px: 0,
        py: 0,
        pw: 0,
        ph: 0,
        rarityColor: 'default',
        hasTopRightLabel: true,
        hasBottomRightBadge: false,
      },
      ocrText: item.shortName,
      ocrConfidence: 1,
      matchConfidence: 1,
      item,
      alternatives: [],
      qty: 1,
      manual: true,
    };
    setEntries((prev) => [newEntry, ...prev]);
    setAddItemOpen(false);
    setItemSearch('');
    showToast(`Added ${item.shortName} to stash sheet`, 'success');
  };

  const exportCsv = () => {
    const header = ['Item', 'Qty', 'Verdict', 'Flea Net RUB', 'Best Trader', 'Trader RUB', 'Total RUB', 'Reasons'];
    const lines = sheetRows.map((r) => [
      `"${(r.item?.name ?? r.primaryEntry.ocrText).replace(/"/g, '""')}"`,
      r.qty,
      verdictMeta(r.verdict).label,
      Math.round(r.fleaNetUnit),
      `"${r.traderName}"`,
      Math.round(r.traderUnit),
      Math.round(r.totalValue),
      `"${r.reasons.join(' | ').replace(/"/g, '""')}"`,
    ].join(','));
    const csv = [header.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tarkov-stash-sheet-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported stash valuation sheet to CSV', 'success');
  };

  const adjustGrid = (patch: Partial<StashGridRegion>) => {
    if (!grid) return;
    const next: StashGridRegion = {
      ...grid,
      ...patch,
    };
    next.x = Math.max(0, Math.min(0.9, next.x));
    next.y = Math.max(0, Math.min(0.9, next.y));
    next.width = Math.max(0.08, Math.min(1 - next.x, next.width));
    next.height = Math.max(0.08, Math.min(1 - next.y, next.height));
    setGrid(next);
    setStashGridCalibration(next);
  };

  if (!bundle) return null;

  return (
    <div
      className="h-full flex flex-col overflow-hidden"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        handleFileUpload(e.dataTransfer.files?.[0]);
      }}
    >
      {/* Top Toolbar */}
      <div className="shrink-0 px-4 py-2.5 border-b border-[#1d232c] bg-[#0f1318] flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
            100% Local Hybrid Visual Icon + OCR · Quest & Hideout Cross-Referenced
          </div>
          <h1 className="text-base font-bold text-[#e6e2d6] flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-[#d2af78]" /> Stash Screenshot Scanner
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Scan Target Mode (Main Stash + Open Junk Box / Cases / Backpacks) */}
          <div className="flex items-center p-0.5 rounded bg-[#0b0d10] border border-[#2d3542]">
            {(
              [
                ['all', 'All Grids'],
                ['containers_only', 'Open Box'],
                ['stash_only', 'Stash Only'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setScanMode(m)}
                className={`px-2 py-1 rounded text-[10.5px] font-semibold transition-colors ${
                  scanMode === m ? 'bg-[#252e3d] text-[#d2af78]' : 'text-[#9aa2b1] hover:text-[#e6e2d6]'
                }`}
                title="Scan both Main Stash and any open Scav Junk Box, Case, Backpack, Rig, or Pouch"
              >
                {label}
              </button>
            ))}
          </div>

          {/* Replace vs Multi-Page Append */}
          <button
            onClick={() => setAppendMode((a) => !a)}
            className={`h-8 px-2.5 rounded border text-[11px] font-semibold transition-colors ${
              appendMode
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                : 'bg-[#13171d] border-[#2d3542] text-[#9aa2b1]'
            }`}
            title="Keep previous items and add newly scanned stash pages or opened boxes into the same sheet"
          >
            {appendMode ? `+ Append (${scannedPages}p)` : 'Replace Sheet'}
          </button>

          <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#13171d] border border-[#2d3542] text-[11px] text-[#cbd5e1] cursor-pointer">
            <input
              type="checkbox"
              checked={autoScanEnabled}
              onChange={(e) => setAutoScanEnabled(e.target.checked)}
              className="accent-[#d2af78]"
            />
            Auto-scan Stash PrintScreen
          </label>

          <button
            onClick={handleScanLatestScreenshot}
            disabled={scanning}
            className="h-8 px-3 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Camera className="w-3.5 h-3.5" /> Scan Latest EFT Screenshot
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => handleFileUpload(e.target.files?.[0])}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={scanning}
            className="h-8 px-3 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#e6e2d6] text-xs font-semibold flex items-center gap-1.5"
          >
            <ImagePlus className="w-3.5 h-3.5 text-sky-400" /> Upload Image
          </button>

          <button
            onClick={handleDemoStash}
            disabled={scanning}
            className="h-8 px-3 rounded bg-[#d2af78] hover:bg-[#e4c591] text-[#0b0d10] text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" /> Demo Stash
          </button>
        </div>
      </div>

      {/* OCR Progress Bar */}
      {scanning && progress && (
        <div className="shrink-0 px-4 py-2 bg-[#13171d] border-b border-[#2d3542] flex items-center gap-3">
          <RefreshCw className="w-3.5 h-3.5 text-[#d2af78] animate-spin shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex justify-between text-[11px] mb-1">
              <span className="text-[#e6e2d6] font-semibold truncate">
                {progress.currentLabel ?? 'Scanning stash...'}
              </span>
              <span className="font-mono-num text-[#d2af78]">
                {progress.total > 0 ? `${progress.done} / ${progress.total}` : '...'}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#0b0d10] overflow-hidden">
              <div
                className="h-full bg-[#d2af78] transition-all duration-150"
                style={{ width: `${progress.total > 0 ? (progress.done / progress.total) * 100 : 15}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 overflow-hidden">
        {/* Left: Screenshot Preview + Clickable Bounding Boxes (5 cols) */}
        <div className="xl:col-span-5 border-r border-[#1d232c] bg-[#0b0d10] flex flex-col overflow-hidden">
          <div className="shrink-0 px-3 py-2 border-b border-[#1d232c] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className="text-[#9aa2b1] truncate max-w-[200px]">
                {imageName || 'Drop screenshot, press Ctrl+V, or click Demo Stash'}
              </span>
              {detectedGrids.map((g) => (
                <span
                  key={g.id}
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                    g.kind === 'main_stash'
                      ? 'bg-[#d2af78]/15 border-[#d2af78]/40 text-[#d2af78]'
                      : 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                  }`}
                >
                  {g.label}
                </span>
              ))}
            </div>
            {imageDataUrl && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => setCalibrating((c) => !c)}
                  className={`px-2 py-1 rounded border text-[10px] font-semibold flex items-center gap-1 ${
                    calibrating
                      ? 'bg-[#d2af78]/20 border-[#d2af78] text-[#d2af78]'
                      : 'bg-[#13171d] border-[#2d3542] text-[#9aa2b1]'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" /> Calibrate Grid
                </button>
                <button
                  onClick={() => runScan(imageDataUrl, imageName, grid)}
                  disabled={scanning}
                  className="px-2 py-1 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#e6e2d6] text-[10px] font-semibold"
                >
                  Re-Scan
                </button>
              </div>
            )}
          </div>

          {calibrating && grid && (
            <div className="shrink-0 px-3 py-2 bg-[#13171d] border-b border-[#2d3542] grid grid-cols-3 gap-2 text-[10px]">
              <label className="space-y-0.5">
                <span className="text-[#9aa2b1]">X Offset ({Math.round(grid.x * 100)}%)</span>
                <input
                  type="range"
                  min={0.05}
                  max={0.85}
                  step={0.005}
                  value={grid.x}
                  onChange={(e) => adjustGrid({ x: Number(e.target.value) })}
                  className="w-full accent-[#d2af78]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[#9aa2b1]">Y Offset ({Math.round(grid.y * 100)}%)</span>
                <input
                  type="range"
                  min={0.02}
                  max={0.5}
                  step={0.005}
                  value={grid.y}
                  onChange={(e) => adjustGrid({ y: Number(e.target.value) })}
                  className="w-full accent-[#d2af78]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[#9aa2b1]">Width ({Math.round(grid.width * 100)}%)</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.75}
                  step={0.005}
                  value={grid.width}
                  onChange={(e) => adjustGrid({ width: Number(e.target.value) })}
                  className="w-full accent-[#d2af78]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[#9aa2b1]">Height ({Math.round(grid.height * 100)}%)</span>
                <input
                  type="range"
                  min={0.2}
                  max={0.95}
                  step={0.005}
                  value={grid.height}
                  onChange={(e) => adjustGrid({ height: Number(e.target.value) })}
                  className="w-full accent-[#d2af78]"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[#9aa2b1]">Rows ({grid.rows})</span>
                <input
                  type="range"
                  min={6}
                  max={18}
                  step={1}
                  value={grid.rows}
                  onChange={(e) => adjustGrid({ rows: Number(e.target.value) })}
                  className="w-full accent-[#d2af78]"
                />
              </label>
              <div className="flex items-end">
                <button
                  onClick={() => {
                    const def = estimateDefaultStashGrid(imageDims.w, imageDims.h);
                    setGrid(def);
                    setStashGridCalibration(null);
                  }}
                  className="w-full py-1 rounded bg-[#1a2029] border border-[#2d3542] text-[#9aa2b1] hover:text-[#e6e2d6]"
                >
                  Reset Default
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 overflow-auto p-3 flex items-start justify-center">
            {imageDataUrl ? (
              <div className="relative inline-block max-w-full">
                <img
                  src={imageDataUrl}
                  alt="Stash Screenshot"
                  className="block max-w-full h-auto rounded border border-[#2d3542]"
                />

                {/* Grid Calibration Overlay */}
                {calibrating && grid && (
                  <div
                    className="absolute border-2 border-[#d2af78] bg-[#d2af78]/10 pointer-events-none"
                    style={{
                      left: `${grid.x * 100}%`,
                      top: `${grid.y * 100}%`,
                      width: `${grid.width * 100}%`,
                      height: `${grid.height * 100}%`,
                    }}
                  >
                    <div
                      className="w-full h-full grid"
                      style={{
                        gridTemplateColumns: `repeat(${grid.cols}, 1fr)`,
                        gridTemplateRows: `repeat(${grid.rows}, 1fr)`,
                      }}
                    >
                      {Array.from({ length: grid.cols * grid.rows }).map((_, i) => (
                        <div key={i} className="border border-[#d2af78]/35" />
                      ))}
                    </div>
                  </div>
                )}

                {/* Detected Item Bounding Boxes (only for current screenshot's page) */}
                {!calibrating &&
                  entries
                    .filter(
                      (e) =>
                        !e.manual &&
                        e.tile.pw > 0 &&
                        (!appendMode || e.sourceLabel.startsWith(`Page ${scannedPages} ·`))
                    )
                    .map((entry) => {
                      const ev = evaluatedEntryMap.get(entry.id);
                      const meta = verdictMeta(ev?.verdict ?? 'review');
                      const isSelected = selectedEntryId === entry.id;
                      return (
                        <button
                          key={entry.id}
                          onClick={() => setSelectedEntryId(isSelected ? null : entry.id)}
                          title={`${entry.item?.shortName ?? entry.ocrText} — ${meta.label}`}
                          className={`absolute border-2 transition-all rounded-[2px] ${meta.box} ${
                            isSelected ? 'ring-2 ring-white z-20' : 'hover:ring-1 hover:ring-white/70 z-10'
                          }`}
                          style={{
                            left: `${(entry.tile.px / imageDims.w) * 100}%`,
                            top: `${(entry.tile.py / imageDims.h) * 100}%`,
                            width: `${(entry.tile.pw / imageDims.w) * 100}%`,
                            height: `${(entry.tile.ph / imageDims.h) * 100}%`,
                          }}
                        />
                      );
                    })}
              </div>
            ) : (
              <div className="h-full w-full flex flex-col items-center justify-center text-center gap-3 py-16 text-[#656e7d]">
                <ClipboardPaste className="w-10 h-10 text-[#3a4456]" />
                <div className="space-y-1 max-w-xs">
                  <div className="text-sm font-bold text-[#e6e2d6]">Load a Stash Screenshot</div>
                  <div className="text-xs">
                    Take a screenshot in your EFT Stash tab, press <kbd className="px-1 py-0.5 rounded bg-[#13171d] border border-[#2d3542] text-[#e6e2d6]">Ctrl+V</kbd>, drag & drop an image, or click <strong>Demo Stash</strong> to test right now.
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Inline Quick-Correct Inspector for Selected Bounding Box */}
          {selectedEntry && (
            <div className="shrink-0 p-3 border-t border-[#2d3542] bg-[#13171d] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#e6e2d6] truncate">
                  Inspect Slot: <span className="text-[#d2af78]">{selectedEntry.item?.shortName ?? 'Unmatched'}</span>
                  <span className="ml-2 text-[10px] font-mono-num text-[#656e7d]">
                    {typeof selectedEntry.visualConfidence === 'number' && selectedEntry.visualConfidence > 0
                      ? `Visual ${Math.round(selectedEntry.visualConfidence * 100)}% · `
                      : ''}
                    OCR: &quot;{selectedEntry.ocrText || '—'}&quot; ({Math.round(selectedEntry.matchConfidence * 100)}%)
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => deleteEntries([selectedEntry.id])}
                    className="p-1 rounded hover:bg-rose-500/20 text-rose-400"
                    title="Remove slot"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setSelectedEntryId(null)}
                    className="p-1 rounded hover:bg-[#1a2029] text-[#9aa2b1]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {selectedEntry.alternatives.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {selectedEntry.alternatives.slice(0, 4).map((alt) => (
                    <button
                      key={alt.item.id}
                      onClick={() => assignItemToEntry(selectedEntry.id, alt.item)}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        selectedEntry.item?.id === alt.item.id
                          ? 'bg-[#d2af78]/20 border-[#d2af78] text-[#d2af78]'
                          : 'bg-[#0b0d10] border-[#2d3542] text-[#cbd5e1] hover:border-[#d2af78]/50'
                      }`}
                    >
                      {alt.item.shortName} ({Math.round(alt.score * 100)}%)
                    </button>
                  ))}
                </div>
              )}

              <div className="relative">
                <div className="flex items-center gap-2 h-8 px-2.5 rounded bg-[#0b0d10] border border-[#2d3542]">
                  <Search className="w-3.5 h-3.5 text-[#656e7d]" />
                  <input
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Reassign item manually (search short name or full name)..."
                    className="w-full bg-transparent text-xs text-[#e6e2d6] outline-none"
                  />
                </div>
                {searchMatches.length > 0 && (
                  <div className="absolute left-0 right-0 bottom-9 max-h-40 overflow-y-auto rounded bg-[#0f1318] border border-[#2d3542] shadow-2xl z-30 divide-y divide-[#1d232c]">
                    {searchMatches.map((it) => (
                      <button
                        key={it.id}
                        onClick={() => assignItemToEntry(selectedEntry.id, it)}
                        className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-[#1a2029] flex items-center justify-between"
                      >
                        <span className="text-[#e6e2d6] truncate">{it.name}</span>
                        <span className="text-[10px] text-[#d2af78] shrink-0 ml-2">{it.shortName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Valuation KPIs & Keep/Sell Action Sheet (7 cols) */}
        <div className="xl:col-span-7 flex flex-col overflow-hidden bg-[#0e1116]">
          {/* KPI Summary Strip */}
          <div className="shrink-0 p-3.5 border-b border-[#1d232c] space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <div className="rounded-md bg-[#13171d] border border-[#1d232c] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-[#656e7d]">Total Stash Value</div>
                <div className="font-mono-num text-base font-black text-[#e6e2d6]">
                  {formatRubles(kpis.totalValue)}
                </div>
              </div>
              <div className="rounded-md bg-emerald-500/10 border border-emerald-500/35 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-emerald-300">Safe to Sell Now</div>
                <div className="font-mono-num text-base font-black text-emerald-300">
                  {formatRubles(kpis.sellTotal)}
                </div>
                <div className="text-[9.5px] text-emerald-200/70">
                  Flea {formatRubles(kpis.sellFleaSum)} · Trader {formatRubles(kpis.sellTraderSum)}
                </div>
              </div>
              <div className="rounded-md bg-amber-500/10 border border-amber-500/35 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-amber-300">Keep (Quest/Hideout)</div>
                <div className="font-mono-num text-base font-black text-amber-300">
                  {formatRubles(kpis.keepSum)}
                </div>
                <div className="text-[9.5px] text-amber-200/70">{kpis.keepCount} items reserved</div>
              </div>
              <div className="rounded-md bg-[#13171d] border border-[#1d232c] px-3 py-2 flex flex-col justify-between">
                <div className="text-[10px] uppercase tracking-wider text-[#656e7d]">Actions</div>
                <div className="flex items-center gap-1.5 mt-1">
                  <button
                    onClick={() => setAddItemOpen((v) => !v)}
                    className="flex-1 h-7 px-2 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[10.5px] font-semibold text-[#e6e2d6] flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3 h-3 text-[#d2af78]" /> Add
                  </button>
                  <button
                    onClick={exportCsv}
                    disabled={sheetRows.length === 0}
                    className="flex-1 h-7 px-2 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[10.5px] font-semibold text-[#e6e2d6] flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    <Download className="w-3 h-3 text-emerald-400" /> CSV
                  </button>
                  {entries.length > 0 && (
                    <button
                      onClick={() => {
                        setEntries([]);
                        setScannedPages(0);
                        setSelectedEntryId(null);
                      }}
                      className="h-7 px-2 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-[10.5px] font-semibold text-rose-300"
                      title="Clear scanned sheet"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            {addItemOpen && (
              <div className="rounded-md bg-[#13171d] border border-[#d2af78]/40 p-2.5 space-y-2">
                <div className="flex items-center gap-2 h-8 px-2.5 rounded bg-[#0b0d10] border border-[#2d3542]">
                  <Search className="w-3.5 h-3.5 text-[#d2af78]" />
                  <input
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Search any EFT item to add manually..."
                    className="w-full bg-transparent text-xs text-[#e6e2d6] outline-none"
                    autoFocus
                  />
                  <button onClick={() => setAddItemOpen(false)} className="text-[#656e7d] hover:text-[#e6e2d6]">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {searchMatches.length > 0 && (
                  <div className="grid grid-cols-2 gap-1 max-h-36 overflow-y-auto">
                    {searchMatches.map((it) => (
                      <button
                        key={it.id}
                        onClick={() => addManualItem(it)}
                        className="px-2 py-1 rounded bg-[#0b0d10] hover:bg-[#1a2029] border border-[#1d232c] text-left flex items-center justify-between text-[11px]"
                      >
                        <span className="truncate text-[#e6e2d6]">{it.shortName}</span>
                        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Filters & Sort */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['all', `All (${entries.length})`],
                    ['keep_fir', 'Keep FIR'],
                    ['keep', 'Keep'],
                    ['sell_flea', 'Sell Flea'],
                    ['sell_trader', 'Sell Trader'],
                    ['review', `Review (${kpis.reviewCount})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setFilterVerdict(key)}
                    className={`px-2 py-1 rounded text-[10px] font-semibold border ${
                      filterVerdict === key
                        ? 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                        : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 text-[10.5px]">
                <label className="flex items-center gap-1 text-[#9aa2b1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={groupDuplicates}
                    onChange={(e) => setGroupDuplicates(e.target.checked)}
                    className="accent-[#d2af78]"
                  />
                  Group
                </label>
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="h-7 px-2 rounded bg-[#13171d] border border-[#2d3542] text-[#e6e2d6]"
                >
                  <option value="total_desc">Sort: Total Value</option>
                  <option value="per_slot_desc">Sort: ₽ / Slot</option>
                  <option value="verdict">Sort: Keep/Sell Verdict</option>
                  <option value="name">Sort: Name</option>
                </select>
              </div>
            </div>
          </div>

          {/* Sheet Table */}
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#13171d] border-b border-[#2d3542] text-[10px] uppercase tracking-wider text-[#656e7d]">
                <tr>
                  <th className="px-3 py-2 font-bold">Item</th>
                  <th className="px-2 py-2 font-bold text-center">Qty</th>
                  <th className="px-2 py-2 font-bold text-right">Flea Net</th>
                  <th className="px-2 py-2 font-bold text-right">Best Trader</th>
                  <th className="px-2 py-2 font-bold text-right">Total</th>
                  <th className="px-2 py-2 font-bold text-center">Action</th>
                  <th className="px-3 py-2 font-bold">Quest / Hideout Reason</th>
                  <th className="px-2 py-2 w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1d232c]/60">
                {sheetRows.map((row) => {
                  const meta = verdictMeta(row.verdict);
                  const isSelected = selectedEntryId === row.primaryEntry.id;
                  return (
                    <tr
                      key={row.entryIds.join(',')}
                      onClick={() => !row.primaryEntry.manual && setSelectedEntryId(row.primaryEntry.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#d2af78]/12' : 'hover:bg-[#13171d]/80'
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2 min-w-[150px]">
                          {row.item ? (
                            <ItemTile item={row.item} size="sm" />
                          ) : (
                            <div className="w-9 h-9 rounded bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-[10px] font-bold text-rose-300 shrink-0">
                              ?
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-[#e6e2d6] truncate max-w-[180px]">
                              {row.item?.shortName || row.primaryEntry.ocrText || 'Unknown'}
                            </div>
                            <div className="text-[10px] text-[#656e7d] truncate max-w-[180px]">
                              {row.item
                                ? `${row.item.width}x${row.item.height} · ${formatRubles(row.perSlot)}/slot`
                                : 'Click to match'}
                              {row.primaryEntry.sourceLabel && row.primaryEntry.sourceLabel !== 'Manual Entry'
                                ? ` · ${row.primaryEntry.sourceLabel.split(' (')[0]}`
                                : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1 bg-[#0b0d10] border border-[#2d3542] rounded px-1 py-0.5">
                          <button
                            onClick={() => adjustEntryQty(row.entryIds, -1)}
                            className="text-[#9aa2b1] hover:text-[#e6e2d6]"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="font-mono-num text-[11px] min-w-[16px] text-center">{row.qty}</span>
                          <button
                            onClick={() => adjustEntryQty(row.entryIds, 1)}
                            className="text-[#9aa2b1] hover:text-[#e6e2d6]"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right font-mono-num text-emerald-300">
                        {row.fleaNetUnit > 0 ? formatRubles(row.fleaNetUnit) : '—'}
                      </td>
                      <td className="px-2 py-2 text-right font-mono-num text-[#cbd5e1]">
                        {row.traderUnit > 0 ? (
                          <div>
                            <div>{formatRubles(row.traderUnit)}</div>
                            <div className="text-[9.5px] text-[#656e7d]">{row.traderName}</div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 py-2 text-right font-mono-num font-bold text-[#e6e2d6]">
                        {row.totalValue > 0 ? formatRubles(row.totalValue) : '—'}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <span className={`inline-block px-2 py-0.5 rounded border text-[9.5px] font-black whitespace-nowrap ${meta.badge}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[10.5px] text-[#9aa2b1] max-w-[260px]">
                        <div className="line-clamp-2 leading-snug">{row.reasons.join(' · ')}</div>
                      </td>
                      <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => deleteEntries(row.entryIds)}
                          className="p-1 rounded hover:bg-rose-500/20 text-[#656e7d] hover:text-rose-400"
                          title="Delete row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {sheetRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-16 text-center text-xs text-[#656e7d]">
                      No scanned items yet. Load a stash screenshot, paste with Ctrl+V, or click <strong>Demo Stash</strong>.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
