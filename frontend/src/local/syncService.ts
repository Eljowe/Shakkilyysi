import type { SyncStatusOut } from "../api/types";
import { localDb, parseCombinedUsers, type LocalGameRecord } from "./db";
import {
  extractPositionsFromPgn,
  normalizeTermination,
  parseChessComGame,
} from "./pgnParser";

type StatusListener = (status: SyncStatusOut) => void;

const ARCHIVE_RE = /\/games\/(\d{4})\/(\d{2})\/?$/;

async function fetchJsonWithRetry(url: string, maxRetries = 3): Promise<unknown> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetch(url);
    } catch {
      if (attempt === maxRetries) {
        throw new Error(
          "Could not reach Chess.com. Check your internet connection and try again."
        );
      }
      await new Promise((r) => setTimeout(r, Math.min(800 * 2 ** attempt, 4000)));
      continue;
    }
    if (res.status === 404) {
      throw new Error("Player not found on Chess.com. Double-check the username spelling.");
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt === maxRetries) {
        throw new Error(`Chess.com is rate-limiting requests (HTTP ${res.status}). Try again in a moment.`);
      }
      await new Promise((r) => setTimeout(r, Math.min(800 * 2 ** attempt, 5000)));
      continue;
    }
    if (!res.ok) {
      throw new Error(`Chess.com returned HTTP ${res.status}`);
    }
    return res.json();
  }
  throw new Error("Max retries exceeded");
}

class LocalSyncManager {
  private statuses = new Map<string, SyncStatusOut>();
  private running = new Set<string>();
  private listeners = new Map<string, Set<StatusListener>>();

  getStatus(username: string): SyncStatusOut {
    const key = username.trim().toLowerCase();
    const existing = this.statuses.get(key);
    if (existing) return { ...existing };
    return {
      username: key,
      status: "idle",
      total_months: 0,
      synced_months: 0,
      new_games: 0,
      current_month: null,
      error: null,
    };
  }

  subscribe(username: string, fn: StatusListener): () => void {
    const key = username.trim().toLowerCase();
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(fn);
    fn(this.getStatus(key));
    return () => {
      set?.delete(fn);
    };
  }

  private emit(status: SyncStatusOut) {
    this.statuses.set(status.username, { ...status });
    const set = this.listeners.get(status.username);
    if (set) {
      for (const fn of set) {
        fn({ ...status });
      }
    }
  }

  async startSync(username: string): Promise<SyncStatusOut> {
    const key = username.trim().toLowerCase();
    if (this.running.has(key)) {
      return this.getStatus(key);
    }
    this.running.add(key);
    const initial: SyncStatusOut = {
      username: key,
      status: "running",
      total_months: 0,
      synced_months: 0,
      new_games: 0,
      current_month: null,
      error: null,
    };
    this.emit(initial);
    void this.runSync(key, initial);
    return { ...initial };
  }

