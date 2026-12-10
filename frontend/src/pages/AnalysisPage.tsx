import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import {
  ArrowLeft,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  FlipVertical2,
  GitBranch,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { api } from "../api/client";
import ChessgroundBoard, { type BoardArrow } from "../components/board/ChessgroundBoard";
import EvalBar, { formatEval } from "../components/board/EvalBar";
import EvalGraph from "../components/board/EvalGraph";
import { BoardPageSkeleton } from "../components/LoadingStates";
import MobileNavBar from "../components/MobileNavBar";
import PlayerNavHeader from "../components/PlayerNavHeader";
import { useStockfish } from "../engine/useStockfish";
import { buildAnnotatedPgn, triggerPgnDownload } from "../local/pgnExport";

interface TimelineStep {
  ply: number;
  fen: string;
  san: string | null;
  from: string | null;
  to: string | null;
  clockSec: number | null;
  timeSpentSec: number | null;
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function formatClock(sec: number | null): string {
  if (sec === null) return "";
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function parsePgnClocks(pgn: string): Map<number, number> {
  const map = new Map<number, number>();
  const regex = /\[%clk\s+([0-9]+(?::[0-9]+){0,2}(?:\.[0-9]+)?)\]/g;
  let match: RegExpExecArray | null;
  let ply = 0;
  while ((match = regex.exec(pgn)) !== null) {
    ply += 1;
    const parts = match[1].split(":").map(Number);
    if (parts.some((n) => Number.isNaN(n))) continue;
    let sec = 0;
    if (parts.length === 3) sec = parts[0] * 3600 + parts[1] * 60 + parts[2];
    else if (parts.length === 2) sec = parts[0] * 60 + parts[1];
    else sec = parts[0];
    map.set(ply, sec);
  }
  return map;
}

function buildTimelineFromPgn(
  pgn: string,
  clocksByPly?: Map<number, { clock: number | null; spent: number | null }>
): TimelineStep[] {
  const initial: TimelineStep = {
    ply: 0,
    fen: START_FEN,
    san: null,
    from: null,
    to: null,
    clockSec: null,
    timeSpentSec: null,
  };
  if (!pgn.trim()) return [initial];

  const fullClocks = parsePgnClocks(pgn);

  try {
    const loader = new Chess();
    loader.loadPgn(pgn);
    const history = loader.history({ verbose: true });
    const replay = new Chess();
    const steps: TimelineStep[] = [initial];

    history.forEach((mv, idx) => {
      replay.move(mv);
      const ply = idx + 1;
      const clk = clocksByPly?.get(ply);
      steps.push({
        ply,
        fen: replay.fen(),
        san: mv.san,
        from: mv.from,
        to: mv.to,
        clockSec: fullClocks.get(ply) ?? clk?.clock ?? null,
        timeSpentSec: clk?.spent ?? null,
      });
    });
    return steps;
  } catch {
    return [initial];
  }
}

export default function AnalysisPage() {
  const { gameId, username: paramUser } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const plyParam = searchParams.get("ply");
  const navState = location.state as { pgn?: string; username?: string } | null;
  const activeUsername = (paramUser ?? navState?.username ?? "").trim().toLowerCase();

  const numericGameId = gameId ? Number(gameId) : null;
  const gameQuery = useQuery({
    queryKey: ["game", numericGameId],
    queryFn: () => api.getGameDetail(numericGameId!),
    enabled: numericGameId !== null && Number.isFinite(numericGameId),
  });

  const [customPgn, setCustomPgn] = useState<string>(navState?.pgn ?? "");
  const [pgnDrawerOpen, setPgnDrawerOpen] = useState(false);
  const [pgnInput, setPgnInput] = useState("");
  const [pgnError, setPgnError] = useState<string | null>(null);
  const [copiedWhat, setCopiedWhat] = useState<"fen" | "pgn" | null>(null);
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);

  const [ply, setPly] = useState(0);
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [engineDepth, setEngineDepth] = useState(16);
  const [variation, setVariation] = useState<TimelineStep[]>([]);

  useEffect(() => {
    if (gameQuery.data) {
      setOrientation(gameQuery.data.player_color === "black" ? "black" : "white");
      const targetPly = plyParam !== null ? Number(plyParam) : 0;
      const maxPly = Math.max(0, gameQuery.data.positions.length);
      setPly(
        Number.isFinite(targetPly) && targetPly > 0
          ? Math.min(Math.floor(targetPly), maxPly || Math.floor(targetPly))
          : 0
      );
      setVariation([]);
    }
  }, [gameQuery.data, plyParam]);

  const timeline = useMemo(() => {
    if (gameQuery.data) {
      const clockMap = new Map<number, { clock: number | null; spent: number | null }>();
      for (const pos of gameQuery.data.positions) {
        clockMap.set(pos.ply, {
          clock: pos.clock_remaining_sec,
          spent: pos.time_spent_sec,
        });
      }
      return buildTimelineFromPgn(gameQuery.data.pgn, clockMap);
    }
    return buildTimelineFromPgn(customPgn);
  }, [gameQuery.data, customPgn]);

  const currentStep =
    variation.length > 0
      ? variation[variation.length - 1]
      : timeline[Math.min(ply, timeline.length - 1)] ?? timeline[0];

  const stockfish = useStockfish(currentStep.fen, {
    enabled: engineEnabled,
    depth: engineDepth,
    multiPv: 3,
  });

  const topLine = stockfish.lines[0];

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!engineEnabled || !topLine?.pvUci[0]) return [];
    const best = topLine.pvUci[0];
    if (best.length < 4) return [];
    return [{ from: best.slice(0, 2), to: best.slice(2, 4), brush: "green" }];
  }, [engineEnabled, topLine]);

  const goToPly = useCallback(
    (target: number) => {
      setVariation([]);
      setPly(Math.max(0, Math.min(timeline.length - 1, target)));
    },
    [timeline.length]
  );

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLInputElement
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (variation.length > 0) {
          setVariation((prev) => prev.slice(0, -1));
        } else {
          goToPly(ply - 1);
        }
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (variation.length === 0) goToPly(ply + 1);
      } else if (e.key === "Home") {
        e.preventDefault();
        goToPly(0);
      } else if (e.key === "End") {
        e.preventDefault();
        goToPly(timeline.length - 1);
      } else if (e.key.toLowerCase() === "f") {
        setOrientation((o) => (o === "white" ? "black" : "white"));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ply, timeline.length, variation.length, goToPly]);

  function handleBoardMove(from: string, to: string, promotion?: string) {
    try {
      const chess = new Chess(currentStep.fen);
      const mv = chess.move({ from, to, promotion: promotion ?? "q" });
      if (!mv) return;

      if (variation.length === 0) {
        const nextMain = timeline[ply + 1];
        if (nextMain && nextMain.from === mv.from && nextMain.to === mv.to) {
          setPly(ply + 1);
          return;
        }
      }

      setVariation((prev) => [
        ...prev,
        {
          ply: currentStep.ply + 1,
          fen: chess.fen(),
          san: mv.san,
          from: mv.from,
          to: mv.to,
          clockSec: null,
          timeSpentSec: null,
        },
      ]);
    } catch {
      // ignore illegal move
    }
  }

  function playUciMove(uci: string) {
    if (uci.length < 4) return;
    handleBoardMove(uci.slice(0, 2), uci.slice(2, 4), uci.length >= 5 ? uci[4] : undefined);
  }

  useEffect(() => {
    if (variation.length === 0 && activeMoveRef.current) {
      activeMoveRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [ply, variation.length]);

  function handleLoadPgn() {
    setPgnError(null);
    if (!pgnInput.trim()) {
      setCustomPgn("");
      setPly(0);
      setVariation([]);
      setPgnDrawerOpen(false);
      return;
    }
    try {
      const testChess = new Chess();
      testChess.loadPgn(pgnInput);
      setCustomPgn(pgnInput);
      setPly(0);
      setVariation([]);
      setPgnDrawerOpen(false);
    } catch {
      setPgnError("Could not parse PGN — check move notation and try again.");
    }
  }

  async function copyText(kind: "fen" | "pgn") {
    const text =
      kind === "fen"
        ? currentStep.fen
        : game?.pgn || customPgn || timeline.slice(1).map((s) => s.san).join(" ");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWhat(kind);
      window.setTimeout(() => setCopiedWhat(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const movePairs = useMemo(() => {
    const pairs: { moveNum: number; white?: TimelineStep; black?: TimelineStep }[] = [];
    for (let i = 1; i < timeline.length; i += 2) {
      pairs.push({
        moveNum: Math.ceil(i / 2),
        white: timeline[i],
        black: timeline[i + 1],
      });
    }
    return pairs;
  }, [timeline]);

  const game = gameQuery.data;

  const evalByPly = useMemo(() => {
    const map = new Map<number, string>();
    for (const ev of game?.analysis?.evals ?? []) {
      if (ev.classification) map.set(ev.ply, ev.classification);
    }
    return map;
  }, [game?.analysis]);

  const keyMoments = useMemo(() => {
    const evals = game?.analysis?.evals ?? [];
    if (evals.length < 2) return [];
    const swings: Array<{ ply: number; drop: number; classification: string }> = [];
    for (let i = 1; i < evals.length; i++) {
      const prevWp = evals[i - 1].win_prob ?? 0.5;
      const currWp = evals[i].win_prob ?? 0.5;
      const swing = Math.abs(currWp - prevWp);
      const cls = evals[i].classification ?? "good";
      if (cls === "blunder" || cls === "mistake") {
        swings.push({ ply: evals[i].ply, drop: swing, classification: cls });
      }
    }
    return swings.sort((a, b) => b.drop - a.drop).slice(0, 3);
  }, [game?.analysis]);

  const mistakePlies = useMemo(() => {
    const evals = game?.analysis?.evals ?? [];
    return evals
      .filter((ev) => ev.classification === "blunder" || ev.classification === "mistake")
      .map((ev) => ev.ply)
      .sort((a, b) => a - b);
  }, [game?.analysis]);

  const prevMistakePly = useMemo(() => {
    for (let i = mistakePlies.length - 1; i >= 0; i--) {
      if (mistakePlies[i] < ply) return mistakePlies[i];
    }
    return null;
  }, [mistakePlies, ply]);

  const nextMistakePly = useMemo(() => {
    for (const p of mistakePlies) {
      if (p > ply) return p;
    }
    return null;
  }, [mistakePlies, ply]);

  const coachCallout = useMemo(() => {
    if (variation.length > 0 || ply <= 0 || !game?.analysis?.evals.length) return null;
    const evals = game.analysis.evals;
    const idx = evals.findIndex((e) => e.ply === ply);
    if (idx < 0) return null;
    const curr = evals[idx];
    if (
      curr.classification !== "blunder" &&
      curr.classification !== "mistake" &&
      curr.classification !== "inaccuracy"
    ) {
      return null;
    }
    const prev = idx > 0 ? evals[idx - 1] : null;
    const step = timeline[Math.min(ply, timeline.length - 1)];
    const prevStep = timeline[Math.max(0, ply - 1)];
    const moveNum = Math.ceil(ply / 2);
    const moveLabel = `${moveNum}${ply % 2 === 1 ? "." : "…"} ${step?.san ?? ""}`.trim();
    const bestUci = prev?.best_move_uci || curr.best_move_uci || null;
    let bestSan: string | null = null;
    if (bestUci && bestUci.length >= 4 && prevStep) {
      try {
        const tmp = new Chess(prevStep.fen);
        const mv = tmp.move({
          from: bestUci.slice(0, 2),
          to: bestUci.slice(2, 4),
          promotion: bestUci.length >= 5 ? bestUci[4] : "q",
        });
        if (mv) bestSan = mv.san;
      } catch {
        bestSan = bestUci;
      }
    }
    const fmt = (cp: number | null | undefined, mate: number | null | undefined) => {
      if (mate !== null && mate !== undefined) return `${mate > 0 ? "+" : "-"}M${Math.abs(mate)}`;
      if (cp !== null && cp !== undefined) return `${cp >= 0 ? "+" : ""}${(cp / 100).toFixed(1)}`;
      return null;
    };
    const beforeEval = fmt(prev?.cp, prev?.mate);
    const afterEval = fmt(curr.cp, curr.mate);
    const wpDrop =
      prev?.win_prob !== null &&
      prev?.win_prob !== undefined &&
      curr.win_prob !== null &&
      curr.win_prob !== undefined
        ? Math.round(Math.abs(curr.win_prob - prev.win_prob) * 100)
        : null;
    return {
      classification: curr.classification,
      moveLabel,
      beforeEval,
      afterEval,
      wpDrop,
      bestUci,
      bestSan,
    };
  }, [variation.length, ply, game?.analysis, timeline]);

  function previewBestMove(bestUci: string) {
    if (ply <= 0 || bestUci.length < 4) return;
    const baseStep = timeline[ply - 1];
    if (!baseStep) return;
    try {
      const chess = new Chess(baseStep.fen);
      const mv = chess.move({
        from: bestUci.slice(0, 2),
        to: bestUci.slice(2, 4),
        promotion: bestUci.length >= 5 ? bestUci[4] : "q",
      });
      if (!mv) return;
      setPly(ply - 1);
      setVariation([
        {
          ply,
          fen: chess.fen(),
          san: mv.san,
          from: mv.from,
          to: mv.to,
          clockSec: null,
          timeSpentSec: null,
        },
      ]);
    } catch {
      // ignore invalid uci
    }
  }

  const headerRightActions = (
    <div className="flex flex-wrap items-center gap-2">
      {!game && (
        <button
          type="button"
          onClick={() => {
            setPgnInput(customPgn);
            setPgnDrawerOpen((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-3 py-2 text-xs font-medium text-[#e5e2db] transition-colors hover:border-[#7fa650]"
        >
          <FileText aria-hidden="true" className="h-3.5 w-3.5" />
          Paste PGN
        </button>
      )}
      {game && (
        <a
          href={game.chesscom_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-3 py-2 text-xs font-medium text-[#e5e2db] transition-colors hover:border-[#7fa650]"
        >
          {game.chesscom_url.includes("lichess.org") ? "Lichess" : "Chess.com"}
          <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
        </a>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 pb-24 sm:px-6 sm:pb-6">
      {activeUsername ? (
        <PlayerNavHeader
          username={activeUsername}
          subtitle={
            game
              ? `${game.player_color === "white" ? activeUsername : game.opponent_username} vs. ${
                  game.player_color === "black" ? activeUsername : game.opponent_username
                } — ${game.eco ? `${game.eco} ` : ""}${game.opening_name ?? "Game"} (${game.result})`
              : "Analysis Board — single-game & variation review with live Stockfish WASM"
          }
          rightSlot={headerRightActions}
        />
      ) : (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2b2925] pb-3">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#34312b] bg-[#1e1d1a] text-[#c7c2b8] transition-colors hover:border-[#4b473e] hover:text-[#f3f1ec]"
              aria-label="Back to home"
            >
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="font-display text-2xl font-semibold text-[#f3f1ec]">
                Analysis Board
              </h1>
              <p className="text-xs text-[#9c9689]">
                Play moves freely or paste any PGN to analyze with local Stockfish WASM.
              </p>
            </div>
          </div>
          {headerRightActions}
        </header>
      )}

      {pgnDrawerOpen && (
        <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
          <label
            htmlFor="pgn-paste-input"
            className="mb-2 block text-xs font-medium text-[#d8d4cb]"
          >
            PGN notation
          </label>
          <textarea
            id="pgn-paste-input"
            rows={4}
            value={pgnInput}
            onChange={(e) => {
              setPgnInput(e.target.value);
              setPgnError(null);
            }}
            placeholder="1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ..."
            className="w-full rounded-lg border border-[#3a3731] bg-[#161512] p-3 font-mono text-xs text-[#edebe6] focus-visible:border-[#7fa650]"
          />
          {pgnError && (
            <p role="alert" className="mt-2 text-xs text-[#f0a3a3]">
              {pgnError}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPgnDrawerOpen(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-[#9c9689] hover:text-[#f3f1ec]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleLoadPgn}
              className="rounded-lg bg-[#7fa650] px-4 py-1.5 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e]"
            >
              Load PGN
            </button>
          </div>
        </div>
      )}

      {gameQuery.isError ? (
        <div
          role="alert"
          className="rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 p-6 text-center text-sm text-[#f0a3a3]"
        >
          <p>Could not load this game.</p>
          <button
            type="button"
            onClick={() => void gameQuery.refetch()}
            className="mt-3 rounded-lg border border-[#c33c3c]/50 px-3.5 py-1.5 text-xs font-medium text-[#f7c6c6] hover:bg-[#c33c3c]/20"
          >
            Try again
          </button>
        </div>
      ) : gameQuery.isLoading ? (
        <BoardPageSkeleton label="Loading game & board..." />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Eval Bar + Board + Controls */}
          <div className="flex flex-col gap-3 lg:col-span-7">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <EvalBar
                cp={topLine?.cp ?? null}
                mate={topLine?.mate ?? null}
                orientation={orientation}
              />
              <div className="flex-1">
                <ChessgroundBoard
                  fen={currentStep.fen}
                  orientation={orientation}
                  lastMove={
                    currentStep.from && currentStep.to
                      ? [currentStep.from, currentStep.to]
                      : null
                  }
                  arrows={arrows}
                  onMove={handleBoardMove}
                />
              </div>
            </div>

            {/* Playback Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] px-3 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => goToPly(0)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#c7c2b8] hover:bg-[#262420] hover:text-[#f3f1ec]"
                  aria-label="First move"
                  title="Start (Home)"
                >
                  <ChevronFirst aria-hidden="true" className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    variation.length > 0
                      ? setVariation((prev) => prev.slice(0, -1))
                      : goToPly(ply - 1)
                  }
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#c7c2b8] hover:bg-[#262420] hover:text-[#f3f1ec]"
                  aria-label="Previous move"
                  title="Previous (←)"
                >
                  <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => goToPly(ply + 1)}
                  disabled={variation.length > 0 || ply >= timeline.length - 1}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#c7c2b8] hover:bg-[#262420] hover:text-[#f3f1ec] disabled:opacity-40"
                  aria-label="Next move"
                  title="Next (→)"
                >
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => goToPly(timeline.length - 1)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#c7c2b8] hover:bg-[#262420] hover:text-[#f3f1ec]"
                  aria-label="Last move"
                  title="End (End)"
                >
                  <ChevronLast aria-hidden="true" className="h-4 w-4" />
                </button>
                {timeline.length > 1 && (
                  <span className="ml-1 font-mono text-xs tabular-nums text-[#9c9689]">
                    {Math.ceil(ply / 2)}/{Math.ceil((timeline.length - 1) / 2)}
                  </span>
                )}
                {mistakePlies.length > 0 && (
                  <div className="ml-2 flex items-center gap-1 border-l border-[#2b2925] pl-2">
                    <button
                      type="button"
                      disabled={prevMistakePly === null}
                      onClick={() => prevMistakePly !== null && goToPly(prevMistakePly)}
                      className="rounded-md border border-[#34312b] px-2 py-1 text-[11px] font-medium text-[#f0a3a3] transition-colors hover:border-[#c33c3c]/60 disabled:opacity-35"
                    >
                      Prev mistake
                    </button>
                    <button
                      type="button"
                      disabled={nextMistakePly === null}
                      onClick={() => nextMistakePly !== null && goToPly(nextMistakePly)}
                      className="rounded-md border border-[#34312b] px-2 py-1 text-[11px] font-medium text-[#f0a3a3] transition-colors hover:border-[#c33c3c]/60 disabled:opacity-35"
                    >
                      Next mistake
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {variation.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setVariation([])}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#b58863]/20 px-2.5 py-1.5 text-xs font-medium text-[#e6c29f] ring-1 ring-[#b58863]/40 hover:bg-[#b58863]/30"
                  >
                    <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                    Back to main line
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void copyText("fen")}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#d8d4cb] hover:bg-[#262420] hover:text-[#f3f1ec]"
                  title="Copy current FEN"
                >
                  {copiedWhat === "fen" ? (
                    <Check aria-hidden="true" className="h-3.5 w-3.5 text-[#9cc668]" />
                  ) : (
                    <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  {copiedWhat === "fen" ? "Copied" : "FEN"}
                </button>
                <button
                  type="button"
                  onClick={() => void copyText("pgn")}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#d8d4cb] hover:bg-[#262420] hover:text-[#f3f1ec]"
                  title="Copy game PGN"
                >
                  {copiedWhat === "pgn" ? (
                    <Check aria-hidden="true" className="h-3.5 w-3.5 text-[#9cc668]" />
                  ) : (
                    <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  {copiedWhat === "pgn" ? "Copied" : "PGN"}
                </button>
                {game && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerPgnDownload(
                        `game-${game.id}-annotated.pgn`,
                        buildAnnotatedPgn(game)
                      )
                    }
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#d8d4cb] hover:bg-[#262420] hover:text-[#f3f1ec]"
                    title="Download annotated PGN with engine evaluations"
                  >
                    <Download aria-hidden="true" className="h-3.5 w-3.5" />
                    Export
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#34312b] px-2.5 py-1.5 text-xs text-[#d8d4cb] hover:bg-[#262420] hover:text-[#f3f1ec]"
                  title="Flip board (F)"
                >
                  <FlipVertical2 aria-hidden="true" className="h-3.5 w-3.5" />
                  Flip
                </button>
              </div>
            </div>
          </div>

          {/* Right: Stockfish Engine Panel + Eval Graph + Move List */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            {/* Engine Panel */}
            <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cpu aria-hidden="true" className="h-4 w-4 text-[#9cc668]" />
                  <h2 className="text-sm font-semibold text-[#f3f1ec]">Stockfish WASM</h2>
                  {engineEnabled && (
                    <span className="inline-flex items-center gap-1 rounded bg-[#2b2925] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#9c9689]">
                      {(!stockfish.ready || stockfish.searching) && (
                        <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin text-[#9cc668]" />
                      )}
                      {stockfish.ready ? `d${stockfish.depth}/${engineDepth}` : "booting..."}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Engine depth"
                    value={engineDepth}
                    onChange={(e) => setEngineDepth(Number(e.target.value))}
                    className="rounded-lg border border-[#34312b] bg-[#161512] px-2 py-1 text-xs text-[#d8d4cb]"
                  >
                    <option value={12}>Depth 12 (Fast)</option>
                    <option value={16}>Depth 16 (Balanced)</option>
                    <option value={20}>Depth 20 (Deep)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setEngineEnabled((e) => !e)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                      engineEnabled
                        ? "bg-[#7fa650]/20 text-[#b4db84] ring-1 ring-[#7fa650]/40"
                        : "bg-[#2b2925] text-[#9c9689]"
                    }`}
                  >
                    {engineEnabled ? "ON" : "OFF"}
                  </button>
                </div>
              </div>

              {stockfish.error && (
                <p role="alert" className="text-xs text-[#e06c6c]">
                  {stockfish.error}
                </p>
              )}

              {!engineEnabled ? (
                <p className="text-xs text-[#8f8a80]">Engine paused. Toggle ON to analyze.</p>
              ) : stockfish.lines.length === 0 ? (
                <div
                  role="status"
                  className="flex items-center gap-2 py-2 text-xs text-[#9c9689]"
                >
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-[#9cc668]" />
                  <span>
                    {stockfish.ready
                      ? "Calculating best lines..."
                      : "Initializing Stockfish WASM engine..."}
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {stockfish.lines.map((line) => (
                    <button
                      key={line.multipv}
                      type="button"
                      onClick={() => line.pvUci[0] && playUciMove(line.pvUci[0])}
                      className="flex w-full items-center gap-2 rounded-lg bg-[#161512] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#262420]"
                      title="Click to play first move on board"
                    >
                      <span
                        className={`w-12 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[11px] font-bold tabular-nums ${
                          (line.mate !== null && line.mate > 0) ||
                          (line.mate === null && (line.cp ?? 0) >= 0)
                            ? "bg-[#f0ede6] text-[#161512]"
                            : "bg-[#2b2925] text-[#f0ede6] ring-1 ring-[#4b473e]"
                        }`}
                      >
                        {formatEval(line.cp, line.mate)}
                      </span>
                      <span className="truncate font-mono text-[#d8d4cb]">
                        {line.pvSan.join(" ")}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Variation Banner */}
            {variation.length > 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-[#b58863]/40 bg-[#b58863]/10 px-3 py-2 text-xs text-[#e6c29f]">
                <GitBranch aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#b58863]" />
                <span className="truncate">
                  Exploring variation:{" "}
                  <strong className="font-mono">
                    {variation.map((v) => v.san).join(" ")}
                  </strong>
                </span>
              </div>
            )}

            {/* Cached Game Evaluation Graph + Accuracy & Key Moments */}
            {game?.analysis && game.analysis.evals.length > 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] px-3.5 py-2.5 text-xs tabular-nums">
                  <div className="flex items-center gap-3">
                    {game.analysis.accuracy !== null && (
                      <span>
                        Accuracy:{" "}
                        <strong className="font-mono text-[#b4db84]">
                          {game.analysis.accuracy.toFixed(1)}%
                        </strong>
                      </span>
                    )}
                    <span className="text-[#9c9689]">
                      ACPL <strong className="text-[#edebe6]">{game.analysis.acpl}</strong>
                    </span>
                  </div>
                  {keyMoments.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#9c9689]">Key moments:</span>
                      {keyMoments.map((km) => (
                        <button
                          key={km.ply}
                          type="button"
                          onClick={() => goToPly(km.ply)}
                          className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                            km.classification === "blunder"
                              ? "bg-[#c33c3c]/20 text-[#f0a3a3] hover:bg-[#c33c3c]/30"
                              : "bg-[#b58863]/20 text-[#e6c29f] hover:bg-[#b58863]/30"
                          }`}
                        >
                          {Math.ceil(km.ply / 2)}
                          {km.ply % 2 === 1 ? "." : "..."}
                          {km.classification === "blunder" ? "??" : "?"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <EvalGraph
                  evals={game.analysis.evals}
                  currentPly={variation.length === 0 ? ply : 0}
                  onSelectPly={goToPly}
                />
                {coachCallout && (
                  <div
                    className={`rounded-xl border p-3.5 text-xs ${
                      coachCallout.classification === "blunder"
                        ? "border-[#c33c3c]/40 bg-[#c33c3c]/10"
                        : coachCallout.classification === "mistake"
                          ? "border-[#b58863]/40 bg-[#b58863]/10"
                          : "border-[#34312b] bg-[#1e1d1a]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#f3f1ec]">
                          {coachCallout.moveLabel}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${
                            coachCallout.classification === "blunder"
                              ? "bg-[#c33c3c]/25 text-[#f0a3a3]"
                              : coachCallout.classification === "mistake"
                                ? "bg-[#b58863]/25 text-[#e6c29f]"
                                : "bg-[#2b2925] text-[#c7c2b8]"
                          }`}
                        >
                          {coachCallout.classification}
                        </span>
                      </div>
                      {coachCallout.beforeEval && coachCallout.afterEval && (
                        <span className="font-mono text-[11px] tabular-nums text-[#c7c2b8]">
                          {coachCallout.beforeEval} → {coachCallout.afterEval}
                          {coachCallout.wpDrop !== null && coachCallout.wpDrop >= 5
                            ? ` (−${coachCallout.wpDrop}% win prob)`
                            : ""}
                        </span>
                      )}
                    </div>
                    {coachCallout.bestSan && coachCallout.bestUci && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[#d8d4cb]">
                          Better was{" "}
                          <strong className="font-mono text-[#b4db84]">
                            {coachCallout.bestSan}
                          </strong>
                          .
                        </p>
                        <button
                          type="button"
                          onClick={() => previewBestMove(coachCallout.bestUci!)}
                          className="rounded-md bg-[#7fa650]/20 px-2.5 py-1 text-[11px] font-semibold text-[#b4db84] transition-colors hover:bg-[#7fa650]/30"
                        >
                          Preview best move
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Move List */}
            <section className="flex-1 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#f3f1ec]">Moves &amp; clocks</h2>
                <span className="text-[11px] text-[#8f8a80]">Use ← / → keys</span>
              </div>
              {movePairs.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#8f8a80]">
                  Play moves directly on the board to build a line.
                </p>
              ) : (
                <div className="max-h-[360px] space-y-0.5 overflow-y-auto pr-1 text-xs tabular-nums">
                  {movePairs.map((pair) => (
                    <div
                      key={pair.moveNum}
                      className="grid grid-cols-[2.2rem_1fr_1fr] items-center gap-1 rounded px-1 py-0.5"
                    >
                      <span className="font-mono text-[#78756e]">{pair.moveNum}.</span>
                      {[pair.white, pair.black].map((step, idx) =>
                        step ? (
                          <button
                            key={step.ply}
                            ref={
                              variation.length === 0 && ply === step.ply
                                ? activeMoveRef
                                : undefined
                            }
                            type="button"
                            onClick={() => goToPly(step.ply)}
                            className={`flex items-center justify-between rounded px-2 py-1 text-left font-mono transition-colors ${
                              variation.length === 0 && ply === step.ply
                                ? "bg-[#7fa650]/25 font-bold text-[#e5f4d0] ring-1 ring-[#7fa650]/40"
                                : "text-[#e5e2db] hover:bg-[#262420]"
                            }`}
                          >
                            <span className="inline-flex items-center gap-1">
                              <span>{step.san}</span>
                              {evalByPly.get(step.ply) === "blunder" && (
                                <span className="font-bold text-[#e06c6c]">??</span>
                              )}
                              {evalByPly.get(step.ply) === "mistake" && (
                                <span className="font-bold text-[#dfb061]">?</span>
                              )}
                              {evalByPly.get(step.ply) === "inaccuracy" && (
                                <span className="text-[#9c9689]">?!</span>
                              )}
                            </span>
                            {step.clockSec !== null && (
                              <span className="text-[10px] text-[#9c9689]">
                                {formatClock(step.clockSec)}
                              </span>
                            )}
                          </button>
                        ) : (
                          <span key={`empty-${pair.moveNum}-${idx}`} />
                        )
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {activeUsername && <MobileNavBar username={activeUsername} />}
    </div>
  );
}
