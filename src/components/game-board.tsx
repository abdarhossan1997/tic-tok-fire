"use client";

import { cn } from "@heroui/react";
import { motion } from "framer-motion";
import type { Board, Slot } from "@/lib/game";

const MARK_STYLES: Record<Slot, string> = {
  X: "text-accent",
  O: "text-[var(--o-color)]",
};

const GHOST_STYLES: Record<Slot, string> = {
  X: "text-accent",
  O: "text-[var(--o-color)]",
};

export default function GameBoard({
  board,
  highlight,
  interactive,
  hoverMark,
  onCellClick,
}: {
  board: Board;
  highlight: Set<number>;
  interactive: boolean;
  hoverMark: Slot | null;
  onCellClick: (cell: number) => void;
}) {
  return (
    <div className="w-full max-w-[400px]">
      <div className="grid aspect-square w-full grid-cols-3 grid-rows-3 gap-2 rounded-2xl border border-separator/60 bg-surface/40 p-2 sm:gap-3 sm:p-3">
        {board.map((cell, i) => {
          const playable = interactive && cell === null;
          const isHighlight = highlight.has(i);
          return (
            <button
              key={i}
              type="button"
              role="gridcell"
              aria-label={
                cell ? `Cell ${i + 1}: ${cell}` : `Cell ${i + 1}: empty`
              }
              disabled={!playable}
              onClick={() => onCellClick(i)}
              className={cn(
                "group relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border text-5xl font-black transition-colors duration-150 sm:text-6xl",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                cell === null
                  ? "border-separator/40 bg-background/70"
                  : "border-transparent bg-surface-secondary",
                playable &&
                  "cursor-pointer hover:border-accent/50 hover:bg-accent/10",
                !playable && "cursor-default",
                isHighlight &&
                  "border-accent/70 bg-accent/15",
              )}
            >
              {cell ? (
                <motion.span
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 500, damping: 22 }}
                  className={cn("relative z-10", MARK_STYLES[cell])}
                >
                  {cell}
                </motion.span>
              ) : playable && hoverMark ? (
                <span
                  className={cn(
                    "text-4xl font-light opacity-0 transition-opacity duration-150 group-hover:opacity-25 sm:text-5xl",
                    GHOST_STYLES[hoverMark],
                  )}
                >
                  {hoverMark}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