  private async runSync(key: string, status: SyncStatusOut): Promise<void> {
    const combined = parseCombinedUsers(key);
    if (combined) {
      try {
        status.total_months = combined.length;
        status.synced_months = 0;
        let totalNew = 0;
        for (const sub of combined) {
          status.current_month = sub.startsWith("lichess:") ? `Lichess: ${sub.slice(8)}` : `Chess.com: ${sub}`;
          this.emit(status);
          const subStatus: SyncStatusOut = {
            username: sub,
            status: "running",
            total_months: 0,
            synced_months: 0,
            new_games: 0,
            current_month: null,
            error: null,
          };
          await this.runSync(sub, subStatus);
          totalNew += subStatus.new_games;
          status.synced_months += 1;
          status.new_games = totalNew;
          this.emit(status);
        }
        status.status = "completed";
        status.current_month = null;
        this.emit(status);
      } catch (err) {
        status.status = "error";
        status.error = err instanceof Error ? err.message : "Combined sync failed";
        this.emit(status);
      } finally {
        this.running.delete(key);
      }
      return;
    }

    if (key.startsWith("lichess:")) {
      await this.runLichessSync(key, key.slice("lichess:".length), status);
      return;
    }

    const now = new Date();
    const nowYear = now.getUTCFullYear();
    const nowMonth = now.getUTCMonth() + 1;

    try {
      const profile = (await fetchJsonWithRetry(
        `https://api.chess.com/pub/player/${encodeURIComponent(key)}`
      )) as Record<string, unknown>;

      let stats: Record<string, unknown> | null = null;
      try {
        stats = (await fetchJsonWithRetry(
          `https://api.chess.com/pub/player/${encodeURIComponent(key)}/stats`
        )) as Record<string, unknown>;
      } catch {
        stats = null;
      }

      await localDb.putPlayer({
        username: key,
        avatar_url: typeof profile.avatar === "string" ? profile.avatar : null,
        title: typeof profile.title === "string" ? profile.title : null,
        ratings: stats,
        last_synced_at: now.toISOString(),
      });

      const archivesPayload = (await fetchJsonWithRetry(
        `https://api.chess.com/pub/player/${encodeURIComponent(key)}/games/archives`
      )) as { archives?: string[] };
      const archives = Array.isArray(archivesPayload.archives)
        ? archivesPayload.archives
        : [];

      status.total_months = archives.length;
      this.emit(status);

      for (const archiveUrl of archives) {
        const match = archiveUrl.match(ARCHIVE_RE);
        if (!match) continue;
        const year = Number(match[1]);
        const month = Number(match[2]);
        const archiveKey = `${key}:${year}-${String(month).padStart(2, "0")}`;
        const isPast = year < nowYear || (year === nowYear && month < nowMonth);
        status.current_month = `${year}-${String(month).padStart(2, "0")}`;

        const cached = await localDb.getArchive(archiveKey);
        if (cached?.is_complete && isPast) {
          status.synced_months += 1;
          this.emit(status);
          continue;
        }

        const monthPayload = (await fetchJsonWithRetry(archiveUrl)) as {
          games?: Record<string, unknown>[];
        };
        const rawGames = Array.isArray(monthPayload.games) ? monthPayload.games : [];

        const parsed: LocalGameRecord[] = [];
        for (const raw of rawGames) {
          const g = parseChessComGame(raw, key);
          if (g) parsed.push(g);
        }

        const inserted = await localDb.insertGamesDeduped(parsed);
        status.new_games += inserted;

        await localDb.putArchive({
          key: archiveKey,
          username: key,
          year,
          month,
          etag: null,
          is_complete: isPast,
          synced_at: new Date().toISOString(),
        });

        status.synced_months += 1;
        this.emit(status);
      }

      status.status = "completed";
      status.current_month = null;
      this.emit(status);
    } catch (err) {
      status.status = "error";
      status.error = err instanceof Error ? err.message : "Sync failed";
      status.current_month = null;
      this.emit(status);
    } finally {
      this.running.delete(key);
    }
  }

  private async runLichessSync(
    key: string,
    handle: string,
    status: SyncStatusOut
  ): Promise<void> {
    try {
      const res = await fetch(
        `https://lichess.org/api/user/${encodeURIComponent(handle)}`,
        { headers: { Accept: "application/json" } }
      );
      if (res.status === 404) {
        throw new Error(
          "Player not found on Lichess. Double-check the username spelling."
        );
      }
      if (!res.ok) {
        throw new Error(`Lichess API returned HTTP ${res.status}`);
      }

      const profile = (await res.json()) as {
        title?: string | null;
        perfs?: Record<string, { rating?: number } | undefined>;
      };

      const ratings: Record<string, unknown> = {};
      for (const tc of ["bullet", "blitz", "rapid", "classical"] as const) {
        const rating = profile.perfs?.[tc]?.rating;
        if (typeof rating === "number") {
          ratings[tc] = { last: { rating } };
        }
      }

      await localDb.putPlayer({
        username: key,
        avatar_url: null,
        title: typeof profile.title === "string" ? profile.title : null,
        ratings,
        last_synced_at: new Date().toISOString(),
      });

      const games = await localDb.getGamesByUser(key);
      let latestMs = -Infinity;
      for (const game of games) {
        const ts = Date.parse(game.end_time);
        if (Number.isFinite(ts) && ts > latestMs) latestMs = ts;
      }
      const sinceMs = Number.isFinite(latestMs) ? latestMs + 1 : undefined;

      status.status = "running";
      status.total_months = 1;
      status.synced_months = 0;
      status.current_month = "Lichess games";
      status.error = null;
      this.emit(status);

      const { imported } = await localSyncLichess(key, handle, 300, sinceMs);

      status.status = "completed";
      status.total_months = 1;
      status.synced_months = 1;
      status.new_games = imported;
      status.current_month = null;
      status.error = null;
      this.emit(status);
    } catch (err) {
      status.status = "error";
      status.error =
        err instanceof Error ? err.message : "Lichess sync failed";
      status.current_month = null;
      this.emit(status);
    } finally {
      this.running.delete(key);
    }
  }
}

