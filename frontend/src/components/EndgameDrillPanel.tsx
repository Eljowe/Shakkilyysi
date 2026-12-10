import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import { Cpu, Microscope, RotateCcw, SkipForward, Undo2 } from "lucide-react";
import { api } from "../api/client";
import { useStockfish } from "../engine/useStockfish";
import ChessgroundBoard from "./board/ChessgroundBoard";
import { BoardPageSkeleton } from "./LoadingStates";

interface EndgameDrillPanelProps {
  username: string;
}

const DIFFICULTIES = [
  { label: "Club (depth 6)", depth: 6 },
  { label: "Strong (depth 10)", depth: 10 },
  { label: "Full (depth 14)", depth: 14 },
];

export default function EndgameDrillPanel({ username }: EndgameDrillPanelProps) {
  const drillsQuery = useQuery({
    queryKey: ["endgame-drills", username],
    queryFn: () => api.getEndgameDrills(username, 12),
    enabled: Boolean(username),
  });

  const drills = drillsQuery.data ?? [];
  const [index, setIndex] = useState(0);
  const [fenHistory, setFenHistory] = useState<string[]>([]);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [depth, setDepth] = useState(10);
  const [moveLog, setMoveLog] = useState<string[]>([]);
  const appliedEngineFenRef = useRef<string | null>(null);

  const drill = drills[index] ?? null;

  useEffect(() => {
    if (!drill) return;
    setFenHistory([drill.fen]);
    setLastMove(null);
    setMoveLog([]);
    appliedEngineFenRef.current = null;
  }, [drill]);

  const currentFen = fenHistory[fenHistory.length - 1] ?? drill?.fen ?? "";

  const gameState = useMemo(() => {
    if (!currentFen) return { turn: "white" as const, over: false, outcome: null as string | null };
    try {
      const c = new Chess(currentFen);
      const turn = c.turn() === "w" ? ("white" as const) : ("black" as const);
      if (c.isCheckmate()) {
        const winner = turn === "white" ? "Black" : "White";
        return { turn, over: true, outcome: `Checkmate — ${winner} wins` };
      }
      if (c.isStalemate()) return { turn, over: true, outcome: "Draw by stalemate" };
      if (c.isInsufficientMaterial())
        return { turn, over: true, outcome: "Draw (insufficient material)" };
      if (c.isDraw()) return { turn, over: true, outcome: "Draw" };
      return { turn, over: false, outcome: null };
    } catch {
      return { turn: "white" as const, over: false, outcome: null };
    }
  }, [currentFen]);

  const isEngineTurn = Boolean(
    drill && !gameState.over && gameState.turn !== drill.player_color
  );

  const stockfish = useStockfish(currentFen, {
    enabled: isEngineTurn,
    depth,
    multiPv: 1,
  });

  useEffect(() => {
    if (!isEngineTurn || !currentFen) return;
    const bestUci = stockfish.lines[0]?.pvUci[0];
    if (!bestUci || bestUci.length < 4) return;
    if (stockfish.depth < depth && stockfish.searching) return;
    if (appliedEngineFenRef.current === currentFen) return;

    try {
      const c = new Chess(currentFen);
      const mv = c.move({
        from: bestUci.slice(0, 2),
        to: bestUci.slice(2, 4),
        promotion: bestUci[4] ?? "q",
      });
      if (!mv) return;
      appliedEngineFenRef.current = currentFen;
      setFenHistory((prev) => [...prev, c.fen()]);
      setLastMove([mv.from, mv.to]);
      setMoveLog((prev) => [...prev, mv.san]);
    } catch {
      // ignore invalid engine move
    }
  }, [isEngineTurn, currentFen, stockfish.lines, stockfish.depth, stockfish.searching, depth]);

  function handlePlayerMove(from: string, to: string, promotion?: string) {
    if (!drill || isEngineTurn || gameState.over || !currentFen) return;
    try {
      const c = new Chess(currentFen);
      const mv = c.move({ from, to, promotion: promotion ?? "q" });
      if (!mv) return;
      appliedEngineFenRef.current = null;
      setFenHistory((prev) => [...prev, c.fen()]);
      setLastMove([mv.from, mv.to]);
      setMoveLog((prev) => [...prev, mv.san]);
    } catch {
      // ignore illegal move
    }
  }

  function handleUndo() {
    if (fenHistory.length <= 1) return;
    const drop = isEngineTurn ? 1 : Math.min(2, fenHistory.length - 1);
    appliedEngineFenRef.current = null;
    setFenHistory((prev) => prev.slice(0, prev.length - drop));
    setMoveLog((prev) => prev.slice(0, Math.max(0, prev.length - drop)));
    setLastMove(null);
  }

  function handleReset() {
    if (!drill) return;
    appliedEngineFenRef.current = null;
    setFenHistory([drill.fen]);
    setMoveLog([]);
    setLastMove(null);
  }

  if (drillsQuery.isLoading) {
    return <BoardPageSkeleton label="Extracting endgame positions from your games..." />;
  }

  if (!drill) {
    return (
      <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-8 text-center">
        <p className="text-sm text-[#d8d4cb]">
          No lost or drawn endgame positions found yet.
        </p>
        <p className="mt-1.5 text-xs text-[#9c9689]">
          Sync more games (40+ plies reaching queenless endgames) to practice converting or
          holding your real endgames against Stockfish.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <ChessgroundBoard
          fen={currentFen}
          orientation={drill.player_color}
          lastMove={lastMove}
          interactive={!isEngineTurn && !gameState.over}
          onMove={handlePlayerMove}
        />
      </div>

      <div className="flex flex-col gap-4 lg:col-span-5">
        <section className="space-y-3 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-[#9c9689]">
            <span>
              Endgame {index + 1} of {drills.length}
            </span>
            <span className="rounded bg-[#b58863]/20 px-2 py-0.5 text-[11px] font-medium text-[#e6c29f]">
              {drill.endgame_type}
            </span>
          </div>

          <div className="rounded-lg border border-[#2b2925] bg-[#161512] p-3 text-xs leading-relaxed">
            <p className="text-[#c7c2b8]">
              Playing <strong className="capitalize text-[#f3f1ec]">{drill.player_color}</strong> vs.{" "}
              <strong className="text-[#f3f1ec]">{drill.opponent_username}</strong> (move{" "}
              {Math.ceil(drill.ply / 2)}). In the game this ended as a{" "}
              <span className="font-semibold capitalize text-[#e06c6c]">{drill.result}</span>.
            </p>
            <p className="mt-1 text-[#9c9689]">
              Play it out against Stockfish WASM to practice your endgame technique.
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <label htmlFor="endgame-difficulty" className="inline-flex items-center gap-1.5 text-[#9c9689]">
              <Cpu aria-hidden="true" className="h-3.5 w-3.5 text-[#9cc668]" />
              Stockfish strength
            </label>
            <select
              id="endgame-difficulty"
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
              className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db]"
            >
              {DIFFICULTIES.map((d) => (
                <option key={d.depth} value={d.depth}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {gameState.outcome ? (
            <div className="rounded-lg border border-[#7fa650]/40 bg-[#7fa650]/15 px-3 py-2 text-xs font-semibold text-[#cfe5b0]">
              {gameState.outcome}
            </div>
          ) : isEngineTurn ? (
            <p className="text-xs text-[#9c9689]">Stockfish is thinking...</p>
          ) : (
            <p className="text-xs text-[#b4db84]">Your turn ({drill.player_color}).</p>
          )}

          {moveLog.length > 0 && (
            <p className="max-h-20 overflow-y-auto rounded-lg border border-[#2b2925] bg-[#161512] px-2.5 py-2 font-mono text-[11px] text-[#c7c2b8]">
              {moveLog.join(" ")}
            </p>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={fenHistory.length <= 1}
              onClick={handleUndo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#161512] px-3 py-2 text-xs text-[#e5e2db] hover:border-[#4b473e] disabled:opacity-40"
            >
              <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
              Undo
            </button>
            <button
              type="button"
              disabled={fenHistory.length <= 1}
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#161512] px-3 py-2 text-xs text-[#e5e2db] hover:border-[#4b473e] disabled:opacity-40"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => setIndex((i) => (i + 1) % drills.length)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e]"
            >
              Next endgame
              <SkipForward aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        {drill.game_id > 0 && (
          <div className="flex items-center justify-between rounded-xl border border-[#2e2c27] bg-[#1e1d1a] px-4 py-3 text-xs text-[#9c9689]">
            <span>{drill.opening_name ?? "Original game"}</span>
            <Link
              to={`/player/${encodeURIComponent(username)}/game/${drill.game_id}?ply=${drill.ply}`}
              className="inline-flex items-center gap-1.5 font-medium text-[#9cc668] hover:text-[#b4db84]"
            >
              <Microscope aria-hidden="true" className="h-3.5 w-3.5" />
              Inspect original game
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
