import { useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";

export interface EngineLine {
  multipv: number;
  depth: number;
  cp: number | null;
  mate: number | null;
  pvUci: string[];
  pvSan: string[];
}

export interface StockfishState {
  ready: boolean;
  searching: boolean;
  depth: number;
  lines: EngineLine[];
  error: string | null;
}

function uciLineToSan(fen: string, uciMoves: string[], maxMoves = 8): string[] {
  const result: string[] = [];
  try {
    const chess = new Chess(fen);
    for (const uci of uciMoves.slice(0, maxMoves)) {
      if (uci.length < 4) break;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length >= 5 ? uci[4] : undefined;
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      result.push(move.san);
    }
  } catch {
    // ignore conversion errors
  }
  return result;
}

export function useStockfish(
  fen: string,
  options: { enabled?: boolean; depth?: number; multiPv?: number } = {}
): StockfishState {
  const { enabled = true, depth = 16, multiPv = 3 } = options;
  const workerRef = useRef<Worker | null>(null);
  const fenRef = useRef(fen);
  const depthRef = useRef(depth);
  const linesMapRef = useRef<Map<number, EngineLine>>(new Map());
  // Fence flag: ignore stale info messages from a previous search until readyok arrives
  const pendingSearchRef = useRef<boolean>(false);

  fenRef.current = fen;
  depthRef.current = depth;

  const [state, setState] = useState<StockfishState>({
    ready: false,
    searching: false,
    depth: 0,
    lines: [],
    error: null,
  });

  useEffect(() => {
    if (!enabled) {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      linesMapRef.current.clear();
      pendingSearchRef.current = false;
      setState((prev) => ({ ...prev, ready: false, searching: false, lines: [] }));
      return;
    }

    let worker: Worker;
    try {
      const supportsWasm = typeof WebAssembly === "object";
      worker = new Worker(
        supportsWasm ? "/stockfish/stockfish.wasm.js" : "/stockfish/stockfish.js"
      );
    } catch (err) {
      setState((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : "Could not start Stockfish worker",
      }));
      return;
    }

    workerRef.current = worker;
    linesMapRef.current.clear();
    pendingSearchRef.current = false;

    worker.onmessage = (ev: MessageEvent<string>) => {
      const text = typeof ev.data === "string" ? ev.data : "";
      if (!text) return;

      if (text === "uciok") {
        worker.postMessage(`setoption name MultiPV value ${multiPv}`);
        pendingSearchRef.current = true;
        worker.postMessage("isready");
        return;
      }

      if (text === "readyok") {
        setState((prev) => ({ ...prev, ready: true, error: null }));
        if (pendingSearchRef.current) {
          pendingSearchRef.current = false;
          linesMapRef.current.clear();
          worker.postMessage(`position fen ${fenRef.current}`);
          worker.postMessage(`go depth ${depthRef.current}`);
        }
        return;
      }

      if (pendingSearchRef.current) {
        // Drop stale output from the previous aborted search
        return;
      }

      if (text.startsWith("bestmove")) {
        setState((prev) => ({ ...prev, searching: false }));
        return;
      }

      if (text.startsWith("info ") && text.includes(" pv ")) {
        const depthMatch = text.match(/\bdepth\s+(\d+)/);
        const multipvMatch = text.match(/\bmultipv\s+(\d+)/);
        const scoreMatch = text.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
        const pvIdx = text.indexOf(" pv ");
        if (!depthMatch || !scoreMatch || pvIdx < 0) return;

        const d = Number(depthMatch[1]);
        const mpv = multipvMatch ? Number(multipvMatch[1]) : 1;
        const scoreType = scoreMatch[1];
        let rawVal = Number(scoreMatch[2]);

        const currentFen = fenRef.current;
        const sideToMove = currentFen.split(" ")[1] === "b" ? "b" : "w";
        if (sideToMove === "b") {
          rawVal = -rawVal;
        }

        const pvUci = text
          .slice(pvIdx + 4)
          .trim()
          .split(/\s+/)
          .filter(Boolean);

        const line: EngineLine = {
          multipv: mpv,
          depth: d,
          cp: scoreType === "cp" ? rawVal : null,
          mate: scoreType === "mate" ? rawVal : null,
          pvUci,
          pvSan: uciLineToSan(currentFen, pvUci),
        };

        linesMapRef.current.set(mpv, line);
        const sorted = [...linesMapRef.current.values()]
          .filter((l) => l.multipv <= multiPv)
          .sort((a, b) => a.multipv - b.multipv);

        setState((prev) => ({
          ...prev,
          searching: true,
          depth: Math.max(prev.depth, d),
          lines: sorted,
        }));
      }
    };

    worker.onerror = () => {
      setState((prev) => ({
        ...prev,
        searching: false,
        error: "Stockfish worker encountered an error",
      }));
    };

    worker.postMessage("uci");

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [enabled, multiPv]);

  useEffect(() => {
    const worker = workerRef.current;
    if (!enabled || !worker || !state.ready) return;

    linesMapRef.current.clear();
    pendingSearchRef.current = true;
    setState((prev) => ({ ...prev, searching: true, depth: 0, lines: [] }));
    worker.postMessage("stop");
    worker.postMessage("isready");
  }, [fen, depth, enabled, state.ready]);

  return state;
}