export const localSyncManager = new LocalSyncManager();

export async function localImportPgn(
  username: string,
  pgnText: string,
  playerNameOverride?: string
): Promise<{ imported: number; skipped: number }> {
  const key = username.trim().toLowerCase();
  const target = (playerNameOverride || key).trim().toLowerCase();

  const existingPlayer = await localDb.getPlayer(key);
  if (!existingPlayer) {
    await localDb.putPlayer({
      username: key,
      avatar_url: null,
      title: null,
      ratings: null,
      last_synced_at: new Date().toISOString(),
    });
  }

  // Split multi-game PGNs on [Event "..."] boundaries
  const chunks = pgnText
    .split(/(?=\[Event\s+")/g)
    .map((c) => c.trim())
    .filter(Boolean);

  const records: LocalGameRecord[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const { positions, plyCount, headers } = extractPositionsFromPgn(chunk, "600");
    if (plyCount === 0 && !headers.Event) continue;

    const wName = (headers.White || "White").trim();
    const bName = (headers.Black || "Black").trim();
    const isBlack = bName.toLowerCase() === target && wName.toLowerCase() !== target;
    const playerColor: "white" | "black" = isBlack ? "black" : "white";
    const opponent = isBlack ? wName : bName;

    const resHdr = (headers.Result || "*").trim();
    const result: "win" | "loss" | "draw" =
      resHdr === "1-0"
        ? playerColor === "white"
          ? "win"
          : "loss"
        : resHdr === "0-1"
          ? playerColor === "black"
            ? "win"
            : "loss"
          : "draw";

    const dateStr = (headers.UTCDate || headers.Date || "").replace(/\?/g, "01").replace(/\./g, "-");
    const parsedDate = Date.parse(dateStr);
    const endTime = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString()
      : new Date().toISOString();

    const hashKey = `pgn://local/${key}/${chunk.length}-${i}-${wName}-${bName}-${headers.Date ?? ""}`;
    records.push({
      username: key,
      chesscom_url: headers.Link?.startsWith("http") ? headers.Link : hashKey,
      end_time: endTime,
      time_class: "pgn",
      time_control: headers.TimeControl || "600",
      rated: true,
      player_color: playerColor,
      result,
      termination: "other",
      player_rating: Number(headers[playerColor === "white" ? "WhiteElo" : "BlackElo"] ?? 0) || 0,
      opponent_username: opponent,
      opponent_rating: Number(headers[playerColor === "white" ? "BlackElo" : "WhiteElo"] ?? 0) || 0,
      eco: headers.ECO || null,
      opening_name: headers.Opening || null,
      ply_count: plyCount,
      pgn: chunk,
      chesscom_accuracy: null,
      positions,
    });
  }

  const imported = await localDb.insertGamesDeduped(records);
  return { imported, skipped: records.length - imported };
}

export async function localSyncLichess(
  username: string,
  lichessUsername: string,
  maxGames = 100,
  sinceMs?: number,
  untilMs?: number
): Promise<{ imported: number; skipped: number }> {
  const key = username.trim().toLowerCase();
  const liUser = lichessUsername.trim().toLowerCase();
  const existingPlayer = await localDb.getPlayer(key);
  if (!existingPlayer) {
    await localDb.putPlayer({
      username: key,
      avatar_url: null,
      title: null,
      ratings: null,
      last_synced_at: new Date().toISOString(),
    });
  }

  const sinceQs =
    typeof sinceMs === "number" && Number.isFinite(sinceMs) ? `&since=${sinceMs}` : "";
  const untilQs =
    typeof untilMs === "number" && Number.isFinite(untilMs) ? `&until=${untilMs}` : "";
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(liUser)}?max=${maxGames}&pgnInJson=true&clocks=true&opening=true&perfType=bullet,blitz,rapid,classical${sinceQs}${untilQs}`;
  const res = await fetch(url, { headers: { Accept: "application/x-ndjson" } });
  if (!res.ok) {
    throw new Error(`Lichess API returned HTTP ${res.status}`);
  }
  const text = await res.text();
  const lines = text.split("\n").filter((l) => l.trim());
  const records: LocalGameRecord[] = [];

  for (const line of lines) {
    try {
      const item = JSON.parse(line) as Record<string, unknown>;
      if (item.variant && item.variant !== "standard") continue;
      const gid = String(item.id ?? "");
      if (!gid) continue;

      const players = (item.players as Record<string, Record<string, unknown>>) ?? {};
      const wInfo = players.white ?? {};
      const bInfo = players.black ?? {};
      const wName = String(((wInfo.user as Record<string, unknown>)?.name) ?? "White");
      const bName = String(((bInfo.user as Record<string, unknown>)?.name) ?? "Black");
      const isBlack = bName.toLowerCase() === liUser;
      const playerColor: "white" | "black" = isBlack ? "black" : "white";

      const winner = item.winner as string | undefined;
      const result: "win" | "loss" | "draw" = !winner
        ? "draw"
        : winner === playerColor
          ? "win"
          : "loss";

      const statusStr = String(item.status ?? "other");
      const termMap: Record<string, string> = {
        mate: "checkmate",
        resign: "resignation",
        outoftime: "timeout",
        draw: "draw_agreement",
        stalemate: "stalemate",
      };
      const termination = termMap[statusStr] ?? normalizeTermination(statusStr);
      const clock = (item.clock as { initial?: number; increment?: number }) ?? {};
      const tc = `${clock.initial ?? 600}+${clock.increment ?? 0}`;
      const pgn = String(item.pgn ?? "");
      const { positions, plyCount } = extractPositionsFromPgn(pgn, tc);
      const opening = (item.opening as { eco?: string; name?: string }) ?? {};
      const ts = Number(item.lastMoveAt ?? item.createdAt ?? Date.now());

      records.push({
        username: key,
        chesscom_url: `https://lichess.org/${gid}`,
        end_time: new Date(ts).toISOString(),
        time_class: String(item.speed ?? "rapid"),
        time_control: tc,
        rated: Boolean(item.rated ?? true),
        player_color: playerColor,
        result,
        termination,
        player_rating: Number(isBlack ? bInfo.rating : wInfo.rating) || 0,
        opponent_username: isBlack ? wName : bName,
        opponent_rating: Number(isBlack ? wInfo.rating : bInfo.rating) || 0,
        eco: opening.eco ?? null,
        opening_name: opening.name ?? null,
        ply_count: plyCount,
        pgn,
        chesscom_accuracy: null,
        positions,
      });
    } catch {
      // skip malformed NDJSON line
    }
  }

  const imported = await localDb.insertGamesDeduped(records);
  return { imported, skipped: records.length - imported };
}

export async function localLoadOlderLichessGames(
  username: string,
  maxGames = 300
): Promise<{ imported: number; skipped: number }> {
  const key = username.trim().toLowerCase();
  const handle = key.startsWith("lichess:") ? key.slice("lichess:".length) : key;
  const existing = await localDb.getGamesByUser(key);
  let oldestMs: number | undefined;
  for (const g of existing) {
    const ts = Date.parse(g.end_time);
    if (Number.isFinite(ts) && (oldestMs === undefined || ts < oldestMs)) {
      oldestMs = ts;
    }
  }
  const untilMs = oldestMs !== undefined ? Math.max(0, oldestMs - 1) : undefined;
  return localSyncLichess(key, handle, maxGames, undefined, untilMs);
}
