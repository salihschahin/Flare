import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  FileJson,
  FolderOpen,
  GitBranch,
  History,
  ListChecks,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getBridge } from '../../services/bridge';
import { useApp } from '../../state/AppContext';
import type { StoryObjectiveProgress } from '../../types/tarkov';
import { getStrictUpstreamPrerequisites } from '../../utils/questEngine';
import {
  parseImportedQuestProgressJson,
  scanTasksScreenshot,
  type OperationalTaskScanMatch,
  type QuestOcrMatch,
  type QuestScreenshotScanMode,
  type StoryChapterScanMatch,
  type UnlistedTaskScanMatch,
} from '../../utils/questScreenshotScanner';

export type QuestSyncTab = 'screenshot' | 'catchup' | 'logs';

interface StagedQuestEntry {
  taskId: string;
  taskName: string;
  traderName: string;
  confidence: number;
  targetAction: 'completed' | 'active';
  selected: boolean;
  rawLine: string;
}

interface StagedStoryEntry {
  chapterId: string;
  title: string;
  confidence: number;
  targetStatus: 'active' | 'completed';
  selected: boolean;
  mainObjectives: StoryObjectiveProgress[];
  optionalObjectives: StoryObjectiveProgress[];
}

interface StagedOperationalEntry {
  key: string;
  title: string;
  cadence: 'daily' | 'weekly';
  targetStatus: 'active' | 'completed' | 'failed';
  timeRemainingMs: number | null;
  timeLabel: string | null;
  location?: string;
  selected: boolean;
}

interface QuestSyncModalProps {
  open: boolean;
  initialTab?: QuestSyncTab;
  onClose: () => void;
}

