import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Microscope, Search, Settings } from "lucide-react";
import { api } from "../api/client";
import { getApiBase, getCustomApiBase, isStandaloneMode, setApiBase } from "../api/serverConfig";

const RECENT_KEY = "chess_analyzer_recent_users";
const EXAMPLES = ["hikaru", "gothamchess", "magnuscarlsen"];

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function saveRecent(username: string) {
  const clean = username.trim().toLowerCase();
  const next = [clean, ...loadRecent().filter((u) => u !== clean)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export default function HomePage() {
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent] = useState<string[]>(() => loadRecent());
  const [showServerSettings, setShowServerSettings] = useState(false);
  const [serverUrl, setServerUrl] = useState<string>(() => getCustomApiBase());
  const [serverSaved, setServerSaved] = useState(false);
  const navigate = useNavigate();

  async function goAnalyze(target: string) {
    const clean = target.trim().toLowerCase();
    if (!clean) return;
    setError(null);
    setLoading(true);
    try {
      await api.startSync(clean);
      saveRecent(clean);
      navigate(`/player/${encodeURIComponent(clean)}`, {
        state: { autoSync: true },
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not reach the backend server. Make sure FastAPI is running on port 8000."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void goAnalyze(username);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-5 py-14">
      <header className="mb-8">
        <h1 className="font-display text-4xl font-semibold text-[#f3f1ec] sm:text-5xl">
          Chess Analyzer
        </h1>
        <p className="mt-3 max-w-lg text-sm leading-relaxed text-[#a39e93] sm:text-base">
          Sync your Chess.com game history locally to inspect opening winrates by
          color, trace your repertoire move-by-move, and review games on a
          Stockfish analysis board.
        </p>
      </header>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-5"
      >
        <label
          htmlFor="chesscom-username"
          className="mb-2 block text-sm font-medium text-[#d8d4cb]"
        >
          Chess.com username
        </label>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#78756e]"
            />
            <input
              id="chesscom-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. hikaru"
              autoComplete="off"
              className="w-full rounded-lg border border-[#3a3731] bg-[#161512] py-2.5 pr-4 pl-10 text-sm text-[#f3f1ec] placeholder-[#6b675f] focus-visible:border-[#7fa650] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7fa650]"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !username.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#7fa650] px-5 py-2.5 text-sm font-semibold text-[#161512] transition-colors hover:bg-[#91ba5e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7fa650] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>{loading ? "Syncing..." : "Sync & open"}</span>
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-[#c33c3c]/40 bg-[#c33c3c]/10 px-3 py-2 text-xs text-[#f0a3a3]"
          >
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#9c9689]">
          <span>Sample accounts:</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => void goAnalyze(ex)}
              className="rounded-md border border-[#34312b] bg-[#161512] px-2.5 py-1 font-mono text-[#d8d4cb] transition-colors hover:border-[#7fa650] hover:text-[#f3f1ec] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7fa650]"
            >
              {ex}
            </button>
          ))}
        </div>
      </form>

      {recent.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-xs font-medium text-[#9c9689]">
            Recently opened
          </h2>
          <ul className="divide-y divide-[#2b2925] overflow-hidden rounded-xl border border-[#2e2c27] bg-[#1e1d1a]">
            {recent.map((u) => (
              <li key={u}>
                <Link
                  to={`/player/${encodeURIComponent(u)}`}
                  className="flex items-center justify-between px-4 py-2.5 text-sm text-[#e5e2db] transition-colors hover:bg-[#262420] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#7fa650]"
                >
                  <span className="font-mono">{u}</span>
                  <span className="text-xs text-[#8f8a80]">Open archive</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-[#2b2925] pt-5">
        <Link
          to="/analysis"
          className="inline-flex items-center gap-2 text-sm font-medium text-[#9cc668] transition-colors hover:text-[#b4db84] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7fa650]"
        >
          <Microscope aria-hidden="true" className="h-4 w-4" />
          Open standalone Stockfish analysis board
        </Link>

        <button
          type="button"
          onClick={() => setShowServerSettings((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-[#9c9689] transition-colors hover:text-[#f3f1ec]"
        >
          <Settings aria-hidden="true" className="h-3.5 w-3.5" />
          Server URL
        </button>
      </div>

      {showServerSettings && (
        <div className="mt-4 rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
          <label
            htmlFor="backend-url"
            className="mb-1.5 block text-xs font-medium text-[#d8d4cb]"
          >
            Optional remote server URL (leave empty for 100% standalone on-device mode)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="backend-url"
              type="url"
              value={serverUrl}
              onChange={(e) => {
                setServerUrl(e.target.value);
                setServerSaved(false);
              }}
              placeholder="Leave empty for standalone on-device mode"
              className="flex-1 rounded-lg border border-[#3a3731] bg-[#161512] px-3 py-2 font-mono text-xs text-[#f3f1ec] placeholder-[#6b675f]"
            />
            <button
              type="button"
              onClick={() => {
                setApiBase(serverUrl);
                setServerSaved(true);
              }}
              className="rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e]"
            >
              Save
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-[#8f8a80]">
            Active mode:{" "}
            <code className="font-mono text-[#c7c2b8]">
              {isStandaloneMode() ? "Standalone (on-device IndexedDB)" : getApiBase()}
            </code>
            {serverSaved ? " (saved)" : ""}
          </p>
        </div>
      )}
    </main>
  );
}
