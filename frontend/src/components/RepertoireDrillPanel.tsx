import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import { CheckCircle2, Eye, Lightbulb, SkipForward, XCircle } from "lucide-react";
import { api } from "../api/client";
import type { GameFilters } from "../api/types";
import ChessgroundBoard, { type BoardArrow } from "./board/ChessgroundBoard";
import { BoardPageSkeleton } from "./LoadingStates";

interface RepertoireDrillPanelProps {
  username: string;
  filters: GameFilters;
}

export default function RepertoireDrillPanel({
  username,
  filters,
}: RepertoireDrillPanelProps) {
  const drillsQuery = useQuery({
    queryKey: ["repertoire-drills", username, filters],
    queryFn: () => api.getRepertoireDrills(username, filters, 10),
    enabled: Boolean(username),
  });

  const drills = drillsQuery.data ?? [];
  const [index, setIndex] = useState(0);
  const [boardFen, setBoardFen] = useState("");
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [status, setStatus] = useState<"playing" | "solved" | "wrong" | "revealed">("playing");
  const [wrongMoveSan, setWrongMoveSan] = useState<string | null>(null);
  const [solvedCount, setSolvedCount] = useState(0);

  const drill = drills[index] ?? null;

  useEffect(() => {
    setIndex(0);
    setSolvedCount(0);
  }, [username, filters]);

  useEffect(() => {
    if (!drill) return;
    setBoardFen(drill.fen);
    setLastMove(null);
    setShowHint(false);
    setStatus("playing");
    setWrongMoveSan(null);
  }, [drill]);

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!drill) return [];
    const list: BoardArrow[] = [];
    if (showHint && status !== "solved" && status !== "revealed" && drill.best_move_uci.length >= 4) {
      list.push({
        from: drill.best_move_uci.slice(0, 2),
        to: drill.best_move_uci.slice(2, 4),
        brush: "yellow",
      });
    }
    if (status === "solved" || status === "revealed") {
      if (drill.best_move_uci.length >= 4) {
        list.push({
          from: drill.best_move_uci.slice(0, 2),
          to: drill.best_move_uci.slice(2, 4),
          brush: "green",
        });
      }
      if (drill.weak_move_uci.length >= 4) {
        list.push({
          from: drill.weak_move_uci.slice(0, 2),
          to: drill.weak_move_uci.slice(2, 4),
          brush: "red",
        });
      }
    }
    return list;
  }, [drill, showHint, status]);

  function handleMove(from: string, to: string, promotion?: string) {
    if (!drill || status === "solved" || status === "revealed") return;
    const uci = `${from}${to}${promotion ?? ""}`;
    if (uci === drill.best_move_uci || uci.slice(0, 4) === drill.best_move_uci.slice(0, 4)) {
      try {
        const chess = new Chess(drill.fen);
        chess.move({ from, to, promotion: promotion ?? "q" });
        setBoardFen(chess.fen());
        setLastMove([from, to]);
      } catch {
        // ignore
      }
      if (status !== "wrong") setSolvedCount((c) => c + 1);
      setStatus("solved");
      setWrongMoveSan(null);
    } else {
      let san = uci;
      try {
        const chess = new Chess(drill.fen);
        const mv = chess.move({ from, to, promotion: promotion ?? "q" });
        if (mv) san = mv.san;
      } catch {
        // ignore
      }
      setWrongMoveSan(san);
      setStatus("wrong");
    }
  }

  function revealBest() {
    if (!drill) return;
    try {
      const chess = new Chess(drill.fen);
      chess.move({
        from: drill.best_move_uci.slice(0, 2),
        to: drill.best_move_uci.slice(2, 4),
        promotion: drill.best_move_uci[4] ?? "q",
      });
      setBoardFen(chess.fen());
      setLastMove([drill.best_move_uci.slice(0, 2), drill.best_move_uci.slice(2, 4)]);
    } catch {
      // ignore
    }
    setStatus("revealed");
  }

  if (drillsQuery.isLoading) {
    return <BoardPageSkeleton label="Building opening leak drills from your games..." />;
  }

  if (!drill) {
    return (
      <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-8 text-center">
        <p className="text-sm text-[#d8d4cb]">
          No opening leaks found for these filters yet.
        </p>
        <p className="mt-1.5 text-xs text-[#9c9689]">
          Try clearing the ECO or date range filter, or sync more games to generate personalized
          opening drills.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <ChessgroundBoard
          fen={boardFen || drill.fen}
          orientation={drill.player_color}
          lastMove={lastMove}
          arrows={arrows}
          interactive={status === "playing" || status === "wrong"}
          onMove={handleMove}
        />
      </div>

      <div className="flex flex-col gap-4 lg:col-span-5">
        <section className="space-y-3 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-[#9c9689]">
            <span>
              Drill {index + 1} of {drills.length}
            </span>
            <span className="rounded bg-[#7fa650]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#b4db84]">
              {solvedCount} clean solves
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {drill.eco && (
              <span className="rounded bg-[#2b2925] px-1.5 py-0.5 font-mono text-xs text-[#b4db84]">
                {drill.eco}
              </span>
            )}
            <h2 className="text-sm font-semibold text-[#f3f1ec]">
              {drill.opening_name ?? "Opening position"}
            </h2>
          </div>

          <div className="rounded-lg border border-[#2b2925] bg-[#161512] p-3 text-xs leading-relaxed">
            <p className="text-[#c7c2b8]">
              Playing <strong className="capitalize text-[#f3f1ec]">{drill.player_color}</strong> on
              move {Math.ceil(drill.ply / 2)}: you often play{" "}
              <strong className="font-mono text-[#e06c6c]">{drill.weak_move_san}</strong> (
              <span className="tabular-nums font-semibold text-[#e06c6c]">
                {drill.weak_win_rate.toFixed(1)}%
              </span>{" "}
              across {drill.weak_games} games).
            </p>
            <p className="mt-1.5 text-[#9c9689]">
              Find the stronger{" "}
              {drill.source === "your_games" ? "move from your winning games" : "theory move"} on
              the board.
            </p>
          </div>

          {status === "solved" && (
            <div className="flex items-center gap-2 rounded-lg border border-[#7fa650]/40 bg-[#7fa650]/15 px-3 py-2 text-xs text-[#cfe5b0]">
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-[#9cc668]" />
              <span>
                Sharp! <strong className="font-mono">{drill.best_move_san}</strong> improves on{" "}
                <span className="font-mono text-[#f0a3a3]">{drill.weak_move_san}</span>.
              </span>
            </div>
          )}

          {status === "wrong" && (
            <div className="flex items-center gap-2 rounded-lg border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-3 py-2 text-xs text-[#f0a3a3]">
              <XCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-[#e06c6c]" />
              <span>
                <strong className="font-mono">{wrongMoveSan}</strong> isn&apos;t the target line.
                Try another developing move or tap Hint.
              </span>
            </div>
          )}

          {status === "revealed" && (
            <div className="rounded-lg border border-[#b58863]/40 bg-[#b58863]/10 px-3 py-2 text-xs text-[#e6c29f]">
              Recommended line:{" "}
              <strong className="font-mono text-[#f0d9b5]">{drill.best_move_san}</strong> (instead
              of <span className="font-mono text-[#f0a3a3]">{drill.weak_move_san}</span>).
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {status !== "solved" && status !== "revealed" && (
              <>
                <button
                  type="button"
                  onClick={() => setShowHint(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#161512] px-3 py-2 text-xs text-[#e5e2db] hover:border-[#dfb061]"
                >
                  <Lightbulb aria-hidden="true" className="h-3.5 w-3.5 text-[#dfb061]" />
                  Hint
                </button>
                <button
                  type="button"
                  onClick={revealBest}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#161512] px-3 py-2 text-xs text-[#e5e2db] hover:border-[#4b473e]"
                >
                  <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                  Show move
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setIndex((i) => (i + 1) % drills.length)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e]"
            >
              Next drill
              <SkipForward aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