export function QuestSyncModal({ open, initialTab = 'screenshot', onClose }: QuestSyncModalProps) {
  const {
    bundle,
    gameMode,
    profile,
    taskStatuses,
    updateProfile,
    logWatcherStatus,
    lastLogSyncInfo,
    latestRawScreenshot,
    syncTasksFromEftLogs,
    importTasksFromLogsFolder,
    applyQuestBatchUpdate,
    upsertStoryChapter,
    upsertOperationalTask,
    showToast,
  } = useApp();

  const [tab, setTab] = useState<QuestSyncTab>(initialTab);

  // Tab 1: Screenshot Scanner state
  const [scanMode, setScanMode] = useState<QuestScreenshotScanMode>('auto');
  const [autoScanPrintScreen, setAutoScanPrintScreen] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ pct: number; label: string } | null>(null);
  const [pagesScanned, setPagesScanned] = useState(0);
  const [stagedEntries, setStagedEntries] = useState<StagedQuestEntry[]>([]);
  const [stagedStories, setStagedStories] = useState<StagedStoryEntry[]>([]);
  const [stagedOperational, setStagedOperational] = useState<StagedOperationalEntry[]>([]);
  const [unlistedEntries, setUnlistedEntries] = useState<UnlistedTaskScanMatch[]>([]);
  const [autoCompletePrereqs, setAutoCompletePrereqs] = useState(true);
  const [reconcileMissingActive, setReconcileMissingActive] = useState(false);
  const [lastScanStats, setLastScanStats] = useState<{
    rows: number;
    matched: number;
    source: string;
    kind: string;
  } | null>(null);
  const lastAutoScannedFileRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tab 2: Quick Catch-Up state
  const [catchupTrader, setCatchupTrader] = useState<string>('ALL');
  const [catchupQuery, setCatchupQuery] = useState('');
  const [hideCompleted, setHideCompleted] = useState(false);

  // Tab 3: Logs & JSON Import state
  const [syncingLogs, setSyncingLogs] = useState(false);
  const [importingFolder, setImportingFolder] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [jsonPreview, setJsonPreview] = useState<{
    completedTaskIds: string[];
    activeTaskIds: string[];
    format: string;
    ignoredCount: number;
  } | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      if (latestRawScreenshot) {
        // Don't immediately auto-scan an old stash screenshot that existed before opening the modal
        lastAutoScannedFileRef.current = latestRawScreenshot.filePath;
      }
    }
  }, [open, initialTab]);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Reset reconcile option if mode switches
  useEffect(() => {
    setReconcileMissingActive(false);
  }, [gameMode]);

  const tasksById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof bundle>['tasks'][number]>();
    if (bundle) {
      for (const t of bundle.tasks) map.set(t.id, t);
    }
    return map;
  }, [bundle]);

  const mergeMatchesIntoStage = useCallback(
    (matches: QuestOcrMatch[], modeUsed: QuestScreenshotScanMode) => {
      setStagedEntries((prev) => {
        const byId = new Map(prev.map((e) => [e.taskId, e]));
        for (const m of matches) {
          const targetAction: 'completed' | 'active' =
            modeUsed === 'completed'
              ? 'completed'
              : modeUsed === 'active'
                ? 'active'
                : m.detectedStatus === 'completed'
                  ? 'completed'
                  : 'active';
          const existing = byId.get(m.taskId);
          if (!existing || m.confidence > existing.confidence) {
            byId.set(m.taskId, {
              taskId: m.taskId,
              taskName: m.taskName,
              traderName: m.traderName,
              confidence: m.confidence,
              targetAction,
              selected: true,
              rawLine: m.rawLine,
            });
          }
        }
        return Array.from(byId.values());
      });
    },
    []
  );

  const mergeStoryIntoStage = useCallback(
    (story: StoryChapterScanMatch, modeUsed: QuestScreenshotScanMode) => {
      const targetStatus: 'active' | 'completed' =
        modeUsed === 'completed'
          ? 'completed'
          : modeUsed === 'active'
            ? 'active'
            : story.detectedStatus === 'completed'
              ? 'completed'
              : 'active';
      setStagedStories((prev) => {
        const byId = new Map(prev.map((s) => [s.chapterId, s]));
        byId.set(story.chapterId, {
          chapterId: story.chapterId,
          title: story.title,
          confidence: story.confidence,
          targetStatus,
          selected: true,
          mainObjectives: story.mainObjectives,
          optionalObjectives: story.optionalObjectives,
        });
        return Array.from(byId.values());
      });
    },
    []
  );

  const mergeOperationalIntoStage = useCallback(
    (ops: OperationalTaskScanMatch[], modeUsed: QuestScreenshotScanMode) => {
      if (ops.length === 0) return;
      setStagedOperational((prev) => {
        const byKey = new Map(prev.map((e) => [e.key, e]));
        for (const op of ops) {
          const key = `${op.cadence}:${op.title.toLowerCase()}`;
          const targetStatus: 'active' | 'completed' | 'failed' =
            modeUsed === 'completed'
              ? 'completed'
              : modeUsed === 'active'
                ? 'active'
                : op.detectedStatus;
          byKey.set(key, {
            key,
            title: op.title,
            cadence: op.cadence,
            targetStatus,
            timeRemainingMs: op.timeRemainingMs,
            timeLabel: op.timeLabel,
            location: op.location,
            selected: true,
          });
        }
        return Array.from(byKey.values());
      });
    },
    []
  );

  const runScanOnDataUrl = useCallback(
    async (dataUrl: string, sourceLabel: string) => {
      if (!bundle || scanning) return;
      setScanning(true);
      setScanProgress({ pct: 5, label: 'Preparing screenshot...' });
      try {
        const result = await scanTasksScreenshot({
          dataUrl,
          tasks: bundle.tasks,
          traders: bundle.traders,
          scanMode,
          onProgress: (pct, label) => setScanProgress({ pct, label }),
        });
        setPagesScanned((p) => p + 1);
        const totalFound =
          result.matches.length +
          result.operationalMatches.length +
          (result.storyChapter ? 1 : 0);
        setLastScanStats({
          rows: result.rowsDetected,
          matched: totalFound,
          source: sourceLabel,
          kind:
            result.screenKind === 'eft_story'
              ? 'STORY'
              : result.screenKind === 'eft_side'
                ? 'SIDE'
                : result.screenKind === 'eft_operational'
                  ? 'OPERATIONAL'
                  : result.screenKind === 'eft_trader_tasks'
                    ? 'TRADER'
                    : 'LIST',
        });

        if (result.storyChapter) {
          mergeStoryIntoStage(result.storyChapter, scanMode);
          const objCount =
            result.storyChapter.mainObjectives.length +
            result.storyChapter.optionalObjectives.length;
          showToast(
            `Scanned Story Chapter "${result.storyChapter.title}" (${objCount} objectives)`,
            'success'
          );
        } else {
          mergeMatchesIntoStage(result.matches, scanMode);
          mergeOperationalIntoStage(result.operationalMatches, scanMode);
          if (result.unlistedMatches.length > 0) {
            setUnlistedEntries((prev) => {
              const seen = new Set(prev.map((u) => u.rawTitle.toLowerCase()));
              const next = [...prev];
              for (const u of result.unlistedMatches) {
                if (!seen.has(u.rawTitle.toLowerCase())) {
                  seen.add(u.rawTitle.toLowerCase());
                  next.push(u);
                }
              }
              return next;
            });
          }
          if (
            result.matches.length === 0 &&
            result.operationalMatches.length === 0 &&
            result.unlistedMatches.length === 0
          ) {
            showToast(
              `Scanned ${sourceLabel} (${result.rowsDetected} rows) — no quest titles recognized. Open CHARACTER → TASKS (SIDE/STORY/OPERATIONAL) or TRADERS → TASKS.`,
              'warning'
            );
          } else {
            const parts: string[] = [];
            if (result.matches.length > 0) parts.push(`${result.matches.length} side`);
            if (result.operationalMatches.length > 0)
              parts.push(`${result.operationalMatches.length} daily/weekly`);
            showToast(
              `Found ${parts.join(' + ')} quest(s) in ${sourceLabel} — scroll & take another EFT screenshot for more pages`,
              'success'
            );
          }
        }
      } catch (err) {
        showToast(
          `Tasks scan failed: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      } finally {
        setScanning(false);
        setScanProgress(null);
      }
    },
    [
      bundle,
      scanning,
      scanMode,
      mergeMatchesIntoStage,
      mergeStoryIntoStage,
      mergeOperationalIntoStage,
      showToast,
    ]
  );

  const scanLatestEftScreenshot = useCallback(async () => {
    const bridge = getBridge();
    const files = await bridge.listRecentScreenshotFiles(5);
    const latest = files[0];
    if (!latest) {
      showToast('No screenshots found in EFT Screenshots folder.', 'warning');
      return;
    }
    const dataUrl = await bridge.readScreenshotAsDataUrl(latest.filePath);
    if (!dataUrl) {
      showToast(`Could not read ${latest.filename}`, 'error');
      return;
    }
    lastAutoScannedFileRef.current = latest.filePath;
    await runScanOnDataUrl(dataUrl, latest.filename);
  }, [runScanOnDataUrl, showToast]);

  // Auto-scan new PrintScreen screenshots while the modal is open on Tab 1 (waits if a scan is currently running)
  useEffect(() => {
    if (!open || tab !== 'screenshot' || !autoScanPrintScreen || !latestRawScreenshot) return;
    if (scanning || latestRawScreenshot.filePath === lastAutoScannedFileRef.current) return;
    lastAutoScannedFileRef.current = latestRawScreenshot.filePath;

    let cancelled = false;
    (async () => {
      const dataUrl = await getBridge().readScreenshotAsDataUrl(latestRawScreenshot.filePath);
      if (!cancelled && dataUrl) {
        await runScanOnDataUrl(dataUrl, latestRawScreenshot.filename);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, tab, autoScanPrintScreen, scanning, latestRawScreenshot, runScanOnDataUrl]);

  // Clipboard paste (Ctrl+V) support while modal is open on Tab 1
  useEffect(() => {
    if (!open || tab !== 'screenshot') return;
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
              runScanOnDataUrl(reader.result, 'Clipboard Image');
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
  }, [open, tab, runScanOnDataUrl]);

  // Compute reconciliation candidates: currently tracked active quests NOT in an active-only scan
  const missingPreviouslyActiveIds = useMemo(() => {
    const selectedActiveIds = new Set(
      stagedEntries
        .filter((e) => e.selected && e.targetAction === 'active')
        .map((e) => e.taskId)
    );
    if (selectedActiveIds.size === 0) return [];
    const selectedCompletedIds = new Set(
      stagedEntries
        .filter((e) => e.selected && e.targetAction === 'completed')
        .map((e) => e.taskId)
    );
    return profile.activeTaskIds.filter(
      (id) =>
        tasksById.has(id) &&
        taskStatuses[id] !== 'completed' &&
        taskStatuses[id] !== 'wrong_faction' &&
        !selectedActiveIds.has(id) &&
        !selectedCompletedIds.has(id)
    );
  }, [stagedEntries, profile.activeTaskIds, tasksById, taskStatuses]);

  const handleApplyStaged = () => {
    const selected = stagedEntries.filter((e) => e.selected);
    const selectedStories = stagedStories.filter((s) => s.selected);
    const selectedOps = stagedOperational.filter((o) => o.selected);
    if (selected.length === 0 && selectedStories.length === 0 && selectedOps.length === 0) return;

    const extraParts: string[] = [];
    if (selectedStories.length > 0) {
      extraParts.push(`${selectedStories.length} Story`);
    }
    if (selectedOps.length > 0) {
      extraParts.push(`${selectedOps.length} Daily/Weekly`);
    }

    if (selected.length > 0 || (reconcileMissingActive && missingPreviouslyActiveIds.length > 0)) {
      const markCompletedIds = selected
        .filter((e) => e.targetAction === 'completed')
        .map((e) => e.taskId);
      const markActiveIds = selected
        .filter((e) => e.targetAction === 'active')
        .map((e) => e.taskId);

      if (reconcileMissingActive && missingPreviouslyActiveIds.length > 0) {
        markCompletedIds.push(...missingPreviouslyActiveIds);
      }

      const customToast =
        extraParts.length > 0
          ? `Applied ${markCompletedIds.length} completed, ${markActiveIds.length} active + ${extraParts.join(' + ')}`
          : undefined;

      applyQuestBatchUpdate(
        {
          markCompletedIds,
          markActiveIds,
          autoCompletePrereqs,
        },
        customToast
      );
    }

    for (const st of selectedStories) {
      upsertStoryChapter({
        chapterId: st.chapterId,
        title: st.title,
        status: st.targetStatus,
        mainObjectives: st.mainObjectives,
        optionalObjectives: st.optionalObjectives,
        updatedAt: Date.now(),
      });
    }

    for (const op of selectedOps) {
      upsertOperationalTask({
        id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: op.title,
        cadence: op.cadence,
        location: op.location,
        status: op.targetStatus,
        expiresAt: op.timeRemainingMs != null ? Date.now() + op.timeRemainingMs : null,
        updatedAt: Date.now(),
      });
    }

    if (selected.length === 0 && extraParts.length > 0) {
      showToast(`Saved ${extraParts.join(' + ')} quest(s)`, 'success');
    }

    setStagedEntries([]);
    setStagedStories([]);
    setStagedOperational([]);
    setUnlistedEntries([]);
    setPagesScanned(0);
    setReconcileMissingActive(false);
    onClose();
  };

  // Tab 2: Quick Catch-Up filtered quests
  const questTraders = useMemo(() => {
    if (!bundle) return [];
    return Object.values(bundle.traders).filter((tr) =>
      bundle.tasks.some((t) => t.traderId === tr.id)
    );
  }, [bundle]);

  const catchupTasks = useMemo(() => {
    if (!bundle) return [];
    const q = catchupQuery.trim().toLowerCase();
    return bundle.tasks
      .filter((t) => {
        if (taskStatuses[t.id] === 'wrong_faction') return false;
        if (catchupTrader !== 'ALL' && t.traderId !== catchupTrader) return false;
        if (hideCompleted && profile.completedTaskIds.includes(t.id)) return false;
        if (q && !t.name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => a.minPlayerLevel - b.minPlayerLevel || a.name.localeCompare(b.name));
  }, [bundle, taskStatuses, catchupTrader, hideCompleted, profile.completedTaskIds, catchupQuery]);

  const handleParseJsonText = (raw: string) => {
    setJsonInput(raw);
    setJsonError(null);
    if (!raw.trim()) {
      setJsonPreview(null);
      return;
    }
    try {
      const parsed = parseImportedQuestProgressJson(raw, tasksById, gameMode);
      setJsonPreview(parsed);
    } catch (err) {
      setJsonPreview(null);
      setJsonError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!open || !bundle) return null;

  const selectedCount = stagedEntries.filter((e) => e.selected).length;
  const selectedStoryCount = stagedStories.filter((s) => s.selected).length;
  const selectedOpCount = stagedOperational.filter((o) => o.selected).length;
  const totalSelectedCount = selectedCount + selectedStoryCount + selectedOpCount;
  const selectedDoneCount = stagedEntries.filter(
    (e) => e.selected && e.targetAction === 'completed'
  ).length;
  const selectedActiveCount = stagedEntries.filter(
    (e) => e.selected && e.targetAction === 'active'
  ).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[88vh] rounded-xl bg-[#0f1318] border border-[#2d3542] shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-[#1d232c] flex items-center justify-between gap-3 bg-[#13171d]">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#d2af78]">
              100% Local · ToS-Safe Quest Sync
            </div>
            <h2 className="text-base font-bold text-[#e6e2d6]">
              Catch Up & Import Quest Progress
            </h2>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-md bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[#9aa2b1] hover:text-[#e6e2d6] flex items-center justify-center"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-5 pt-3 pb-2 border-b border-[#1d232c] bg-[#0e1116] flex flex-wrap gap-2">
          {(
            [
              ['screenshot', 'Scan Tasks Screenshot', Camera],
              ['catchup', 'Quick Catch-Up Checklist', ListChecks],
              ['logs', 'EFT Logs & JSON Import', History],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                tab === id
                  ? 'bg-[#d2af78] border-[#d2af78] text-[#0b0d10]'
                  : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1] hover:text-[#e6e2d6]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {tab === 'screenshot' && (
            <>
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-3.5 text-xs text-[#9aa2b1] space-y-1.5">
                <div className="font-semibold text-[#e6e2d6]">
                  Where to screenshot in Escape from Tarkov:
                </div>
                <ul className="list-disc list-inside space-y-1 text-[11px]">
                  <li>
                    <span className="text-sky-300 font-semibold">Active Side Quests:</span>{' '}
                    <span className="text-[#d2af78] font-semibold">CHARACTER → TASKS → SIDE</span> (scroll &amp; press your <span className="text-[#e6e2d6] font-semibold">EFT Screenshot key</span> across pages).
                  </li>
                  <li>
                    <span className="text-amber-300 font-semibold">Story Chapters:</span>{' '}
                    <span className="text-[#d2af78] font-semibold">CHARACTER → TASKS → STORY</span> (select a chapter like Tour or Batya and press your <span className="text-[#e6e2d6] font-semibold">EFT Screenshot key</span>).
                  </li>
                  <li>
                    <span className="text-emerald-300 font-semibold">Completed &amp; Ongoing by Trader:</span>{' '}
                    Open <span className="text-[#d2af78] font-semibold">TRADERS → [Trader] → TASKS</span> and enable{' '}
                    <span className="text-[#e6e2d6] font-semibold">Show completed</span> — <span className="text-sky-300 font-semibold">blue</span> rows auto-mark as <span className="text-emerald-300 font-semibold">Done</span>, <span className="text-amber-300 font-semibold">brown/orange</span> rows as <span className="text-sky-300 font-semibold">Active</span>, and timed Daily/Weekly tasks route cleanly to the <span className="text-violet-300 font-semibold">Daily / Weekly</span> tab.
                  </li>
                  <li>
                    <span className="text-violet-300 font-semibold">Daily &amp; Weekly Tasks:</span>{' '}
                    Scan <span className="text-[#d2af78] font-semibold">CHARACTER → TASKS → OPERATIONAL</span> or timed rows in <span className="text-[#d2af78] font-semibold">TRADERS → TASKS</span>.
                  </li>
                </ul>
                <div className="pt-1.5 border-t border-[#1e2636] text-[11px] text-[#b8c0cf]">
                  <span className="font-semibold text-[#e5a95c]">Tip:</span> Windows{' '}
                  <kbd className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#2a3548] text-[#ebe7dc]">PrintScreen</kbd> can collide with Snipping Tool — rebind{' '}
                  <span className="font-semibold text-[#ebe7dc]">Settings → Controls → Make Screenshot</span> in EFT (e.g.{' '}
                  <kbd className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#2a3548] text-[#ebe7dc]">F12</kbd> or{' '}
                  <kbd className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#2a3548] text-[#ebe7dc]">Scroll Lock</kbd>) for smooth auto-scanning.
                </div>
              </div>

              {/* Scan Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#656e7d] font-semibold uppercase tracking-wider mr-1">
                    Scan Mode:
                  </span>
                  {(
                    [
                      ['auto', 'Auto-Detect'],
                      ['completed', 'Completed Quests'],
                      ['active', 'Active In-Game'],
                    ] as Array<[QuestScreenshotScanMode, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setScanMode(id)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                        scanMode === id
                          ? id === 'completed'
                            ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                            : id === 'active'
                              ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                              : 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                          : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 text-[11px] text-[#9aa2b1] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoScanPrintScreen}
                    onChange={(e) => setAutoScanPrintScreen(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Auto-scan new EFT screenshots while open
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={scanLatestEftScreenshot}
                  disabled={scanning}
                  className="h-9 px-3.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#0b0d10] text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                >
                  {scanning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  Scan Latest EFT Screenshot
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={scanning}
                  className="h-9 px-3 rounded-md bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs font-semibold text-[#e6e2d6] flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" /> Upload Screenshot
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') {
                        runScanOnDataUrl(reader.result, file.name);
                      }
                    };
                    reader.readAsDataURL(file);
                    e.target.value = '';
                  }}
                />
                <span className="text-[11px] text-[#656e7d] flex items-center gap-1 ml-1">
                  <ClipboardPaste className="w-3.5 h-3.5" /> or press Ctrl+V to paste
                </span>
                {(stagedEntries.length > 0 ||
                  stagedStories.length > 0 ||
                  stagedOperational.length > 0 ||
                  unlistedEntries.length > 0) && (
                  <button
                    onClick={() => {
                      setStagedEntries([]);
                      setStagedStories([]);
                      setStagedOperational([]);
                      setUnlistedEntries([]);
                      setPagesScanned(0);
                      setLastScanStats(null);
                      setReconcileMissingActive(false);
                    }}
                    className="ml-auto h-8 px-2.5 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-semibold flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> Clear Batch
                  </button>
                )}
              </div>

              {scanProgress && (
                <div className="rounded-md bg-[#13171d] border border-[#2d3542] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#e6e2d6] font-medium">{scanProgress.label}</span>
                    <span className="font-mono-num text-[#d2af78]">{scanProgress.pct}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#0b0d10] overflow-hidden">
                    <div
                      className="h-full bg-[#d2af78] transition-all duration-150"
                      style={{ width: `${scanProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Detected Story Chapters */}
              {stagedStories.length > 0 && (
                <div className="rounded-lg bg-[#13171d] border border-[#d2af78]/40 overflow-hidden">
                  <div className="px-4 py-2 border-b border-[#1d232c] bg-[#d2af78]/10 text-xs font-bold text-[#d2af78] flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" /> Story Chapters Detected ({stagedStories.length})
                  </div>
                  <div className="divide-y divide-[#1d232c]/70">
                    {stagedStories.map((st) => (
                      <div key={st.chapterId} className="px-3.5 py-2.5 space-y-1.5 text-xs">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={st.selected}
                            onChange={() =>
                              setStagedStories((prev) =>
                                prev.map((s) =>
                                  s.chapterId === st.chapterId
                                    ? { ...s, selected: !s.selected }
                                    : s
                                )
                              )
                            }
                            className="accent-[#d2af78] cursor-pointer"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="font-bold text-[#e6e2d6] truncate">
                              Chapter: {st.title}
                            </div>
                            <div className="text-[10px] text-[#9aa2b1]">
                              {st.mainObjectives.length} main · {st.optionalObjectives.length}{' '}
                              optional objectives · OCR {Math.round(st.confidence * 100)}%
                            </div>
                          </div>
                          <button
                            onClick={() =>
                              setStagedStories((prev) =>
                                prev.map((s) =>
                                  s.chapterId === st.chapterId
                                    ? {
                                        ...s,
                                        targetStatus:
                                          s.targetStatus === 'completed' ? 'active' : 'completed',
                                      }
                                    : s
                                )
                              )
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              st.targetStatus === 'completed'
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                : 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                            }`}
                          >
                            {st.targetStatus === 'completed' ? 'DONE' : 'ACTIVE'}
                          </button>
                          <button
                            onClick={() =>
                              setStagedStories((prev) =>
                                prev.filter((s) => s.chapterId !== st.chapterId)
                              )
                            }
                            className="text-[#656e7d] hover:text-rose-400 p-1"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {(st.mainObjectives.length > 0 || st.optionalObjectives.length > 0) && (
                          <div className="pl-6 space-y-0.5 text-[11px] text-[#9aa2b1]">
                            {st.mainObjectives.map((o, idx) => (
                              <div key={`m-${idx}`} className="truncate">
                                • {o.text}
                              </div>
                            ))}
                            {st.optionalObjectives.slice(0, 3).map((o, idx) => (
                              <div key={`o-${idx}`} className="truncate text-[#656e7d]">
                                ◦ {o.text} (optional)
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Detected Operational (Daily / Weekly) Tasks */}
              {stagedOperational.length > 0 && (
                <div className="rounded-lg bg-[#13171d] border border-violet-500/40 overflow-hidden">
                  <div className="px-4 py-2 border-b border-[#1d232c] bg-violet-500/10 text-xs font-bold text-violet-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" /> Daily / Weekly Operational Tasks Detected ({stagedOperational.length})
                  </div>
                  <div className="divide-y divide-[#1d232c]/70">
                    {stagedOperational.map((op) => (
                      <div key={op.key} className="px-3.5 py-2 flex items-center gap-2.5 text-xs">
                        <input
                          type="checkbox"
                          checked={op.selected}
                          onChange={() =>
                            setStagedOperational((prev) =>
                              prev.map((o) => (o.key === op.key ? { ...o, selected: !o.selected } : o))
                            )
                          }
                          className="accent-violet-400 cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-[#e6e2d6] truncate">{op.title}</div>
                          <div className="text-[10px] text-[#9aa2b1]">
                            {[op.location, op.timeLabel ? `${op.timeLabel} left` : null]
                              .filter(Boolean)
                              .join(' · ') || 'Timed Operational Task'}
                          </div>
                        </div>
                        <button
                          onClick={() =>
                            setStagedOperational((prev) =>
                              prev.map((o) =>
                                o.key === op.key
                                  ? { ...o, cadence: o.cadence === 'weekly' ? 'daily' : 'weekly' }
                                  : o
                              )
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                            op.cadence === 'weekly'
                              ? 'bg-violet-500/20 border-violet-500/50 text-violet-200'
                              : 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                          }`}
                          title="Click to toggle Weekly vs Daily"
                        >
                          {op.cadence}
                        </button>
                        <button
                          onClick={() =>
                            setStagedOperational((prev) =>
                              prev.map((o) =>
                                o.key === op.key
                                  ? {
                                      ...o,
                                      targetStatus:
                                        o.targetStatus === 'completed' ? 'active' : 'completed',
                                    }
                                  : o
                              )
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            op.targetStatus === 'completed'
                              ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                              : 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                          }`}
                        >
                          {op.targetStatus === 'completed' ? 'DONE' : 'ACTIVE'}
                        </button>
                        <button
                          onClick={() =>
                            setStagedOperational((prev) => prev.filter((o) => o.key !== op.key))
                          }
                          className="text-[#656e7d] hover:text-rose-400 p-1"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Accumulated Side Quests */}
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#1d232c] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-bold text-[#e6e2d6]">
                    Detected Side Quests ({stagedEntries.length})
                    {pagesScanned > 0 && (
                      <span className="ml-2 text-[11px] font-normal text-[#9aa2b1]">
                        across {pagesScanned} screenshot{pagesScanned === 1 ? '' : 's'}
                        {lastScanStats
                          ? ` · last: ${lastScanStats.kind} (${lastScanStats.matched} matched)`
                          : ''}
                      </span>
                    )}
                  </div>
                  {stagedEntries.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        onClick={() =>
                          setStagedEntries((prev) =>
                            prev.map((e) => ({ ...e, targetAction: 'completed' }))
                          )
                        }
                        className="text-emerald-300 hover:underline"
                      >
                        Set All Done
                      </button>
                      <span className="text-[#2d3542]">|</span>
                      <button
                        onClick={() =>
                          setStagedEntries((prev) =>
                            prev.map((e) => ({ ...e, targetAction: 'active' }))
                          )
                        }
                        className="text-sky-300 hover:underline"
                      >
                        Set All Active
                      </button>
                    </div>
                  )}
                </div>

                {stagedEntries.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#656e7d]">
                    No quests scanned yet. Take an EFT screenshot of your Tasks screen or paste/upload a screenshot above.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-[#1d232c]/60">
                    {stagedEntries.map((entry) => (
                      <div
                        key={entry.taskId}
                        className="px-3.5 py-2 flex items-center gap-2.5 text-xs hover:bg-[#171c24]"
                      >
                        <input
                          type="checkbox"
                          checked={entry.selected}
                          onChange={() =>
                            setStagedEntries((prev) =>
                              prev.map((e) =>
                                e.taskId === entry.taskId ? { ...e, selected: !e.selected } : e
                              )
                            )
                          }
                          className="accent-[#d2af78] cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-[#e6e2d6] truncate">
                            {entry.taskName}
                          </div>
                          <div className="text-[10px] text-[#656e7d] truncate">
                            {entry.traderName} · OCR {Math.round(entry.confidence * 100)}%
                          </div>
                        </div>
                        <button
                          onClick={() =>
                            setStagedEntries((prev) =>
                              prev.map((e) =>
                                e.taskId === entry.taskId
                                  ? {
                                      ...e,
                                      targetAction:
                                        e.targetAction === 'completed' ? 'active' : 'completed',
                                    }
                                  : e
                              )
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            entry.targetAction === 'completed'
                              ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                              : 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                          }`}
                          title="Click to toggle Completed vs Active"
                        >
                          {entry.targetAction === 'completed' ? 'DONE' : 'ACTIVE'}
                        </button>
                        <button
                          onClick={() =>
                            setStagedEntries((prev) =>
                              prev.filter((e) => e.taskId !== entry.taskId)
                            )
                          }
                          className="text-[#656e7d] hover:text-rose-400 p-1"
                          title="Remove from batch"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Unlisted / Seasonal Quests Notice */}
              {unlistedEntries.length > 0 && (
                <div className="rounded-md bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200">
                  <span className="font-semibold">
                    Unlisted / seasonal EFT quest{unlistedEntries.length === 1 ? '' : 's'} read (not in tarkov.dev catalog yet):
                  </span>{' '}
                  {unlistedEntries.map((u) => `${u.rawTitle} (${u.detectedStatus})`).join(', ')}
                </div>
              )}

              {/* Apply Options */}
              {(stagedEntries.length > 0 || stagedStories.length > 0 || stagedOperational.length > 0) && (
                <div className="space-y-2.5 pt-1">
                  {stagedEntries.length > 0 && (
                    <label className="flex items-center gap-2 text-xs text-[#e6e2d6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoCompletePrereqs}
                        onChange={(e) => setAutoCompletePrereqs(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      Also automatically mark required prerequisite quests as Completed
                    </label>
                  )}

                  {missingPreviouslyActiveIds.length > 0 && (
                    <label className="flex items-start gap-2 p-2.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={reconcileMissingActive}
                        onChange={(e) => setReconcileMissingActive(e.target.checked)}
                        className="mt-0.5 accent-amber-400"
                      />
                      <span>
                        <span className="font-semibold">
                          Reconcile old active quests ({missingPreviouslyActiveIds.length}):
                        </span>{' '}
                        You have {missingPreviouslyActiveIds.length} previously logged Active quests not present in this scan. Check this only if you scanned ALL pages of your Active list and want the missing ones moved to Completed.
                      </span>
                    </label>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      onClick={handleApplyStaged}
                      disabled={totalSelectedCount === 0}
                      className="h-9 px-4 rounded-md bg-[#d2af78] hover:bg-[#e0c08b] text-[#0b0d10] text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Apply{' '}
                      {[
                        selectedCount > 0 ? `${selectedDoneCount} Done, ${selectedActiveCount} Active` : '',
                        selectedStoryCount > 0 ? `${selectedStoryCount} Story` : '',
                        selectedOpCount > 0 ? `${selectedOpCount} Daily/Weekly` : '',
                      ]
                        .filter(Boolean)
                        .join(' + ')}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'catchup' && (
            <>
              {/* Quick PMC Level & Faction Bar */}
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#9aa2b1] font-semibold">PMC Faction:</span>
                    {(['USEC', 'BEAR'] as const).map((fac) => (
                      <button
                        key={fac}
                        onClick={() => updateProfile((prev) => ({ ...prev, faction: fac }))}
                        className={`px-2.5 py-1 rounded text-[11px] font-bold border ${
                          profile.faction === fac
                            ? 'bg-[#d2af78]/20 border-[#d2af78] text-[#d2af78]'
                            : 'bg-[#0b0d10] border-[#2d3542] text-[#9aa2b1]'
                        }`}
                      >
                        {fac}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#9aa2b1] font-semibold">Level:</span>
                    <input
                      type="number"
                      min={1}
                      max={79}
                      value={profile.playerLevel}
                      onChange={(e) => {
                        const lvl = Math.max(1, Math.min(79, Number(e.target.value) || 1));
                        updateProfile((prev) => ({ ...prev, playerLevel: lvl }));
                      }}
                      className="w-16 h-7 px-2 rounded bg-[#0b0d10] border border-[#2d3542] text-xs font-mono-num text-[#e6e2d6]"
                    />
                  </div>
                </div>
                <div className="text-[11px] text-[#9aa2b1]">
                  Progress: <span className="text-emerald-400 font-bold">{profile.completedTaskIds.length}</span> done ·{' '}
                  <span className="text-sky-300 font-bold">{profile.activeTaskIds.length}</span> active in-game
                </div>
              </div>

              {/* Trader Tabs */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setCatchupTrader('ALL')}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                    catchupTrader === 'ALL'
                      ? 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                      : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1]'
                  }`}
                >
                  All Traders
                </button>
                {questTraders.map((tr) => {
                  const total = bundle.tasks.filter(
                    (t) => t.traderId === tr.id && taskStatuses[t.id] !== 'wrong_faction'
                  ).length;
                  const done = bundle.tasks.filter(
                    (t) => t.traderId === tr.id && profile.completedTaskIds.includes(t.id)
                  ).length;
                  return (
                    <button
                      key={tr.id}
                      onClick={() => setCatchupTrader(tr.id)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                        catchupTrader === tr.id
                          ? 'bg-[#d2af78]/20 border-[#d2af78]/60 text-[#d2af78]'
                          : 'bg-[#13171d] border-[#1d232c] text-[#9aa2b1]'
                      }`}
                    >
                      {tr.name} <span className="opacity-70 font-mono-num">({done}/{total})</span>
                    </button>
                  );
                })}
              </div>

              {/* Search + Bulk actions */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[200px] flex items-center gap-2 h-8 px-2.5 rounded bg-[#13171d] border border-[#2d3542]">
                  <Search className="w-3.5 h-3.5 text-[#d2af78]" />
                  <input
                    value={catchupQuery}
                    onChange={(e) => setCatchupQuery(e.target.value)}
                    placeholder="Filter quest name..."
                    className="w-full bg-transparent text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs text-[#9aa2b1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hideCompleted}
                    onChange={(e) => setHideCompleted(e.target.checked)}
                    className="accent-[#d2af78]"
                  />
                  Hide Done
                </label>
                {catchupTasks.length > 0 && catchupTasks.length <= 80 && (
                  <button
                    onClick={() =>
                      applyQuestBatchUpdate(
                        {
                          markCompletedIds: catchupTasks.map((t) => t.id),
                          autoCompletePrereqs: true,
                        },
                        `Marked ${catchupTasks.length} visible quests as Completed`
                      )
                    }
                    className="h-8 px-2.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold"
                  >
                    Mark {catchupTasks.length} Visible Done
                  </button>
                )}
              </div>

              {/* Fast 3-State Checklist */}
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] max-h-[44vh] overflow-y-auto divide-y divide-[#1d232c]/60">
                {catchupTasks.map((t) => {
                  const isDone = profile.completedTaskIds.includes(t.id);
                  const isActive = !isDone && profile.activeTaskIds.includes(t.id);
                  const strictPrereqs = getStrictUpstreamPrerequisites(t.id, tasksById).filter(
                    (id) => !profile.completedTaskIds.includes(id)
                  );
                  return (
                    <div
                      key={t.id}
                      className="px-3.5 py-2 flex items-center gap-2.5 text-xs hover:bg-[#171c24]"
                    >
                      <div className="flex-1 min-w-0">
                        <div
                          className={`font-semibold truncate ${
                            isDone ? 'line-through text-emerald-400/75' : 'text-[#e6e2d6]'
                          }`}
                        >
                          {t.name}
                        </div>
                        <div className="text-[10px] text-[#656e7d]">
                          {bundle.traders[t.traderId]?.name ?? 'Trader'} · Lvl {t.minPlayerLevel}+
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() =>
                            applyQuestBatchUpdate(
                              { unmarkActiveIds: [t.id], unmarkCompletedIds: [t.id] },
                              `Reset ${t.name}`
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            !isDone && !isActive
                              ? 'bg-[#252d3a] border-[#475569] text-[#e6e2d6]'
                              : 'bg-[#0b0d10] border-[#1d232c] text-[#656e7d] hover:text-[#e6e2d6]'
                          }`}
                        >
                          Open
                        </button>
                        <button
                          onClick={() =>
                            applyQuestBatchUpdate(
                              { markActiveIds: [t.id], autoCompletePrereqs: true },
                              `Marked ${t.name} Active`
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            isActive
                              ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                              : 'bg-[#0b0d10] border-[#1d232c] text-[#656e7d] hover:text-sky-300'
                          }`}
                        >
                          Active
                        </button>
                        <button
                          onClick={() =>
                            applyQuestBatchUpdate(
                              { markCompletedIds: [t.id], autoCompletePrereqs: false },
                              `Marked ${t.name} Done`
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border flex items-center gap-1 ${
                            isDone
                              ? 'bg-emerald-500/25 border-emerald-500/60 text-emerald-300'
                              : 'bg-[#0b0d10] border-[#1d232c] text-[#656e7d] hover:text-emerald-300'
                          }`}
                        >
                          <Check className="w-3 h-3" /> Done
                        </button>
                        {!isDone && strictPrereqs.length > 0 && (
                          <button
                            onClick={() =>
                              applyQuestBatchUpdate({
                                markCompletedIds: [t.id],
                                autoCompletePrereqs: true,
                              })
                            }
                            className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#d2af78]/15 border border-[#d2af78]/40 text-[#d2af78] flex items-center gap-0.5"
                            title={`Complete ${t.name} and ${strictPrereqs.length} prerequisite quest(s)`}
                          >
                            <GitBranch className="w-2.5 h-2.5" />+{strictPrereqs.length}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {catchupTasks.length === 0 && (
                  <div className="py-10 text-center text-xs text-[#656e7d]">
                    No quests match this filter.
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'logs' && (
            <>
              {/* Current EFT Logs Status */}
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78]">
                    EFT Session Logs Coverage
                  </h3>
                  {lastLogSyncInfo && (
                    <span className="text-[11px] font-mono-num text-emerald-300">
                      {lastLogSyncInfo.sessionsScanned} session
                      {lastLogSyncInfo.sessionsScanned === 1 ? '' : 's'} scanned
                    </span>
                  )}
                </div>
                <div className="text-xs text-[#9aa2b1] space-y-1">
                  <div>
                    <span className="text-[#656e7d]">Active Logs Folder:</span>{' '}
                    <span className="font-mono-num text-[#e6e2d6]">
                      {logWatcherStatus?.directory ?? 'Not detected'}
                    </span>
                  </div>
                  {lastLogSyncInfo?.earliestSessionDate && (
                    <div>
                      <span className="text-[#656e7d]">Earliest Session Found:</span>{' '}
                      <span className="font-mono-num text-[#d2af78]">
                        {lastLogSyncInfo.earliestSessionDate}
                      </span>
                      {lastLogSyncInfo.latestSessionDate && (
                        <>
                          {' '}
                          →{' '}
                          <span className="font-mono-num text-[#e6e2d6]">
                            {lastLogSyncInfo.latestSessionDate}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] text-[#9aa2b1] pt-1 leading-relaxed">
                    Escape from Tarkov only writes quest accept/complete events into local{' '}
                    <code className="text-[#e6e2d6]">push-notifications_*.log</code> files when
                    you click Accept or Complete in-game. Quests finished before you installed or
                    reinstalled the game are not stored in EFT&apos;s log folder — use{' '}
                    <button
                      onClick={() => setTab('screenshot')}
                      className="text-[#d2af78] underline"
                    >
                      Scan Tasks Screenshot
                    </button>{' '}
                    or{' '}
                    <button
                      onClick={() => setTab('catchup')}
                      className="text-[#d2af78] underline"
                    >
                      Quick Catch-Up
                    </button>{' '}
                    to sync older progress.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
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
                    className="h-8 px-3 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingLogs ? 'animate-spin' : ''}`} />
                    Rescan All EFT Logs
                  </button>
                  <button
                    onClick={async () => {
                      setImportingFolder(true);
                      try {
                        await importTasksFromLogsFolder();
                      } finally {
                        setImportingFolder(false);
                      }
                    }}
                    disabled={importingFolder}
                    className="h-8 px-3 rounded-md bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs font-semibold text-[#e6e2d6] flex items-center gap-1.5 disabled:opacity-60"
                    title="Import quest history from an older BSG Launcher or backed-up EFT Logs folder without changing your active live watcher"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#d2af78]" />
                    Import Older / Archived Logs Folder...
                  </button>
                </div>
              </div>

              {/* JSON / TarkovTracker Progress Import */}
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78] flex items-center gap-1.5">
                    <FileJson className="w-3.5 h-3.5" /> Import JSON / TarkovTracker Export
                  </h3>
                  <button
                    onClick={() => jsonFileInputRef.current?.click()}
                    className="h-7 px-2.5 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-[11px] font-semibold text-[#e6e2d6] flex items-center gap-1"
                  >
                    <Upload className="w-3 h-3" /> Load JSON File
                  </button>
                  <input
                    ref={jsonFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === 'string') {
                          handleParseJsonText(reader.result);
                        }
                      };
                      reader.readAsText(file);
                      e.target.value = '';
                    }}
                  />
                </div>
                <textarea
                  value={jsonInput}
                  onChange={(e) => handleParseJsonText(e.target.value)}
                  rows={5}
                  placeholder='Paste TarkovTracker export JSON, Companion backup JSON, or { "completedTaskIds": [...] }...'
                  className="w-full p-2.5 rounded bg-[#0b0d10] border border-[#2d3542] text-[11px] font-mono text-[#e6e2d6] placeholder-[#656e7d] outline-none focus:border-[#d2af78]"
                />
                {jsonError && <div className="text-xs text-rose-400">{jsonError}</div>}
                {jsonPreview && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-xs">
                    <div className="text-emerald-200">
                      <span className="font-bold">{jsonPreview.format}:</span>{' '}
                      {jsonPreview.completedTaskIds.length} completed,{' '}
                      {jsonPreview.activeTaskIds.length} active
                      {jsonPreview.ignoredCount > 0 && (
                        <span className="text-[#9aa2b1]">
                          {' '}
                          ({jsonPreview.ignoredCount} unknown IDs skipped)
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        applyQuestBatchUpdate(
                          {
                            markCompletedIds: jsonPreview.completedTaskIds,
                            markActiveIds: jsonPreview.activeTaskIds,
                            autoCompletePrereqs: true,
                          },
                          `Imported ${jsonPreview.completedTaskIds.length} completed & ${jsonPreview.activeTaskIds.length} active quests`
                        );
                        setJsonInput('');
                        setJsonPreview(null);
                        onClose();
                      }}
                      className="h-7 px-3 rounded bg-emerald-500 hover:bg-emerald-400 text-[#0b0d10] text-xs font-bold"
                    >
                      Apply Import
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
