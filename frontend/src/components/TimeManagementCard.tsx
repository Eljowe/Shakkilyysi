import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, Cpu, Puzzle, RefreshCw } from "lucide-react";
import type { TimeManagementOut } from "../api/types";
import {
  runWasmBatchAnalysis,
  type WasmBatchProgress,
} from "../engine/wasmBatchAnalyzer";

interface TimeManagementCardProps {
  username: string;
  data: TimeManagementOut;
  onBatchCompleted: () => void;
}

function fmtPct(val: number | null): string {
  if (val === null) return "—";
  return `${val.toFixed(1)}%`;
}

export default function TimeManagementCard({
  username,
  data,
  onBatchCompleted,
}: TimeManagementCardProps) {
  const [wasmProgress, setWasmProgress] = useState<WasmBatchProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function triggerWasmBatch() {
    const controller = new AbortController();
    abortRef.current = controller;
    setWasmProgress({
      status: "running",
      analyzedGames: 0,
      totalGames: 5,
      currentOpponent: "",
      currentPly: 0,
      totalPlies: 0,
    });
    await runWasmBatchAnalysis(username, {
      limit: 5,
      depth: 10,
      signal: controller.signal,
      onProgress: (p) => {
        setWasmProgress(p);
        if (p.status === "completed") {
          onBatchCompleted();
        }
      },
    });
  }

  const acc = data.phase_accuracy;
  const isRunning = wasmProgress?.status === "running";
  const pct =
    wasmProgress && wasmProgress.totalGames > 0
      ? Math.min(
          100,
          Math.round(
            ((wasmProgress.analyzedGames +
              (wasmProgress.totalPlies > 0
                ? wasmProgress.currentPly / wasmProgress.totalPlies
                : 0)) /
              wasmProgress.totalGames) *
              100
          )
        )
      : 10;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Clock & Time Management */}
      <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock aria-hidden="true" className="h-4 w-4 text-[#b58863]" />
            <h2 className="text-sm font-semibold text-[#f3f1ec]">
              Clock &amp; time management
            </h2>
          </div>
          <span className="text-xs tabular-nums text-[#9c9689]">
            {data.total_games_with_clocks} timed games
          </span>
        </div>

        {data.total_games_with_clocks === 0 ? (
          <p className="py-6 text-center text-xs text-[#8f8a80]">
            No clock timestamps found in synced games for these filters.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
              <div className="rounded-lg bg-[#161512] p-2.5">
                <div className="text-[11px] text-[#9c9689]">Time trouble win</div>
                <div className="mt-1 text-base font-bold text-[#e06c6c]">
                  {fmtPct(data.time_trouble_win_rate)}
                </div>
                <div className="text-[10px] text-[#78756e]">
                  {data.time_trouble_games} games &lt;30s
                </div>
              </div>
              <div className="rounded-lg bg-[#161512] p-2.5">
                <div className="text-[11px] text-[#9c9689]">Comfortable clock</div>
                <div className="mt-1 text-base font-bold text-[#9cc668]">
                  {fmtPct(data.comfortable_clock_win_rate)}
                </div>
                <div className="text-[10px] text-[#78756e]">never &lt;30s</div>
              </div>
              <div className="rounded-lg bg-[#161512] p-2.5">
                <div className="text-[11px] text-[#9c9689]">Impulsive moves</div>
                <div className="mt-1 text-base font-bold text-[#dfb061]">
                  {fmtPct(data.impulsive_move_rate)}
                </div>
                <div className="text-[10px] text-[#78756e]">
                  {data.impulsive_moves} moves &lt;3s
                </div>
              </div>
            </div>

            {data.phase_times.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs text-[#9c9689]">
                  Average seconds per move by phase
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                  {data.phase_times.map((pt) => (
                    <div
                      key={pt.phase}
                      className="flex items-center justify-between rounded-lg border border-[#2b2925] bg-[#161512] px-2.5 py-2"
                    >
                      <span className="capitalize text-[#c7c2b8]">{pt.phase}</span>
                      <span className="font-mono font-semibold text-[#f3f1ec]">
                        {pt.avg_time_spent_sec.toFixed(1)}s
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Engine Phase Accuracy, Conversion & Batch Stockfish Review */}
      <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu aria-hidden="true" className="h-4 w-4 text-[#9cc668]" />
            <h2 className="text-sm font-semibold text-[#f3f1ec]">
              Engine accuracy &amp; blunder review
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to={`/player/${encodeURIComponent(username)}/puzzles`}
              className="inline-flex items-center gap-1 rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1 text-xs font-medium text-[#e5e2db] transition-colors hover:border-[#7fa650]"
            >
              <Puzzle aria-hidden="true" className="h-3.5 w-3.5" />
              Blunder puzzles
            </Link>
            <button
              type="button"
              onClick={() => (isRunning ? abortRef.current?.abort() : void triggerWasmBatch())}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#7fa650] px-2.5 py-1 text-xs font-semibold text-[#161512] transition-colors hover:bg-[#91ba5e]"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3 w-3 ${isRunning ? "animate-spin" : ""}`}
              />
              {isRunning ? "Stop" : "Analyze 5 games"}
            </button>
          </div>
        </div>

        {isRunning && wasmProgress && (
          <div className="mb-3 rounded-lg border border-[#2b2925] bg-[#161512] p-2.5">
            <div className="mb-1.5 flex justify-between text-[11px] tabular-nums text-[#c7c2b8]">
              <span>
                Browser Stockfish{" "}
                {wasmProgress.currentOpponent ? `vs. ${wasmProgress.currentOpponent}` : "..."}
              </span>
              <span>
                Game {wasmProgress.analyzedGames + 1} / {wasmProgress.totalGames} (ply{" "}
                {wasmProgress.currentPly}/{wasmProgress.totalPlies})
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#2b2925]">
              <div
                className="h-full w-full origin-left rounded-full bg-[#7fa650] transition-transform duration-300"
                style={{ transform: `scaleX(${pct / 100})` }}
              />
            </div>
          </div>
        )}

        {wasmProgress?.status === "error" && (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-3 py-2 text-xs text-[#f0a3a3]"
          >
            {wasmProgress.error}
          </p>
        )}

        {acc.analyzed_games === 0 ? (
          <p className="py-5 text-xs leading-relaxed text-[#9c9689]">
            No games have been reviewed yet. Click{" "}
            <strong className="text-[#edebe6]">Analyze 5 games</strong> to run
            in-browser Stockfish WASM review (zero setup), compute phase accuracy, and
            extract tagged personal blunder puzzles.
          </p>
        ) : (
          <div className="space-y-3 tabular-nums">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-[#161512] p-2.5">
                <div className="text-[11px] text-[#9c9689]">Avg ACPL</div>
                <div className="mt-1 text-base font-bold text-[#f3f1ec]">
                  {acc.avg_acpl ?? "—"}
                </div>
                <div className="text-[10px] text-[#78756e]">
                  {acc.analyzed_games} analyzed
                </div>
              </div>
              <div className="rounded-lg bg-[#161512] p-2.5">
                <div className="text-[11px] text-[#9c9689]">Conversion (+3)</div>
                <div className="mt-1 text-base font-bold text-[#9cc668]">
                  {fmtPct(acc.conversion_rate)}
                </div>
                <div className="text-[10px] text-[#78756e]">
                  {acc.winning_positions_reached} winning pos
                </div>
              </div>
              <div className="rounded-lg bg-[#161512] p-2.5">
                <div className="text-[11px] text-[#9c9689]">Save rate (-2)</div>
                <div className="mt-1 text-base font-bold text-[#dfb061]">
                  {fmtPct(acc.save_rate)}
                </div>
                <div className="text-[10px] text-[#78756e]">
                  {acc.losing_positions_reached} losing pos
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2b2925] bg-[#161512] px-3 py-2 text-xs">
              <span className="text-[#9c9689]">
                Phase ACPL: Op{" "}
                <strong className="text-[#edebe6]">{acc.opening_acpl ?? "—"}</strong> / Mid{" "}
                <strong className="text-[#edebe6]">{acc.middlegame_acpl ?? "—"}</strong> / End{" "}
                <strong className="text-[#edebe6]">{acc.endgame_acpl ?? "—"}</strong>
              </span>
              <span className="font-mono text-[11px]">
                <span className="text-[#e06c6c]">{acc.total_blunders}??</span>{" "}
                <span className="text-[#dfb061]">{acc.total_mistakes}?</span>{" "}
                <span className="text-[#9c9689]">{acc.total_inaccuracies}?!</span>
              </span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
