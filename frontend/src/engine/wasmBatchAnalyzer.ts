import { Chess } from "chess.js";
import { api } from "../api/client";

export interface WasmBatchProgress {
  status: "running" | "completed" | "error";
  analyzedGames: number;
  totalGames: number;
  currentOpponent: string;
  currentPly: number;
  totalPlies: number;
  error?: string;
}

interface RawEval {
  ply: number;
  cp: number | null;
  mate: number | null;
  best_move_uci: string | null;
}

function evaluatePosition(
  worker: Worker,
  fen: string,
  depth: number
): Promise<{ cp: number | null; mate: number | null; bestMove: string | null }> {
  return new Promise((resolve, reject) => {
    let lastCp: number | null = null;
    let lastMate: number | null = null;
    let lastBest: string | null = null;
    const sideToMove = fen.split(" ")[1] === "b" ? "b" : "w";

    const onMessage = (ev: MessageEvent<string>) => {
      const text = typeof ev.data === "string" ? ev.data : "";
      if (text.startsWith("info ") && text.includes(" score ")) {
        const scoreMatch = text.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
        if (scoreMatch) {
          let val = Number(scoreMatch[2]);
          if (sideToMove === "b") val = -val;
          if (scoreMatch[1] === "cp") {
            lastCp = val;
            lastMate = null;
          } else {
            lastMate = val;
            lastCp = null;
          }
        }
        const pvIdx = text.indexOf(" pv ");
        if (pvIdx >= 0) {
          const first = text.slice(pvIdx + 4).trim().split(/\s+/)[0];
          if (first) lastBest = first;
        }
      } else if (text.startsWith("bestmove")) {
        const bm = text.split(/\s+/)[1];
        if (bm && bm !== "(none)") lastBest = bm;
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve({ cp: lastCp, mate: lastMate, bestMove: lastBest });
      }
    };

    const onError = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(new Error("Stockfish WASM worker error"));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage(`position fen ${fen}`);
    worker.postMessage(`go depth ${depth}`);
  });
}

function initWorker(): Promise<Worker> {
  return new Promise((resolve, reject) => {
    const supportsWasm = typeof WebAssembly === "object";
    const worker = new Worker(
      supportsWasm ? "/stockfish/stockfish.wasm.js" : "/stockfish/stockfish.js"
    );
    const onMessage = (ev: MessageEvent<string>) => {
      const text = typeof ev.data === "string" ? ev.data : "";
      if (text === "uciok") {
        worker.postMessage("isready");
      } else if (text === "readyok") {
        worker.removeEventListener("message", onMessage);
        resolve(worker);
      }
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", () => reject(new Error("Could not load Stockfish WASM")));
    worker.postMessage("uci");
  });
}

export async function runWasmBatchAnalysis(
  username: string,
  options: {
    limit?: number;
    depth?: number;
    onProgress: (p: WasmBatchProgress) => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  const { limit = 5, depth = 10, onProgress, signal } = options;
  const games = await api.listUnanalyzedGames(username, limit);

  if (games.length === 0) {
    onProgress({
      status: "completed",
      analyzedGames: 0,
      totalGames: 0,
      currentOpponent: "",
      currentPly: 0,
      totalPlies: 0,
    });
    return;
  }

  const worker = await initWorker();
  try {
    let analyzed = 0;
    for (const g of games) {
      if (signal?.aborted) break;
      const loader = new Chess();
      try {
        loader.loadPgn(g.pgn || "");
      } catch {
        continue;
      }
      const moves = loader.history({ verbose: true });
      const replay = new Chess();
      const evals: RawEval[] = [];

      onProgress({
        status: "running",
        analyzedGames: analyzed,
        totalGames: games.length,
        currentOpponent: g.opponent_username,
        currentPly: 0,
        totalPlies: moves.length,
      });

      const startEval = await evaluatePosition(worker, replay.fen(), depth);
      evals.push({
        ply: 0,
        cp: startEval.cp,
        mate: startEval.mate,
        best_move_uci: startEval.bestMove,
      });

      for (let i = 0; i < moves.length; i++) {
        if (signal?.aborted) break;
        replay.move(moves[i]);
        const ev = await evaluatePosition(worker, replay.fen(), depth);
        evals.push({
          ply: i + 1,
          cp: ev.cp,
          mate: ev.mate,
          best_move_uci: ev.bestMove,
        });
        if ((i + 1) % 4 === 0 || i === moves.length - 1) {
          onProgress({
            status: "running",
            analyzedGames: analyzed,
            totalGames: games.length,
            currentOpponent: g.opponent_username,
            currentPly: i + 1,
            totalPlies: moves.length,
          });
        }
      }

      if (!signal?.aborted) {
        await api.saveClientAnalysis(g.id, {
          depth,
          engine_version: "Stockfish WASM",
          evals,
        });
        analyzed += 1;
      }
    }

    onProgress({
      status: "completed",
      analyzedGames: analyzed,
      totalGames: games.length,
      currentOpponent: "",
      currentPly: 0,
      totalPlies: 0,
    });
  } catch (err) {
    onProgress({
      status: "error",
      analyzedGames: 0,
      totalGames: games.length,
      currentOpponent: "",
      currentPly: 0,
      totalPlies: 0,
      error: err instanceof Error ? err.message : "WASM batch analysis failed",
    });
  } finally {
    worker.terminate();
  }
}
