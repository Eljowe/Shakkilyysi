import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, RefreshCw, Upload } from "lucide-react";
import { api } from "../api/client";
import type {
  GameFilters,
  GameSortBy,
  StudyRecommendationOut,
  SyncStatusOut,
} from "../api/types";
import PlayerNavHeader from "../components/PlayerNavHeader";
import SyncProgressBar from "../components/SyncProgressBar";
import FilterBar, { daysAgoIso } from "../components/FilterBar";
import OverviewCards from "../components/OverviewCards";
import TimeManagementCard from "../components/TimeManagementCard";
import AdvancedInsightsSection from "../components/AdvancedInsightsSection";
import ImportPanel from "../components/ImportPanel";
import { CardSkeleton, LoadingSpinner } from "../components/LoadingStates";
import RatingChart from "../components/RatingChart";
import TerminationChart from "../components/TerminationChart";
import OpeningsTable from "../components/OpeningsTable";
import GamesTable from "../components/GamesTable";
import MobileNavBar from "../components/MobileNavBar";

const RECOMMENDATION_PRIORITY_STYLES: Record<
  StudyRecommendationOut["priority"],
  string
> = {
  high: "bg-[#c33c3c]/15 text-[#f0a3a3] border-[#c33c3c]/40",
  medium: "bg-[#b58863]/15 text-[#e6c29f] border-[#b58863]/40",
  low: "bg-[#2b2925] text-[#c7c2b8] border-[#3a3731]",
};

