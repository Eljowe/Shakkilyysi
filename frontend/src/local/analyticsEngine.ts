import { Chess } from "chess.js";
import type {
  AdvancedAnalyticsOut,
  BucketStatOut,
  ColorStatsOut,
  EngineAnalysisOut,
  GameDetailOut,
  GameFilters,
  GameSortBy,
  GameSummaryOut,
  InsightItemOut,
  MoveEvalOut,
  OpeningStatOut,
  OpeningTheoryOut,
  OpeningTreeNodeOut,
  OpeningTreeOut,
  OverviewAnalyticsOut,
  PaginatedGamesOut,
  PersonalPuzzleOut,
  PhaseTimeStatOut,
  PlayerOut,
  RatingPointOut,
  RepertoireDrillOut,
  EndgameDrillOut,
  StudyPlanOut,
  StudyRecommendationOut,
  TiltBucketOut,
  TimeManagementOut,
} from "../api/types";
import {
  localDb,
  type LocalAnalysisRecord,
  type LocalGameRecord,
  type LocalPuzzleRecord,
} from "./db";
import { extractPgnClocks } from "./pgnParser";

const STARTING_FEN_KEY = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
const WIN_PROB_K = 0.00368208;

function rate(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 10000) / 100;
}

function cpToWinProb(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 1 : 0;
  if (cp === null) return 0.5;
  const clamped = Math.max(-2000, Math.min(2000, cp));
  return 1 / (1 + Math.exp(-WIN_PROB_K * clamped));
}

