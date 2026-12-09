import type { AdvancedAnalyticsOut, BucketStatOut } from "../api/types";

interface AdvancedInsightsSectionProps {
  data: AdvancedAnalyticsOut;
}

function StatList({
  title,
  items,
  emptyText,
}: {
  title: string;
  items: BucketStatOut[];
  emptyText: string;
}) {
  const nonEmpty = items.filter((i) => i.games > 0);
  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <h2 className="mb-3 text-sm font-semibold text-[#f3f1ec]">{title}</h2>
      {nonEmpty.length === 0 ? (
        <p className="py-5 text-center text-xs text-[#8f8a80]">{emptyText}</p>
      ) : (
        <ul className="space-y-2 tabular-nums">
          {nonEmpty.map((item) => (
            <li key={item.label} className="space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#d8d4cb]">{item.label}</span>
                <span className="text-[#9c9689]">
                  <strong
                    className={
                      item.win_rate >= 55
                        ? "text-[#9cc668]"
                        : item.win_rate < 45
                          ? "text-[#e06c6c]"
                          : "text-[#edebe6]"
                    }
                  >
                    {item.win_rate.toFixed(1)}%
                  </strong>{" "}
                  ({item.games}g)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#2b2925]">
                <div
                  className="h-full rounded-full bg-[#7fa650]"
                  style={{ width: `${item.win_rate}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function AdvancedInsightsSection({
  data,
}: AdvancedInsightsSectionProps) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <StatList
        title="Winrate by time of day (UTC)"
        items={data.time_of_day}
        emptyText="No timestamped games in this filter."
      />
      <StatList
        title="Vs. opponent strength"
        items={data.opponent_bands}
        emptyText="No rated opponent data in this filter."
      />
      <StatList
        title="Endgame types (40+ plies)"
        items={data.endgames.slice(0, 5)}
        emptyText="No endgame positions reached yet."
      />
    </div>
  );
}
