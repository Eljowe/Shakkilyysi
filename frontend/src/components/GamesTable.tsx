import { Link } from "react-router-dom";
import { ExternalLink, ChevronLeft, ChevronRight, Microscope, Search } from "lucide-react";
import type { GameSortBy, PaginatedGamesOut } from "../api/types";
import { preloadAnalysis } from "../App";
import { LoadingSpinner } from "./LoadingStates";

interface GamesTableProps {
  username: string;
  data?: PaginatedGamesOut;
  isLoading: boolean;
  page: number;
  sortBy: GameSortBy;
  search: string;
  onSearchChange: (search: string) => void;
  onSortChange: (sortBy: GameSortBy) => void;
  onPageChange: (page: number) => void;
}

export default function GamesTable({
  username,
  data,
  isLoading,
  page,
  sortBy,
  search,
  onSearchChange,
  onSortChange,
  onPageChange,
}: GamesTableProps) {
  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tabular-nums text-[#f3f1ec]">
          Games archive {data ? `(${data.total.toLocaleString()})` : ""}
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-52">
            <label htmlFor="games-search-input" className="sr-only">
              Search opponent or opening
            </label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#78756e]"
            />
            <input
              id="games-search-input"
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Opponent or opening..."
              className="w-full rounded-lg border border-[#34312b] bg-[#161512] py-1.5 pr-2.5 pl-8 text-xs text-[#e5e2db] placeholder-[#6b675f] focus-visible:border-[#7fa650] sm:w-52"
            />
          </div>

          <select
            aria-label="Sort games"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as GameSortBy)}
            className="flex-1 rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db] sm:flex-none"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="lowest_opening_win_rate">Lowest opening win %</option>
            <option value="highest_opening_win_rate">Highest opening win %</option>
            <option value="accuracy_asc">Lowest accuracy</option>
            <option value="opponent_rating_desc">Highest opponent rating</option>
          </select>

          {data && data.pages > 1 && (
            <div className="flex items-center gap-2 text-xs tabular-nums text-[#c7c2b8]">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
                className="rounded-lg border border-[#34312b] p-1 hover:bg-[#262420] disabled:opacity-40"
                aria-label="Previous page"
              >
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
              <span>
                Page {data.page} / {data.pages}
              </span>
              <button
                type="button"
                disabled={page >= data.pages}
                onClick={() => onPageChange(page + 1)}
                className="rounded-lg border border-[#34312b] p-1 hover:bg-[#262420] disabled:opacity-40"
                aria-label="Next page"
              >
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {isLoading ? (
        <LoadingSpinner label="Loading games archive..." />
      ) : !data || data.items.length === 0 ? (
        <div className="py-10 text-center text-xs text-[#8f8a80]">
          No games found for these filters.
        </div>
      ) : (
        <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[680px] text-left text-xs tabular-nums">
            <thead className="border-b border-[#2b2925] text-[#9c9689]">
              <tr>
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Mode</th>
                <th className="py-2 pr-3 font-medium">Color</th>
                <th className="py-2 pr-3 font-medium">Opponent</th>
                <th className="py-2 pr-3 font-medium">Opening</th>
                <th className="py-2 pr-3 font-medium">Result</th>
                <th className="py-2 pr-3 text-right font-medium">Acc %</th>
                <th className="py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#282622]">
              {data.items.map((g) => (
                <tr key={g.id} className="hover:bg-[#24221e]">
                  <td className="py-2.5 pr-3 whitespace-nowrap text-[#9c9689]">
                    {new Date(g.end_time).toLocaleDateString()}
                  </td>
                  <td className="py-2.5 pr-3 capitalize text-[#d8d4cb]">{g.time_class}</td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        g.player_color === "white"
                          ? "bg-[#f0ede6] text-[#161512]"
                          : "bg-[#2b2925] text-[#f0ede6] ring-1 ring-[#4b473e]"
                      }`}
                    >
                      {g.player_color}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="font-medium text-[#f3f1ec]">{g.opponent_username}</span>{" "}
                    <span className="text-[#8f8a80]">({g.opponent_rating})</span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-1.5">
                      {g.eco && (
                        <span className="font-mono text-[11px] text-[#b4db84]">{g.eco}</span>
                      )}
                      <span className="max-w-[200px] truncate text-[#c7c2b8]">
                        {g.opening_name ?? "—"}
                      </span>
                      {g.opening_win_rate !== null && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            g.opening_win_rate < 45
                              ? "bg-[#c33c3c]/15 text-[#f0a3a3]"
                              : g.opening_win_rate >= 55
                                ? "bg-[#7fa650]/15 text-[#b4db84]"
                                : "bg-[#2b2925] text-[#9c9689]"
                          }`}
                          title="Your overall win % in this opening"
                        >
                          {g.opening_win_rate.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                        g.result === "win"
                          ? "bg-[#7fa650]/15 text-[#b4db84]"
                          : g.result === "loss"
                            ? "bg-[#c33c3c]/15 text-[#f0a3a3]"
                            : "bg-[#2b2925] text-[#c7c2b8]"
                      }`}
                    >
                      {g.result}
                      <span className="font-normal opacity-80">· {g.termination}</span>
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right text-[#c7c2b8]">
                    {g.chesscom_accuracy !== null ? `${g.chesscom_accuracy.toFixed(1)}%` : "—"}
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      <Link
                        to={`/player/${encodeURIComponent(username)}/game/${g.id}`}
                        onPointerDown={() => void preloadAnalysis()}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md bg-[#7fa650]/15 px-2.5 py-1 text-[11px] font-medium text-[#b4db84] transition-colors hover:bg-[#7fa650]/25"
                        title="Open in Analysis Board"
                      >
                        <Microscope aria-hidden="true" className="h-3 w-3" />
                        Analyze
                      </Link>
                      <a
                        href={g.chesscom_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center text-[#8f8a80] hover:text-[#b4db84]"
                        aria-label={`Open game against ${g.opponent_username} on Chess.com`}
                      >
                        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ul className="space-y-2.5 md:hidden">
          {data.items.map((g) => (
            <li
              key={g.id}
              className="rounded-lg border border-[#2b2925] bg-[#161512] p-3 text-xs tabular-nums"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`inline-block shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold capitalize ${
                      g.player_color === "white"
                        ? "bg-[#f0ede6] text-[#161512]"
                        : "bg-[#2b2925] text-[#f0ede6] ring-1 ring-[#4b473e]"
                    }`}
                  >
                    {g.player_color}
                  </span>
                  <span className="min-w-0 truncate font-semibold text-[#f3f1ec]">
                    {g.opponent_username}
                  </span>
                  <span className="shrink-0 text-[#8f8a80]">({g.opponent_rating})</span>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                    g.result === "win"
                      ? "bg-[#7fa650]/15 text-[#b4db84]"
                      : g.result === "loss"
                        ? "bg-[#c33c3c]/15 text-[#f0a3a3]"
                        : "bg-[#2b2925] text-[#c7c2b8]"
                  }`}
                >
                  {g.result}
                  <span className="font-normal opacity-80">· {g.termination}</span>
                </span>
              </div>

              <div className="mt-2 flex items-center gap-1.5">
                {g.eco && (
                  <span className="shrink-0 font-mono text-[11px] text-[#b4db84]">{g.eco}</span>
                )}
                <span className="min-w-0 flex-1 truncate text-[#c7c2b8]">
                  {g.opening_name ?? "—"}
                </span>
                {g.opening_win_rate !== null && (
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      g.opening_win_rate < 45
                        ? "bg-[#c33c3c]/15 text-[#f0a3a3]"
                        : g.opening_win_rate >= 55
                          ? "bg-[#7fa650]/15 text-[#b4db84]"
                          : "bg-[#2b2925] text-[#9c9689]"
                    }`}
                    title="Your overall win % in this opening"
                  >
                    {g.opening_win_rate.toFixed(1)}%
                  </span>
                )}
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#24221e] pt-2">
                <div className="min-w-0 truncate text-[11px] text-[#9c9689]">
                  {new Date(g.end_time).toLocaleDateString()}
                  {" · "}
                  <span className="capitalize">{g.time_class}</span>
                  {g.chesscom_accuracy !== null && (
                    <>
                      {" · "}
                      <span>{g.chesscom_accuracy.toFixed(1)}% acc</span>
                    </>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Link
                    to={`/player/${encodeURIComponent(username)}/game/${g.id}`}
                    onPointerDown={() => void preloadAnalysis()}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-[#7fa650]/15 px-2.5 py-1 text-[11px] font-medium text-[#b4db84] transition-colors hover:bg-[#7fa650]/25"
                    title="Open in Analysis Board"
                  >
                    <Microscope aria-hidden="true" className="h-3 w-3" />
                    Analyze
                  </Link>
                  <a
                    href={g.chesscom_url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-h-[36px] min-w-[36px] items-center justify-center text-[#8f8a80] hover:text-[#b4db84]"
                    aria-label={`Open game against ${g.opponent_username} on Chess.com`}
                  >
                    <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </li>
          ))}
        </ul>
        </>
      )}
    </section>
  );
}