function RecommendedNextStepBanner({
  username,
  rec,
}: {
  username: string;
  rec: StudyRecommendationOut;
}) {
  return (
    <section
      role="region"
      aria-label="Recommended next step"
      className="rounded-xl border border-[#7fa650]/40 bg-gradient-to-r from-[#7fa650]/10 to-[#1e1d1a] p-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-semibold text-[#9cc668]">
              Recommended next step
            </h2>
            <span
              className={`rounded border px-2 py-0.5 text-[10px] font-semibold capitalize ${RECOMMENDATION_PRIORITY_STYLES[rec.priority]}`}
            >
              {rec.priority} priority
            </span>
          </div>
          <p className="line-clamp-2 text-sm font-semibold leading-snug text-[#f3f1ec]">{rec.title}</p>
          <p className="line-clamp-1 text-xs text-[#9c9689]">{rec.rationale}</p>
        </div>

        <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
          <Link
            to={rec.action_route}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#7fa650] px-3.5 py-2 text-xs font-semibold text-[#161512] transition-colors hover:bg-[#91ba5e]"
          >
            <span>{rec.action_label}</span>
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
          <Link
            to={`/player/${encodeURIComponent(username)}/study-plan`}
            className="text-[11px] font-medium text-[#9c9689] transition-colors hover:text-[#9cc668]"
          >
            View full study plan
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function DashboardPage() {
  const { username = "" } = useParams();
  const cleanUser = username.trim().toLowerCase();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const [filters, setFilters] = useState<GameFilters>(() => {
    const daysParam = Number(searchParams.get("days"));
    return {
      color: searchParams.get("color") || undefined,
      time_class: searchParams.get("time_class") || undefined,
      result: searchParams.get("result") || undefined,
      eco: searchParams.get("eco") || undefined,
      date_from:
        Number.isFinite(daysParam) && daysParam > 0
          ? daysAgoIso(daysParam)
          : searchParams.get("date_from") || undefined,
      rated:
        searchParams.get("rated") === "true"
          ? true
          : searchParams.get("rated") === "false"
            ? false
            : undefined,
    };
  });
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<GameSortBy>(
    () => (searchParams.get("sort") as GameSortBy) || "newest"
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatusOut | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [loadingOlderLichess, setLoadingOlderLichess] = useState(false);
  const isLichessProfile = cleanUser.startsWith("lichess:");

  // Sync filters & sort when navigating via URL query params while already mounted
  useEffect(() => {
    const hasAnyParam = [
      "color",
      "time_class",
      "result",
      "eco",
      "days",
      "date_from",
      "rated",
      "sort",
    ].some((k) => searchParams.has(k));
    if (!hasAnyParam) return;
    const daysParam = Number(searchParams.get("days"));
    setFilters({
      color: searchParams.get("color") || undefined,
      time_class: searchParams.get("time_class") || undefined,
      result: searchParams.get("result") || undefined,
      eco: searchParams.get("eco") || undefined,
      date_from:
        Number.isFinite(daysParam) && daysParam > 0
          ? daysAgoIso(daysParam)
          : searchParams.get("date_from") || undefined,
      rated:
        searchParams.get("rated") === "true"
          ? true
          : searchParams.get("rated") === "false"
            ? false
            : undefined,
    });
    const nextSort = searchParams.get("sort") as GameSortBy | null;
    if (nextSort) setSortBy(nextSort);
    setPage(1);
  }, [searchParams]);

  const invalidatePlayerQueries = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["player", cleanUser] });
    void queryClient.invalidateQueries({ queryKey: ["overview", cleanUser] });
    void queryClient.invalidateQueries({ queryKey: ["openings", cleanUser] });
    void queryClient.invalidateQueries({ queryKey: ["games", cleanUser] });
    void queryClient.invalidateQueries({ queryKey: ["time-management", cleanUser] });
    void queryClient.invalidateQueries({ queryKey: ["advanced", cleanUser] });
    void queryClient.invalidateQueries({ queryKey: ["puzzles", cleanUser] });
  }, [queryClient, cleanUser]);

  useEffect(() => {
    let active = true;
    async function checkStatus() {
      try {
        const st = await api.getSyncStatus(cleanUser);
        if (!active) return;
        if (
          st.status !== "idle" ||
          (location.state as { autoSync?: boolean } | null)?.autoSync
        ) {
          setSyncStatus(st);
        }
      } catch {
        // ignore status poll errors
      }
    }
    if (cleanUser) void checkStatus();
    return () => {
      active = false;
    };
  }, [cleanUser, location.state]);

  async function handleSyncNow() {
    try {
      const st = await api.startSync(cleanUser);
      setSyncStatus(st);
    } catch (err) {
      setSyncStatus({
        username: cleanUser,
        status: "error",
        total_months: 0,
        synced_months: 0,
        new_games: 0,
        current_month: null,
        error: err instanceof Error ? err.message : "Failed to start sync",
      });
    }
  }

  const playerQuery = useQuery({
    queryKey: ["player", cleanUser],
    queryFn: () => api.getPlayer(cleanUser),
    enabled: Boolean(cleanUser),
    retry: false,
  });

  const overviewQuery = useQuery({
    queryKey: ["overview", cleanUser, filters],
    queryFn: () => api.getOverview(cleanUser, filters),
    enabled: Boolean(cleanUser) && playerQuery.isSuccess,
  });

  const studyPlanQuery = useQuery({
    queryKey: ["study-plan-banner", cleanUser, filters],
    queryFn: () => api.getStudyPlan(cleanUser, { ...filters, result: undefined }),
    enabled: Boolean(cleanUser && overviewQuery.data && overviewQuery.data.total_games > 0),
  });
  const rec = studyPlanQuery.data?.recommendations[0];

  const openingsQuery = useQuery({
    queryKey: ["openings", cleanUser, filters],
    queryFn: () => api.getOpenings(cleanUser, filters),
    enabled: Boolean(cleanUser) && playerQuery.isSuccess,
  });

  const gamesQuery = useQuery({
    queryKey: ["games", cleanUser, filters, page, sortBy],
    queryFn: () => api.getGames(cleanUser, filters, page, 25, sortBy),
    enabled: Boolean(cleanUser) && playerQuery.isSuccess,
  });

  const timeMgmtQuery = useQuery({
    queryKey: ["time-management", cleanUser, filters],
    queryFn: () => api.getTimeManagement(cleanUser, filters),
    enabled: Boolean(cleanUser) && playerQuery.isSuccess,
  });

  const advancedQuery = useQuery({
    queryKey: ["advanced", cleanUser, filters],
    queryFn: () => api.getAdvancedAnalytics(cleanUser, filters),
    enabled: Boolean(cleanUser) && playerQuery.isSuccess,
  });

  function updateFilters(next: GameFilters) {
    setFilters(next);
    setPage(1);
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 pb-24 sm:px-6 sm:pb-6">
      <PlayerNavHeader
        username={cleanUser}
        title={playerQuery.data?.title}
        avatarUrl={playerQuery.data?.avatar_url}
        subtitle={
          playerQuery.data
            ? `${playerQuery.data.total_games.toLocaleString()} synced games`
            : "Not synced locally yet"
        }
        rightSlot={
          <>
            {isLichessProfile && (playerQuery.data?.total_games ?? 0) > 0 && (
              <button
                type="button"
                disabled={loadingOlderLichess}
                onClick={async () => {
                  setLoadingOlderLichess(true);
                  try {
                    await api.loadOlderLichessGames(cleanUser, 300);
                    invalidatePlayerQueries();
                  } finally {
                    setLoadingOlderLichess(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-3 py-2 text-xs font-medium text-[#e5e2db] transition-colors hover:border-[#7fa650] disabled:opacity-50"
              >
                {loadingOlderLichess ? "Loading older..." : "Load older"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-3 py-2 text-xs font-medium text-[#e5e2db] transition-colors hover:border-[#7fa650]"
            >
              <Upload aria-hidden="true" className="h-3.5 w-3.5" />
              Import
            </button>
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              disabled={syncStatus?.status === "running"}
              className="inline-flex items-center gap-2 rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] transition-colors hover:bg-[#91ba5e] disabled:opacity-50"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${syncStatus?.status === "running" ? "animate-spin" : ""}`}
              />
              {syncStatus?.status === "running" ? "Syncing..." : "Sync latest"}
            </button>
          </>
        }
      />

      {importOpen && (
        <ImportPanel
          username={cleanUser}
          onImported={invalidatePlayerQueries}
          onClose={() => setImportOpen(false)}
        />
      )}

      <SyncProgressBar
        username={cleanUser}
        status={syncStatus}
        onStatusChange={setSyncStatus}
        onCompleted={invalidatePlayerQueries}
      />

      {playerQuery.isError && syncStatus?.status !== "running" ? (
        <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-8 text-center">
          <p className="text-sm text-[#d8d4cb]">
            No local archive found for <strong>{cleanUser}</strong> yet.
          </p>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#7fa650] px-5 py-2.5 text-sm font-semibold text-[#161512] hover:bg-[#91ba5e]"
          >
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            {cleanUser.startsWith("lichess:")
              ? "Download games from Lichess"
              : "Download games from Chess.com"}
          </button>
        </div>
      ) : (
        <>
          <FilterBar filters={filters} onChange={updateFilters} />

          {overviewQuery.isError && (
            <div
              role="alert"
              className="flex items-center justify-between rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-4 py-3 text-xs text-[#f0a3a3]"
            >
              <span>Could not load overview statistics.</span>
              <button
                type="button"
                onClick={() => void overviewQuery.refetch()}
                className="rounded-md border border-[#c33c3c]/50 px-2.5 py-1 font-medium text-[#f7c6c6] hover:bg-[#c33c3c]/20"
              >
                Try again
              </button>
            </div>
          )}

          {rec && <RecommendedNextStepBanner username={cleanUser} rec={rec} />}

          {overviewQuery.isLoading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <CardSkeleton heightClass="h-32" />
              <CardSkeleton heightClass="h-32" />
              <CardSkeleton heightClass="h-32" />
            </div>
          ) : overviewQuery.data ? (
            <OverviewCards overview={overviewQuery.data} />
          ) : null}

          {timeMgmtQuery.isLoading ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <CardSkeleton heightClass="h-44" />
              <CardSkeleton heightClass="h-44" />
            </div>
          ) : timeMgmtQuery.data ? (
            <TimeManagementCard
              username={cleanUser}
              data={timeMgmtQuery.data}
              onBatchCompleted={invalidatePlayerQueries}
            />
          ) : null}

          {advancedQuery.data && (
            <AdvancedInsightsSection data={advancedQuery.data} />
          )}

          {overviewQuery.isLoading ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <CardSkeleton heightClass="h-64" />
              <CardSkeleton heightClass="h-64" />
            </div>
          ) : overviewQuery.data ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <RatingChart history={overviewQuery.data.rating_history} />
              <TerminationChart breakdown={overviewQuery.data.termination_breakdown} />
            </div>
          ) : null}

          {openingsQuery.isLoading && <LoadingSpinner label="Loading opening statistics..." />}

          {openingsQuery.isError && (
            <div
              role="alert"
              className="flex items-center justify-between rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-4 py-3 text-xs text-[#f0a3a3]"
            >
              <span>Could not load opening statistics.</span>
              <button
                type="button"
                onClick={() => void openingsQuery.refetch()}
                className="rounded-md border border-[#c33c3c]/50 px-2.5 py-1 font-medium text-[#f7c6c6] hover:bg-[#c33c3c]/20"
              >
                Try again
              </button>
            </div>
          )}

          {openingsQuery.data && (
            <OpeningsTable
              openings={openingsQuery.data}
              selectedEco={filters.eco}
              onSelectEco={(eco) => updateFilters({ ...filters, eco })}
            />
          )}

          {gamesQuery.isError ? (
            <div
              role="alert"
              className="flex items-center justify-between rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-4 py-3 text-xs text-[#f0a3a3]"
            >
              <span>Could not load games list.</span>
              <button
                type="button"
                onClick={() => void gamesQuery.refetch()}
                className="rounded-md border border-[#c33c3c]/50 px-2.5 py-1 font-medium text-[#f7c6c6] hover:bg-[#c33c3c]/20"
              >
                Try again
              </button>
            </div>
          ) : (
            <GamesTable
              username={cleanUser}
              data={gamesQuery.data}
              isLoading={gamesQuery.isLoading}
              page={page}
              sortBy={sortBy}
              search={filters.search ?? ""}
              onSearchChange={(val) =>
                updateFilters({ ...filters, search: val || undefined })
              }
              onSortChange={(nextSort) => {
                setSortBy(nextSort);
                setPage(1);
              }}
              onPageChange={setPage}
            />
          )}
        </>
      )}

      <MobileNavBar username={cleanUser} />
    </div>
  );
}
