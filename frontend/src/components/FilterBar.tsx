import { ChevronDown, Filter, X } from "lucide-react";
import { useState } from "react";
import type { GameFilters } from "../api/types";

interface FilterBarProps {
  filters: GameFilters;
  onChange: (next: GameFilters) => void;
  hideResult?: boolean;
}

const TIME_CLASSES = [
  { value: "", label: "All controls" },
  { value: "bullet", label: "Bullet" },
  { value: "blitz", label: "Blitz" },
  { value: "rapid", label: "Rapid" },
  { value: "daily", label: "Daily" },
];

const DATE_RANGES = [
  { value: "", label: "All time" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last year" },
];

export function daysAgoIso(days: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString();
}

export function detectDateRangePreset(dateFrom?: string): string {
  if (!dateFrom) return "";
  const diffDays = Math.round((Date.now() - Date.parse(dateFrom)) / 86_400_000);
  if (Math.abs(diffDays - 30) <= 2) return "30";
  if (Math.abs(diffDays - 90) <= 2) return "90";
  if (Math.abs(diffDays - 365) <= 3) return "365";
  return "";
}

export default function FilterBar({
  filters,
  onChange,
  hideResult = false,
}: FilterBarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const hasFilters = Boolean(
    filters.time_class ||
      filters.color ||
      filters.result ||
      filters.rated !== undefined ||
      filters.eco ||
      filters.date_from
  );

  const activeCount = [
    filters.date_from,
    filters.time_class,
    filters.color,
    !hideResult ? filters.result : undefined,
    filters.rated !== undefined,
    filters.eco,
  ].filter(Boolean).length;

  const activeRange = detectDateRangePreset(filters.date_from);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-3">
      <div className="mr-1 hidden items-center gap-1.5 text-xs font-medium text-[#9c9689] sm:flex">
        <Filter aria-hidden="true" className="h-3.5 w-3.5" />
        Filters
      </div>

      <div className="flex w-full items-center gap-2 sm:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen((open) => !open)}
          aria-expanded={mobileOpen}
          className="flex flex-1 items-center gap-1.5 text-xs font-medium text-[#9c9689]"
        >
          <Filter aria-hidden="true" className="h-3.5 w-3.5" />
          Filters
          {activeCount > 0 && (
            <span className="rounded-full bg-[#7fa650]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#b4db84]">
              {activeCount} active
            </span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`ml-auto h-3.5 w-3.5 transition-transform ${mobileOpen ? "rotate-180" : ""}`}
          />
        </button>
        {hasFilters && (
          <button
            type="button"
            onClick={() => onChange({})}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[#9c9689] hover:text-[#f3f1ec]"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
            Reset
          </button>
        )}
      </div>

      <div
        className={`${mobileOpen ? "mt-2.5 flex" : "hidden"} flex-wrap items-center gap-2 sm:mt-0 sm:flex`}
      >
        <select
          aria-label="Date range"
          value={activeRange}
          onChange={(e) => {
            const val = e.target.value;
            onChange({
              ...filters,
              date_from: val ? daysAgoIso(Number(val)) : undefined,
            });
          }}
          className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db] focus-visible:border-[#7fa650]"
        >
          {DATE_RANGES.map((dr) => (
            <option key={dr.value} value={dr.value}>
              {dr.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Time control"
          value={filters.time_class ?? ""}
          onChange={(e) => onChange({ ...filters, time_class: e.target.value || undefined })}
          className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db] focus-visible:border-[#7fa650]"
        >
          {TIME_CLASSES.map((tc) => (
            <option key={tc.value} value={tc.value}>
              {tc.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Color"
          value={filters.color ?? ""}
          onChange={(e) => onChange({ ...filters, color: e.target.value || undefined })}
          className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db] focus-visible:border-[#7fa650]"
        >
          <option value="">Both colors</option>
          <option value="white">White</option>
          <option value="black">Black</option>
        </select>

        {!hideResult && (
          <select
            aria-label="Result"
            value={filters.result ?? ""}
            onChange={(e) => onChange({ ...filters, result: e.target.value || undefined })}
            className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db] focus-visible:border-[#7fa650]"
          >
            <option value="">All results</option>
            <option value="win">Wins</option>
            <option value="draw">Draws</option>
            <option value="loss">Losses</option>
          </select>
        )}

        <select
          aria-label="Rated"
          value={filters.rated === undefined ? "" : String(filters.rated)}
          onChange={(e) =>
            onChange({
              ...filters,
              rated: e.target.value === "" ? undefined : e.target.value === "true",
            })
          }
          className="rounded-lg border border-[#34312b] bg-[#161512] px-2.5 py-1.5 text-xs text-[#e5e2db] focus-visible:border-[#7fa650]"
        >
          <option value="">Rated &amp; casual</option>
          <option value="true">Rated only</option>
          <option value="false">Casual only</option>
        </select>

        {filters.eco && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, eco: undefined })}
            className="inline-flex items-center gap-1 rounded-lg border border-[#7fa650]/40 bg-[#7fa650]/15 px-2.5 py-1.5 font-mono text-xs text-[#b4db84] hover:bg-[#7fa650]/25"
          >
            ECO: {filters.eco}
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        )}
      </div>

      {hasFilters && (
        <button
          type="button"
          onClick={() => onChange({})}
          className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[#9c9689] hover:text-[#f3f1ec]"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
          Reset
        </button>
      )}
    </div>
  );
}
