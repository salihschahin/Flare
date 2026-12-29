import { useMemo, useState } from 'react';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Radio,
  RotateCcw,
} from 'lucide-react';
import { EFT_STORY_CHAPTERS } from '../../data/storyChapters';
import { getBridge } from '../../services/bridge';
import { useApp } from '../../state/AppContext';
import type { StoryChapterProgress } from '../../types/tarkov';

interface StoryChaptersViewProps {
  onOpenScanner: () => void;
}

export function StoryChaptersView({ onOpenScanner }: StoryChaptersViewProps) {
  const { profile, setStoryChapterStatus, toggleStoryObjective } = useApp();
  const savedMap = profile.storyChapters ?? {};

  const chapters = useMemo(() => {
    const knownIds = new Set(EFT_STORY_CHAPTERS.map((c) => c.id));
    const list = EFT_STORY_CHAPTERS.map((cat) => {
      const saved: StoryChapterProgress | undefined = savedMap[cat.id];
      return {
        id: cat.id,
        name: cat.name,
        summary: cat.summary,
        maps: cat.maps,
        wikiLink: cat.wikiLink,
        status: saved?.status ?? ('not_started' as const),
        mainObjectives: saved?.mainObjectives ?? [],
        optionalObjectives: saved?.optionalObjectives ?? [],
        updatedAt: saved?.updatedAt ?? null,
        isCustom: false,
      };
    });

    // Include any dynamically scanned future BSG chapters
    for (const saved of Object.values(savedMap)) {
      if (knownIds.has(saved.chapterId)) continue;
      list.push({
        id: saved.chapterId,
        name: saved.title,
        summary: 'Scanned directly from your in-game Escape from Tarkov Story tab.',
        maps: [],
        wikiLink: '',
        status: saved.status,
        mainObjectives: saved.mainObjectives,
        optionalObjectives: saved.optionalObjectives,
        updatedAt: saved.updatedAt,
        isCustom: true,
      });
    }

    return list;
  }, [savedMap]);

  const [selectedId, setSelectedId] = useState<string>(() => {
    const firstActive = chapters.find((c) => c.status === 'active');
    return firstActive?.id ?? chapters[0]?.id ?? 'story-tour';
  });

  const selected = useMemo(
    () => chapters.find((c) => c.id === selectedId) ?? chapters[0] ?? null,
    [chapters, selectedId]
  );

  const activeCount = chapters.filter((c) => c.status === 'active').length;
  const doneCount = chapters.filter((c) => c.status === 'completed').length;

  return (
    <div className="h-full min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
      {/* Left: Chapter List */}
      <div className="lg:col-span-5 xl:col-span-4 min-h-0 border-r border-[#1c2432] flex flex-col overflow-hidden bg-[#0c1017]">
        <div className="shrink-0 px-4 py-3.5 border-b border-[#1c2432] flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-[#f2ede0] flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#e5a95c]" />
              Story Chapters ({chapters.length})
            </div>
            <div className="text-[11px] text-[#667085] mt-0.5">
              <span className="text-amber-300 font-semibold">{activeCount} active</span> ·{' '}
              <span className="text-emerald-400 font-semibold">{doneCount} completed</span>
            </div>
          </div>
          <button
            onClick={onOpenScanner}
            className="h-8 px-3 rounded-lg bg-[#e5a95c]/14 hover:bg-[#e5a95c]/24 border border-[#e5a95c]/45 text-[#f0be7a] text-xs font-semibold flex items-center gap-1.5"
            title="Scan your in-game CHARACTER -> TASKS -> STORY tab screenshots"
          >
            <Camera className="w-3.5 h-3.5" /> Scan Story
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#18202d]">
          {chapters.map((ch) => {
            const isSelected = selected?.id === ch.id;
            const totalObj = ch.mainObjectives.length + ch.optionalObjectives.length;
            const doneObj =
              ch.mainObjectives.filter((o) => o.completed).length +
              ch.optionalObjectives.filter((o) => o.completed).length;
            return (
              <button
                key={ch.id}
                onClick={() => setSelectedId(ch.id)}
                className={`w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors ${
                  isSelected ? 'bg-[#e5a95c]/12' : 'hover:bg-[#131926]'
                }`}
              >
                <div className="flex-1 min-w-0">
                  <div
                    className={`text-xs font-bold truncate ${
                      ch.status === 'completed'
                        ? 'line-through text-emerald-400/80'
                        : 'text-[#e6e2d6]'
                    }`}
                  >
                    {ch.name}
                  </div>
                  <div className="text-[10px] text-[#656e7d] truncate mt-0.5">
                    {totalObj > 0
                      ? `${doneObj}/${totalObj} scanned objectives`
                      : ch.maps.length > 0
                        ? ch.maps.slice(0, 3).join(' · ')
                        : 'Scan STORY screenshot to pull objectives'}
                  </div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 border ${
                    ch.status === 'completed'
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                      : ch.status === 'active'
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                        : 'bg-[#13171d] border-[#2d3542] text-[#656e7d]'
                  }`}
                >
                  {ch.status === 'completed'
                    ? 'Done'
                    : ch.status === 'active'
                      ? 'Active'
                      : 'Unstarted'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Chapter Details & Objectives */}
      <div className="lg:col-span-7 xl:col-span-8 min-h-0 overflow-y-auto p-5 space-y-4 bg-[#0b0d10]">
        {selected ? (
          <>
            <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#d2af78]">
                    EFT Story Chapter
                  </div>
                  <h2 className="text-xl font-bold text-[#e6e2d6] mt-0.5">{selected.name}</h2>
                  {selected.maps.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <MapPin className="w-3 h-3 text-[#656e7d]" />
                      {selected.maps.map((m) => (
                        <span
                          key={m}
                          className="px-2 py-0.5 rounded bg-[#0b0d10] border border-[#2d3542] text-[10px] text-[#9aa2b1]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() =>
                      setStoryChapterStatus(
                        selected.id,
                        selected.name,
                        selected.status === 'active' ? 'not_started' : 'active'
                      )
                    }
                    className={`h-8 px-3 rounded text-xs font-semibold border flex items-center gap-1.5 ${
                      selected.status === 'active'
                        ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                        : 'bg-[#1a2029] border-[#2d3542] text-[#9aa2b1] hover:text-[#e6e2d6]'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    {selected.status === 'active' ? 'Active Chapter' : 'Mark Active'}
                  </button>
                  <button
                    onClick={() =>
                      setStoryChapterStatus(
                        selected.id,
                        selected.name,
                        selected.status === 'completed' ? 'active' : 'completed'
                      )
                    }
                    className={`h-8 px-3 rounded text-xs font-bold flex items-center gap-1.5 ${
                      selected.status === 'completed'
                        ? 'bg-[#1a2029] border border-[#2d3542] text-[#e6e2d6]'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-[#0b0d10]'
                    }`}
                  >
                    {selected.status === 'completed' ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" /> Undo Complete
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Mark Complete
                      </>
                    )}
                  </button>
                  {selected.wikiLink && (
                    <button
                      onClick={() => getBridge().openExternal(selected.wikiLink)}
                      className="h-8 px-2.5 rounded bg-[#1a2029] hover:bg-[#252d3a] border border-[#2d3542] text-xs text-[#9aa2b1] hover:text-[#e6e2d6] flex items-center gap-1"
                    >
                      Wiki <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <p className="text-xs text-[#9aa2b1] leading-relaxed">{selected.summary}</p>
            </div>

            {/* Main Objectives */}
            <div className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1d232c] flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#e6e2d6]">
                  Main Objectives ({selected.mainObjectives.length})
                </span>
                <button
                  onClick={onOpenScanner}
                  className="text-[11px] text-[#d2af78] hover:underline font-semibold flex items-center gap-1"
                >
                  <Camera className="w-3 h-3" /> Update from STORY Screenshot
                </button>
              </div>
              {selected.mainObjectives.length === 0 ? (
                <div className="p-5 text-center text-xs text-[#656e7d] space-y-2">
                  <div>No live objectives scanned for {selected.name} yet.</div>
                  <div className="text-[11px]">
                    Open <span className="text-[#d2af78]">CHARACTER → TASKS → STORY</span> in EFT, select{' '}
                    <span className="text-[#e6e2d6] font-semibold">{selected.name}</span>, press your{' '}
                    <span className="text-[#e6e2d6] font-semibold">EFT Screenshot key</span>, and click{' '}
                    <span className="text-[#d2af78]">Scan Story</span> to import every active objective automatically.
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-[#1d232c]/70">
                  {selected.mainObjectives.map((obj, idx) => (
                    <label
                      key={idx}
                      className="px-4 py-3 flex items-start gap-3 cursor-pointer hover:bg-[#171c24]"
                    >
                      <input
                        type="checkbox"
                        checked={selected.status === 'completed' || obj.completed}
                        disabled={selected.status === 'completed'}
                        onChange={() => toggleStoryObjective(selected.id, 'main', idx)}
                        className="mt-0.5 w-4 h-4 accent-[#d2af78] cursor-pointer shrink-0"
                      />
                      <span
                        className={`text-xs leading-relaxed ${
                          selected.status === 'completed' || obj.completed
                            ? 'line-through text-[#656e7d]'
                            : 'text-[#e6e2d6]'
                        }`}
                      >
                        {obj.text}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Optional Objectives */}
            {selected.optionalObjectives.length > 0 && (
              <div className="rounded-lg bg-[#13171d] border border-[#1d232c] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#1d232c] text-xs font-bold uppercase tracking-wider text-[#9aa2b1]">
                  Optional Objectives ({selected.optionalObjectives.length})
                </div>
                <div className="divide-y divide-[#1d232c]/70">
                  {selected.optionalObjectives.map((obj, idx) => (
                    <label
                      key={idx}
                      className="px-4 py-2.5 flex items-start gap-3 cursor-pointer hover:bg-[#171c24]"
                    >
                      <input
                        type="checkbox"
                        checked={selected.status === 'completed' || obj.completed}
                        disabled={selected.status === 'completed'}
                        onChange={() => toggleStoryObjective(selected.id, 'optional', idx)}
                        className="mt-0.5 w-4 h-4 accent-[#d2af78] cursor-pointer shrink-0"
                      />
                      <span
                        className={`text-xs leading-relaxed ${
                          selected.status === 'completed' || obj.completed
                            ? 'line-through text-[#656e7d]'
                            : 'text-[#c8cdd6]'
                        }`}
                      >
                        {obj.text}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
