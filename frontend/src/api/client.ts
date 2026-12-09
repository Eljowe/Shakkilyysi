import { getApiBase } from "./serverConfig";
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

export const api = {
  getPlayer(username: string): Promise<PlayerOut> {
    return fetchJson(`/players/${encodeURIComponent(username)}`);
  },

  startSync(username: string): Promise<SyncStatusOut> {
    return fetchJson(`/players/${encodeURIComponent(username)}/sync`, {
      method: "POST",
    });
  },

  getSyncStatus(username: string): Promise<SyncStatusOut> {
    return fetchJson(`/players/${encodeURIComponent(username)}/sync/status`);
  },

  openSyncStream(
    username: string,
    onUpdate: (status: SyncStatusOut) => void,
    onError?: () => void
  ): EventSource {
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
    return fetchJson(
      `/analytics/${encodeURIComponent(username)}/overview${toQuery({ ...filters })}`
    );
  },

  getOpenings(
    username: string,
    filters: GameFilters = {},
    limit = 100
  ): Promise<OpeningStatOut[]> {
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
    return fetchJson(`/games/${gameId}`);
  },

  getOpeningTree(
    username: string,
    fenKey?: string,
    filters: GameFilters = {}
  ): Promise<OpeningTreeOut> {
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
    return fetchJson(`/analytics/theory${toQuery({ fen, source })}`);
  },

  getStudyPlan(
    username: string,
    filters: GameFilters = {}
  ): Promise<StudyPlanOut> {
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
  ): EventSource {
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
    return fetchJson(
      `/puzzles/${encodeURIComponent(username)}${toQuery({ due_only: dueOnly })}`
    );
  },

  recordPuzzleAttempt(puzzleId: number, solved: boolean): Promise<PersonalPuzzleOut> {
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
    return fetchJson(`/analysis/${gameId}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },
};
