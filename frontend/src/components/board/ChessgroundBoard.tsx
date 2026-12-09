import { useEffect, useRef } from "react";
import { Chess, type Square } from "chess.js";
import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Config } from "chessground/config";
import type { Key } from "chessground/types";
import type { DrawShape } from "chessground/draw";

import "chessground/assets/chessground.base.css";
import "chessground/assets/chessground.brown.css";
import "chessground/assets/chessground.cburnett.css";

export interface BoardArrow {
  from: string;
  to: string;
  brush?: "green" | "blue" | "red" | "yellow";
}

interface ChessgroundBoardProps {
  fen: string;
  orientation?: "white" | "black";
  lastMove?: [string, string] | null;
  arrows?: BoardArrow[];
  interactive?: boolean;
  onMove?: (from: string, to: string, promotion?: string) => void;
}

function getDests(fen: string): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  try {
    const chess = new Chess(fen);
    for (const move of chess.moves({ verbose: true })) {
      const from = move.from as Key;
      const to = move.to as Key;
      const existing = dests.get(from);
      if (existing) {
        existing.push(to);
      } else {
        dests.set(from, [to]);
      }
    }
  } catch {
    // invalid FEN -> empty dests
  }
  return dests;
}

function getTurnColor(fen: string): "white" | "black" {
  const parts = fen.split(" ");
  return parts[1] === "b" ? "black" : "white";
}

function isInCheck(fen: string): boolean {
  try {
    return new Chess(fen).inCheck();
  } catch {
    return false;
  }
}

export default function ChessgroundBoard({
  fen,
  orientation = "white",
  lastMove = null,
  arrows = [],
  interactive = true,
  onMove,
}: ChessgroundBoardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const turnColor = getTurnColor(fen);
    const config: Config = {
      fen,
      orientation,
      turnColor,
      check: isInCheck(fen),
      lastMove: lastMove ? [lastMove[0] as Key, lastMove[1] as Key] : undefined,
      movable: {
        free: false,
        color: interactive ? turnColor : undefined,
        dests: interactive ? getDests(fen) : new Map(),
        showDests: true,
        events: {
          after: (orig, dest) => {
            // Auto-promote to queen when a pawn reaches the 1st or 8th rank
            let promotion: string | undefined;
            try {
              const chess = new Chess(apiRef.current?.getFen() ?? fen);
              const piece = chess.get(orig as Square);
              if (piece?.type === "p" && (dest[1] === "8" || dest[1] === "1")) {
                promotion = "q";
              }
            } catch {
              // ignore
            }
            onMoveRef.current?.(orig, dest, promotion);
          },
        },
      },
      drawable: {
        enabled: true,
        visible: true,
        autoShapes: arrows.map(
          (a): DrawShape => ({
            orig: a.from as Key,
            dest: a.to as Key,
            brush: a.brush ?? "green",
          })
        ),
      },
      animation: {
        enabled: true,
        duration: 180,
      },
    };

    const cg = Chessground(el, config);
    apiRef.current = cg;
    return () => {
      cg.destroy();
      apiRef.current = null;
    };
    // Only mount/unmount once; subsequent updates use cg.set(...)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const cg = apiRef.current;
    if (!cg) return;
    const turnColor = getTurnColor(fen);
    cg.set({
      fen,
      orientation,
      turnColor,
      check: isInCheck(fen),
      lastMove: lastMove ? [lastMove[0] as Key, lastMove[1] as Key] : undefined,
      movable: {
        color: interactive ? turnColor : undefined,
        dests: interactive ? getDests(fen) : new Map(),
      },
      drawable: {
        autoShapes: arrows.map(
          (a): DrawShape => ({
            orig: a.from as Key,
            dest: a.to as Key,
            brush: a.brush ?? "green",
          })
        ),
      },
    });
  }, [fen, orientation, lastMove, arrows, interactive]);

  return (
    <div className="relative aspect-square w-full touch-none select-none overflow-hidden rounded-xl shadow-2xl ring-1 ring-[#3a3731]">
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
