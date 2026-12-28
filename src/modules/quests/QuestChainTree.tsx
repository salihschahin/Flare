import { ArrowRight } from 'lucide-react';
import { useApp } from '../../state/AppContext';
import type { TarkovTask } from '../../types/tarkov';
import { getTaskChainNeighbors, type TaskStatus } from '../../utils/questEngine';

interface QuestChainTreeProps {
  task: TarkovTask;
  tasksById: Map<string, TarkovTask>;
  onSelectTask: (taskId: string) => void;
}

const STATUS_STYLE: Record<TaskStatus, string> = {
  completed: 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300',
  available: 'border-[#d2af78]/60 bg-[#d2af78]/12 text-[#f0dfb8]',
  level_locked: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  locked: 'border-[#2d3542] bg-[#13171d] text-[#9aa2b1]',
  wrong_faction: 'border-[#1d232c] bg-[#0b0d10] text-[#656e7d]',
};

function ChainNode({
  t,
  status,
  isCurrent,
  traderName,
  onClick,
}: {
  t: TarkovTask;
  status: TaskStatus;
  isCurrent?: boolean;
  traderName: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full text-left px-2.5 py-2 rounded border transition-all hover:brightness-125 ${
        isCurrent
          ? 'border-[#d2af78] bg-[#d2af78]/20 text-[#e6e2d6] ring-1 ring-[#d2af78]/50'
          : STATUS_STYLE[status]
      }`}
    >
      <div className="text-[11px] font-bold leading-snug line-clamp-2">{t.name}</div>
      <div className="text-[9px] opacity-75 mt-0.5 flex items-center justify-between gap-1">
        <span className="truncate">{traderName}</span>
        {t.kappaRequired && <span className="text-[#d2af78] font-bold">K</span>}
      </div>
    </button>
  );
}

export function QuestChainTree({ task, tasksById, onSelectTask }: QuestChainTreeProps) {
  const { bundle, taskStatuses } = useApp();
  if (!bundle) return null;

  const { grandParents, parents, children, grandChildren } = getTaskChainNeighbors(
    task.id,
    bundle.tasks,
    tasksById
  );

  const hasAny = parents.length > 0 || children.length > 0;
  if (!hasAny) {
    return (
      <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 text-xs text-[#656e7d]">
        No prerequisite or follow-up quests linked to this task.
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-[#13171d] border border-[#1d232c] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#d2af78]">
          Quest Unlock Chain
        </h3>
        <span className="text-[10px] text-[#656e7d]">Click any node to jump</span>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="flex items-center gap-2 min-w-[600px]">
          {/* Grandparents */}
          {grandParents.length > 0 && (
            <>
              <div className="flex-1 min-w-[130px] space-y-1.5">
                <div className="text-[9px] uppercase tracking-wider text-[#656e7d] text-center">Earlier</div>
                {grandParents.slice(0, 4).map((t) => (
                  <ChainNode
                    key={t.id}
                    t={t}
                    status={taskStatuses[t.id] ?? 'locked'}
                    traderName={bundle.traders[t.traderId]?.name ?? ''}
                    onClick={() => onSelectTask(t.id)}
                  />
                ))}
                {grandParents.length > 4 && (
                  <div className="text-[9px] text-center text-[#656e7d]">+{grandParents.length - 4} more</div>
                )}
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-[#475569] shrink-0" />
            </>
          )}

          {/* Direct Prerequisites */}
          <div className="flex-1 min-w-[140px] space-y-1.5">
            <div className="text-[9px] uppercase tracking-wider text-[#656e7d] text-center">Requires</div>
            {parents.length > 0 ? (
              parents.map((t) => (
                <ChainNode
                  key={t.id}
                  t={t}
                  status={taskStatuses[t.id] ?? 'locked'}
                  traderName={bundle.traders[t.traderId]?.name ?? ''}
                  onClick={() => onSelectTask(t.id)}
                />
              ))
            ) : (
              <div className="text-[10px] text-center text-[#656e7d] py-3 border border-dashed border-[#2d3542] rounded">
                Root Quest
              </div>
            )}
          </div>

          <ArrowRight className="w-3.5 h-3.5 text-[#d2af78] shrink-0" />

          {/* Selected Quest */}
          <div className="flex-1 min-w-[160px] space-y-1.5">
            <div className="text-[9px] uppercase tracking-wider text-[#d2af78] text-center font-bold">
              Selected
            </div>
            <ChainNode
              t={task}
              status={taskStatuses[task.id] ?? 'locked'}
              isCurrent
              traderName={bundle.traders[task.traderId]?.name ?? ''}
              onClick={() => {}}
            />
          </div>

          <ArrowRight className="w-3.5 h-3.5 text-[#d2af78] shrink-0" />

          {/* Direct Unlocks */}
          <div className="flex-1 min-w-[140px] space-y-1.5">
            <div className="text-[9px] uppercase tracking-wider text-[#656e7d] text-center">Unlocks</div>
            {children.length > 0 ? (
              children.slice(0, 6).map((t) => (
                <ChainNode
                  key={t.id}
                  t={t}
                  status={taskStatuses[t.id] ?? 'locked'}
                  traderName={bundle.traders[t.traderId]?.name ?? ''}
                  onClick={() => onSelectTask(t.id)}
                />
              ))
            ) : (
              <div className="text-[10px] text-center text-[#656e7d] py-3 border border-dashed border-[#2d3542] rounded">
                Chain End
              </div>
            )}
            {children.length > 6 && (
              <div className="text-[9px] text-center text-[#656e7d]">+{children.length - 6} more</div>
            )}
          </div>

          {/* Grandchildren */}
          {grandChildren.length > 0 && (
            <>
              <ArrowRight className="w-3.5 h-3.5 text-[#475569] shrink-0" />
              <div className="flex-1 min-w-[130px] space-y-1.5">
                <div className="text-[9px] uppercase tracking-wider text-[#656e7d] text-center">Next Tier</div>
                {grandChildren.slice(0, 4).map((t) => (
                  <ChainNode
                    key={t.id}
                    t={t}
                    status={taskStatuses[t.id] ?? 'locked'}
                    traderName={bundle.traders[t.traderId]?.name ?? ''}
                    onClick={() => onSelectTask(t.id)}
                  />
                ))}
                {grandChildren.length > 4 && (
                  <div className="text-[9px] text-center text-[#656e7d]">+{grandChildren.length - 4} more</div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
