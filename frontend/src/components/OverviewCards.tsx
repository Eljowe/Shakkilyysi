import type { OverviewAnalyticsOut } from "../api/types";

interface OverviewCardsProps {
  overview: OverviewAnalyticsOut;
}

function pct(val: number): string {
  return `${val.toFixed(1)}%`;
}

export default function OverviewCards({ overview }: OverviewCardsProps) {
  const white = overview.color_split["white"];
  const black = overview.color_split["black"];
  const tiltEntries = Object.entries(overview.tilt_stats);

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {/* Overall W/D/L */}
      <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-medium text-[#9c9689]">Overall record</h2>
          <span className="text-base font-semibold tabular-nums text-[#f3f1ec]">
            {overview.total_games.toLocaleString()} games
          </span>
        </div>
        <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-[#2b2925]">
          <div
            className="bg-[#7fa650]"
            style={{ width: `${overview.win_rate}%` }}
            title={`Wins: ${overview.wins}`}
          />
          <div
            className="bg-[#78756e]"
            style={{ width: `${overview.draw_rate}%` }}
            title={`Draws: ${overview.draws}`}
          />
          <div
            className="bg-[#c33c3c]"
            style={{ width: `${overview.loss_rate}%` }}
            title={`Losses: ${overview.losses}`}
          />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
          <div>
            <div className="font-semibold text-[#9cc668]">{pct(overview.win_rate)}</div>
            <div className="text-[#9c9689]">{overview.wins} won</div>
          </div>
          <div>
            <div className="font-semibold text-[#c7c2b8]">{pct(overview.draw_rate)}</div>
            <div className="text-[#9c9689]">{overview.draws} drawn</div>
          </div>
          <div>
            <div className="font-semibold text-[#e06c6c]">{pct(overview.loss_rate)}</div>
            <div className="text-[#9c9689]">{overview.losses} lost</div>
          </div>
        </div>
      </section>

      {/* White vs Black */}
      <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
        <h2 className="text-xs font-medium text-[#9c9689]">White vs. Black</h2>
        <div className="mt-3 space-y-3">
          {[
            { label: "White", stats: white, badge: "bg-[#f0ede6] text-[#161512]" },
            {
              label: "Black",
              stats: black,
              badge: "bg-[#2b2925] text-[#f0ede6] ring-1 ring-[#4b473e]",
            },
          ].map(({ label, stats, badge }) => (
            <div key={label} className="space-y-1">
              <div className="flex items-center justify-between text-xs tabular-nums">
                <span className="inline-flex items-center gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge}`}>
                    {label}
                  </span>
                  <span className="text-[#9c9689]">{stats?.games ?? 0} games</span>
                </span>
                <span className="font-semibold text-[#9cc668]">
                  {stats ? pct(stats.win_rate) : "—"} win
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#2b2925]">
                <div
                  className="bg-[#7fa650]"
                  style={{ width: `${stats?.win_rate ?? 0}%` }}
                />
                <div
                  className="bg-[#78756e]"
                  style={{ width: `${stats?.draw_rate ?? 0}%` }}
                />
                <div
                  className="bg-[#c33c3c]"
                  style={{ width: `${stats?.loss_rate ?? 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Tilt Detector */}
      <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
        <h2 className="text-xs font-medium text-[#9c9689]">
          Winrate after consecutive losses
        </h2>
        <div className="mt-3 grid grid-cols-4 gap-2 text-center tabular-nums">
          {tiltEntries.map(([bucket, data]) => (
            <div key={bucket} className="rounded-lg bg-[#161512] p-2">
              <div className="text-[11px] text-[#9c9689]">
                {bucket === "0" ? "Fresh" : `${bucket}L`}
              </div>
              <div
                className={`mt-1 text-sm font-bold ${
                  data.games === 0
                    ? "text-[#59564f]"
                    : data.win_rate >= 50
                      ? "text-[#9cc668]"
                      : data.win_rate >= 40
                        ? "text-[#dfb061]"
                        : "text-[#e06c6c]"
                }`}
              >
                {data.games > 0 ? `${data.win_rate.toFixed(1)}%` : "—"}
              </div>
              <div className="text-[10px] text-[#78756e]">{data.games}g</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
