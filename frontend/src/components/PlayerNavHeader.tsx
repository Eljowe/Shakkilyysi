import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  BarChart3,
  BookOpen,
  Compass,
  Microscope,
  Puzzle,
  Users,
} from "lucide-react";
import {
  preloadAnalysis,
  preloadDashboard,
  preloadExplorer,
  preloadPuzzles,
  preloadStudyPlan,
} from "../App";

interface PlayerNavHeaderProps {
  username: string;
  title?: string | null;
  avatarUrl?: string | null;
  subtitle?: string;
  rightSlot?: ReactNode;
}

export default function PlayerNavHeader({
  username,
  title,
  avatarUrl,
  subtitle,
  rightSlot,
}: PlayerNavHeaderProps) {
  const { pathname } = useLocation();
  const lowerUser = username.toLowerCase();
  const isCombined = lowerUser.startsWith("combined:");
  const isLichess = lowerUser.startsWith("lichess:");
  const displayName = isCombined
    ? Array.from(
        new Set(
          username
            .slice("combined:".length)
            .split("+")
            .map((p) => (p.toLowerCase().startsWith("lichess:") ? p.slice(8) : p))
        )
      ).join(" + ")
    : isLichess
      ? username.slice(8)
      : username;
  const platformLabel = isCombined
    ? "Chess.com + Lichess"
    : isLichess
      ? "Lichess"
      : "Chess.com";
  const base = `/player/${encodeURIComponent(username)}`;

  const tabs = [
    { to: base, label: "Overview", icon: BarChart3, active: pathname === base, preload: preloadDashboard },
    {
      to: `${base}/study-plan`,
      label: "Study Plan",
      icon: BookOpen,
      active: pathname === `${base}/study-plan`,
      preload: preloadStudyPlan,
    },
    {
      to: `${base}/explorer`,
      label: "Opening Explorer",
      icon: Compass,
      active: pathname === `${base}/explorer`,
      preload: preloadExplorer,
    },
    {
      to: `${base}/puzzles`,
      label: "Blunder Puzzles",
      icon: Puzzle,
      active: pathname === `${base}/puzzles`,
      preload: preloadPuzzles,
    },
    {
      to: `${base}/analysis`,
      label: "Analysis Board",
      icon: Microscope,
      active:
        pathname === `${base}/analysis` ||
        pathname.startsWith(`${base}/game/`) ||
        pathname === "/analysis" ||
        pathname.startsWith("/game/"),
      preload: preloadAnalysis,
    },
  ];

  return (
    <header className="space-y-3 border-b border-[#2b2925] pb-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={`${displayName} avatar`}
              className="h-10 w-10 rounded-full border border-[#3a3731] object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#3a3731] bg-[#24221e] font-display text-lg font-semibold text-[#edebe6]"
            >
              {(displayName[0] ?? "?").toUpperCase()}
            </div>
          )}
          <div>
            <div className="flex items-center gap-2">
              {title && (
                <span className="rounded bg-[#b58863]/20 px-1.5 py-0.5 font-mono text-xs font-semibold text-[#e6c29f]">
                  {title}
                </span>
              )}
              <h1 className="font-display text-2xl font-semibold text-[#f3f1ec]">
                {displayName}
              </h1>
              <span className="rounded border border-[#34312b] bg-[#161512] px-1.5 py-0.5 text-[10px] font-medium text-[#9c9689]">
                {platformLabel}
              </span>
            </div>
            {subtitle && (
              <p className="text-xs tabular-nums text-[#9c9689]">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rightSlot}
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#34312b] bg-[#1e1d1a] px-3 py-2 text-xs font-medium text-[#c7c2b8] transition-colors hover:border-[#4b473e] hover:text-[#f3f1ec]"
          >
            <Users aria-hidden="true" className="h-3.5 w-3.5" />
            Switch player
          </Link>
        </div>
      </div>

      {/* Consistent top navigation tabs (hidden on narrow mobile where bottom bar is shown) */}
      <nav
        aria-label="Player sections"
        className="hidden flex-wrap items-center gap-1 sm:flex"
      >
        {tabs.map(({ to, label, icon: Icon, active, preload }) => (
          <Link
            key={label}
            to={to}
            onPointerDown={() => void preload()}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              active
                ? "bg-[#7fa650]/20 text-[#cfe5b0] ring-1 ring-[#7fa650]/40"
                : "text-[#a39e93] hover:bg-[#1e1d1a] hover:text-[#f3f1ec]"
            }`}
          >
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
