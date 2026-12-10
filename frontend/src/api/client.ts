import { getApiBase, isStandaloneMode } from "./serverConfig";
import { localAnalytics } from "../local/analyticsEngine";
import {
  localImportPgn,
  localLoadOlderLichessGames,
  localSyncLichess,
  localSyncManager,
} from "../local/syncService";
import type {
  AdvancedAnalyticsOut,
  BatchAnalysisStatusOut,
  EngineAnalysisOut,
  GameDetailOut,
  GameFilters,
  GameSortBy,
  OpeningStatOut,
  OpeningTheoryOut,
  OpeningTreeOut,
  OverviewAnalyticsOut,
  PaginatedGamesOut,
  PersonalPuzzleOut,
  PlayerOut,
  RepertoireDrillOut,
  EndgameDrillOut,
  StudyPlanOut,
  SyncStatusOut,
  TimeManagementOut,
} from "./types";

function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : "";
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBase()}${url}`, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore parse errors
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export interface StreamHandle {
  close: () => void;
}

export const api = {
  getPlayer(username: string): Promise<PlayerOut> {
    if (isStandaloneMode()) return localAnalytics.getPlayer(username);
    return fetchJson(`/players/${encodeURIComponent(username)}`);
  },

  async startSync(username: string): Promise<SyncStatusOut> {
    if (isStandaloneMode()) return localSyncManager.startSync(username);
    if (username.trim().toLowerCase().startsWith("lichess:")) {
      const { imported } = await api.syncLichess(
        username,
        username.trim().slice(8),
        200
      );
      return {
        username: username.trim().toLowerCase(),
        status: "completed",
        total_months: 1,
        synced_months: 1,
        new_games: imported,
        current_month: null,
        error: null,
      };
    }
    return fetchJson(`/players/${encodeURIComponent(username)}/sync`, {
      method: "POST",
    });
  },

  getSyncStatus(username: string): Promise<SyncStatusOut> {
    if (isStandaloneMode()) return Promise.resolve(localSyncManager.getStatus(username));
    return fetchJson(`/players/${encodeURIComponent(username)}/sync/status`);
  },

  openSyncStream(
    username: string,
    onUpdate: (status: SyncStatusOut) => void,
    onError?: () => void
  ): StreamHandle {
    if (isStandaloneMode()) {
      const unsub = localSyncManager.subscribe(username, onUpdate);
      return { close: unsub };
    }
    const es = new EventSource(
      `${getApiBase()}/players/${encodeURIComponent(username)}/sync/stream`
    );
    es.addEventListener("sync", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as SyncStatusOut;
        onUpdate(parsed);
        if (parsed.status === "completed" || parsed.status === "error") {
          es.close();
        }
      } catch {
        // ignore malformed event
      }
    });
    es.onerror = () => {
      onError?.();
      es.close();
    };
    return es;
  },

  getOverview(username: string, filters: GameFilters = {}): Promise<OverviewAnalyticsOut> {
    if (isStandaloneMode()) return localAnalytics.getOverview(username, filters);
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/overview${toQuery({ ...filters })}`
    );
  },

  getOpenings(
    username: string,
    filters: GameFilters = {},
    limit = 100
  ): Promise<OpeningStatOut[]> {
    if (isStandaloneMode()) return localAnalytics.getOpenings(username, filters, limit);
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/openings${toQuery({
        ...filters,
        limit,
      })}`
    );
  },

  getGames(
    username: string,
    filters: GameFilters = {},
    page = 1,
    pageSize = 25,
    sortBy: GameSortBy = "newest"
  ): Promise<PaginatedGamesOut> {
    if (isStandaloneMode()) {
      return localAnalytics.getGames(username, filters, page, pageSize, sortBy);
    }
    return fetchJson(
      `/players/${encodeURIComponent(username)}/games${toQuery({
        ...filters,
        page,
        page_size: pageSize,
        sort_by: sortBy,
      })}`
    );
  },

  getGameDetail(gameId: number): Promise<GameDetailOut> {
    if (isStandaloneMode()) return localAnalytics.getGameDetail(gameId);
    return fetchJson(`/games/${gameId}`);
  },

  getOpeningTree(
    username: string,
    fenKey?: string,
    filters: GameFilters = {}
  ): Promise<OpeningTreeOut> {
    if (isStandaloneMode()) return localAnalytics.getOpeningTree(username, fenKey, filters);
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/opening-tree${toQuery({
        ...filters,
        fen_key: fenKey,
      })}`
    );
  },

  getTimeManagement(
    username: string,
    filters: GameFilters = {}
  ): Promise<TimeManagementOut> {
    if (isStandaloneMode()) return localAnalytics.getTimeManagement(username, filters);
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/time-management${toQuery({
        ...filters,
      })}`
    );
  },

  getOpeningTheory(
    fen: string,
    source: "lichess" | "masters" = "lichess"
  ): Promise<OpeningTheoryOut> {
    if (isStandaloneMode()) return localAnalytics.getOpeningTheory(fen, source);
    return fetchJson(`/analytics/theory${toQuery({ fen, source })}`);
  },

  getStudyPlan(username: string, filters: GameFilters = {}): Promise<StudyPlanOut> {
    if (isStandaloneMode()) return localAnalytics.getStudyPlan(username, filters);
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/study-plan${toQuery({
        ...filters,
      })}`
    );
  },

  getAdvancedAnalytics(
    username: string,
    filters: GameFilters = {}
  ): Promise<AdvancedAnalyticsOut> {
    if (isStandaloneMode()) return localAnalytics.getAdvancedAnalytics(username, filters);
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/advanced${toQuery({
        ...filters,
      })}`
    );
  },

  importPgn(
    username: string,
    pgn: string,
    playerNameOverride?: string
  ): Promise<{ imported: number; skipped: number }> {
    if (isStandaloneMode()) return localImportPgn(username, pgn, playerNameOverride);
    return fetchJson(`/players/${encodeURIComponent(username)}/import-pgn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pgn, player_name_override: playerNameOverride || null }),
    });
  },

  syncLichess(
    username: string,
    lichessUsername: string,
    maxGames = 100
  ): Promise<{ imported: number; skipped: number }> {
    if (isStandaloneMode()) return localSyncLichess(username, lichessUsername, maxGames);
    return fetchJson(`/players/${encodeURIComponent(username)}/sync-lichess`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lichess_username: lichessUsername,
        max_games: maxGames,
      }),
    });
  },

  startBatchAnalysis(
    username: string,
    limit = 10,
    depth = 14
  ): Promise<BatchAnalysisStatusOut> {
    return fetchJson(`/analysis/${encodeURIComponent(username)}/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit, depth }),
    });
  },

  getBatchStatus(username: string): Promise<BatchAnalysisStatusOut> {
    return fetchJson(`/analysis/${encodeURIComponent(username)}/status`);
  },

  openBatchStream(
    username: string,
    onUpdate: (status: BatchAnalysisStatusOut) => void,
    onError?: () => void
  ): StreamHandle {
    const es = new EventSource(
      `${getApiBase()}/analysis/${encodeURIComponent(username)}/stream`
    );
    es.addEventListener("analysis", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as BatchAnalysisStatusOut;
        onUpdate(parsed);
        if (parsed.status === "completed" || parsed.status === "error") {
          es.close();
        }
      } catch {
        // ignore malformed event
      }
    });
    es.onerror = () => {
      onError?.();
      es.close();
    };
    return es;
  },

  getPuzzles(username: string, dueOnly = false): Promise<PersonalPuzzleOut[]> {
    if (isStandaloneMode()) return localAnalytics.getPuzzles(username, dueOnly);
    return fetchJson(
      `/puzzles/${encodeURIComponent(username)}${toQuery({ due_only: dueOnly })}`
    );
  },

  loadOlderLichessGames(
    username: string,
    maxGames = 300
  ): Promise<{ imported: number; skipped: number }> {
    if (isStandaloneMode()) return localLoadOlderLichessGames(username, maxGames);
    const handle = username.trim().toLowerCase().startsWith("lichess:")
      ? username.trim().slice(8)
      : username.trim();
    return this.syncLichess(username, handle, maxGames);
  },

  getRepertoireDrills(
    username: string,
    filters: GameFilters = {},
    limit = 10
  ): Promise<RepertoireDrillOut[]> {
    return localAnalytics.getRepertoireDrills(username, filters, limit);
  },

  getEndgameDrills(username: string, limit = 12): Promise<EndgameDrillOut[]> {
    return localAnalytics.getEndgameDrills(username, limit);
  },

  recordPuzzleAttempt(puzzleId: number, solved: boolean): Promise<PersonalPuzzleOut> {
    if (isStandaloneMode()) return localAnalytics.recordPuzzleAttempt(puzzleId, solved);
    return fetchJson(`/puzzles/${puzzleId}/attempt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ solved }),
    });
  },

  listUnanalyzedGames(
    username: string,
    limit = 5
  ): Promise<
    Array<{ id: number; pgn: string; player_color: string; opponent_username: string }>
  > {
    if (isStandaloneMode()) return localAnalytics.listUnanalyzedGames(username, limit);
    return fetchJson(
      `/analysis/${encodeURIComponent(username)}/unanalyzed${toQuery({ limit })}`
    );
  },

  saveClientAnalysis(
    gameId: number,
    payload: {
      depth: number;
      engine_version: string;
      evals: Array<{
        ply: number;
        cp: number | null;
        mate: number | null;
        best_move_uci: string | null;
      }>;
    }
  ): Promise<EngineAnalysisOut> {
    if (isStandaloneMode()) return localAnalytics.saveClientAnalysis(gameId, payload);
    return fetchJson(`/analysis/${gameId}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },
};
