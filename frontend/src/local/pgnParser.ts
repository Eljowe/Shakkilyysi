import { Chess } from "chess.js";
import type { MoveOut } from "../api/types";
import type { LocalGameRecord } from "./db";

const DRAW_RESULTS = new Set([
  "agreed",
  "repetition",
  "stalemate",
  "insufficient",
  "50move",
  "timevsinsufficient",
]);

const TERMINATION_MAP: Record<string, string> = {
  checkmated: "checkmate",
  resigned: "resignation",
  timeout: "timeout",
  abandoned: "abandoned",
  agreed: "draw_agreement",
  repetition: "repetition",
  stalemate: "stalemate",
  insufficient: "insufficient",
  timevsinsufficient: "insufficient",
};

const MAX_POSITIONS = 30;

export function normalizeResult(raw: string): "win" | "draw" | "loss" {
  const v = (raw || "").trim().toLowerCase();
  if (v === "win") return "win";
  if (DRAW_RESULTS.has(v)) return "draw";
  return "loss";
}

export function normalizeTermination(raw: string): string {
  return TERMINATION_MAP[(raw || "").trim().toLowerCase()] ?? "other";
}

export function openingNameFromEcoUrl(url: string): string | null {
  if (!url) return null;
  const marker = "/openings/";
  const idx = url.toLowerCase().indexOf(marker);
  if (idx < 0) return null;
  let slug = url.slice(idx + marker.length).split("?")[0].split("#")[0].replace(/\/+$/, "");
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // ignore decode error
  }
  const tokens = slug.split("-").filter(Boolean);
  if (tokens.length === 0) return null;
  const familyTokens = [tokens[0]];
  if (tokens.length > 1 && !/^\d/.test(tokens[1])) {
    familyTokens.push(tokens[1]);
  }
  const family = familyTokens.join(" ");
  const variation = tokens.slice(familyTokens.length).join(" ");
  return variation ? `${family}: ${variation}` : family;
}

export function parseTimeControl(tc: string): { base: number | null; inc: number } {
  const s = (tc || "").trim();
  if (!s || s.includes("/")) return { base: null, inc: 0 };
  const [p0, p1] = s.split("+");
  const m0 = p0?.match(/(\d+)/);
  const m1 = p1?.match(/(\d+)/);
  return {
    base: m0 ? Number(m0[1]) : null,
    inc: m1 ? Number(m1[1]) : 0,
  };
}

export function extractPgnClocks(
  pgnText: string,
  timeControl: string
): Array<{ ply: number; color: "white" | "black"; clockSec: number; timeSpentSec: number | null }> {
  if (!pgnText || !pgnText.includes("[%clk")) return [];
  const { base, inc } = parseTimeControl(timeControl);
  const regex = /\[%clk\s+([0-9]+(?::[0-9]+){0,2}(?:\.[0-9]+)?)\]/g;
  const results: Array<{
    ply: number;
    color: "white" | "black";
    clockSec: number;
    timeSpentSec: number | null;
  }> = [];
  const lastClock: Record<"white" | "black", number | undefined> = {
    white: undefined,
    black: undefined,
  };

  let match: RegExpExecArray | null;
  let ply = 0;
  while ((match = regex.exec(pgnText)) !== null) {
    ply += 1;
    const parts = match[1].split(":").map(Number);
    if (parts.some((n) => Number.isNaN(n))) continue;
    const clk =
      parts.length === 3
        ? parts[0] * 3600 + parts[1] * 60 + parts[2]
        : parts.length === 2
          ? parts[0] * 60 + parts[1]
          : parts[0];
    const color: "white" | "black" = ply % 2 === 1 ? "white" : "black";
    const prev = lastClock[color];
    let spent: number | null = null;
    if (prev === undefined) {
      if (base !== null) spent = Math.round(Math.max(0, base - clk) * 100) / 100;
    } else {
      spent = Math.round(Math.max(0, prev + inc - clk) * 100) / 100;
    }
    lastClock[color] = clk;
    results.push({ ply, color, clockSec: clk, timeSpentSec: spent });
  }
  return results;
}

