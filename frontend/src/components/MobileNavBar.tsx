import { Link, useLocation } from "react-router-dom";
import { BarChart3, BookOpen, Compass, Microscope, Puzzle } from "lucide-react";

interface MobileNavBarProps {
  username: string;
}

export default function MobileNavBar({ username }: MobileNavBarProps) {
  const { pathname } = useLocation();
  const base = `/player/${encodeURIComponent(username)}`;

  const items = [
    { to: base, label: "Overview", icon: BarChart3, active: pathname === base },
    {
      to: `${base}/study-plan`,
      label: "Study",
      icon: BookOpen,
      active: pathname === `${base}/study-plan`,
    },
    {
      to: `${base}/explorer`,
      label: "Explorer",
      icon: Compass,
      active: pathname === `${base}/explorer`,
    },
    {
      to: `${base}/puzzles`,
      label: "Puzzles",
      icon: Puzzle,
      active: pathname === `${base}/puzzles`,
    },
    {
      to: `${base}/analysis`,
      label: "Board",
      icon: Microscope,
      active:
        pathname === `${base}/analysis` ||
        pathname.startsWith(`${base}/game/`) ||
        pathname === "/analysis" ||
        pathname.startsWith("/game/"),
    },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed right-0 bottom-0 left-0 z-40 border-t border-[#2b2925] bg-[#161512]/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden"
    >
      <div className="grid grid-cols-5 gap-1">
        {items.map(({ to, label, icon: Icon, active }) => (
          <Link
            key={label}
            to={to}
            state={{ username }}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
              active ? "text-[#9cc668]" : "text-[#9c9689] hover:text-[#f3f1ec]"
            }`}
          >
            <Icon aria-hidden="true" className="h-4 w-4" />
            <span>{label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
