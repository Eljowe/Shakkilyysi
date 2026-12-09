import { useEffect } from "react";
import { RefreshCw, CheckCircle2, AlertCircle } from "lucide-react";
import type { SyncStatusOut } from "../api/types";
import { api } from "../api/client";

interface SyncProgressBarProps {
  username: string;
  status: SyncStatusOut | null;
  onStatusChange: (status: SyncStatusOut) => void;
  onCompleted: () => void;
}

export default function SyncProgressBar({
  username,
  status,
  onStatusChange,
  onCompleted,
}: SyncProgressBarProps) {
  useEffect(() => {
    if (!status || status.status !== "running") return;
    const es = api.openSyncStream(username, (next) => {
      onStatusChange(next);
      if (next.status === "completed") {
        onCompleted();
      }
    });
    return () => es.close();
  }, [username, status?.status, onStatusChange, onCompleted]);

  if (!status || status.status === "idle") return null;

  const pct =
    status.total_months > 0
      ? Math.min(100, Math.round((status.synced_months / status.total_months) * 100))
      : status.status === "completed"
        ? 100
        : 10;

  if (status.status === "error") {
    return (
      <div
        role="alert"
        className="flex items-center gap-3 rounded-xl border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-4 py-3 text-sm text-[#f0a3a3]"
      >
        <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-[#e06c6c]" />
        <span>Sync failed: {status.error ?? "Unknown error"}</span>
      </div>
    );
  }

  if (status.status === "completed") {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-[#7fa650]/35 bg-[#7fa650]/10 px-4 py-2.5 text-sm text-[#cfe5b0]">
        <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-[#9cc668]" />
        <span>
          Sync complete — {status.synced_months} monthly archive
          {status.synced_months === 1 ? "" : "s"} checked,{" "}
          <strong className="tabular-nums">{status.new_games}</strong> new game
          {status.new_games === 1 ? "" : "s"} imported.
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#d8d4cb]">
        <span className="inline-flex items-center gap-2 font-medium text-[#9cc668]">
          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          Syncing Chess.com archives{status.current_month ? ` (${status.current_month})` : "..."}
        </span>
        <span className="tabular-nums text-[#a39e93]">
          {pct}% ({status.synced_months}/{status.total_months || "?"} months · {status.new_games} new)
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[#2b2925]">
        <div
          className="h-full w-full origin-left rounded-full bg-[#7fa650] transition-transform duration-300"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
    </div>
  );
}
