import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
} from "lucide-react";
import { api } from "../api/client";
import type { GameDetailOut, GameFilters } from "../api/types";
import FilterBar from "../components/FilterBar";
import { CardSkeleton, LoadingSpinner } from "../components/LoadingStates";
import MobileNavBar from "../components/MobileNavBar";
import PlayerNavHeader from "../components/PlayerNavHeader";
import { buildStudyExportPgn, triggerPgnDownload } from "../local/pgnExport";

const PRIORITY_STYLES: Record<"high" | "medium" | "low", string> = {
  high: "bg-[#c33c3c]/15 text-[#f0a3a3] border-[#c33c3c]/40",
  medium: "bg-[#b58863]/15 text-[#e6c29f] border-[#b58863]/40",
  low: "bg-[#2b2925] text-[#c7c2b8] border-[#3a3731]",
};

export default function StudyPlanPage() {
  const { username = "" } = useParams();
  const cleanUser = username.trim().toLowerCase();
  const [filters, setFilters] = useState<GameFilters>({});

  const planQuery = useQuery({
    queryKey: ["study-plan", cleanUser, filters],
    queryFn: () => api.getStudyPlan(cleanUser, filters),
    enabled: Boolean(cleanUser),
  });

  const plan = planQuery.data;
  const [exportingStudy, setExportingStudy] = useState(false);

  async function handleExportStudyPgn() {
    if (!plan) return;
    setExportingStudy(true);
    try {
      const leakEco = plan.weaknesses.find((w) => w.eco)?.eco ?? undefined;
      const list = await api.getGames(
        cleanUser,
        { ...filters, eco: leakEco, result: "loss" },
        1,
        8,
        "newest"
      );
      const details: GameDetailOut[] = [];
      for (const item of list.items) {
        try {
          details.push(await api.getGameDetail(item.id));
        } catch {
          // skip failed detail
        }
      }
      const pgn = buildStudyExportPgn(cleanUser, plan, details);
      triggerPgnDownload(
        `${cleanUser.replace(/[^a-z0-9_-]/gi, "_")}-study-plan.pgn`,
        pgn
      );
    } finally {
      setExportingStudy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 pb-24 sm:px-6 sm:pb-6">
      <PlayerNavHeader
        username={cleanUser}
        subtitle={
          plan
            ? `Study plan based on ${plan.total_games.toLocaleString()} games (${plan.games_analyzed_count} Stockfish-reviewed)`
            : "Strengths, weaknesses & personalized study plan"
        }
        rightSlot={
          plan && plan.total_games > 0 ? (
            <button
              type="button"
              disabled={exportingStudy}
              onClick={() => void handleExportStudyPgn()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-3 py-2 text-xs font-medium text-[#e5e2db] transition-colors hover:border-[#7fa650] disabled:opacity-50"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              {exportingStudy ? "Exporting..." : "Export PGN study"}
            </button>
          ) : undefined
        }
      />

      <FilterBar filters={filters} onChange={setFilters} hideResult />

      {planQuery.isError ? (
        <div
          role="alert"
          className="rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 p-6 text-center text-sm text-[#f0a3a3]"
        >
          <p>Could not generate your study plan.</p>
          <button
            type="button"
            onClick={() => void planQuery.refetch()}
            className="mt-3 rounded-lg border border-[#c33c3c]/50 px-3.5 py-1.5 text-xs font-medium text-[#f7c6c6]"
          >
            Try again
          </button>
        </div>
      ) : planQuery.isLoading ? (
        <div className="space-y-4">
          <LoadingSpinner label="Analyzing strengths, leaks & study plan..." />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <CardSkeleton heightClass="h-48" />
            <CardSkeleton heightClass="h-48" />
          </div>
          <CardSkeleton heightClass="h-44" />
        </div>
      ) : !plan || plan.total_games === 0 ? (
        <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-10 text-center">
          <p className="text-sm text-[#d8d4cb]">
            No games match these filters yet. Sync more games or reset your filters.
          </p>
        </div>
      ) : (
        <>
          {/* Strengths vs Weaknesses */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Strengths */}
            <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
              <div className="mb-3 flex items-center gap-2">
                <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-[#9cc668]" />
                <h2 className="text-sm font-semibold text-[#f3f1ec]">
                  Your strengths
                </h2>
              </div>

              {plan.strengths.length === 0 ? (
                <p className="py-6 text-xs text-[#8f8a80]">
                  Play or sync a few more games (or run batch Stockfish review) to surface
                  statistically clear strengths.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {plan.strengths.map((item, idx) => (
                    <li
                      key={`${item.category}-${idx}`}
                      className="rounded-lg border border-[#2b2925] bg-[#161512] p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="text-[11px] font-medium text-[#9c9689]">
                            {item.category}
                          </span>
                          <h3 className="text-sm font-semibold text-[#f3f1ec]">
                            {item.title}
                          </h3>
                        </div>
                        <span className="shrink-0 rounded bg-[#7fa650]/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-[#b4db84]">
                          {item.metric}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#a39e93]">
                        {item.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Weaknesses */}
            <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
              <div className="mb-3 flex items-center gap-2">
                <AlertTriangle aria-hidden="true" className="h-4 w-4 text-[#e06c6c]" />
                <h2 className="text-sm font-semibold text-[#f3f1ec]">
                  Biggest leaks &amp; weaknesses
                </h2>
              </div>

              {plan.weaknesses.length === 0 ? (
                <p className="py-6 text-xs text-[#8f8a80]">
                  No major leaks flagged in this sample. Try widening your filters or
                  running batch Stockfish review for deeper phase accuracy insights.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {plan.weaknesses.map((item, idx) => (
                    <li
                      key={`${item.category}-${idx}`}
                      className="rounded-lg border border-[#2b2925] bg-[#161512] p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="text-[11px] font-medium text-[#9c9689]">
                            {item.category}
                          </span>
                          <h3 className="text-sm font-semibold text-[#f3f1ec]">
                            {item.title}
                          </h3>
                        </div>
                        <span className="shrink-0 rounded bg-[#c33c3c]/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-[#f0a3a3]">
                          {item.metric}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#a39e93]">
                        {item.detail}
                      </p>
                      {item.eco && (() => {
                        const baseParams = new URLSearchParams();
                        if (item.color) baseParams.set("color", item.color);
                        baseParams.set("eco", item.eco);
                        if (filters.time_class) baseParams.set("time_class", filters.time_class);
                        if (filters.date_from) baseParams.set("date_from", filters.date_from);
                        const exploreQs = baseParams.toString();
                        const drillParams = new URLSearchParams(baseParams);
                        drillParams.set("mode", "drill");
                        const lossParams = new URLSearchParams(baseParams);
                        lossParams.set("result", "loss");
                        return (
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            <Link
                              to={`/player/${encodeURIComponent(cleanUser)}/explorer?${exploreQs}`}
                              className="rounded-md border border-[#34312b] bg-[#1e1d1a] px-2.5 py-1 text-[11px] font-medium text-[#e5e2db] hover:border-[#7fa650]"
                            >
                              Explore {item.eco}
                            </Link>
                            <Link
                              to={`/player/${encodeURIComponent(cleanUser)}/explorer?${drillParams.toString()}`}
                              className="rounded-md border border-[#7fa650]/40 bg-[#7fa650]/10 px-2.5 py-1 text-[11px] font-medium text-[#b4db84] hover:bg-[#7fa650]/20"
                            >
                              Drill {item.eco}
                            </Link>
                            <Link
                              to={`/player/${encodeURIComponent(cleanUser)}?${lossParams.toString()}`}
                              className="rounded-md border border-[#34312b] bg-[#1e1d1a] px-2.5 py-1 text-[11px] font-medium text-[#f0a3a3] hover:border-[#c33c3c]/60"
                            >
                              Review losses
                            </Link>
                          </div>
                        );
                      })()}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* What to Study Next */}
          <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-5">
            <div className="mb-4">
              <h2 className="font-display text-xl font-semibold text-[#f3f1ec]">
                What to study next
              </h2>
              <p className="text-xs text-[#9c9689]">
                Ordered by impact on your rating based on your actual results.
              </p>
            </div>

            {plan.recommendations.length === 0 ? (
              <p className="py-4 text-xs text-[#8f8a80]">
                Sync more games to generate personalized study recommendations.
              </p>
            ) : (
              <ol className="space-y-3">
                {plan.recommendations.map((rec, idx) => (
                  <li
                    key={`${rec.title}-${idx}`}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[#2b2925] bg-[#161512] p-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-semibold capitalize ${PRIORITY_STYLES[rec.priority]}`}
                        >
                          {rec.priority} priority
                        </span>
                        <h3 className="text-sm font-semibold text-[#f3f1ec]">
                          {rec.title}
                        </h3>
                      </div>
                      <p className="max-w-2xl text-xs leading-relaxed text-[#a39e93]">
                        {rec.rationale}
                      </p>
                    </div>

                    <Link
                      to={rec.action_route}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#7fa650] px-3.5 py-2 text-xs font-semibold text-[#161512] transition-colors hover:bg-[#91ba5e]"
                    >
                      <span>{rec.action_label}</span>
                      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      <MobileNavBar username={cleanUser} />
    </div>
  );
}
