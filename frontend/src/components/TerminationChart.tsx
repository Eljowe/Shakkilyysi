import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TerminationBreakdownOut } from "../api/types";

interface TerminationChartProps {
  breakdown: TerminationBreakdownOut;
}

const LABELS: Record<string, string> = {
  checkmate: "Checkmate",
  resignation: "Resignation",
  timeout: "Timeout",
  abandoned: "Abandoned",
  other: "Other",
};

export default function TerminationChart({ breakdown }: TerminationChartProps) {
  const data = useMemo(() => {
    const keys = new Set([
      ...Object.keys(breakdown.won_by),
      ...Object.keys(breakdown.lost_by),
    ]);
    return [...keys]
      .map((k) => ({
        name: LABELS[k] ?? k,
        Won: breakdown.won_by[k] ?? 0,
        Lost: breakdown.lost_by[k] ?? 0,
      }))
      .sort((a, b) => b.Won + b.Lost - (a.Won + a.Lost));
  }, [breakdown]);

  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <h2 className="mb-3 text-sm font-semibold text-[#f3f1ec]">
        How games end (won vs. lost)
      </h2>
      {data.length === 0 ? (
        <div className="flex h-56 items-center justify-center text-xs text-[#8f8a80]">
          No termination data for current filters.
        </div>
      ) : (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2b2925" />
              <XAxis dataKey="name" tick={{ fill: "#9c9689", fontSize: 11 }} stroke="#3a3731" />
              <YAxis tick={{ fill: "#9c9689", fontSize: 11 }} stroke="#3a3731" />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#161512",
                  borderColor: "#3a3731",
                  borderRadius: "0.5rem",
                  fontSize: "12px",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              <Bar dataKey="Won" fill="#7fa650" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Lost" fill="#c33c3c" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
