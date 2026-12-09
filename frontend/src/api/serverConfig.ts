const STORAGE_KEY = "chess_analyzer_api_base";

function detectDefaultApiBase(): string {
  if (import.meta.env.VITE_API_BASE) {
    return String(import.meta.env.VITE_API_BASE).replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    // Inside Tauri or Capacitor native shells, use direct backend URL instead of Vite proxy
    const isTauri = "__TAURI_INTERNALS__" in window || host === "tauri.localhost" || proto === "tauri:";
    const isCapacitor = proto === "capacitor:" || "Capacitor" in window;
    if (isTauri) {
      return "http://127.0.0.1:8000/api";
    }
    if (isCapacitor) {
      return "http://10.0.2.2:8000/api";
    }
  }
  return "/api";
}

export function getApiBase(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, "");
    }
  } catch {
    // ignore storage errors
  }
  return detectDefaultApiBase();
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
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}
