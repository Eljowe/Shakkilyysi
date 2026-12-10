/**
 * Lightweight typed IndexedDB persistence layer for 100% standalone
 * on-device operation (Android, iOS, Tauri Desktop, and Web).
 */

import type { EngineAnalysisOut, MoveOut, PersonalPuzzleOut } from "../api/types";

export interface LocalPlayerRecord {
  username: string;
  avatar_url: string | null;
  title: string | null;
  ratings: Record<string, unknown> | null;
  last_synced_at: string | null;
}

export interface LocalArchiveRecord {
  key: string; // `${username}:${year}-${month}`
  username: string;
  year: number;
  month: number;
  etag: string | null;
  is_complete: boolean;
  synced_at: string;
}

export interface LocalGameRecord {
  id?: number;
  username: string;
  chesscom_url: string;
  end_time: string;
  time_class: string;
  time_control: string;
  rated: boolean;
  player_color: "white" | "black";
  result: "win" | "loss" | "draw";
  termination: string;
  player_rating: number;
  opponent_username: string;
  opponent_rating: number;
  eco: string | null;
  opening_name: string | null;
  ply_count: number;
  pgn: string;
  chesscom_accuracy: number | null;
  positions: MoveOut[];
}

export interface LocalAnalysisRecord extends EngineAnalysisOut {
  reached_winning: boolean;
  reached_losing: boolean;
}

export interface LocalPuzzleRecord extends Omit<PersonalPuzzleOut, "id"> {
  id?: number;
  username: string;
}

const DB_NAME = "chess_analyzer_standalone_v1";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;
const gamesCache = new Map<string, Promise<LocalGameRecord[]>>();
let analysesCache: Promise<LocalAnalysisRecord[]> | null = null;

function invalidateGamesCache(username?: string) {
  if (username) {
    gamesCache.delete(username.toLowerCase());
  } else {
    gamesCache.clear();
  }
}

