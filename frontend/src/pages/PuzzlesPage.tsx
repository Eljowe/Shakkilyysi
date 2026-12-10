import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import {
  CheckCircle2,
  Eye,
  Lightbulb,
  Microscope,
  RefreshCw,
  SkipForward,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type { PersonalPuzzleOut } from "../api/types";
import ChessgroundBoard, { type BoardArrow } from "../components/board/ChessgroundBoard";
import EndgameDrillPanel from "../components/EndgameDrillPanel";
import { BoardPageSkeleton } from "../components/LoadingStates";
import MobileNavBar from "../components/MobileNavBar";
import PlayerNavHeader from "../components/PlayerNavHeader";

const MOTIF_LABELS: Record<string, string> = {
  hanging_piece: "Hanging piece",
  fork: "Fork",
  missed_mate: "Missed mate",
  back_rank: "Back rank",
  allowed_mate: "Allowed mate",
  pin_or_skewer: "Pin / Skewer",
  tactical_blunder: "Tactical oversight",
};

type AttemptState = "playing" | "solved" | "wrong" | "revealed";

export default function PuzzlesPage() {
  const { username = "" } = useParams();
  const cleanUser = username.trim().toLowerCase();
  const [mode, setMode] = useState<"puzzles" | "endgames">("puzzles");

  const [sessionQueue, setSessionQueue] = useState<PersonalPuzzleOut[]>([]);
  const [index, setIndex] = useState(0);
  const [attemptState, setAttemptState] = useState<AttemptState>("playing");
  const [showHint, setShowHint] = useState(false);
  const [boardFen, setBoardFen] = useState<string>("");
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [lastWrongSan, setLastWrongSan] = useState<string | null>(null);

  const puzzlesQuery = useQuery({
    queryKey: ["puzzles", cleanUser],
    queryFn: () => api.getPuzzles(cleanUser, false),
    enabled: Boolean(cleanUser),
    refetchOnWindowFocus: false,
  });

  // Snapshot the puzzle queue when loaded or player changes so attempts never reshuffle mid-puzzle
  useEffect(() => {
    setSessionQueue([]);
    setIndex(0);
  }, [cleanUser]);

  useEffect(() => {
    if (puzzlesQuery.data && sessionQueue.length === 0 && puzzlesQuery.data.length > 0) {
      setSessionQueue(puzzlesQuery.data);
      setIndex(0);
    }
  }, [puzzlesQuery.data, sessionQueue.length]);

  const attemptMutation = useMutation({
    mutationFn: ({ id, solved }: { id: number; solved: boolean }) =>
      api.recordPuzzleAttempt(id, solved),
    onSuccess: (updated) => {
      // Update counters in place without reshuffling the active session queue
      setSessionQueue((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
    },
  });

  const puzzles = sessionQueue;
  const puzzle = puzzles[index] ?? null;

  useEffect(() => {
    if (puzzle) {
      setBoardFen(puzzle.fen);
      setLastMove(null);
      setAttemptState("playing");
      setShowHint(false);
      setLastWrongSan(null);
    }
  }, [puzzle?.id, puzzle?.fen]);

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!puzzle) return [];
    const best = puzzle.best_move_uci;
    if (attemptState === "revealed" || attemptState === "solved") {
      return [{ from: best.slice(0, 2), to: best.slice(2, 4), brush: "green" }];
    }
    if (showHint) {
      return [{ from: best.slice(0, 2), to: best.slice(0, 2), brush: "yellow" }];
    }
    return [];
  }, [puzzle, attemptState, showHint]);

  function handleMove(from: string, to: string, promotion?: string) {
    if (!puzzle || attemptState === "solved" || attemptState === "revealed") return;
    const uci = `${from}${to}${promotion ?? ""}`;
    const expected = puzzle.best_move_uci;
    const matches =
      uci === expected || (expected.length === 5 && uci.slice(0, 4) === expected.slice(0, 4));

    if (matches) {
      try {
        const chess = new Chess(puzzle.fen);
        chess.move({
          from: expected.slice(0, 2),
          to: expected.slice(2, 4),
          promotion: expected[4] ?? "q",
        });
        setBoardFen(chess.fen());
        setLastMove([expected.slice(0, 2), expected.slice(2, 4)]);
      } catch {
        // ignore
      }
      setAttemptState("solved");
      attemptMutation.mutate({ id: puzzle.id, solved: true });
    } else {
      let attemptedSan = "";
      try {
        const probe = new Chess(puzzle.fen);
        const mv = probe.move({ from, to, ...(promotion ? { promotion } : {}) });
        if (mv) attemptedSan = mv.san;
      } catch {
        // ignore
      }
      setLastWrongSan(attemptedSan || uci);
      setAttemptState("wrong");
      attemptMutation.mutate({ id: puzzle.id, solved: false });
    }
  }

  function revealSolution() {
    if (!puzzle) return;
    try {
      const chess = new Chess(puzzle.fen);
      const best = puzzle.best_move_uci;
      chess.move({
        from: best.slice(0, 2),
        to: best.slice(2, 4),
        promotion: best[4] ?? "q",
      });
      setBoardFen(chess.fen());
      setLastMove([best.slice(0, 2), best.slice(2, 4)]);
    } catch {
      // ignore
    }
    setAttemptState("revealed");
  }

  function nextPuzzle() {
    if (puzzles.length === 0) return;
    setIndex((prev) => (prev + 1) % puzzles.length);
  }

  function formatEval(cp: number): string {
    return `${cp / 100 >= 0 ? "+" : ""}${(cp / 100).toFixed(1)}`;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 pb-24 sm:px-6 sm:pb-6">
      <PlayerNavHeader
        username={cleanUser}
        subtitle={
          mode === "puzzles"
            ? "Personal Blunder Puzzles — extracted from your own games with spaced repetition"
            : "Endgame Drills — replay your lost & drawn endgames against Stockfish WASM"
        }
        rightSlot={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-[#161512] p-0.5 ring-1 ring-[#2e2c27]">
              <button
                type="button"
                onClick={() => setMode("puzzles")}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  mode === "puzzles"
                    ? "bg-[#7fa650]/20 text-[#b4db84]"
                    : "text-[#9c9689] hover:text-[#edebe6]"
                }`}
              >
                Blunder puzzles
              </button>
              <button
                type="button"
                onClick={() => setMode("endgames")}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  mode === "endgames"
                    ? "bg-[#7fa650]/20 text-[#b4db84]"
                    : "text-[#9c9689] hover:text-[#edebe6]"
                }`}
              >
                Endgame drills
              </button>
            </div>
            {mode === "puzzles" && puzzles.length > 0 && (
              <>
                <span className="rounded-lg border border-[#2e2c27] bg-[#1e1d1a] px-3 py-1.5 text-xs tabular-nums text-[#c7c2b8]">
                  Puzzle {index + 1} of {puzzles.length}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const fresh = await puzzlesQuery.refetch();
                    if (fresh.data) {
                      setSessionQueue(fresh.data);
                      setIndex(0);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-2.5 py-1.5 text-xs text-[#d8d4cb] hover:border-[#7fa650]"
                  title="Reload due puzzles"
                >
                  <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                  Refresh
                </button>
              </>
            )}
          </div>
        }
      />

      {mode === "endgames" ? (
        <EndgameDrillPanel username={cleanUser} />
      ) : puzzlesQuery.isError ? (
        <div
          role="alert"
          className="rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 p-6 text-center text-sm text-[#f0a3a3]"
        >
          <p>Could not load puzzles.</p>
          <button
            type="button"
            onClick={() => void puzzlesQuery.refetch()}
            className="mt-3 rounded-lg border border-[#c33c3c]/50 px-3.5 py-1.5 text-xs font-medium text-[#f7c6c6]"
          >
            Try again
          </button>
        </div>
      ) : puzzlesQuery.isLoading ? (
        <BoardPageSkeleton label="Loading blunder puzzles..." />
      ) : !puzzle ? (
        <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-10 text-center">
          <p className="text-sm text-[#d8d4cb]">
            No personal blunder puzzles extracted yet for <strong>{cleanUser}</strong>.
          </p>
          <p className="mt-2 text-xs text-[#9c9689]">
            Go back to the dashboard and click <strong>Analyze 10 games</strong> to run
            native Stockfish review and generate puzzles from your mistakes.
          </p>
          <Link
            to={`/player/${encodeURIComponent(cleanUser)}`}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e]"
          >
            Back to dashboard
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <ChessgroundBoard
              fen={boardFen || puzzle.fen}
              orientation={puzzle.player_color}
              lastMove={lastMove}
              arrows={arrows}
              interactive={attemptState === "playing" || attemptState === "wrong"}
              onMove={handleMove}
            />
          </div>

          <div className="flex flex-col gap-4 lg:col-span-5">
            <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9c9689]">
                <span>
                  Playing{" "}
                  <strong className="capitalize text-[#f3f1ec]">
                    {puzzle.player_color}
                  </strong>{" "}
                  vs. {puzzle.opponent_username ?? "opponent"}
                </span>
                <div className="flex items-center gap-2">
                  {puzzle.motif && (
                    <span className="rounded bg-[#b58863]/20 px-2 py-0.5 text-[11px] font-medium text-[#e6c29f]">
                      {MOTIF_LABELS[puzzle.motif] ?? puzzle.motif}
                    </span>
                  )}
                  <span className="font-mono">Move {Math.ceil(puzzle.ply / 2)}</span>
                </div>
              </div>

              {puzzle.opening_name && (
                <p className="text-xs text-[#c7c2b8]">{puzzle.opening_name}</p>
              )}

              <div className="rounded-lg border border-[#2b2925] bg-[#161512] p-3 text-xs">
                <p className="text-[#c7c2b8]">
                  In the game you played{" "}
                  <strong className="font-mono text-[#e06c6c]">
                    {puzzle.played_move_san}??
                  </strong>{" "}
                  (win chance dropped{" "}
                  <span className="tabular-nums font-semibold text-[#e06c6c]">
                    {Math.round(puzzle.win_prob_drop * 100)}%
                  </span>
                  ).
                </p>
                <p className="mt-1 text-[#9c9689]">
                  Find the stronger move on the board.
                </p>
              </div>

              {attemptState === "solved" && (
                <div className="space-y-1 rounded-lg border border-[#7fa650]/40 bg-[#7fa650]/15 px-3 py-2 text-xs text-[#cfe5b0]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-[#9cc668]" />
                    <span>
                      Correct — <strong className="font-mono">{puzzle.best_move_san}</strong>!
                    </span>
                  </div>
                  <p className="pl-6 leading-relaxed">
                    <span className="font-mono">{puzzle.best_move_san}</span> keeps{" "}
                    <span className="font-semibold tabular-nums">
                      {formatEval(puzzle.eval_before_cp)}
                    </span>{" "}
                    instead of dropping to{" "}
                    <span className="tabular-nums">{formatEval(puzzle.eval_after_cp)}</span>.
                  </p>
                </div>
              )}

              {attemptState === "wrong" && (
                <div className="flex items-start gap-2 rounded-lg border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-3 py-2 text-xs leading-relaxed text-[#f0a3a3]">
                  <XCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#e06c6c]" />
                  <span>
                    <strong className="font-mono">{lastWrongSan ?? "That move"}</strong>{" "}
                    doesn't solve the threat — look for checks, captures, or undefended
                    pieces (your game blunder{" "}
                    <span className="font-mono">{puzzle.played_move_san}</span> dropped eval
                    from{" "}
                    <span className="tabular-nums">
                      {(puzzle.eval_before_cp / 100).toFixed(1)}
                    </span>{" "}
                    to{" "}
                    <span className="tabular-nums">
                      {(puzzle.eval_after_cp / 100).toFixed(1)}
                    </span>
                    ).
                  </span>
                </div>
              )}

              {attemptState === "revealed" && (
                <div className="space-y-1 rounded-lg border border-[#b58863]/40 bg-[#b58863]/10 px-3 py-2 text-xs text-[#e6c29f]">
                  <p>
                    Best move was{" "}
                    <strong className="font-mono">{puzzle.best_move_san}</strong>.
                  </p>
                  <p className="leading-relaxed">
                    <span className="font-mono">{puzzle.best_move_san}</span> keeps{" "}
                    <span className="font-semibold tabular-nums">
                      {formatEval(puzzle.eval_before_cp)}
                    </span>{" "}
                    instead of dropping to{" "}
                    <span className="tabular-nums">{formatEval(puzzle.eval_after_cp)}</span>.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {attemptState !== "solved" && attemptState !== "revealed" && (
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
                      onClick={revealSolution}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#161512] px-3 py-2 text-xs text-[#e5e2db] hover:border-[#4b473e]"
                    >
                      <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                      Show solution
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={nextPuzzle}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e]"
                >
                  Next puzzle
                  <SkipForward aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </div>
            </section>

            <div className="flex items-center justify-between rounded-xl border border-[#2e2c27] bg-[#1e1d1a] px-4 py-3 text-xs tabular-nums text-[#9c9689]">
              <span>
                Solved {puzzle.times_solved} / {puzzle.times_attempted} attempts
              </span>
              <Link
                to={`/player/${encodeURIComponent(cleanUser)}/game/${puzzle.game_id}?ply=${puzzle.ply}`}
                className="inline-flex items-center gap-1.5 font-medium text-[#9cc668] hover:text-[#b4db84]"
              >
                <Microscope aria-hidden="true" className="h-3.5 w-3.5" />
                Inspect move in game
              </Link>
            </div>
          </div>
        </div>
      )}

      <MobileNavBar username={cleanUser} />
    </div>
  );
}
