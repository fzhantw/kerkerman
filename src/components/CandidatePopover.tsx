import { useEffect, useRef } from 'react';
import { Check, RefreshCw, Trash2, X } from 'lucide-react';
import type { KaomojiCandidate } from '../types/kaomoji';

export interface PopoverAnchorState {
  segmentIndex: number;
  anchorRect: {
    top: number;
    left: number;
    bottom: number;
    right: number;
  };
}

interface CandidatePopoverProps {
  segmentIndex: number;
  candidates: KaomojiCandidate[];
  selectedCandidateIdx: number;
  anchorRect: PopoverAnchorState['anchorRect'];
  onSelectCandidate: (segmentIndex: number, candidateIdx: number) => void;
  onCycleNext: (segmentIndex: number) => void;
  onRemoveKaomoji: (segmentIndex: number) => void;
  onClose: () => void;
}

export function CandidatePopover({
  segmentIndex,
  candidates,
  selectedCandidateIdx,
  anchorRect,
  onSelectCandidate,
  onCycleNext,
  onRemoveKaomoji,
  onClose,
}: CandidatePopoverProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const popoverWidth = 320;
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 768;

  const left = Math.max(
    12,
    Math.min(anchorRect.left, viewportW - popoverWidth - 12)
  );
  const preferBelow = anchorRect.bottom + 310 < viewportH;
  const top = preferBelow
    ? anchorRect.bottom + 8
    : Math.max(12, anchorRect.top - 300);

  return (
    <div
      ref={ref}
      style={{ top: `${top}px`, left: `${left}px`, width: `${Math.min(popoverWidth, viewportW - 24)}px` }}
      className="fixed z-50 rounded-xl border border-zinc-700/90 bg-zinc-900/98 p-3 shadow-2xl shadow-black/70 backdrop-blur-md"
      role="dialog"
      aria-label="選擇候選顏文字"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-zinc-800 pb-2">
        <div className="text-xs font-medium text-zinc-300">
          候選顏文字（前 {candidates.length} 名）
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onCycleNext(segmentIndex)}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/25"
            title="輪替下一個候選"
          >
            <RefreshCw className="h-3 w-3" />
            換一個
          </button>
          <button
            type="button"
            onClick={() => {
              onRemoveKaomoji(segmentIndex);
              onClose();
            }}
            className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20"
            title="移除此句的顏文字"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
            aria-label="關閉"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="max-h-60 space-y-1 overflow-y-auto pr-1">
        {candidates.map((cand, idx) => {
          const isSelected = idx === selectedCandidateIdx;
          return (
            <button
              key={`${cand.id}-${idx}`}
              type="button"
              onClick={() => {
                onSelectCandidate(segmentIndex, idx);
                onClose();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition ${
                isSelected
                  ? 'border border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : 'border border-transparent bg-zinc-800/60 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-bbs truncate text-sm font-medium">{cand.kaomoji}</span>
              </div>
              <div className="ml-2 flex shrink-0 items-center gap-1.5">
                <span className="rounded bg-zinc-950/70 px-1.5 py-0.5 text-[10px] text-zinc-400">
                  {cand.category}
                </span>
                {cand.groupId === undefined && (
                  <span className="font-bbs w-9 text-right text-[10px] text-zinc-400">
                    {Math.round(cand.score * 100)}%
                  </span>
                )}
                {isSelected && <Check className="h-3.5 w-3.5 text-emerald-400" />}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
