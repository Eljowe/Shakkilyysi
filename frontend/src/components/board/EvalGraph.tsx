import { useMemo } from "react";
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { MoveEvalOut } from "../../api/types";

interface EvalGraphProps {
  evals: MoveEvalOut[];
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

function clampPawns(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 6 : -6;
  if (cp === null) return 0;
  return Math.max(-6, Math.min(6, Math.round((cp / 100) * 10) / 10));
}

export default function EvalGraph({ evals, currentPly, onSelectPly }: EvalGraphProps) {
  const data = useMemo(
    () =>
      evals.map((ev) => ({
        ply: ev.ply,
        moveLabel: `${Math.ceil(ev.ply / 2)}${ev.ply % 2 === 1 ? "." : "..."}`,
        score: clampPawns(ev.cp, ev.mate),
        classification: ev.classification,
      })),
    [evals]
  );

  if (data.length === 0) return null;

  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-3">
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="font-medium text-[#d8d4cb]">Evaluation graph</span>
        <span className="text-[11px] text-[#8f8a80]">Click any point to jump to move</span>
      </div>
      <div className="h-28 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 4, right: 6, left: -24, bottom: 0 }}
            onClick={(state) => {
              const payload = state?.activePayload?.[0]?.payload as
                | { ply?: number }
                | undefined;
              if (payload?.ply !== undefined) {
                onSelectPly(payload.ply);
              }
            }}
          >
            <XAxis dataKey="ply" hide />
            <YAxis
              domain={[-6, 6]}
              ticks={[-6, 0, 6]}
              tick={{ fill: "#8f8a80", fontSize: 10 }}
              stroke="#3a3731"
            />
            <ReferenceLine y={0} stroke="#4b473e" strokeDasharray="3 3" />
            {currentPly > 0 && (
              <ReferenceLine x={currentPly} stroke="#7fa650" strokeWidth={1.5} />
            )}
            <Tooltip
              formatter={(value: number) => [
                `${value > 0 ? "+" : ""}${value.toFixed(1)}`,
                "Eval",
              ]}
              labelFormatter={(ply) => `Ply ${ply}`}
              contentStyle={{
                backgroundColor: "#161512",
                borderColor: "#3a3731",
                borderRadius: "0.5rem",
                fontSize: "11px",
              }}
            />
            <Area
              type="monotone"
              dataKey="score"
              stroke="#edebe6"
              fill="#7fa650"
              fillOpacity={0.25}
              strokeWidth={1.5}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