function invalidateAnalysesCache() {
  analysesCache = null;
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("players")) {
        db.createObjectStore("players", { keyPath: "username" });
      }
      if (!db.objectStoreNames.contains("sync_archives")) {
        const store = db.createObjectStore("sync_archives", { keyPath: "key" });
        store.createIndex("username", "username", { unique: false });
      }
      if (!db.objectStoreNames.contains("games")) {
        const store = db.createObjectStore("games", {
          keyPath: "id",
          autoIncrement: true,
        });
        store.createIndex("username", "username", { unique: false });
        store.createIndex("player_url", ["username", "chesscom_url"], {
          unique: true,
        });
      }
      if (!db.objectStoreNames.contains("analyses")) {
        db.createObjectStore("analyses", { keyPath: "game_id" });
      }
      if (!db.objectStoreNames.contains("puzzles")) {
        const store = db.createObjectStore("puzzles", {
          keyPath: "id",
          autoIncrement: true,
        });
        store.createIndex("username", "username", { unique: false });
        store.createIndex("game_ply", ["game_id", "ply"], { unique: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

export function parseCombinedUsers(username: string): string[] | null {
  const clean = username.trim().toLowerCase();
  if (!clean.startsWith("combined:")) return null;
  const parts = clean
    .slice("combined:".length)
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts : null;
}

export const localDb = {
  async getPlayer(username: string): Promise<LocalPlayerRecord | undefined> {
    const combined = parseCombinedUsers(username);
    if (combined) {
      const records = await Promise.all(combined.map((u) => localDb.getPlayer(u)));
      const found = records.filter((r): r is LocalPlayerRecord => Boolean(r));
      if (found.length === 0) return undefined;
      return {
        username: username.trim().toLowerCase(),
        avatar_url: found.find((r) => r.avatar_url)?.avatar_url ?? null,
        title: found.find((r) => r.title)?.title ?? null,
        ratings: found[0].ratings,
        last_synced_at:
          found
            .map((r) => r.last_synced_at)
            .filter((d): d is string => Boolean(d))
            .sort()
            .pop() ?? null,
      };
    }
    const db = await openDb();
    const tx = db.transaction("players", "readonly");
    return reqToPromise(tx.objectStore("players").get(username.toLowerCase()));
  },

  async putPlayer(player: LocalPlayerRecord): Promise<void> {
    const db = await openDb();
    const tx = db.transaction("players", "readwrite");
    await reqToPromise(tx.objectStore("players").put(player));
  },

  async getArchive(key: string): Promise<LocalArchiveRecord | undefined> {
    const db = await openDb();
    const tx = db.transaction("sync_archives", "readonly");
    return reqToPromise(tx.objectStore("sync_archives").get(key));
  },

  async putArchive(archive: LocalArchiveRecord): Promise<void> {
    const db = await openDb();
    const tx = db.transaction("sync_archives", "readwrite");
    await reqToPromise(tx.objectStore("sync_archives").put(archive));
  },

  async getGamesByUser(username: string): Promise<LocalGameRecord[]> {
    const key = username.toLowerCase();
    const combined = parseCombinedUsers(key);
    if (combined) {
      const batches = await Promise.all(combined.map((u) => localDb.getGamesByUser(u)));
      const seen = new Set<string>();
      const merged: LocalGameRecord[] = [];
      for (const batch of batches) {
        for (const g of batch) {
          if (seen.has(g.chesscom_url)) continue;
          seen.add(g.chesscom_url);
          merged.push(g);
        }
      }
      return merged;
    }
    const cached = gamesCache.get(key);
    if (cached) return cached;
    const promise = (async () => {
      const db = await openDb();
      const tx = db.transaction("games", "readonly");
      return reqToPromise(tx.objectStore("games").index("username").getAll(key));
    })();
    gamesCache.set(key, promise);
    promise.catch(() => {
      if (gamesCache.get(key) === promise) gamesCache.delete(key);
    });
    return promise;
  },

  async getGameById(id: number): Promise<LocalGameRecord | undefined> {
    const db = await openDb();
    const tx = db.transaction("games", "readonly");
    return reqToPromise(tx.objectStore("games").get(id));
  },

  async insertGamesDeduped(games: LocalGameRecord[]): Promise<number> {
    if (games.length === 0) return 0;
    const db = await openDb();
    let inserted = 0;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("games", "readwrite");
      const store = tx.objectStore("games");
      const idx = store.index("player_url");
      const seen = new Set<string>();
      for (const g of games) {
        const dedupKey = `${g.username}\0${g.chesscom_url}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        const lookup = idx.getKey([g.username, g.chesscom_url]);
        lookup.onsuccess = () => {
          if (lookup.result === undefined) {
            store.add(g);
            inserted += 1;
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to insert games"));
    });
    if (inserted > 0) {
      for (const g of games) invalidateGamesCache(g.username);
    }
    return inserted;
  },

  async getAnalysis(gameId: number): Promise<LocalAnalysisRecord | undefined> {
    const db = await openDb();
    const tx = db.transaction("analyses", "readonly");
    return reqToPromise(tx.objectStore("analyses").get(gameId));
  },

  async getAllAnalyses(): Promise<LocalAnalysisRecord[]> {
    if (analysesCache) return analysesCache;
    const promise = (async () => {
      const db = await openDb();
      const tx = db.transaction("analyses", "readonly");
      return reqToPromise(tx.objectStore("analyses").getAll());
    })();
    analysesCache = promise;
    promise.catch(() => {
      if (analysesCache === promise) analysesCache = null;
    });
    return promise;
  },

  async putAnalysis(analysis: LocalAnalysisRecord): Promise<void> {
    const db = await openDb();
    const tx = db.transaction("analyses", "readwrite");
    await reqToPromise(tx.objectStore("analyses").put(analysis));
    invalidateAnalysesCache();
  },

  async getPuzzlesByUser(username: string): Promise<LocalPuzzleRecord[]> {
    const combined = parseCombinedUsers(username);
    if (combined) {
      const batches = await Promise.all(combined.map((u) => localDb.getPuzzlesByUser(u)));
      return batches.flat();
    }
    const db = await openDb();
    const tx = db.transaction("puzzles", "readonly");
    return reqToPromise(
      tx.objectStore("puzzles").index("username").getAll(username.toLowerCase())
    );
  },

  async getPuzzleById(id: number): Promise<LocalPuzzleRecord | undefined> {
    const db = await openDb();
    const tx = db.transaction("puzzles", "readonly");
    return reqToPromise(tx.objectStore("puzzles").get(id));
  },

  async putPuzzle(puzzle: LocalPuzzleRecord): Promise<LocalPuzzleRecord> {
    const db = await openDb();
    const tx = db.transaction("puzzles", "readwrite");
    const id = await reqToPromise(tx.objectStore("puzzles").put(puzzle));
    return { ...puzzle, id: Number(id) };
  },

  async insertPuzzlesDeduped(puzzles: LocalPuzzleRecord[]): Promise<number> {
    if (puzzles.length === 0) return 0;
    const db = await openDb();
    let inserted = 0;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("puzzles", "readwrite");
      const store = tx.objectStore("puzzles");
      const idx = store.index("game_ply");
      const seen = new Set<string>();
      for (const p of puzzles) {
        const dedupKey = `${p.game_id}:${p.ply}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        const lookup = idx.getKey([p.game_id, p.ply]);
        lookup.onsuccess = () => {
          if (lookup.result === undefined) {
            store.add(p);
            inserted += 1;
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to insert puzzles"));
    });
    return inserted;
  },

  async exportBackup(): Promise<string> {
    const db = await openDb();
    const tx = db.transaction(
      ["players", "sync_archives", "games", "analyses", "puzzles"],
      "readonly"
    );
    const [players, syncArchives, games, analyses, puzzles] = await Promise.all([
      reqToPromise<LocalPlayerRecord[]>(tx.objectStore("players").getAll()),
      reqToPromise<LocalArchiveRecord[]>(tx.objectStore("sync_archives").getAll()),
      reqToPromise<LocalGameRecord[]>(tx.objectStore("games").getAll()),
      reqToPromise<LocalAnalysisRecord[]>(tx.objectStore("analyses").getAll()),
      reqToPromise<LocalPuzzleRecord[]>(tx.objectStore("puzzles").getAll()),
    ]);
    return JSON.stringify({
      version: 1,
      exported_at: new Date().toISOString(),
      players,
      sync_archives: syncArchives,
      games,
      analyses,
      puzzles,
    });
  },

  async importBackup(rawJson: string): Promise<{ players: number; games: number; puzzles: number }> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error("Invalid backup file: could not parse JSON");
    }
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("Invalid backup file: expected a JSON object");
    }
    const backup = parsed as Record<string, unknown>;
    if (backup.version !== 1) {
      throw new Error(`Invalid backup file: unsupported version ${String(backup.version)}`);
    }
    const sectionNames = ["players", "sync_archives", "games", "analyses", "puzzles"] as const;
    for (const name of sectionNames) {
      if (!Array.isArray(backup[name])) {
        throw new Error(`Invalid backup file: missing or invalid ${name} section`);
      }
    }
    const players = backup.players as LocalPlayerRecord[];
    const syncArchives = backup.sync_archives as LocalArchiveRecord[];
    const games = backup.games as LocalGameRecord[];
    const analyses = backup.analyses as LocalAnalysisRecord[];
    const puzzles = backup.puzzles as LocalPuzzleRecord[];

    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        ["players", "sync_archives", "games", "analyses", "puzzles"],
        "readwrite"
      );
      const playersStore = tx.objectStore("players");
      for (const player of players) playersStore.put(player);
      const archivesStore = tx.objectStore("sync_archives");
      for (const archive of syncArchives) archivesStore.put(archive);
      const gamesStore = tx.objectStore("games");
      for (const game of games) gamesStore.put(game);
      const analysesStore = tx.objectStore("analyses");
      for (const analysis of analyses) analysesStore.put(analysis);
      const puzzlesStore = tx.objectStore("puzzles");
      for (const puzzle of puzzles) puzzlesStore.put(puzzle);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to import backup"));
    });

    invalidateGamesCache();
    invalidateAnalysesCache();
    return { players: players.length, games: games.length, puzzles: puzzles.length };
  },

  async clearAllData(): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        ["players", "sync_archives", "games", "analyses", "puzzles"],
        "readwrite"
      );
      tx.objectStore("players").clear();
      tx.objectStore("sync_archives").clear();
      tx.objectStore("games").clear();
      tx.objectStore("analyses").clear();
      tx.objectStore("puzzles").clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to clear local data"));
    });
    invalidateGamesCache();
    invalidateAnalysesCache();
  },
};
