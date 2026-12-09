const STORAGE_KEY = "chess_analyzer_api_base";

/**
 * By default, Chess Analyzer runs 100% standalone on-device using IndexedDB,
 * Chess.com Public API, chess.js, and Stockfish WASM (no backend server required).
 * Users can optionally enter a custom FastAPI Server URL to switch to remote mode.
 */
export function isStandaloneMode(): boolean {
  if (import.meta.env.VITE_API_BASE) {
    return false;
  }
  return getCustomApiBase() === "";
}

export function getApiBase(): string {
  const custom = getCustomApiBase();
  if (custom) return custom;
  if (import.meta.env.VITE_API_BASE) {
    return String(import.meta.env.VITE_API_BASE).replace(/\/+$/, "");
  }
  return "/api";
}

export function setApiBase(url: string): void {
  const clean = url.trim().replace(/\/+$/, "");
  try {
    if (!clean) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function getCustomApiBase(): string {
  try {
    return (localStorage.getItem(STORAGE_KEY) ?? "").trim().replace(/\/+$/, "");
  } catch {
    return "";
  }
}
