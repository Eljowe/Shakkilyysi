import { Chess } from "chess.js";
import type { GameDetailOut, MoveEvalOut, StudyPlanOut } from "../api/types";

function formatEvalComment(ev: MoveEvalOut): string | null {
  if (ev.mate !== null && ev.mate !== undefined) {
    return `[%eval #${ev.mate}]`;
  }
  if (ev.cp !== null && ev.cp !== undefined) {
    return `[%eval ${(ev.cp / 100).toFixed(2)}]`;
  }
  return null;
}

function nagForClassification(cls: MoveEvalOut["classification"]): string {
  if (cls === "blunder") return " ??";
  if (cls === "mistake") return " ?";
  if (cls === "inaccuracy") return " ?!";
  return "";
}

export function buildAnnotatedPgn(game: GameDetailOut): string {
  const evalByPly = new Map<number, MoveEvalOut>();
  for (const ev of game.analysis?.evals ?? []) {
    evalByPly.set(ev.ply, ev);
  }

  const whiteName =
    game.player_color === "white" ? "Player" : game.opponent_username;
  const blackName =
    game.player_color === "black" ? "Player" : game.opponent_username;
  const resultTag =
    game.result === "draw"
      ? "1/2-1/2"
      : (game.result === "win") === (game.player_color === "white")
        ? "1-0"
        : "0-1";

  const headers = [
    `[Event "Chess Analyzer Annotated Review"]`,
    `[Site "${game.chesscom_url}"]`,
    `[Date "${game.end_time.slice(0, 10).replace(/-/g, ".")}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${resultTag}"]`,
    ...(game.eco ? [`[ECO "${game.eco}"]`] : []),
    ...(game.opening_name ? [`[Opening "${game.opening_name.replace(/"/g, "'")}"]`] : []),
    ...(game.analysis?.accuracy != null
      ? [`[Annotator "Stockfish WASM (Acc ${game.analysis.accuracy.toFixed(1)}%, ACPL ${game.analysis.acpl})"]`]
      : []),
  ];

  let movesText = "";
  try {
    const loader = new Chess();
    loader.loadPgn(game.pgn);
    const history = loader.history({ verbose: true });
    const replay = new Chess();
    const tokens: string[] = [];

    for (let i = 0; i < history.length; i++) {
      const ply = i + 1;
      const mv = history[i];
      const prevEval = evalByPly.get(ply - 1);
      const currEval = evalByPly.get(ply);

      let bestSan: string | null = null;
      const bestUci = prevEval?.best_move_uci;
      if (
        bestUci &&
        bestUci.length >= 4 &&
        currEval &&
        (currEval.classification === "blunder" || currEval.classification === "mistake")
      ) {
        try {
          const probe = new Chess(replay.fen());
          const alt = probe.move({
            from: bestUci.slice(0, 2),
            to: bestUci.slice(2, 4),
            promotion: bestUci[4] ?? "q",
          });
          if (alt && alt.san !== mv.san) bestSan = alt.san;
        } catch {
          // ignore
        }
      }

      replay.move(mv);

      if (ply % 2 === 1) {
        tokens.push(`${Math.ceil(ply / 2)}.`);
      }
      const nag = currEval ? nagForClassification(currEval.classification) : "";
      const commentParts: string[] = [];
      if (currEval) {
        const evStr = formatEvalComment(currEval);
        if (evStr) commentParts.push(evStr);
        if (bestSan) commentParts.push(`Better was ${bestSan}`);
      }
      const comment = commentParts.length > 0 ? ` { ${commentParts.join(" ")} }` : "";
      tokens.push(`${mv.san}${nag}${comment}`);
    }
    tokens.push(resultTag);
    movesText = tokens.join(" ");
  } catch {
    movesText = game.pgn;
  }

  return `${headers.join("\n")}\n\n${movesText}\n`;
}

export function buildStudyExportPgn(
  username: string,
  plan: StudyPlanOut,
  games: GameDetailOut[]
): string {
  const summaryLines = [
    `[Event "Chess Analyzer Study Plan — ${username}"]`,
    `[Date "${new Date().toISOString().slice(0, 10).replace(/-/g, ".")}"]`,
    `[White "${username}"]`,
    `[Black "Study Summary"]`,
    `[Result "*"]`,
    "",
    `{ Study plan from ${plan.total_games} games (${plan.games_analyzed_count} Stockfish-reviewed). Top leaks: ${
      plan.weaknesses.map((w) => `${w.title} (${w.metric})`).join("; ") || "None flagged"
    } } *`,
    "",
  ];
  const gamePgns = games.map((g) => buildAnnotatedPgn(g));
  return [summaryLines.join("\n"), ...gamePgns].join("\n");
}

export function triggerPgnDownload(filename: string, pgnContent: string) {
  const blob = new Blob([pgnContent], { type: "application/x-chess-pgn;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
