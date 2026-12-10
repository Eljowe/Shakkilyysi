import { useMemo, useState } from "react";
import type { OpeningStatOut } from "../api/types";

interface OpeningsTableProps {
  openings: OpeningStatOut[];
  selectedEco?: string;
  onSelectEco: (eco: string | undefined) => void;
}

type OpeningSort =
  | "games_desc"
  | "win_rate_asc"
  | "win_rate_desc"
  | "tpr_desc"
  | "tpr_asc"
  | "opp_desc";

export default function OpeningsTable({
  openings,
  selectedEco,
  onSelectEco,
}: OpeningsTableProps) {
  const [colorTab, setColorTab] = useState<"all" | "white" | "black">("all");
  const [sortBy, setSortBy] = useState<OpeningSort>("games_desc");
  const [minGames, setMinGames] = useState<number>(1);

  const rows = useMemo(() => {
    return openings
      .filter((o) => (colorTab === "all" ? true : o.player_color === colorTab))
      .filter((o) => o.games >= minGames)
      .sort((a, b) => {
        if (sortBy === "win_rate_asc") return a.win_rate - b.win_rate || b.games - a.games;
        if (sortBy === "win_rate_desc") return b.win_rate - a.win_rate || b.games - a.games;
        if (sortBy === "tpr_desc")
          return (b.performance_rating ?? 0) - (a.performance_rating ?? 0);
        if (sortBy === "tpr_asc")
          return (a.performance_rating ?? 9999) - (b.performance_rating ?? 9999);
        if (sortBy === "opp_desc") return b.avg_opponent_rating - a.avg_opponent_rating;
        return b.games - a.games;
      })
      .slice(0, 30);
  }, [openings, colorTab, sortBy, minGames]);

  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#f3f1ec]">Opening performance</h2>
          <p className="text-xs text-[#9c9689]">
            Select an opening to filter the games archive by its ECO code.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#161512] p-0.5 ring-1 ring-[#2e2c27]">
            {(["all", "white", "black"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setColorTab(tab)}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  colorTab === tab
                    ? "bg-[#7fa650]/20 text-[#b4db84]"
                    : "text-[#9c9689] hover:text-[#edebe6]"
                }`}
              >
                {tab === "all" ? "All" : `As ${tab}`}
              </button>
            ))}
          </div>

          <select
            aria-label="Minimum games"
            value={minGames}
            onChange={(e) => setMinGames(Number(e.target.value))}
            className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db]"
          >
            <option value={1}>Min 1 game</option>
            <option value={3}>Min 3 games</option>
            <option value={5}>Min 5 games</option>
            <option value={10}>Min 10 games</option>
          </select>

          <select
            aria-label="Sort openings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as OpeningSort)}
            className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db]"
          >
            <option value="games_desc">Most games</option>
            <option value="win_rate_asc">Lowest win %</option>
            <option value="win_rate_desc">Highest win %</option>
            <option value="tpr_asc">Lowest perf rating</option>
            <option value="tpr_desc">Highest perf rating</option>
            <option value="opp_desc">Highest avg opp</option>
          </select>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="py-8 text-center text-xs text-[#8f8a80]">
          No openings match the current filters.
        </p>
      ) : (
        <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[600px] text-left text-xs tabular-nums">
            <thead className="border-b border-[#2b2925] text-[#9c9689]">
              <tr>
                <th className="py-2 pr-3 font-medium">Color</th>
                <th className="py-2 pr-3 font-medium">Opening</th>
                <th className="py-2 pr-3 text-right font-medium">Games</th>
                <th className="py-2 pr-3 font-medium">Win / Draw / Loss</th>
                <th className="py-2 pr-3 text-right font-medium">Perf (TPR)</th>
                <th className="py-2 text-right font-medium">Avg opp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#282622]">
              {rows.map((row, idx) => {
                const isSelected = Boolean(row.eco && selectedEco === row.eco);
                return (
                  <tr
                    key={`${row.player_color}-${row.eco ?? "none"}-${row.opening_name ?? idx}`}
                    className={isSelected ? "bg-[#7fa650]/10" : "hover:bg-[#24221e]"}
                  >
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          row.player_color === "white"
                            ? "bg-[#f0ede6] text-[#161512]"
                            : "bg-[#2b2925] text-[#f0ede6] ring-1 ring-[#4b473e]"
                        }`}
                      >
                        {row.player_color}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        disabled={!row.eco}
                        onClick={() =>
                          onSelectEco(row.eco ? (isSelected ? undefined : row.eco) : undefined)
                        }
                        className="flex max-w-md items-center gap-2 rounded text-left transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7fa650] disabled:cursor-default"
                      >
                        {row.eco && (
                          <span className="rounded bg-[#2b2925] px-1.5 py-0.5 font-mono text-[11px] text-[#b4db84]">
                            {row.eco}
                          </span>
                        )}
                        <span className="truncate font-medium text-[#edebe6]">
                          {row.opening_name ?? "Unknown opening"}
                        </span>
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-[#f3f1ec]">
                      {row.games}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="flex h-2 w-28 overflow-hidden rounded-full bg-[#2b2925]">
                          <div
                            className="bg-[#7fa650]"
                            style={{ width: `${row.win_rate}%` }}
                          />
                          <div
                            className="bg-[#78756e]"
                            style={{ width: `${row.draw_rate}%` }}
                          />
                          <div
                            className="bg-[#c33c3c]"
                            style={{ width: `${row.loss_rate}%` }}
                          />
                        </div>
                        <span className="whitespace-nowrap text-[11px] text-[#c7c2b8]">
                          <span className="text-[#9cc668]">
                            {row.win_rate.toFixed(1)}%
                          </span>
                          {" / "}
                          <span className="text-[#9c9689]">
                            {row.draw_rate.toFixed(1)}%
                          </span>
                          {" / "}
                          <span className="text-[#e06c6c]">
                            {row.loss_rate.toFixed(1)}%
                          </span>
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono font-semibold text-[#edebe6]">
                      {row.performance_rating ?? "—"}
                    </td>
                    <td className="py-2.5 text-right text-[#c7c2b8]">
                      {Math.round(row.avg_opponent_rating)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <ul className="space-y-2 md:hidden">
          {rows.map((row, idx) => {
            const isSelected = Boolean(row.eco && selectedEco === row.eco);
            return (
              <li key={`${row.player_color}-${row.eco ?? "none"}-${row.opening_name ?? idx}`}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  disabled={!row.eco}
                  onClick={() =>
                    onSelectEco(row.eco ? (isSelected ? undefined : row.eco) : undefined)
                  }
                  className={`w-full rounded-lg border p-3 text-left transition-colors tabular-nums disabled:cursor-default ${
                    isSelected
                      ? "border-[#7fa650] bg-[#7fa650]/10"
                      : "border-[#2b2925] bg-[#161512] hover:border-[#3d3a33]"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        className={`inline-block shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold capitalize ${
                          row.player_color === "white"
                            ? "bg-[#f0ede6] text-[#161512]"
                            : "bg-[#2b2925] text-[#f0ede6] ring-1 ring-[#4b473e]"
                        }`}
                      >
                        {row.player_color}
                      </span>
                      {row.eco && (
                        <span className="shrink-0 rounded bg-[#2b2925] px-1.5 py-0.5 font-mono text-[11px] text-[#b4db84]">
                          {row.eco}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate font-medium text-[#edebe6]">
                        {row.opening_name ?? "Unknown opening"}
                      </span>
                    </span>
                    <span className="block shrink-0 text-right">
                      <span
                        className={`font-semibold ${
                          row.win_rate >= 55
                            ? "text-[#9cc668]"
                            : row.win_rate <= 45
                              ? "text-[#e06c6c]"
                              : "text-[#f3f1ec]"
                        }`}
                      >
                        {row.win_rate.toFixed(1)}%
                      </span>
                      <span className="ml-1 text-[11px] text-[#9c9689]">{row.games}g</span>
                    </span>
                  </span>

                  <span className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[#2b2925]">
                    <span className="block bg-[#7fa650]" style={{ width: `${row.win_rate}%` }} />
                    <span className="block bg-[#78756e]" style={{ width: `${row.draw_rate}%` }} />
                    <span className="block bg-[#c33c3c]" style={{ width: `${row.loss_rate}%` }} />
                  </span>

                  <span className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="whitespace-nowrap text-[#c7c2b8]">
                      <span className="text-[#9cc668]">{row.win_rate.toFixed(1)}%</span>
                      {" / "}
                      <span className="text-[#9c9689]">{row.draw_rate.toFixed(1)}%</span>
                      {" / "}
                      <span className="text-[#e06c6c]">{row.loss_rate.toFixed(1)}%</span>
                    </span>
                    <span className="shrink-0 text-right text-[#9c9689]">
                      TPR{" "}
                      <span className="font-mono text-[#edebe6]">
                        {row.performance_rating ?? "—"}
                      </span>
                      <span className="ml-2">
                        Opp {Math.round(row.avg_opponent_rating)}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        </>
      )}
    </section>
  );
}