export function extractPositionsFromPgn(
  pgnText: string,
  timeControl: string
): { positions: MoveOut[]; plyCount: number; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  if (!pgnText || !pgnText.trim()) {
    return { positions: [], plyCount: 0, headers };
  }
  try {
    const loader = new Chess();
    loader.loadPgn(pgnText);
    const rawHeaders = loader.header();
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (v) headers[k] = v;
    }
    const moves = loader.history({ verbose: true });
    const clocks = extractPgnClocks(pgnText, timeControl);
    const clockByPly = new Map(clocks.map((c) => [c.ply, c]));
    const replay = new Chess();
    const positions: MoveOut[] = [];

    for (let i = 0; i < moves.length && i < MAX_POSITIONS; i++) {
      const fenKey = replay.fen().split(" ").slice(0, 4).join(" ");
      const mv = moves[i];
      replay.move(mv);
      const ply = i + 1;
      const clk = clockByPly.get(ply);
      positions.push({
        ply,
        fen_key: fenKey,
        move_uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
        move_san: mv.san,
        clock_remaining_sec: clk?.clockSec ?? null,
        time_spent_sec: clk?.timeSpentSec ?? null,
      });
    }
    return { positions, plyCount: moves.length, headers };
  } catch {
    return { positions: [], plyCount: 0, headers };
  }
}

export function parseChessComGame(
  raw: Record<string, unknown>,
  username: string
): LocalGameRecord | null {
  try {
    const rules = String(raw.rules ?? "chess").trim().toLowerCase();
    if (rules && rules !== "chess") return null;

    const white = raw.white as Record<string, unknown> | undefined;
    const black = raw.black as Record<string, unknown> | undefined;
    if (!white || !black) return null;

    const key = username.trim().toLowerCase();
    const wName = String(white.username ?? "").toLowerCase();
    const bName = String(black.username ?? "").toLowerCase();
    let playerColor: "white" | "black";
    if (wName === key) playerColor = "white";
    else if (bName === key) playerColor = "black";
    else return null;

    const pSide = playerColor === "white" ? white : black;
    const oSide = playerColor === "white" ? black : white;

    const pgnText = typeof raw.pgn === "string" ? raw.pgn : "";
    const timeControl = String(raw.time_control ?? "");
    const { positions, plyCount, headers } = extractPositionsFromPgn(pgnText, timeControl);

    const endTs = Number(raw.end_time);
    const endTime =
      Number.isFinite(endTs) && endTs > 0
        ? new Date(endTs * 1000).toISOString()
        : new Date().toISOString();

    const result = normalizeResult(String(pSide.result ?? ""));
    let decisive = "other";
    for (const side of [white, black]) {
      const r = String(side.result ?? "").trim().toLowerCase();
      if (r && r !== "win") {
        decisive = r;
        break;
      }
    }
    const termination = normalizeTermination(decisive);

    const accuracies = raw.accuracies as Record<string, unknown> | undefined;
    const rawAcc = accuracies ? accuracies[playerColor] : null;
    const accuracy =
      typeof rawAcc === "number" && Number.isFinite(rawAcc) ? rawAcc : null;

    const ecoUrl = String(raw.eco ?? headers.ECOUrl ?? "");
    const eco = headers.ECO || null;
    const openingName = headers.Opening || openingNameFromEcoUrl(ecoUrl);

    const url = String(raw.url ?? "");
    if (!url) return null;

    return {
      username: key,
      chesscom_url: url,
      end_time: endTime,
      time_class: String(raw.time_class ?? ""),
      time_control: timeControl,
      rated: Boolean(raw.rated),
      player_color: playerColor,
      result,
      termination,
      player_rating: Number(pSide.rating ?? 0) || 0,
      opponent_username: String(oSide.username ?? ""),
      opponent_rating: Number(oSide.rating ?? 0) || 0,
      eco,
      opening_name: openingName,
      ply_count: plyCount,
      pgn: pgnText,
      chesscom_accuracy: accuracy,
      positions,
    };
  } catch {
    return null;
  }
}
