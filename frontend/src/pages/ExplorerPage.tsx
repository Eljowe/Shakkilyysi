import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import {
  AlertTriangle,
  FlipVertical2,
  Lightbulb,
  Microscope,
  RotateCcw,
  TrendingUp,
  Undo2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { GameFilters } from "../api/types";
import ChessgroundBoard, { type BoardArrow } from "../components/board/ChessgroundBoard";
import { daysAgoIso, detectDateRangePreset } from "../components/FilterBar";
import { LoadingSpinner } from "../components/LoadingStates";
import MobileNavBar from "../components/MobileNavBar";
import PlayerNavHeader from "../components/PlayerNavHeader";
import RepertoireDrillPanel from "../components/RepertoireDrillPanel";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

interface ExplorerStep {
  fen: string;
  san: string;
  from: string;
  to: string;
}

function toFenKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

export default function ExplorerPage() {
  const { username = "" } = useParams();
  const cleanUser = username.trim().toLowerCase();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialColor = searchParams.get("color");
  const [steps, setSteps] = useState<ExplorerStep[]>([]);
  const [orientation, setOrientation] = useState<"white" | "black">(
    initialColor === "black" ? "black" : "white"
  );
  const [filters, setFilters] = useState<GameFilters>(() => ({
    color: initialColor === "white" || initialColor === "black" ? initialColor : "white",
    eco: searchParams.get("eco") || undefined,
    time_class: searchParams.get("time_class") || undefined,
    date_from: searchParams.get("date_from") || undefined,
  }));

  const currentFen = steps.length > 0 ? steps[steps.length - 1].fen : START_FEN;
  const lastMove: [string, string] | null =
    steps.length > 0 ? [steps[steps.length - 1].from, steps[steps.length - 1].to] : null;
  const fenKey = toFenKey(currentFen);

  const [theorySource, setTheorySource] = useState<"lichess" | "masters">("lichess");
  const [mode, setMode] = useState<"explore" | "drill">(
    () => (searchParams.get("mode") === "drill" ? "drill" : "explore")
  );

  const treeQuery = useQuery({
    queryKey: ["opening-tree", cleanUser, fenKey, filters],
    queryFn: () => api.getOpeningTree(cleanUser, fenKey, filters),
    enabled: Boolean(cleanUser),
  });

  const theoryQuery = useQuery({
    queryKey: ["opening-theory", currentFen, theorySource],
    queryFn: () => api.getOpeningTheory(currentFen, theorySource),
    staleTime: 5 * 60_000,
  });

  const matchingGamesQuery = useQuery({
    queryKey: ["explorer-games", cleanUser, filters],
    queryFn: () => api.getGames(cleanUser, filters, 1, 5, "newest"),
    enabled: Boolean(cleanUser) && Boolean(filters.eco),
  });

  // Sync URL query params if navigating between openings while mounted
  useEffect(() => {
    const urlColor = searchParams.get("color");
    const urlEco = searchParams.get("eco") || undefined;
    const urlTc = searchParams.get("time_class") || undefined;
    const urlDateFrom = searchParams.get("date_from") || undefined;
    if (urlColor === "white" || urlColor === "black") {
      setOrientation(urlColor);
    }
    setFilters((prev) => ({
      ...prev,
      color:
        urlColor === "white" || urlColor === "black"
          ? urlColor
          : prev.color,
      eco: urlEco,
      time_class: urlTc ?? prev.time_class,
      date_from: urlDateFrom ?? prev.date_from,
    }));
    setSteps([]);
  }, [searchParams]);

  // Auto-advance along forced opening prefix (e.g. 1.e4 c5 for B20) when an ECO filter is active
  useEffect(() => {
    if (!filters.eco || steps.length >= 6) return;
    const tree = treeQuery.data;
    if (!tree || tree.total_games === 0 || tree.moves.length === 0) return;
    const top = tree.moves[0];
    if (top.games / tree.total_games >= 0.9 && top.move_uci.length >= 4) {
      try {
        const chess = new Chess(currentFen);
        const mv = chess.move({
          from: top.move_uci.slice(0, 2),
          to: top.move_uci.slice(2, 4),
          promotion: top.move_uci[4] ?? "q",
        });
        if (mv) {
          setSteps((prev) => [
            ...prev,
            { fen: chess.fen(), san: mv.san, from: mv.from, to: mv.to },
          ]);
        }
      } catch {
        // ignore
      }
    }
  }, [filters.eco, treeQuery.data, steps.length, currentFen]);

  const arrows = useMemo<BoardArrow[]>(() => {
    const moves = treeQuery.data?.moves ?? [];
    return moves.slice(0, 3).map((m, i) => ({
      from: m.move_uci.slice(0, 2),
      to: m.move_uci.slice(2, 4),
      brush: i === 0 ? "green" : "blue",
    }));
  }, [treeQuery.data]);

  const coachTip = useMemo(() => {
    const myTop = treeQuery.data?.moves[0];
    const theoryTop = theoryQuery.data?.moves[0];
    if (
      !myTop ||
      !theoryTop ||
      myTop.games < 3 ||
      myTop.win_rate > 42 ||
      theoryTop.uci === myTop.move_uci
    ) {
      return null;
    }
    return { myTop, theoryTop };
  }, [treeQuery.data, theoryQuery.data]);

  function playMove(from: string, to: string, promotion?: string) {
    try {
      const chess = new Chess(currentFen);
      const mv = chess.move({ from, to, promotion: promotion ?? "q" });
      if (!mv) return;
      setSteps((prev) => [
        ...prev,
        { fen: chess.fen(), san: mv.san, from: mv.from, to: mv.to },
      ]);
    } catch {
      // ignore invalid move
    }
  }

  function playUci(uci: string) {
    if (uci.length < 4) return;
    playMove(uci.slice(0, 2), uci.slice(2, 4), uci.length >= 5 ? uci[4] : undefined);
  }

  function openInAnalysis() {
    const chess = new Chess();
    for (const s of steps) {
      chess.move({ from: s.from, to: s.to });
    }
    navigate(`/player/${encodeURIComponent(cleanUser)}/analysis`, {
      state: { pgn: chess.pgn(), username: cleanUser },
    });
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 pb-24 sm:px-6 sm:pb-6">
      <PlayerNavHeader
        username={cleanUser}
        subtitle="Opening Explorer — aggregate move-by-move winrates across your games"
        rightSlot={
          <button
            type="button"
            onClick={openInAnalysis}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#7fa650] px-3.5 py-2 text-xs font-semibold text-[#161512] transition-colors hover:bg-[#91ba5e]"
          >
            <Microscope aria-hidden="true" className="h-3.5 w-3.5" />
            Analyze line in Stockfish
          </button>
        }
      />

      {/* Filter & Perspective Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-3">
        <div className="inline-flex rounded-lg bg-[#161512] p-0.5 ring-1 ring-[#2e2c27]">
          <button
            type="button"
            onClick={() => setMode("explore")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              mode === "explore"
                ? "bg-[#7fa650]/20 text-[#b4db84]"
                : "text-[#9c9689] hover:text-[#edebe6]"
            }`}
          >
            Explore tree
          </button>
          <button
            type="button"
            onClick={() => setMode("drill")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              mode === "drill"
                ? "bg-[#7fa650]/20 text-[#b4db84]"
                : "text-[#9c9689] hover:text-[#edebe6]"
            }`}
          >
            Drill leaks
          </button>
        </div>

        <div className="inline-flex rounded-lg bg-[#161512] p-0.5 ring-1 ring-[#2e2c27]">
          {(["white", "black", ""] as const).map((c) => (
            <button
              key={c || "all"}
              type="button"
              onClick={() => {
                setFilters((f) => ({ ...f, color: c || undefined }));
                if (c === "white" || c === "black") setOrientation(c);
              }}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                (filters.color ?? "") === c
                  ? "bg-[#7fa650]/20 text-[#b4db84]"
                  : "text-[#9c9689] hover:text-[#edebe6]"
              }`}
            >
              {c === "" ? "Both colors" : `Playing ${c}`}
            </button>
          ))}
        </div>

        <select
          aria-label="Date range"
          value={detectDateRangePreset(filters.date_from)}
          onChange={(e) => {
            const val = e.target.value;
            setFilters((f) => ({
              ...f,
              date_from: val ? daysAgoIso(Number(val)) : undefined,
            }));
          }}
          className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db]"
        >
          <option value="">All time</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="365">Last year</option>
        </select>

        <select
          aria-label="Time control"
          value={filters.time_class ?? ""}
          onChange={(e) =>
            setFilters((f) => ({ ...f, time_class: e.target.value || undefined }))
          }
          className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db]"
        >
          <option value="">All time controls</option>
          <option value="bullet">Bullet</option>
          <option value="blitz">Blitz</option>
          <option value="rapid">Rapid</option>
          <option value="daily">Daily</option>
        </select>

        {filters.eco && (
          <button
            type="button"
            onClick={() => {
              setFilters((f) => ({ ...f, eco: undefined }));
              const next = new URLSearchParams(searchParams);
              next.delete("eco");
              setSearchParams(next, { replace: true });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#7fa650]/40 bg-[#7fa650]/15 px-2.5 py-1.5 font-mono text-xs text-[#b4db84] hover:bg-[#7fa650]/25"
          >
            ECO: {filters.eco}
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={steps.length === 0}
            onClick={() => setSteps((prev) => prev.slice(0, -1))}
            className="inline-flex items-center gap-1 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#e5e2db] hover:bg-[#262420] disabled:opacity-40"
          >
            <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
            Back
          </button>
          <button
            type="button"
            disabled={steps.length === 0}
            onClick={() => setSteps([])}
            className="inline-flex items-center gap-1 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#e5e2db] hover:bg-[#262420] disabled:opacity-40"
          >
            <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
            className="inline-flex items-center gap-1 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#e5e2db] hover:bg-[#262420]"
          >
            <FlipVertical2 aria-hidden="true" className="h-3.5 w-3.5" />
            Flip
          </button>
        </div>
      </div>

      {mode === "drill" ? (
        <RepertoireDrillPanel username={cleanUser} filters={filters} />
      ) : (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Board */}
        <div className="lg:col-span-6">
          <ChessgroundBoard
            fen={currentFen}
            orientation={orientation}
            lastMove={lastMove}
            arrows={arrows}
            onMove={playMove}
          />
        </div>

        {/* Move Trail + Candidate Moves Tree */}
        <div className="flex flex-col gap-4 lg:col-span-6">
          {/* Move breadcrumb */}
          <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-3">
            <div className="mb-1.5 text-xs font-medium tabular-nums text-[#9c9689]">
              Current line ({treeQuery.data?.total_games.toLocaleString() ?? 0} games reached)
            </div>
            {steps.length === 0 ? (
              <span className="text-xs text-[#8f8a80]">Starting position</span>
            ) : (
              <div className="flex flex-wrap items-center gap-1 font-mono text-xs">
                {steps.map((s, idx) => (
                  <button
                    key={`${idx}-${s.san}`}
                    type="button"
                    onClick={() => setSteps(steps.slice(0, idx + 1))}
                    className="rounded bg-[#2b2925] px-2 py-0.5 text-[#edebe6] hover:bg-[#7fa650]/20 hover:text-[#b4db84]"
                  >
                    {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ""}
                    {s.san}
                  </button>
                ))}
              </div>
            )}
          </div>

          {coachTip && (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#b58863]/40 bg-[#b58863]/10 px-3 py-2.5">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#dfb061]">
                  <Lightbulb aria-hidden="true" className="h-4 w-4 text-[#dfb061]" />
                  Repertoire Coach Tip
                </div>
                <p className="text-xs leading-relaxed text-[#e6c29f]">
                  Your most-played move{" "}
                  <strong className="font-mono text-[#f0d9b5]">
                    {coachTip.myTop.move_san}
                  </strong>{" "}
                  scores{" "}
                  <span className="font-semibold tabular-nums">
                    {coachTip.myTop.win_rate.toFixed(1)}%
                  </span>{" "}
                  ({coachTip.myTop.games}g). Theory prefers{" "}
                  <strong className="font-mono text-[#f0d9b5]">
                    {coachTip.theoryTop.san}
                  </strong>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => playUci(coachTip.theoryTop.uci)}
                className="shrink-0 rounded bg-[#7fa650]/15 px-2.5 py-1 text-[11px] font-medium text-[#b4db84] hover:bg-[#7fa650]/25"
              >
                Try {coachTip.theoryTop.san}
              </button>
            </div>
          )}

          {/* Candidate Moves */}
          <section className="flex-1 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
            <h2 className="mb-3 text-sm font-semibold text-[#f3f1ec]">
              Next moves in your games
            </h2>
            {treeQuery.isError ? (
              <div
                role="alert"
                className="flex items-center justify-between rounded-lg border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-3 py-2.5 text-xs text-[#f0a3a3]"
              >
                <span>Could not load opening tree.</span>
                <button
                  type="button"
                  onClick={() => void treeQuery.refetch()}
                  className="rounded border border-[#c33c3c]/50 px-2 py-0.5 font-medium text-[#f7c6c6]"
                >
                  Try again
                </button>
              </div>
            ) : treeQuery.isLoading ? (
              <LoadingSpinner label="Loading opening moves..." />
            ) : !treeQuery.data || treeQuery.data.moves.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#8f8a80]">
                No games reached this position with the current filters.
              </div>
            ) : (
              <div className="space-y-1.5 tabular-nums">
                {treeQuery.data.moves.map((m) => {
                  const drawPct = m.games > 0 ? (m.draws / m.games) * 100 : 0;
                  const lossPct = m.games > 0 ? (m.losses / m.games) * 100 : 0;
                  const isTrouble = m.games >= 3 && m.win_rate < 40;
                  const isStrong = m.games >= 3 && m.win_rate >= 60;
                  return (
                    <button
                      key={m.move_uci}
                      type="button"
                      onClick={() => playUci(m.move_uci)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#2b2925] bg-[#161512] px-3 py-2 text-left text-xs transition-colors hover:border-[#7fa650]/50 hover:bg-[#24221e]"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-12 font-mono text-sm font-bold text-[#f3f1ec]">
                          {m.move_san}
                        </span>
                        <span className="text-[#9c9689]">{m.games}g</span>
                        {isTrouble && (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-[#c33c3c]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#f0a3a3]"
                            title="Low winrate trouble spot"
                          >
                            <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                            Trouble spot
                          </span>
                        )}
                        {isStrong && (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-[#7fa650]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#b4db84]"
                            title="High winrate weapon"
                          >
                            <TrendingUp aria-hidden="true" className="h-3 w-3" />
                            Strong
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="hidden h-2 w-28 overflow-hidden rounded-full bg-[#2b2925] sm:flex">
                          <div
                            className="bg-[#7fa650]"
                            style={{ width: `${m.win_rate}%` }}
                          />
                          <div
                            className="bg-[#78756e]"
                            style={{ width: `${drawPct}%` }}
                          />
                          <div
                            className="bg-[#c33c3c]"
                            style={{ width: `${lossPct}%` }}
                          />
                        </div>
                        <span className="w-12 text-right font-semibold text-[#9cc668]">
                          {m.win_rate.toFixed(1)}%
                        </span>
                        <span className="hidden w-12 text-right text-[#9c9689] md:inline">
                          ~{Math.round(m.avg_opponent_rating)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Master / Club Theory Overlay */}
          <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#f3f1ec]">
                  Reference theory
                </h2>
                {theoryQuery.data?.opening && (
                  <p className="text-[11px] text-[#9c9689]">
                    <span className="font-mono text-[#b4db84]">
                      {theoryQuery.data.opening.eco}
                    </span>{" "}
                    {theoryQuery.data.opening.name}
                  </p>
                )}
              </div>
              <div className="inline-flex rounded-lg bg-[#161512] p-0.5 ring-1 ring-[#2e2c27]">
                {(["lichess", "masters"] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setTheorySource(src)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                      theorySource === src
                        ? "bg-[#7fa650]/20 text-[#b4db84]"
                        : "text-[#9c9689] hover:text-[#edebe6]"
                    }`}
                  >
                    {src === "lichess" ? "Club" : "Masters"}
                  </button>
                ))}
              </div>
            </div>

            {theoryQuery.isLoading ? (
              <LoadingSpinner label="Fetching reference theory..." />
            ) : !theoryQuery.data?.available || theoryQuery.data.moves.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#8f8a80]">
                Out of book (or reference database offline).
              </p>
            ) : (
              <div className="space-y-1 tabular-nums">
                {theoryQuery.data.moves.slice(0, 5).map((tm) => (
                  <button
                    key={tm.uci}
                    type="button"
                    onClick={() => playUci(tm.uci)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#2b2925] bg-[#161512] px-3 py-1.5 text-left text-xs transition-colors hover:border-[#7fa650]/50"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-12 font-mono font-bold text-[#f3f1ec]">
                        {tm.san}
                      </span>
                      <span className="text-[11px] text-[#9c9689]">
                        {tm.games.toLocaleString()}g
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#c7c2b8]">
                      W {tm.white_pct}% / D {tm.draw_pct}% / B {tm.black_pct}%
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {filters.eco && matchingGamesQuery.data && matchingGamesQuery.data.items.length > 0 && (
            <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#f3f1ec]">
                  Recent games in {filters.eco}
                </h2>
                <Link
                  to={`/player/${encodeURIComponent(cleanUser)}?${
                    filters.color ? `color=${filters.color}&` : ""
                  }eco=${encodeURIComponent(filters.eco)}`}
                  className="text-[11px] font-medium text-[#9cc668] hover:text-[#b4db84]"
                >
                  View all
                </Link>
              </div>
              <ul className="space-y-1.5 text-xs">
                {matchingGamesQuery.data.items.map((g) => (
                  <li
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#2b2925] bg-[#161512] px-3 py-2"
                  >
                    <div className="truncate">
                      <span className="font-medium text-[#f3f1ec]">
                        vs. {g.opponent_username}
                      </span>{" "}
                      <span className="capitalize text-[#9c9689]">
                        ({g.result} — {g.termination})
                      </span>
                    </div>
                    <Link
                      to={`/player/${encodeURIComponent(cleanUser)}/game/${g.id}`}
                      className="shrink-0 rounded bg-[#7fa650]/15 px-2 py-1 text-[11px] font-medium text-[#b4db84] hover:bg-[#7fa650]/25"
                    >
                      Analyze
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
      )}

      <MobileNavBar username={cleanUser} />
    </div>
  );
}
