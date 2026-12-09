import { useState, type FormEvent } from "react";
import { Upload, X } from "lucide-react";
import { api } from "../api/client";

interface ImportPanelProps {
  username: string;
  onImported: () => void;
  onClose: () => void;
}

export default function ImportPanel({
  username,
  onImported,
  onClose,
}: ImportPanelProps) {
  const [tab, setTab] = useState<"lichess" | "pgn">("lichess");
  const [lichessUser, setLichessUser] = useState("");
  const [pgnText, setPgnText] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleLichess(e: FormEvent) {
    e.preventDefault();
    if (!lichessUser.trim()) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.syncLichess(username, lichessUser.trim(), 100);
      setMessage(
        `Imported ${res.imported} Lichess game${res.imported === 1 ? "" : "s"} (${res.skipped} already present).`
      );
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lichess import failed");
    } finally {
      setLoading(false);
    }
  }

  async function handlePgn(e: FormEvent) {
    e.preventDefault();
    if (!pgnText.trim()) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.importPgn(username, pgnText);
      setMessage(
        `Imported ${res.imported} PGN game${res.imported === 1 ? "" : "s"} (${res.skipped} skipped).`
      );
      setPgnText("");
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "PGN import failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-xl border border-[#2e2c27] bg-[#1e1d1a] p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Upload aria-hidden="true" className="h-4 w-4 text-[#9cc668]" />
          <h2 className="text-sm font-semibold text-[#f3f1ec]">
            Import Lichess or OTB PGN games
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close import panel"
          className="rounded-lg p-1 text-[#9c9689] hover:bg-[#262420] hover:text-[#f3f1ec]"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-3 inline-flex rounded-lg bg-[#161512] p-0.5 ring-1 ring-[#2e2c27]">
        {(["lichess", "pgn"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setTab(t);
              setError(null);
              setMessage(null);
            }}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              tab === t
                ? "bg-[#7fa650]/20 text-[#b4db84]"
                : "text-[#9c9689] hover:text-[#edebe6]"
            }`}
          >
            {t === "lichess" ? "Lichess.org sync" : "Paste PGN"}
          </button>
        ))}
      </div>

      {tab === "lichess" ? (
        <form onSubmit={handleLichess} className="space-y-2.5">
          <label
            htmlFor="lichess-username-input"
            className="block text-xs font-medium text-[#d8d4cb]"
          >
            Lichess username (merges up to 100 recent games into {username}&apos;s archive)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="lichess-username-input"
              type="text"
              value={lichessUser}
              onChange={(e) => setLichessUser(e.target.value)}
              placeholder="e.g. DrNykterstein"
              className="flex-1 rounded-lg border border-[#3a3731] bg-[#161512] px-3 py-2 text-xs text-[#f3f1ec] placeholder-[#6b675f]"
            />
            <button
              type="submit"
              disabled={loading || !lichessUser.trim()}
              className="rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e] disabled:opacity-50"
            >
              {loading ? "Importing..." : "Import from Lichess"}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handlePgn} className="space-y-2.5">
          <label
            htmlFor="otb-pgn-input"
            className="block text-xs font-medium text-[#d8d4cb]"
          >
            Paste one or more PGN games (OTB tournaments, studies, or exports)
          </label>
          <textarea
            id="otb-pgn-input"
            rows={4}
            value={pgnText}
            onChange={(e) => setPgnText(e.target.value)}
            placeholder="[Event ...] 1. e4 e5 ..."
            className="w-full rounded-lg border border-[#3a3731] bg-[#161512] p-2.5 font-mono text-xs text-[#f3f1ec] placeholder-[#6b675f]"
          />
          <button
            type="submit"
            disabled={loading || !pgnText.trim()}
            className="rounded-lg bg-[#7fa650] px-4 py-2 text-xs font-semibold text-[#161512] hover:bg-[#91ba5e] disabled:opacity-50"
          >
            {loading ? "Importing..." : "Import PGN"}
          </button>
        </form>
      )}

      {message && (
        <p className="mt-2.5 text-xs text-[#b4db84]">{message}</p>
      )}
      {error && (
        <p role="alert" className="mt-2.5 text-xs text-[#f0a3a3]">
          {error}
        </p>
      )}
    </section>
  );
}
