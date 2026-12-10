import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { localAnalytics } from "../analyticsEngine";
import { localDb, parseCombinedUsers, type LocalGameRecord } from "../db";
import { buildAnnotatedPgn } from "../pgnExport";
import { extractPgnClocks, normalizeTermination } from "../pgnParser";

function makeGame(
  overrides: Partial<LocalGameRecord> & { chesscom_url: string; end_time: string }
): LocalGameRecord {
  return {
    username: "tester",
    time_class: "rapid",
    time_control: "600",
    rated: true,
    player_color: "white",
    result: "win",
    termination: "checkmate",
    player_rating: 1500,
    opponent_username: "opponent",
    opponent_rating: 1500,
    eco: "C50",
    opening_name: "Italian Game",
    ply_count: 4,
    pgn: "1. e4 e5 2. Nf3 Nc6 *",
    chesscom_accuracy: null,
    positions: [],
    ...overrides,
  };
}

describe("Standalone local engine (parity with FastAPI backend)", () => {
  beforeEach(async () => {
    await localDb.clearAllData();
  });

  it("extracts clocks and normalizes terminations cleanly", () => {
    const pgn =
      "1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:55]} 2. Nf3 {[%clk 0:09:50]} Nc6 {[%clk 0:09:40]} *";
    const clocks = extractPgnClocks(pgn, "600");
    expect(clocks.length).toBe(4);
    expect(clocks[0].color).toBe("white");
    expect(clocks[0].clockSec).toBe(598);
    expect(clocks[2].timeSpentSec).toBe(8);
    expect(normalizeTermination("resigned")).toBe("resignation");
    expect(normalizeTermination("timeout")).toBe("timeout");
    expect(normalizeTermination("checkmated")).toBe("checkmate");
  });

  it("deduplicates inserts, invalidates in-memory cache, and round-trips JSON backups", async () => {
    const now = Date.now();
    await localDb.putPlayer({
      username: "tester",
      avatar_url: null,
      title: "NM",
      ratings: null,
      last_synced_at: new Date(now).toISOString(),
    });
    const g1 = makeGame({
      chesscom_url: "https://chess.com/game/1",
      end_time: new Date(now).toISOString(),
    });

    expect(await localDb.insertGamesDeduped([g1, g1])).toBe(1);
    const firstRead = await localDb.getGamesByUser("tester");
    expect(firstRead).toHaveLength(1);

    // Insert a second game — cache must invalidate
    const g2 = makeGame({
      chesscom_url: "https://chess.com/game/2",
      end_time: new Date(now + 60_000).toISOString(),
    });
    expect(await localDb.insertGamesDeduped([g2])).toBe(1);
    expect(await localDb.getGamesByUser("tester")).toHaveLength(2);

    // Backup -> clear -> restore
    const backup = await localDb.exportBackup();
    await localDb.clearAllData();
    expect(await localDb.getGamesByUser("tester")).toHaveLength(0);

    const restored = await localDb.importBackup(backup);
    expect(restored.players).toBe(1);
    expect(restored.games).toBe(2);
    expect(await localDb.getGamesByUser("tester")).toHaveLength(2);
  });

  it("resets tilt streak after a 2-hour session gap in getOverview", async () => {
    const base = Date.UTC(2026, 0, 1, 10, 0, 0);
    // 4 losses separated by 5 hours each (> 2h session gap)
    const spacedLosses = [0, 1, 2, 3].map((i) =>
      makeGame({
        username: "tiltuser",
        chesscom_url: `https://chess.com/game/spaced-${i}`,
        end_time: new Date(base + i * 5 * 3600 * 1000).toISOString(),
        result: "loss",
        termination: "resignation",
      })
    );
    await localDb.insertGamesDeduped(spacedLosses);

    const overview = await localAnalytics.getOverview("tiltuser");
    expect(overview.total_games).toBe(4);
    expect(overview.loss_rate).toBe(100);
    expect(overview.tilt_stats["0"].games).toBe(4);
    expect(overview.tilt_stats["1"].games).toBe(0);
    expect(overview.tilt_stats["2"].games).toBe(0);
  });

  it("aggregates Study Plan openings by ECO, ignores result filter, and preserves time_class", async () => {
    const base = Date.UTC(2026, 0, 2, 12, 0, 0);
    const games: LocalGameRecord[] = [
      ...[0, 1, 2].map((i) =>
        makeGame({
          username: "ecouser",
          chesscom_url: `https://chess.com/game/c50-${i}`,
          end_time: new Date(base + i * 600_000).toISOString(),
          player_color: "white",
          result: "win",
          eco: "C50",
          opening_name: "Italian Game: Giuoco Piano",
        })
      ),
      ...[0, 1].map((i) =>
        makeGame({
          username: "ecouser",
          chesscom_url: `https://chess.com/game/b20a-${i}`,
          end_time: new Date(base + (3 + i) * 600_000).toISOString(),
          player_color: "black",
          result: "loss",
          eco: "B20",
          opening_name: "Sicilian Defense: Bowdler Attack",
        })
      ),
      ...[0, 1].map((i) =>
        makeGame({
          username: "ecouser",
          chesscom_url: `https://chess.com/game/b20b-${i}`,
          end_time: new Date(base + (5 + i) * 600_000).toISOString(),
          player_color: "black",
          result: "loss",
          eco: "B20",
          opening_name: "Sicilian Defense: Closed",
        })
      ),
    ];
    await localDb.insertGamesDeduped(games);

    const plan = await localAnalytics.getStudyPlan("ecouser", {
      time_class: "rapid",
      result: "loss",
    });

    // result: "loss" must be ignored so all 7 games contribute to winrates
    expect(plan.total_games).toBe(7);
    expect(plan.strengths.some((s) => s.eco === "C50")).toBe(true);
    const b20Weakness = plan.weaknesses.find((w) => w.eco === "B20");
    expect(b20Weakness).toBeDefined();
    expect(b20Weakness?.detail).toContain("Only 0 wins in 4 games");

    const b20Rec = plan.recommendations.find((r) => r.action_route.includes("eco=B20"));
    expect(b20Rec).toBeDefined();
    expect(b20Rec?.action_route).toContain("time_class=rapid");
  });

  it("merges Chess.com + Lichess accounts seamlessly under combined: profiles", async () => {
    expect(parseCombinedUsers("combined:joel+lichess:joel")).toEqual(["joel", "lichess:joel"]);
    const now = new Date().toISOString();
    await localDb.putPlayer({
      username: "joel",
      avatar_url: null,
      title: null,
      ratings: null,
      last_synced_at: now,
    });
    await localDb.putPlayer({
      username: "lichess:joel",
      avatar_url: null,
      title: null,
      ratings: null,
      last_synced_at: now,
    });
    await localDb.insertGamesDeduped([
      makeGame({
        username: "joel",
        chesscom_url: "https://chess.com/game/c1",
        end_time: now,
        result: "win",
      }),
      makeGame({
        username: "lichess:joel",
        chesscom_url: "https://lichess.org/l1",
        end_time: now,
        result: "loss",
      }),
    ]);

    const overview = await localAnalytics.getOverview("combined:joel+lichess:joel");
    expect(overview.total_games).toBe(2);
    expect(overview.wins).toBe(1);
    expect(overview.losses).toBe(1);
    expect(overview.win_rate).toBe(50);
  });

  it("produces annotated PGN with NAGs and eval comments", () => {
    const pgn = buildAnnotatedPgn({
      id: 42,
      chesscom_url: "https://chess.com/game/42",
      end_time: "2026-01-15T12:00:00.000Z",
      time_class: "rapid",
      time_control: "600",
      rated: true,
      player_color: "white",
      result: "loss",
      termination: "resignation",
      player_rating: 1500,
      opponent_username: "rival",
      opponent_rating: 1510,
      eco: "C50",
      opening_name: "Italian Game",
      ply_count: 2,
      chesscom_accuracy: null,
      opening_win_rate: null,
      pgn: "1. e4 e5 *",
      positions: [],
      analysis: {
        game_id: 42,
        depth: 12,
        engine_version: "Stockfish WASM",
        acpl: 45,
        accuracy: 78.5,
        opening_acpl: 45,
        middlegame_acpl: null,
        endgame_acpl: null,
        blunders: 1,
        mistakes: 0,
        inaccuracies: 0,
        evals: [
          { ply: 0, cp: 20, mate: null, best_move_uci: "e2e4", win_prob: 0.52, classification: null },
          { ply: 1, cp: 15, mate: null, best_move_uci: "e7e5", win_prob: 0.51, classification: "best" },
          { ply: 2, cp: -320, mate: null, best_move_uci: "g1f3", win_prob: 0.22, classification: "blunder" },
        ],
      },
    });
    expect(pgn).toContain('[ECO "C50"]');
    expect(pgn).toContain("??");
    expect(pgn).toContain("[%eval -3.20]");
  });
});