function moveAccuracy(drop: number): number {
  if (drop <= 0) return 100;
  const raw = 103.1668 * Math.exp(-0.04354 * (drop * 100)) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

function classifyDrop(
  drop: number
): "best" | "good" | "inaccuracy" | "mistake" | "blunder" {
  if (drop >= 0.2) return "blunder";
  if (drop >= 0.1) return "mistake";
  if (drop >= 0.05) return "inaccuracy";
  if (drop <= 0.01) return "best";
  return "good";
}

function scoreCp(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 10000 : -10000;
  return Math.max(-1000, Math.min(1000, cp ?? 0));
}

function applyFilters(games: LocalGameRecord[], filters: GameFilters = {}): LocalGameRecord[] {
  const fromTs = filters.date_from ? Date.parse(filters.date_from) : null;
  const toTs = filters.date_to ? Date.parse(filters.date_to) : null;
  const ecoUpper = filters.eco ? filters.eco.toUpperCase() : null;
  const searchLower = filters.search ? filters.search.trim().toLowerCase() : null;

  return games.filter((g) => {
    if (filters.color && g.player_color !== filters.color) return false;
    if (filters.time_class && g.time_class !== filters.time_class) return false;
    if (filters.rated !== undefined && g.rated !== filters.rated) return false;
    if (filters.result && g.result !== filters.result) return false;
    if (ecoUpper && (g.eco ?? "").toUpperCase() !== ecoUpper) return false;
    if (fromTs !== null && Date.parse(g.end_time) < fromTs) return false;
    if (toTs !== null && Date.parse(g.end_time) > toTs) return false;
    if (searchLower) {
      const hay = `${g.opponent_username} ${g.opening_name ?? ""} ${g.eco ?? ""}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });
}

function colorStats(w: number, d: number, l: number): ColorStatsOut {
  const g = w + d + l;
  return {
    games: g,
    wins: w,
    draws: d,
    losses: l,
    win_rate: rate(w, g),
    draw_rate: rate(d, g),
    loss_rate: rate(l, g),
  };
}

function classifyEndgame(pgn: string, plyCount: number): string | null {
  if (plyCount < 40 || !pgn) return null;
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const board = chess.board();
    let q = 0;
    let r = 0;
    let m = 0;
    for (const row of board) {
      for (const cell of row) {
        if (!cell) continue;
        if (cell.type === "q") q += 1;
        else if (cell.type === "r") r += 1;
        else if (cell.type === "b" || cell.type === "n") m += 1;
      }
    }
    if (q === 0 && r === 0 && m === 0) return "Pawn endgame";
    if (q === 0 && r > 0 && m === 0) return "Rook endgame";
    if (q === 0 && r === 0 && m > 0) return "Minor piece";
    if (q > 0 && r === 0 && m <= 1) return "Queen endgame";
    if (q === 0 && r > 0 && m > 0) return "Rook + Minor";
    return null;
  } catch {
    return null;
  }
}

export const localAnalytics = {
  async getPlayer(username: string): Promise<PlayerOut> {
    const key = username.trim().toLowerCase();
    const player = await localDb.getPlayer(key);
    if (!player) {
      throw new Error(`Player '${key}' not found`);
    }
    const games = await localDb.getGamesByUser(key);
    return {
      id: 1,
      username: player.username,
      avatar_url: player.avatar_url,
      title: player.title,
      ratings: player.ratings,
      last_synced_at: player.last_synced_at,
      total_games: games.length,
    };
  },

  async getGames(
    username: string,
    filters: GameFilters = {},
    page = 1,
    pageSize = 25,
    sortBy: GameSortBy = "newest"
  ): Promise<PaginatedGamesOut> {
    const all = await localDb.getGamesByUser(username);
    const wrBase = applyFilters(all, {
      time_class: filters.time_class,
      rated: filters.rated,
      date_from: filters.date_from,
      date_to: filters.date_to,
    });

    const wrCounts = new Map<string, { w: number; n: number }>();
    for (const g of wrBase) {
      if (!g.eco) continue;
      const k = `${g.player_color}:${g.eco.toUpperCase()}`;
      const c = wrCounts.get(k) ?? { w: 0, n: 0 };
      c.n += 1;
      if (g.result === "win") c.w += 1;
      wrCounts.set(k, c);
    }

    const filtered = applyFilters(all, filters);
    const enriched: GameSummaryOut[] = filtered.map((g) => {
      const owrObj = g.eco
        ? wrCounts.get(`${g.player_color}:${g.eco.toUpperCase()}`)
        : undefined;
      return {
        id: g.id ?? 0,
        chesscom_url: g.chesscom_url,
        end_time: g.end_time,
        time_class: g.time_class,
        time_control: g.time_control,
        rated: g.rated,
        player_color: g.player_color,
        result: g.result,
        termination: g.termination,
        player_rating: g.player_rating,
        opponent_username: g.opponent_username,
        opponent_rating: g.opponent_rating,
        eco: g.eco,
        opening_name: g.opening_name,
        ply_count: g.ply_count,
        chesscom_accuracy: g.chesscom_accuracy,
        opening_win_rate: owrObj ? rate(owrObj.w, owrObj.n) : null,
      };
    });

    enriched.sort((a, b) => {
      if (sortBy === "oldest") return Date.parse(a.end_time) - Date.parse(b.end_time);
      if (sortBy === "lowest_opening_win_rate") {
        if (a.opening_win_rate === null && b.opening_win_rate === null) return 0;
        if (a.opening_win_rate === null) return 1;
        if (b.opening_win_rate === null) return -1;
        return a.opening_win_rate - b.opening_win_rate || Date.parse(b.end_time) - Date.parse(a.end_time);
      }
      if (sortBy === "highest_opening_win_rate") {
        if (a.opening_win_rate === null && b.opening_win_rate === null) return 0;
        if (a.opening_win_rate === null) return 1;
        if (b.opening_win_rate === null) return -1;
        return b.opening_win_rate - a.opening_win_rate || Date.parse(b.end_time) - Date.parse(a.end_time);
      }
      if (sortBy === "opponent_rating_desc") {
        return b.opponent_rating - a.opponent_rating || Date.parse(b.end_time) - Date.parse(a.end_time);
      }
      if (sortBy === "accuracy_asc") {
        if (a.chesscom_accuracy === null && b.chesscom_accuracy === null) return 0;
        if (a.chesscom_accuracy === null) return 1;
        if (b.chesscom_accuracy === null) return -1;
        return a.chesscom_accuracy - b.chesscom_accuracy;
      }
      return Date.parse(b.end_time) - Date.parse(a.end_time);
    });

    const total = enriched.length;
    const pages = total ? Math.ceil(total / pageSize) : 0;
    const start = (page - 1) * pageSize;
    return {
      items: enriched.slice(start, start + pageSize),
      total,
      page,
      page_size: pageSize,
      pages,
    };
  },

  async getGameDetail(gameId: number): Promise<GameDetailOut> {
    const g = await localDb.getGameById(gameId);
    if (!g) throw new Error(`Game ${gameId} not found`);
    const analysis = (await localDb.getAnalysis(gameId)) ?? null;
    return {
      id: g.id ?? gameId,
      chesscom_url: g.chesscom_url,
      end_time: g.end_time,
      time_class: g.time_class,
      time_control: g.time_control,
      rated: g.rated,
      player_color: g.player_color,
      result: g.result,
      termination: g.termination,
      player_rating: g.player_rating,
      opponent_username: g.opponent_username,
      opponent_rating: g.opponent_rating,
      eco: g.eco,
      opening_name: g.opening_name,
      ply_count: g.ply_count,
      chesscom_accuracy: g.chesscom_accuracy,
      opening_win_rate: null,
      pgn: g.pgn,
      positions: g.positions,
      analysis,
    };
  },

  async getOverview(
    username: string,
    filters: GameFilters = {}
  ): Promise<OverviewAnalyticsOut> {
    const all = await localDb.getGamesByUser(username);
    const games = applyFilters(all, filters).sort(
      (a, b) => Date.parse(a.end_time) - Date.parse(b.end_time)
    );

    let wins = 0;
    let draws = 0;
    let losses = 0;
    const colors = {
      white: { w: 0, d: 0, l: 0 },
      black: { w: 0, d: 0, l: 0 },
    };
    const tcMap = new Map<string, { w: number; d: number; l: number }>();
    const wonBy: Record<string, number> = {};
    const lostBy: Record<string, number> = {};
    const ratingHistory: RatingPointOut[] = [];
    const tiltRaw: Record<string, { g: number; w: number; d: number; l: number }> = {
      "0": { g: 0, w: 0, d: 0, l: 0 },
      "1": { g: 0, w: 0, d: 0, l: 0 },
      "2": { g: 0, w: 0, d: 0, l: 0 },
      "3+": { g: 0, w: 0, d: 0, l: 0 },
    };

    let streak = 0;
    let prevEndMs: number | null = null;
    const SESSION_GAP_MS = 2 * 60 * 60 * 1000; // 2-hour session window for tilt
    for (const g of games) {
      const endMs = Date.parse(g.end_time);
      if (prevEndMs !== null && Number.isFinite(endMs) && endMs - prevEndMs > SESSION_GAP_MS) {
        streak = 0;
      }
      prevEndMs = Number.isFinite(endMs) ? endMs : prevEndMs;

      if (g.result === "win") {
        wins += 1;
        colors[g.player_color].w += 1;
        wonBy[g.termination] = (wonBy[g.termination] ?? 0) + 1;
      } else if (g.result === "draw") {
        draws += 1;
        colors[g.player_color].d += 1;
      } else {
        losses += 1;
        colors[g.player_color].l += 1;
        lostBy[g.termination] = (lostBy[g.termination] ?? 0) + 1;
      }

      const tc = tcMap.get(g.time_class) ?? { w: 0, d: 0, l: 0 };
      if (g.result === "win") tc.w += 1;
      else if (g.result === "draw") tc.d += 1;
      else tc.l += 1;
      tcMap.set(g.time_class, tc);

      ratingHistory.push({
        end_time: g.end_time,
        rating: g.player_rating,
        time_class: g.time_class,
        result: g.result,
      });

      const tk = streak >= 3 ? "3+" : String(streak);
      tiltRaw[tk].g += 1;
      if (g.result === "win") tiltRaw[tk].w += 1;
      else if (g.result === "draw") tiltRaw[tk].d += 1;
      else tiltRaw[tk].l += 1;
      streak = g.result === "loss" ? streak + 1 : 0;
    }

    const total = games.length;
    const timeClassBreakdown: Record<string, ColorStatsOut> = {};
    for (const [k, v] of tcMap.entries()) {
      timeClassBreakdown[k] = colorStats(v.w, v.d, v.l);
    }
    const tiltStats: Record<string, TiltBucketOut> = {};
    for (const [k, v] of Object.entries(tiltRaw)) {
      tiltStats[k] = {
        games: v.g,
        wins: v.w,
        draws: v.d,
        losses: v.l,
        win_rate: rate(v.w, v.g),
      };
    }

    return {
      total_games: total,
      wins,
      draws,
      losses,
      win_rate: rate(wins, total),
      draw_rate: rate(draws, total),
      loss_rate: rate(losses, total),
      color_split: {
        white: colorStats(colors.white.w, colors.white.d, colors.white.l),
        black: colorStats(colors.black.w, colors.black.d, colors.black.l),
      },
      termination_breakdown: { won_by: wonBy, lost_by: lostBy },
      time_class_breakdown: timeClassBreakdown,
      rating_history: ratingHistory,
      tilt_stats: tiltStats,
    };
  },

  async getOpenings(
    username: string,
    filters: GameFilters = {},
    limit = 100
  ): Promise<OpeningStatOut[]> {
    const games = applyFilters(await localDb.getGamesByUser(username), filters);
    const map = new Map<
      string,
      {
        color: "white" | "black";
        eco: string | null;
        name: string | null;
        g: number;
        w: number;
        d: number;
        l: number;
        oppSum: number;
        plySum: number;
      }
    >();

    for (const g of games) {
      const k = `${g.player_color}|${g.eco ?? ""}|${g.opening_name ?? ""}`;
      const row = map.get(k) ?? {
        color: g.player_color,
        eco: g.eco,
        name: g.opening_name,
        g: 0,
        w: 0,
        d: 0,
        l: 0,
        oppSum: 0,
        plySum: 0,
      };
      row.g += 1;
      if (g.result === "win") row.w += 1;
      else if (g.result === "draw") row.d += 1;
      else row.l += 1;
      row.oppSum += g.opponent_rating;
      row.plySum += g.ply_count;
      map.set(k, row);
    }

    const result: OpeningStatOut[] = [...map.values()].map((r) => {
      const avgOpp = r.g > 0 ? r.oppSum / r.g : 0;
      return {
        player_color: r.color,
        eco: r.eco,
        opening_name: r.name,
        games: r.g,
        wins: r.w,
        draws: r.d,
        losses: r.l,
        win_rate: rate(r.w, r.g),
        draw_rate: rate(r.d, r.g),
        loss_rate: rate(r.l, r.g),
        avg_opponent_rating: Math.round(avgOpp * 100) / 100,
        avg_ply: Math.round((r.plySum / Math.max(1, r.g)) * 100) / 100,
        performance_rating:
          r.g > 0 && avgOpp > 0
            ? Math.round(avgOpp + (400 * (r.w - r.l)) / r.g)
            : null,
      };
    });

    return result
      .sort((a, b) => b.games - a.games || (a.opening_name ?? "").localeCompare(b.opening_name ?? ""))
      .slice(0, limit);
  },

  async getOpeningTree(
    username: string,
    fenKey = STARTING_FEN_KEY,
    filters: GameFilters = {}
  ): Promise<OpeningTreeOut> {
    const games = applyFilters(await localDb.getGamesByUser(username), filters);
    const moveMap = new Map<
      string,
      { san: string; uci: string; g: number; w: number; d: number; l: number; oppSum: number }
    >();
    let totalGames = 0;

    for (const g of games) {
      const hit = g.positions.find((p) => p.fen_key === fenKey);
      if (!hit) continue;
      totalGames += 1;
      const m = moveMap.get(hit.move_uci) ?? {
        san: hit.move_san,
        uci: hit.move_uci,
        g: 0,
        w: 0,
        d: 0,
        l: 0,
        oppSum: 0,
      };
      m.g += 1;
      if (g.result === "win") m.w += 1;
      else if (g.result === "draw") m.d += 1;
      else m.l += 1;
      m.oppSum += g.opponent_rating;
      moveMap.set(hit.move_uci, m);
    }

    const moves: OpeningTreeNodeOut[] = [...moveMap.values()]
      .map((m) => ({
        move_san: m.san,
        move_uci: m.uci,
        games: m.g,
        wins: m.w,
        draws: m.d,
        losses: m.l,
        win_rate: rate(m.w, m.g),
        avg_opponent_rating: Math.round((m.oppSum / Math.max(1, m.g)) * 100) / 100,
      }))
      .sort((a, b) => b.games - a.games || a.move_san.localeCompare(b.move_san));

    return { fen_key: fenKey, total_games: totalGames, moves };
  },

  async getOpeningTheory(
    fen: string,
    source: "lichess" | "masters" = "lichess"
  ): Promise<OpeningTheoryOut> {
    const base =
      source === "masters"
        ? "https://explorer.lichess.ovh/masters"
        : "https://explorer.lichess.ovh/lichess";
    const qs = new URLSearchParams({ fen, moves: "8" });
    if (source === "lichess") {
      qs.set("speeds", "blitz,rapid,classical");
      qs.set("ratings", "1400,1600,1800,2000");
    }
    try {
      const res = await fetch(`${base}?${qs.toString()}`);
      if (!res.ok) return { opening: null, moves: [], available: false };
      const data = (await res.json()) as {
        opening?: { eco: string; name: string } | null;
        moves?: Array<{ san: string; uci: string; white: number; draws: number; black: number }>;
      };
      const moves = (data.moves ?? []).slice(0, 8).map((m) => {
        const tot = m.white + m.draws + m.black;
        return {
          san: m.san,
          uci: m.uci,
          games: tot,
          white_pct: tot ? Math.round((m.white / tot) * 1000) / 10 : 0,
          draw_pct: tot ? Math.round((m.draws / tot) * 1000) / 10 : 0,
          black_pct: tot ? Math.round((m.black / tot) * 1000) / 10 : 0,
        };
      });
      return { opening: data.opening ?? null, moves, available: true };
    } catch {
      return { opening: null, moves: [], available: false };
    }
  },

  async getTimeManagement(
    username: string,
    filters: GameFilters = {}
  ): Promise<TimeManagementOut> {
    const games = applyFilters(await localDb.getGamesByUser(username), filters);
    const phaseTotals: Record<"opening" | "middlegame" | "endgame", number[]> = {
      opening: [],
      middlegame: [],
      endgame: [],
    };
    let gamesWithClocks = 0;
    let ttGames = 0;
    let ttWins = 0;
    let comfortGames = 0;
    let comfortWins = 0;
    let impulsive = 0;
    let totalTimed = 0;

    for (const g of games) {
      const clocks = extractPgnClocks(g.pgn, g.time_control).filter(
        (c) => c.color === g.player_color
      );
      if (clocks.length === 0) continue;
      gamesWithClocks += 1;
      const minClk = Math.min(...clocks.map((c) => c.clockSec));
      if (minClk < 30) {
        ttGames += 1;
        if (g.result === "win") ttWins += 1;
      } else {
        comfortGames += 1;
        if (g.result === "win") comfortWins += 1;
      }
      for (const c of clocks) {
        if (c.timeSpentSec === null) continue;
        totalTimed += 1;
        if (c.ply <= 20) phaseTotals.opening.push(c.timeSpentSec);
        else if (c.ply <= 60) phaseTotals.middlegame.push(c.timeSpentSec);
        else phaseTotals.endgame.push(c.timeSpentSec);
        if (c.timeSpentSec < 3 && c.clockSec > 60) impulsive += 1;
      }
    }

    const phaseTimes: PhaseTimeStatOut[] = (
      ["opening", "middlegame", "endgame"] as const
    )
      .filter((p) => phaseTotals[p].length > 0)
      .map((p) => ({
        phase: p,
        moves: phaseTotals[p].length,
        avg_time_spent_sec:
          Math.round(
            (phaseTotals[p].reduce((a, b) => a + b, 0) / phaseTotals[p].length) * 100
          ) / 100,
      }));

    const gameMap = new Map(games.map((g) => [g.id, g]));
    const allAnalyses = await localDb.getAllAnalyses();
    const matched = allAnalyses.filter((a) => gameMap.has(a.game_id));

    const avg = (nums: number[]) =>
      nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null;

    const winReached = matched.filter((a) => a.reached_winning);
    const winConv = winReached.filter((a) => gameMap.get(a.game_id)?.result === "win");
    const loseReached = matched.filter((a) => a.reached_losing);
    const loseSaved = loseReached.filter((a) => {
      const r = gameMap.get(a.game_id)?.result;
      return r === "win" || r === "draw";
    });

    return {
      total_games_with_clocks: gamesWithClocks,
      phase_times: phaseTimes,
      time_trouble_games: ttGames,
      time_trouble_win_rate: ttGames ? rate(ttWins, ttGames) : null,
      comfortable_clock_win_rate: comfortGames ? rate(comfortWins, comfortGames) : null,
      impulsive_moves: impulsive,
      total_timed_moves: totalTimed,
      impulsive_move_rate: rate(impulsive, totalTimed),
      phase_accuracy: {
        analyzed_games: matched.length,
        avg_acpl: avg(matched.map((a) => a.acpl)),
        opening_acpl: avg(
          matched.map((a) => a.opening_acpl).filter((v): v is number => v !== null)
        ),
        middlegame_acpl: avg(
          matched.map((a) => a.middlegame_acpl).filter((v): v is number => v !== null)
        ),
        endgame_acpl: avg(
          matched.map((a) => a.endgame_acpl).filter((v): v is number => v !== null)
        ),
        total_blunders: matched.reduce((s, a) => s + a.blunders, 0),
        total_mistakes: matched.reduce((s, a) => s + a.mistakes, 0),
        total_inaccuracies: matched.reduce((s, a) => s + a.inaccuracies, 0),
        winning_positions_reached: winReached.length,
        conversion_rate: winReached.length ? rate(winConv.length, winReached.length) : null,
        losing_positions_reached: loseReached.length,
        save_rate: loseReached.length ? rate(loseSaved.length, loseReached.length) : null,
      },
    };
  },

  async getAdvancedAnalytics(
    username: string,
    filters: GameFilters = {}
  ): Promise<AdvancedAnalyticsOut> {
    const games = applyFilters(await localDb.getGamesByUser(username), filters);
    const tod: Record<string, { g: number; w: number; d: number; l: number }> = {
      "Morning (06–12)": { g: 0, w: 0, d: 0, l: 0 },
      "Afternoon (12–18)": { g: 0, w: 0, d: 0, l: 0 },
      "Evening (18–24)": { g: 0, w: 0, d: 0, l: 0 },
      "Night (00–06)": { g: 0, w: 0, d: 0, l: 0 },
    };
    const opp: Record<string, { g: number; w: number; d: number; l: number }> = {
      "Lower (-50+)": { g: 0, w: 0, d: 0, l: 0 },
      "Equal (±50)": { g: 0, w: 0, d: 0, l: 0 },
      "Higher (+50+)": { g: 0, w: 0, d: 0, l: 0 },
    };
    const egMap = new Map<string, { g: number; w: number; d: number; l: number }>();

    games.forEach((g, idx) => {
      const hr = new Date(g.end_time).getUTCHours();
      const tb =
        hr < 6
          ? tod["Night (00–06)"]
          : hr < 12
            ? tod["Morning (06–12)"]
            : hr < 18
              ? tod["Afternoon (12–18)"]
              : tod["Evening (18–24)"];
      tb.g += 1;
      if (g.result === "win") tb.w += 1;
      else if (g.result === "draw") tb.d += 1;
      else tb.l += 1;

      if (g.player_rating > 0 && g.opponent_rating > 0) {
        const diff = g.opponent_rating - g.player_rating;
        const ob =
          diff >= 50
            ? opp["Higher (+50+)"]
            : diff <= -50
              ? opp["Lower (-50+)"]
              : opp["Equal (±50)"];
        ob.g += 1;
        if (g.result === "win") ob.w += 1;
        else if (g.result === "draw") ob.d += 1;
        else ob.l += 1;
      }

      if (idx < 300 && g.ply_count >= 40) {
        const eg = classifyEndgame(g.pgn, g.ply_count);
        if (eg) {
          const eb = egMap.get(eg) ?? { g: 0, w: 0, d: 0, l: 0 };
          eb.g += 1;
          if (g.result === "win") eb.w += 1;
          else if (g.result === "draw") eb.d += 1;
          else eb.l += 1;
          egMap.set(eg, eb);
        }
      }
    });

    const serialize = (entries: Array<[string, { g: number; w: number; d: number; l: number }]>): BucketStatOut[] =>
      entries.map(([label, c]) => ({
        label,
        games: c.g,
        wins: c.w,
        draws: c.d,
        losses: c.l,
        win_rate: rate(c.w, c.g),
      }));

    return {
      time_of_day: serialize(Object.entries(tod)),
      opponent_bands: serialize(Object.entries(opp)),
      endgames: serialize([...egMap.entries()]).sort((a, b) => b.games - a.games),
    };
  },

  async getStudyPlan(username: string, filters: GameFilters = {}): Promise<StudyPlanOut> {
    const key = username.trim().toLowerCase();
    const encoded = encodeURIComponent(key);
    // Never filter Study Plan by a single result (W/D/L) — all outcomes are required to compute winrates
    const cleanFilters: GameFilters = { ...filters, result: undefined };
    const [overview, openings, timeMgmt, puzzles] = await Promise.all([
      this.getOverview(key, cleanFilters),
      this.getOpenings(key, cleanFilters, 500),
      this.getTimeManagement(key, cleanFilters),
      localDb.getPuzzlesByUser(key),
    ]);

    const strengths: InsightItemOut[] = [];
    const weaknesses: InsightItemOut[] = [];
    const recommendations: StudyRecommendationOut[] = [];

    const extraQsParts: string[] = [];
    if (cleanFilters.time_class) {
      extraQsParts.push(`time_class=${encodeURIComponent(cleanFilters.time_class)}`);
    }
    if (cleanFilters.date_from) {
      extraQsParts.push(`date_from=${encodeURIComponent(cleanFilters.date_from)}`);
    }
    const extraQs = extraQsParts.length ? `&${extraQsParts.join("&")}` : "";

    // Aggregate openings by (player_color, eco) so Study Plan numbers match Explorer & Dashboard ECO filters 1:1
    const ecoMap = new Map<
      string,
      {
        player_color: "white" | "black";
        eco: string;
        topName: string;
        topNameGames: number;
        games: number;
        wins: number;
        draws: number;
        losses: number;
        oppSum: number;
      }
    >();
    for (const op of openings) {
      if (!op.eco) continue;
      const k = `${op.player_color}:${op.eco.toUpperCase()}`;
      const cur = ecoMap.get(k) ?? {
        player_color: op.player_color,
        eco: op.eco.toUpperCase(),
        topName: op.opening_name || op.eco,
        topNameGames: 0,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        oppSum: 0,
      };
      cur.games += op.games;
      cur.wins += op.wins;
      cur.draws += op.draws;
      cur.losses += op.losses;
      cur.oppSum += op.avg_opponent_rating * op.games;
      if (op.games > cur.topNameGames && op.opening_name) {
        cur.topName = op.opening_name.split(":")[0].trim() || op.opening_name;
        cur.topNameGames = op.games;
      }
      ecoMap.set(k, cur);
    }

    const minSample =
      overview.total_games >= 100
        ? Math.min(15, Math.max(6, Math.round(overview.total_games * 0.02)))
        : overview.total_games >= 30
          ? 5
          : 2;

    const ecoStats = [...ecoMap.values()]
      .filter((e) => e.games >= minSample)
      .map((e) => ({
        ...e,
        win_rate: rate(e.wins, e.games),
        avg_opp: e.games > 0 ? e.oppSum / e.games : 0,
      }));

    if (ecoStats.length > 0) {
      // Rank by impact = deviation from 50% weighted by sqrt(games) so high-volume openings beat 5-game flukes
      const best = [...ecoStats]
        .filter((e) => e.win_rate >= 55)
        .sort(
          (a, b) =>
            (b.win_rate - 50) * Math.sqrt(b.games) -
            (a.win_rate - 50) * Math.sqrt(a.games)
        );
      const worst = [...ecoStats]
        .filter((e) => e.win_rate <= 45)
        .sort(
          (a, b) =>
            (50 - b.win_rate) * Math.sqrt(b.games) -
            (50 - a.win_rate) * Math.sqrt(a.games)
        );

      for (const op of best.slice(0, 2)) {
        strengths.push({
          category: "Opening",
          title: `Strong ${op.player_color} weapon: ${op.topName} (${op.eco})`,
          detail: `You score ${op.wins}W-${op.draws}D-${op.losses}L across ${op.games} games (avg opp ${Math.round(op.avg_opp)}).`,
          metric: `${op.win_rate.toFixed(1)}% win`,
          eco: op.eco,
          color: op.player_color,
        });
      }
      for (const op of worst.slice(0, 2)) {
        weaknesses.push({
          category: "Opening",
          title: `Opening leak as ${op.player_color}: ${op.topName} (${op.eco})`,
          detail: `Only ${op.wins} wins in ${op.games} games (${op.losses} losses, avg opp ${Math.round(op.avg_opp)}).`,
          metric: `${op.win_rate.toFixed(1)}% win`,
          eco: op.eco,
          color: op.player_color,
        });
        recommendations.push({
          priority: "high",
          title: `Patch your ${op.player_color} repertoire in ${op.topName} (${op.eco})`,
          rationale: `One of your highest-impact leaks (${op.win_rate.toFixed(1)}% win across ${op.games} games). Trace where you leave theory in the Opening Explorer or review your losses.`,
          action_label: `Explore ${op.eco}`,
          action_route: `/player/${encoded}/explorer?color=${op.player_color}&eco=${encodeURIComponent(op.eco)}${extraQs}`,
        });
      }
    }

    // Color balance (only when not already filtered to a single color)
    const w = overview.color_split.white;
    const b = overview.color_split.black;
    if (!cleanFilters.color && w && b && w.games >= 5 && b.games >= 5) {
      const gap = w.win_rate - b.win_rate;
      if (gap >= 8) {
        weaknesses.push({
          category: "Color balance",
          title: "Noticeable drop playing Black",
          detail: `You win ${w.win_rate.toFixed(1)}% with White vs. ${b.win_rate.toFixed(1)}% with Black.`,
          metric: `-${gap.toFixed(1)}%`,
          eco: null,
          color: "black",
        });
        recommendations.push({
          priority: "medium",
          title: "Solidify your main Black responses to 1.e4 and 1.d4",
          rationale: `Closing the ${gap.toFixed(1)}-point gap between White and Black is a high-leverage rating gain.`,
          action_label: "Explore Black repertoire",
          action_route: `/player/${encoded}/explorer?color=black${extraQs}`,
        });
      } else if (gap <= -8) {
        strengths.push({
          category: "Color balance",
          title: "Unusually strong with the Black pieces",
          detail: `You outperform with Black (${b.win_rate.toFixed(1)}%) compared to White (${w.win_rate.toFixed(1)}%).`,
          metric: `${b.win_rate.toFixed(1)}% Black`,
          eco: null,
          color: "black",
        });
      }
    }

    // Session-based tilt resilience
    const fresh = overview.tilt_stats["0"];
    const s2 = overview.tilt_stats["2"];
    const s3 = overview.tilt_stats["3+"];
    const tiltG = (s2?.games ?? 0) + (s3?.games ?? 0);
    const tiltW = (s2?.wins ?? 0) + (s3?.wins ?? 0);
    if (fresh && fresh.games >= 5 && tiltG >= 4) {
      const tiltWr = rate(tiltW, tiltG);
      if (fresh.win_rate - tiltWr >= 8) {
        weaknesses.push({
          category: "Mindset & tilt",
          title: "Winrate drops during same-session losing streaks",
          detail: `You win ${fresh.win_rate.toFixed(1)}% when fresh, but drop to ${tiltWr.toFixed(1)}% after 2+ consecutive losses in a session (${tiltG} games).`,
          metric: `${tiltWr.toFixed(1)}% on tilt`,
          eco: null,
          color: null,
        });
        recommendations.push({
          priority: "high",
          title: "Adopt a strict 2-loss stop-rule",
          rationale: `Playing through losing streaks costs rating (${tiltWr.toFixed(1)}% vs. ${fresh.win_rate.toFixed(1)}% fresh). Switch to puzzle review after two losses in a row.`,
          action_label: "Practice puzzles instead",
          action_route: `/player/${encoded}/puzzles`,
        });
      } else if (tiltWr >= fresh.win_rate - 3) {
        strengths.push({
          category: "Mindset & tilt",
          title: "Composure after losses",
          detail: `Your winrate holds steady at ${tiltWr.toFixed(1)}% even after 2+ losses in a session (vs. ${fresh.win_rate.toFixed(1)}% fresh).`,
          metric: `${tiltWr.toFixed(1)}% streak`,
          eco: null,
          color: null,
        });
      }
    }

    // Timeout share of losses
    if (overview.losses >= 5) {
      const timeoutLosses = overview.termination_breakdown.lost_by.timeout ?? 0;
      const timeoutShare = rate(timeoutLosses, overview.losses);
      if (timeoutShare >= 25) {
        weaknesses.push({
          category: "Time management",
          title: "Frequent losses on time",
          detail: `${timeoutLosses} of your ${overview.losses} losses ended by timeout.`,
          metric: `${timeoutShare.toFixed(1)}% of losses`,
          eco: null,
          color: null,
        });
        recommendations.push({
          priority: "medium",
          title: "Speed up opening & early middlegame decisions",
          rationale: `${timeoutShare.toFixed(1)}% of your losses are timeouts. Try playing with increment (e.g. 5+3 or 10+5) and checking your clock at move 15.`,
          action_label: "Review lost games",
          action_route: `/player/${encoded}?result=loss${extraQs}`,
        });
      }
    }

    // Time-trouble (<30s) vs comfortable clock
    if (
      timeMgmt.time_trouble_win_rate !== null &&
      timeMgmt.comfortable_clock_win_rate !== null &&
      timeMgmt.time_trouble_games >= 4
    ) {
      const ttGap = timeMgmt.comfortable_clock_win_rate - timeMgmt.time_trouble_win_rate;
      if (ttGap >= 12) {
        weaknesses.push({
          category: "Clock pressure",
          title: "Accuracy collapses under 30 seconds",
          detail: `Winrate falls from ${timeMgmt.comfortable_clock_win_rate.toFixed(1)}% with comfortable time to ${timeMgmt.time_trouble_win_rate.toFixed(1)}% in time trouble.`,
          metric: `${timeMgmt.time_trouble_win_rate.toFixed(1)}% <30s`,
          eco: null,
          color: null,
        });
      } else if (timeMgmt.time_trouble_win_rate >= 52) {
        strengths.push({
          category: "Clock pressure",
          title: "Strong practical play in time scrambles",
          detail: `You still win ${timeMgmt.time_trouble_win_rate.toFixed(1)}% of games where your clock drops below 30 seconds.`,
          metric: `${timeMgmt.time_trouble_win_rate.toFixed(1)}% <30s`,
          eco: null,
          color: null,
        });
      }
    }

    // Impulsive moves
    if (timeMgmt.total_timed_moves >= 40 && timeMgmt.impulsive_move_rate >= 30) {
      weaknesses.push({
        category: "Decision speed",
        title: "Moving too quickly with plenty of time",
        detail: `${timeMgmt.impulsive_move_rate.toFixed(1)}% of timed moves were played in under 3 seconds with over 1 minute left.`,
        metric: `${timeMgmt.impulsive_move_rate.toFixed(1)}% fast`,
        eco: null,
        color: null,
      });
      recommendations.push({
        priority: "medium",
        title: "Pause 5 seconds before captures and pawn breaks",
        rationale: "A quick blunder-check (checks, captures, threats) before moving cuts tactical oversights.",
        action_label: "Review lowest-accuracy games",
        action_route: `/player/${encoded}?sort=accuracy_asc${extraQs}`,
      });
    }

    // Engine conversion & phase accuracy
    const acc = timeMgmt.phase_accuracy;
    if (acc.analyzed_games > 0) {
      if (acc.conversion_rate !== null && acc.winning_positions_reached >= 3) {
        if (acc.conversion_rate >= 75) {
          strengths.push({
            category: "Technique",
            title: "Reliable conversion of winning positions",
            detail: `You convert ${acc.conversion_rate.toFixed(1)}% of games where you reach +3 or better.`,
            metric: `${acc.conversion_rate.toFixed(1)}% conv.`,
            eco: null,
            color: null,
          });
        } else if (acc.conversion_rate <= 55) {
          weaknesses.push({
            category: "Technique",
            title: "Letting winning positions slip",
            detail: `You only convert ${acc.conversion_rate.toFixed(1)}% of games where you reach +3 or better.`,
            metric: `${acc.conversion_rate.toFixed(1)}% conv.`,
            eco: null,
            color: null,
          });
        }
      }
    }

    if (puzzles.length > 0) {
      recommendations.unshift({
        priority: "high",
        title: `Drill your ${puzzles.length} personal blunder puzzles`,
        rationale: "Replaying positions where you actually blundered is the fastest way to eliminate recurring tactical blind spots.",
        action_label: "Start puzzle session",
        action_route: `/player/${encoded}/puzzles`,
      });
    } else {
      recommendations.push({
        priority: "low",
        title: "Run in-browser Stockfish review on your recent games",
        rationale: "Engine review unlocks phase-by-phase accuracy, conversion rates, and personal blunder puzzles right on your device.",
        action_label: "Go to dashboard",
        action_route: `/player/${encoded}`,
      });
    }

    const order = { high: 0, medium: 1, low: 2 };
    recommendations.sort((a, b) => order[a.priority] - order[b.priority]);

    return {
      username: key,
      games_analyzed_count: acc.analyzed_games,
      total_games: overview.total_games,
      strengths,
      weaknesses,
      recommendations,
    };
  },

  async listUnanalyzedGames(username: string, limit = 5) {
    const [games, analyses] = await Promise.all([
      localDb.getGamesByUser(username),
      localDb.getAllAnalyses(),
    ]);
    const done = new Set(analyses.map((a) => a.game_id));
    return games
      .filter((g) => g.id !== undefined && !done.has(g.id))
      .sort((a, b) => Date.parse(b.end_time) - Date.parse(a.end_time))
      .slice(0, limit)
      .map((g) => ({
        id: g.id!,
        pgn: g.pgn,
        player_color: g.player_color,
        opponent_username: g.opponent_username,
      }));
  },

  async saveClientAnalysis(
    gameId: number,
    payload: {
      depth: number;
      engine_version: string;
      evals: Array<{ ply: number; cp: number | null; mate: number | null; best_move_uci: string | null }>;
    }
  ): Promise<EngineAnalysisOut> {
    const game = await localDb.getGameById(gameId);
    if (!game) throw new Error(`Game ${gameId} not found`);

    const byPly = new Map(payload.evals.map((e) => [e.ply, e]));
    const loader = new Chess();
    try {
      loader.loadPgn(game.pgn || "");
    } catch {
      // ignore invalid PGN
    }
    const moves = loader.history({ verbose: true });
    const replay = new Chess();
    const playerIsWhite = game.player_color === "white";

    let prev = byPly.get(0) ?? { ply: 0, cp: 20, mate: null, best_move_uci: null };
    let prevWp = cpToWinProb(prev.cp, prev.mate);

    const evalRecords: MoveEvalOut[] = [];
    const puzzles: LocalPuzzleRecord[] = [];
    const cplAll: number[] = [];
    const accAll: number[] = [];
    const cplOp: number[] = [];
    const cplMid: number[] = [];
    const cplEnd: number[] = [];
    let blunders = 0;
    let mistakes = 0;
    let inaccuracies = 0;
    let reachedWinning = false;
    let reachedLosing = false;

    for (let i = 0; i < moves.length; i++) {
      const ply = i + 1;
      const mv = moves[i];
      const moverIsWhite = replay.turn() === "w";
      const fenBefore = replay.fen();
      const playedUci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
      const bestUci = prev.best_move_uci;
      let bestSan: string | null = null;
      if (bestUci && bestUci.length >= 4) {
        try {
          const probe = new Chess(fenBefore);
          const bmv = probe.move({
            from: bestUci.slice(0, 2),
            to: bestUci.slice(2, 4),
            promotion: bestUci[4] ?? "q",
          });
          if (bmv) bestSan = bmv.san;
        } catch {
          bestSan = null;
        }
      }

      replay.move(mv);
      const curr = byPly.get(ply) ?? prev;
      const currWp = cpToWinProb(curr.cp, curr.mate);

      const pCp = playerIsWhite
        ? scoreCp(curr.cp, curr.mate)
        : -scoreCp(curr.cp, curr.mate);
      if (pCp >= 300) reachedWinning = true;
      if (pCp <= -200) reachedLosing = true;

      let wpDrop = moverIsWhite ? Math.max(0, prevWp - currWp) : Math.max(0, currWp - prevWp);
      let cpLoss = moverIsWhite
        ? Math.max(0, scoreCp(prev.cp, prev.mate) - scoreCp(curr.cp, curr.mate))
        : Math.max(0, scoreCp(curr.cp, curr.mate) - scoreCp(prev.cp, prev.mate));
      let cls = classifyDrop(wpDrop);
      if (bestUci && playedUci === bestUci) {
        cls = "best";
        cpLoss = 0;
        wpDrop = 0;
      }

      evalRecords.push({
        ply,
        cp: curr.cp,
        mate: curr.mate,
        best_move_uci: bestUci,
        win_prob: Math.round(currWp * 10000) / 10000,
        classification: cls,
      });

      if (moverIsWhite === playerIsWhite) {
        const cap = Math.min(1000, cpLoss);
        cplAll.push(cap);
        accAll.push(moveAccuracy(wpDrop));
        if (ply <= 20) cplOp.push(cap);
        else if (ply <= 60) cplMid.push(cap);
        else cplEnd.push(cap);

        if (cls === "blunder") {
          blunders += 1;
          if (bestUci && bestSan && bestUci !== playedUci) {
            const motif =
              prev.mate !== null && ((moverIsWhite && prev.mate > 0) || (!moverIsWhite && prev.mate < 0))
                ? "missed_mate"
                : curr.mate !== null && ((moverIsWhite && curr.mate < 0) || (!moverIsWhite && curr.mate > 0))
                  ? "allowed_mate"
                  : "tactical_blunder";
            puzzles.push({
              username: game.username,
              game_id: gameId,
              ply,
              fen: fenBefore,
              player_color: game.player_color,
              played_move_uci: playedUci,
              played_move_san: mv.san,
              best_move_uci: bestUci,
              best_move_san: bestSan,
              eval_before_cp: scoreCp(prev.cp, prev.mate),
              eval_after_cp: scoreCp(curr.cp, curr.mate),
              win_prob_drop: Math.round(wpDrop * 10000) / 10000,
              motif,
              times_attempted: 0,
              times_solved: 0,
              next_review_at: new Date().toISOString(),
              opponent_username: game.opponent_username,
              opening_name: game.opening_name,
            });
          }
        } else if (cls === "mistake") mistakes += 1;
        else if (cls === "inaccuracy") inaccuracies += 1;
      }

      prev = curr;
      prevWp = currWp;
    }

    const avg = (a: number[]) =>
      a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null;

    const record: LocalAnalysisRecord = {
      game_id: gameId,
      depth: payload.depth,
      engine_version: payload.engine_version,
      evals: evalRecords,
      acpl: avg(cplAll) ?? 0,
      accuracy: avg(accAll),
      opening_acpl: avg(cplOp),
      middlegame_acpl: avg(cplMid),
      endgame_acpl: avg(cplEnd),
      blunders,
      mistakes,
      inaccuracies,
      reached_winning: reachedWinning,
      reached_losing: reachedLosing,
    };

    await localDb.putAnalysis(record);
    await localDb.insertPuzzlesDeduped(puzzles);
    return record;
  },

  async getPuzzles(username: string, dueOnly = false): Promise<PersonalPuzzleOut[]> {
    const all = await localDb.getPuzzlesByUser(username);
    const now = Date.now();
    return all
      .filter((p) => (dueOnly ? Date.parse(p.next_review_at) <= now : true))
      .sort(
        (a, b) =>
          Date.parse(a.next_review_at) - Date.parse(b.next_review_at) ||
          b.win_prob_drop - a.win_prob_drop
      )
      .map((p) => ({ ...p, id: p.id ?? 0 }));
  },

  async recordPuzzleAttempt(puzzleId: number, solved: boolean): Promise<PersonalPuzzleOut> {
    const puzzle = await localDb.getPuzzleById(puzzleId);
    if (!puzzle) throw new Error(`Puzzle ${puzzleId} not found`);
    puzzle.times_attempted += 1;
    const now = Date.now();
    if (solved) {
      puzzle.times_solved += 1;
      const days = Math.min(14, 2 ** Math.min(puzzle.times_solved - 1, 3));
      puzzle.next_review_at = new Date(now + days * 86_400_000).toISOString();
    } else {
      puzzle.next_review_at = new Date(now + 4 * 3_600_000).toISOString();
    }
    const saved = await localDb.putPuzzle(puzzle);
    return { ...saved, id: saved.id ?? puzzleId };
  },

  async getRepertoireDrills(
    username: string,
    filters: GameFilters = {},
    limit = 10
  ): Promise<RepertoireDrillOut[]> {
    const games = applyFilters(await localDb.getGamesByUser(username), {
      ...filters,
      result: undefined,
    });
    // Aggregate player-turn opening positions (plies 2..14)
    type PosBucket = {
      fenKey: string;
      player_color: "white" | "black";
      ply: number;
      eco: string | null;
      opening_name: string | null;
      moves: Map<string, { san: string; uci: string; g: number; w: number }>;
    };
    const posMap = new Map<string, PosBucket>();

    for (const g of games) {
      for (const pos of g.positions) {
        if (pos.ply < 2 || pos.ply > 14) continue;
        const isWhiteTurn = pos.ply % 2 === 1;
        if ((g.player_color === "white") !== isWhiteTurn) continue;
        const pk = `${g.player_color}:${pos.fen_key}`;
        let bucket = posMap.get(pk);
        if (!bucket) {
          bucket = {
            fenKey: pos.fen_key,
            player_color: g.player_color,
            ply: pos.ply,
            eco: g.eco,
            opening_name: g.opening_name,
            moves: new Map(),
          };
          posMap.set(pk, bucket);
        }
        const m = bucket.moves.get(pos.move_uci) ?? {
          san: pos.move_san,
          uci: pos.move_uci,
          g: 0,
          w: 0,
        };
        m.g += 1;
        if (g.result === "win") m.w += 1;
        bucket.moves.set(pos.move_uci, m);
      }
    }

    const candidates: Array<{
      bucket: PosBucket;
      weak: { san: string; uci: string; g: number; wr: number };
      ownBest: { san: string; uci: string; g: number; wr: number } | null;
      score: number;
    }> = [];

    for (const bucket of posMap.values()) {
      const list = [...bucket.moves.values()].map((m) => ({
        ...m,
        wr: rate(m.w, m.g),
      }));
      const weak = list
        .filter((m) => m.g >= 2 && m.wr <= 45)
        .sort((a, b) => (50 - b.wr) * Math.sqrt(b.g) - (50 - a.wr) * Math.sqrt(a.g))[0];
      if (!weak) continue;
      const ownBest =
        list
          .filter((m) => m.uci !== weak.uci && m.g >= 2 && m.wr >= weak.wr + 15)
          .sort((a, b) => b.wr - a.wr || b.g - a.g)[0] ?? null;
      candidates.push({
        bucket,
        weak,
        ownBest,
        score: (50 - weak.wr) * Math.sqrt(weak.g),
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    const drills: RepertoireDrillOut[] = [];

    for (const c of candidates) {
      if (drills.length >= limit) break;
      const fullFen = `${c.bucket.fenKey} 0 ${Math.ceil(c.bucket.ply / 2)}`;
      if (c.ownBest) {
        drills.push({
          id: `${c.bucket.player_color}-${c.bucket.ply}-${c.weak.uci}`,
          fen: fullFen,
          player_color: c.bucket.player_color,
          ply: c.bucket.ply,
          eco: c.bucket.eco,
          opening_name: c.bucket.opening_name,
          weak_move_san: c.weak.san,
          weak_move_uci: c.weak.uci,
          weak_win_rate: c.weak.wr,
          weak_games: c.weak.g,
          best_move_san: c.ownBest.san,
          best_move_uci: c.ownBest.uci,
          source: "your_games",
        });
        continue;
      }
      // Fall back to Lichess theory for the strongest alternative
      const theory = await this.getOpeningTheory(fullFen, "lichess");
      const alt = theory.moves.find((m) => m.uci !== c.weak.uci);
      if (alt) {
        drills.push({
          id: `${c.bucket.player_color}-${c.bucket.ply}-${c.weak.uci}`,
          fen: fullFen,
          player_color: c.bucket.player_color,
          ply: c.bucket.ply,
          eco: c.bucket.eco ?? theory.opening?.eco ?? null,
          opening_name: c.bucket.opening_name ?? theory.opening?.name ?? null,
          weak_move_san: c.weak.san,
          weak_move_uci: c.weak.uci,
          weak_win_rate: c.weak.wr,
          weak_games: c.weak.g,
          best_move_san: alt.san,
          best_move_uci: alt.uci,
          source: "lichess_theory",
        });
      }
    }
    return drills;
  },

  async getEndgameDrills(username: string, limit = 12): Promise<EndgameDrillOut[]> {
    const games = (await localDb.getGamesByUser(username))
      .filter((g) => g.ply_count >= 40 && (g.result === "loss" || g.result === "draw"))
      .sort((a, b) => Date.parse(b.end_time) - Date.parse(a.end_time))
      .slice(0, 120);

    const drills: EndgameDrillOut[] = [];
    for (const g of games) {
      if (drills.length >= limit) break;
      if (!g.pgn) continue;
      try {
        const loader = new Chess();
        loader.loadPgn(g.pgn);
        const history = loader.history({ verbose: true });
        if (history.length < 40) continue;

        const replay = new Chess();
        let entryFen: string | null = null;
        let entryPly = 0;
        let endgameType: string | null = null;

        for (let i = 0; i < history.length - 6; i++) {
          replay.move(history[i]);
          const ply = i + 1;
          if (ply < 36) continue;
          const board = replay.board();
          let q = 0;
          let r = 0;
          let m = 0;
          let nonKing = 0;
          for (const row of board) {
            for (const cell of row) {
              if (!cell || cell.type === "k") continue;
              nonKing += 1;
              if (cell.type === "q") q += 1;
              else if (cell.type === "r") r += 1;
              else if (cell.type === "b" || cell.type === "n") m += 1;
            }
          }
          const isPlayerTurn =
            (replay.turn() === "w" && g.player_color === "white") ||
            (replay.turn() === "b" && g.player_color === "black");
          if (nonKing <= 12 && q === 0 && isPlayerTurn) {
            if (r === 0 && m === 0) endgameType = "Pawn endgame";
            else if (r > 0 && m === 0) endgameType = "Rook endgame";
            else if (r === 0 && m > 0) endgameType = "Minor piece endgame";
            else endgameType = "Rook + Minor endgame";
            entryFen = replay.fen();
            entryPly = ply;
            break;
          }
        }

        if (entryFen && endgameType) {
          drills.push({
            id: `eg-${g.id ?? g.chesscom_url}-${entryPly}`,
            game_id: g.id ?? 0,
            fen: entryFen,
            player_color: g.player_color,
            ply: entryPly,
            endgame_type: endgameType,
            result: g.result,
            opponent_username: g.opponent_username,
            opening_name: g.opening_name,
          });
        }
      } catch {
        // skip unparseable PGN
      }
    }
    return drills;
  },
};
