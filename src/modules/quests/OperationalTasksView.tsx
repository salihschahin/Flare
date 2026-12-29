import { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../state/AppContext';
import type { OperationalTaskEntry } from '../../types/tarkov';

interface OperationalTasksViewProps {
  onOpenScanner: () => void;
}

function formatRemaining(expiresAt: number | null, now: number): { label: string; expired: boolean } {
  if (expiresAt == null) return { label: 'No timer set', expired: false };
  const diff = expiresAt - now;
  if (diff <= 0) return { label: 'EXPIRED', expired: true };
  const totalMins = Math.floor(diff / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hrs = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return { label: `${days}d ${hrs}h left`, expired: false };
  if (hrs > 0) return { label: `${hrs}h ${mins}m left`, expired: false };
  return { label: `${Math.max(1, mins)}m left`, expired: false };
}

export function OperationalTasksView({ onOpenScanner }: OperationalTasksViewProps) {
  const {
    bundle,
    profile,
    upsertOperationalTask,
    updateOperationalTaskStatus,
    removeOperationalTask,
    clearExpiredOperationalTasks,
    showToast,
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'weekly' | 'daily' | 'active' | 'completed'>('all');
  const [now, setNow] = useState(() => Date.now());
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [cadence, setCadence] = useState<'daily' | 'weekly'>('weekly');
  const [traderName, setTraderName] = useState('Prapor');
  const [location, setLocation] = useState('Any location');
  const [durationHours, setDurationHours] = useState('168');
  const [notes, setNotes] = useState('');

  // Live countdown tick every 30 seconds
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const tasks = profile.operationalTasks ?? [];
  const expiredCount = useMemo(
    () => tasks.filter((t) => t.expiresAt != null && t.expiresAt <= now).length,
    [tasks, now]
  );

  const filtered = useMemo(() => {
    return tasks
      .filter((t) => {
        if (filter === 'weekly' && t.cadence !== 'weekly') return false;
        if (filter === 'daily' && t.cadence !== 'daily') return false;
        if (filter === 'active' && t.status !== 'active') return false;
        if (filter === 'completed' && t.status !== 'completed') return false;
        return true;
      })
      .sort((a, b) => {
        // Active non-expired first, then weekly before daily, then soonest expiry
        const aDone = a.status === 'completed' ? 1 : 0;
        const bDone = b.status === 'completed' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const aExp = a.expiresAt != null && a.expiresAt <= now ? 1 : 0;
        const bExp = b.expiresAt != null && b.expiresAt <= now ? 1 : 0;
        if (aExp !== bExp) return aExp - bExp;
        return (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity);
      });
  }, [tasks, filter, now]);

  const traderOptions = useMemo(() => {
    if (!bundle) return ['Prapor', 'Therapist', 'Fence', 'Skier', 'Peacekeeper', 'Mechanic', 'Ragman', 'Jaeger', 'Ref'];
    return Object.values(bundle.traders).map((t) => t.name);
  }, [bundle]);

  const mapOptions = useMemo(() => {
    const defaults = ['Any location', 'Customs', 'Woods', 'Factory', 'Shoreline', 'Interchange', 'Reserve', 'Lighthouse', 'Streets of Tarkov', 'Ground Zero', 'The Lab'];
    if (!bundle) return defaults;
    const names = bundle.maps
      .filter((m) => !['ground-zero-tutorial', 'the-lab-dark'].includes(m.normalizedName))
      .map((m) => m.name);
    return ['Any location', ...names];
  }, [bundle]);

  const handleAdd = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const hrs = Math.max(0, Number(durationHours) || 0);
    const entry: OperationalTaskEntry = {
      id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmed,
      cadence,
      traderName: traderName || undefined,
      location: location || undefined,
      status: 'active',
      expiresAt: hrs > 0 ? Date.now() + hrs * 3600 * 1000 : null,
      notes: notes.trim() || undefined,
      updatedAt: Date.now(),
    };
    upsertOperationalTask(entry);
    showToast(`Added ${cadence} operational task: ${trimmed}`, 'success');
    setTitle('');
    setNotes('');
    setAdding(false);
  };

  return (
    <div className="h-full min-h-0 flex flex-col overflow-hidden bg-[#090c12]">
      {/* Toolbar */}
      <div className="shrink-0 px-6 py-3.5 border-b border-[#1c2432] bg-[#0c1017] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', `All (${tasks.length})`],
              ['weekly', `Weekly (${tasks.filter((t) => t.cadence === 'weekly').length})`],
              ['daily', `Daily (${tasks.filter((t) => t.cadence === 'daily').length})`],
              ['active', `Active (${tasks.filter((t) => t.status === 'active').length})`],
              ['completed', `Done (${tasks.filter((t) => t.status === 'completed').length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                filter === id
                  ? 'bg-[#e5a95c] border-[#e5a95c] text-[#090b10]'
                  : 'bg-[#121722] border-[#1e2636] text-[#98a2b3] hover:text-[#ebe7dc]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {expiredCount > 0 && (
            <button
              onClick={clearExpiredOperationalTasks}
              className="h-8 px-2.5 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear {expiredCount} Expired
            </button>
          )}
          <button
            onClick={onOpenScanner}
            className="h-8 px-3 rounded bg-[#d2af78]/15 hover:bg-[#d2af78]/25 border border-[#d2af78]/50 text-[#d2af78] text-xs font-semibold flex items-center gap-1.5"
            title="Scan CHARACTER -> TASKS -> OPERATIONAL or TRADERS -> TASKS screenshots"
          >
            <Camera className="w-3.5 h-3.5" /> Scan Operational Screenshot
          </button>
          <button
            onClick={() => setAdding((v) => !v)}
            className="h-8 px-3 rounded bg-emerald-500 hover:bg-emerald-400 text-[#0b0d10] text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Add Daily / Weekly
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
        {/* Quick Add Form */}
        {adding && (
          <div className="rounded-lg bg-[#13171d] border border-[#d2af78]/40 p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-[#d2af78]">
              Add Timed Operational Task (kept separate from Side &amp; Story Quests)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Task title (e.g. Elimination, Find and transfer...)"
                className="md:col-span-5 h-8 px-2.5 rounded bg-[#0b0d10] border border-[#2d3542] text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none focus:border-[#d2af78]"
              />
              <div className="md:col-span-2 flex gap-1">
                {(['daily', 'weekly'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setCadence(c);
                      setDurationHours(c === 'weekly' ? '168' : '24');
                    }}
                    className={`flex-1 h-8 rounded text-[11px] font-bold uppercase border ${
                      cadence === c
                        ? c === 'weekly'
                          ? 'bg-violet-500/25 border-violet-500/60 text-violet-200'
                          : 'bg-cyan-500/25 border-cyan-500/60 text-cyan-200'
                        : 'bg-[#0b0d10] border-[#2d3542] text-[#9aa2b1]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <select
                value={traderName}
                onChange={(e) => setTraderName(e.target.value)}
                className="md:col-span-2 h-8 px-2 rounded bg-[#0b0d10] border border-[#2d3542] text-xs text-[#e6e2d6]"
              >
                {traderOptions.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <select
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="md:col-span-2 h-8 px-2 rounded bg-[#0b0d10] border border-[#2d3542] text-xs text-[#e6e2d6]"
              >
                {mapOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <div className="md:col-span-1 flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={720}
                  value={durationHours}
                  onChange={(e) => setDurationHours(e.target.value)}
                  className="w-full h-8 px-2 rounded bg-[#0b0d10] border border-[#2d3542] text-xs font-mono-num text-[#e6e2d6]"
                  title="Hours remaining (24 = 1d, 168 = 7d)"
                />
                <span className="text-[10px] text-[#656e7d]">h</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional objective notes (e.g. Kill 15 Scavs on Woods with SMG)..."
                className="flex-1 min-w-[220px] h-8 px-2.5 rounded bg-[#0b0d10] border border-[#2d3542] text-xs text-[#e6e2d6] placeholder-[#656e7d] outline-none focus:border-[#d2af78]"
              />
              <button
                onClick={handleAdd}
                disabled={!title.trim()}
                className="h-8 px-4 rounded bg-emerald-500 hover:bg-emerald-400 text-[#0b0d10] text-xs font-bold disabled:opacity-50"
              >
                Save Task
              </button>
              <button
                onClick={() => setAdding(false)}
                className="h-8 px-3 rounded bg-[#1a2029] border border-[#2d3542] text-xs text-[#9aa2b1]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* List */}
        {filtered.length === 0 ? (
          <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-10 text-center space-y-2">
            <Clock className="w-8 h-8 text-[#656e7d] mx-auto" />
            <div className="text-sm font-semibold text-[#e6e2d6]">
              No Daily or Weekly Operational Tasks tracked yet
            </div>
            <div className="text-xs text-[#9aa2b1] max-w-lg mx-auto">
              Timed Daily &amp; Weekly quests scanned from{' '}
              <span className="text-[#d2af78]">TRADERS → TASKS</span> or{' '}
              <span className="text-[#d2af78]">CHARACTER → TASKS → OPERATIONAL</span> automatically
              land here with their countdown timer so they never mix with your Side Quests.
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            {filtered.map((task) => {
              const rem = formatRemaining(task.expiresAt, now);
              const isDone = task.status === 'completed';
              return (
                <div
                  key={task.id}
                  className={`rounded-lg bg-[#13171d] border p-4 space-y-2.5 ${
                    isDone
                      ? 'border-emerald-500/35 opacity-75'
                      : rem.expired
                        ? 'border-rose-500/40'
                        : task.cadence === 'weekly'
                          ? 'border-violet-500/40'
                          : 'border-cyan-500/35'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${
                            task.cadence === 'weekly'
                              ? 'bg-violet-500/20 border-violet-500/50 text-violet-200'
                              : 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                          }`}
                        >
                          {task.cadence}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-semibold flex items-center gap-1 ${
                            rem.expired
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-[#0b0d10] border border-[#2d3542] text-[#d2af78]'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {rem.label}
                        </span>
                      </div>
                      <h3
                        className={`text-sm font-bold mt-1.5 ${
                          isDone ? 'line-through text-emerald-400/80' : 'text-[#e6e2d6]'
                        }`}
                      >
                        {task.title}
                      </h3>
                      <div className="text-[11px] text-[#9aa2b1] mt-0.5">
                        {[task.traderName, task.location].filter(Boolean).join(' · ') ||
                          'Operational Task'}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() =>
                          updateOperationalTaskStatus(task.id, isDone ? 'active' : 'completed')
                        }
                        className={`h-7 px-2.5 rounded text-[11px] font-bold flex items-center gap-1 ${
                          isDone
                            ? 'bg-[#1a2029] border border-[#2d3542] text-[#e6e2d6]'
                            : 'bg-emerald-500 hover:bg-emerald-400 text-[#0b0d10]'
                        }`}
                      >
                        {isDone ? (
                          <>
                            <RotateCcw className="w-3 h-3" /> Undo
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3 h-3" /> Done
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => removeOperationalTask(task.id)}
                        className="h-7 w-7 rounded bg-[#1a2029] hover:bg-rose-500/20 border border-[#2d3542] hover:border-rose-500/40 text-[#656e7d] hover:text-rose-300 flex items-center justify-center"
                        title="Delete operational task"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {task.notes && (
                    <div className="text-xs text-[#9aa2b1] bg-[#0b0d10] rounded px-2.5 py-2 border border-[#1d232c]">
                      {task.notes}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
