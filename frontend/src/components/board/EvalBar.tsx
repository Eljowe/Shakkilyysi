interface EvalBarProps {
  /** Centipawn score from White's perspective (+ = White better, - = Black better) */
  cp: number | null;
  /** Mate in N from White's perspective (+ = White mates, - = Black mates) */
  mate: number | null;
  orientation?: "white" | "black";
}

function whiteWinPct(cp: number | null, mate: number | null): number {
  if (mate !== null) {
    return mate > 0 ? 100 : 0;
  }
  if (cp === null) return 50;
  // Lichess sigmoid scaling
  const p = 100 / (1 + Math.exp(-0.00368208 * cp));
  return Math.max(3, Math.min(97, p));
}

export function formatEval(cp: number | null, mate: number | null): string {
  if (mate !== null) {
    return `${mate > 0 ? "+" : "-"}M${Math.abs(mate)}`;
  }
  if (cp === null) return "0.0";
  const val = cp / 100;
  return `${val > 0 ? "+" : ""}${val.toFixed(1)}`;
}

export default function EvalBar({ cp, mate, orientation = "white" }: EvalBarProps) {
  const whitePct = whiteWinPct(cp, mate);
  const label = formatEval(cp, mate);
  const whiteAhead = (mate !== null && mate > 0) || (mate === null && (cp ?? 0) >= 0);

  return (
    <>
      {/* Desktop vertical bar (GPU-composited scaleY) */}
      <div
        className="relative hidden w-7 shrink-0 overflow-hidden rounded-lg bg-[#24221e] ring-1 ring-[#3a3731] sm:block"
        title={`Engine evaluation: ${label}`}
      >
        <div
          className={`absolute inset-0 bg-[#f0ede6] transition-transform duration-300 ${
            orientation === "white" ? "origin-bottom" : "origin-top"
          }`}
          style={{ transform: `scaleY(${whitePct / 100})` }}
        />

        <span
          className={`pointer-events-none absolute right-0 left-0 text-center text-[10px] font-bold tabular-nums ${
            whiteAhead
              ? orientation === "white"
                ? "bottom-1.5 text-[#161512]"
                : "top-1.5 text-[#161512]"
              : orientation === "white"
                ? "top-1.5 text-[#f0ede6]"
                : "bottom-1.5 text-[#f0ede6]"
          }`}
        >
          {label}
        </span>
      </div>

      {/* Mobile horizontal bar (GPU-composited scaleX) */}
      <div className="relative h-5 w-full overflow-hidden rounded-lg bg-[#24221e] ring-1 ring-[#3a3731] sm:hidden">
        <div
          className="h-full w-full origin-left bg-[#f0ede6] transition-transform duration-300"
          style={{ transform: `scaleX(${whitePct / 100})` }}
        />
        <span
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-[10px] font-bold tabular-nums ${
            whiteAhead ? "left-2 text-[#161512]" : "right-2 text-[#f0ede6]"
          }`}
        >
          {label}
        </span>
      </div>
    </>
  );
}
