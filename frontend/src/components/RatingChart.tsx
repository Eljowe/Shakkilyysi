import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RatingPointOut } from "../api/types";

interface RatingChartProps {
  history: RatingPointOut[];
}

export default function RatingChart({ history }: RatingChartProps) {
  const timeClasses = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pt of history) {
      counts.set(pt.time_class, (counts.get(pt.time_class) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }, [history]);

  const [selected, setSelected] = useState<string>("");
  const activeClass =
    selected && timeClasses.includes(selected) ? selected : timeClasses[0] ?? "";

  const chartData = useMemo(() => {
    const filtered = activeClass
      ? history.filter((h) => h.time_class === activeClass)
      : history;
    const step = Math.max(1, Math.floor(filtered.length / 250));
    return filtered
      .filter((_, i) => i % step === 0 || i === filtered.length - 1)
      .map((pt) => ({
        date: new Date(pt.end_time).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "2-digit",
        }),
        rating: pt.rating,
      }));
  }, [history, activeClass]);

  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#f3f1ec]">Rating progression</h2>
        {timeClasses.length > 1 && (
          <div className="flex gap-1">
            {timeClasses.map((tc) => (
              <button
                key={tc}
                type="button"
                onClick={() => setSelected(tc)}
                className={`rounded-md px-2.5 py-1 text-xs capitalize transition-colors ${
                  tc === activeClass
                    ? "bg-[#7fa650]/20 font-semibold text-[#b4db84] ring-1 ring-[#7fa650]/40"
                    : "text-[#9c9689] hover:bg-[#262420] hover:text-[#edebe6]"
                }`}
              >
                {tc}
              </button>
            ))}
          </div>
        )}
      </div>

      {chartData.length === 0 ? (
        <div className="flex h-56 items-center justify-center text-xs text-[#8f8a80]">
          No rating data for current filters.
        </div>
      ) : (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2b2925" />
              <XAxis
                dataKey="date"
                tick={{ fill: "#9c9689", fontSize: 11 }}
                minTickGap={36}
                stroke="#3a3731"
              />
              <YAxis
                domain={["dataMin - 25", "dataMax + 25"]}
                tick={{ fill: "#9c9689", fontSize: 11 }}
                stroke="#3a3731"
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#161512",
                  borderColor: "#3a3731",
                  borderRadius: "0.5rem",
                  fontSize: "12px",
                }}
              />
              <Line
                type="monotone"
                dataKey="rating"
                stroke="#7fa650"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, fill: "#b4db84" }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
