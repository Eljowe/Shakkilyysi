import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./index.css";

const CACHE_KEY = "chess_analyzer_offline_cache_v1";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 1000 * 60 * 60 * 24,
      retry: 1,
      networkMode: "offlineFirst",
    },
  },
});

// Hydrate cached queries for instant offline viewing on desktop & mobile
try {
  const raw = localStorage.getItem(CACHE_KEY);
  if (raw) {
    const entries = JSON.parse(raw) as Array<{ key: unknown[]; data: unknown }>;
    if (Array.isArray(entries)) {
      for (const item of entries) {
        if (Array.isArray(item.key) && item.data !== undefined) {
          queryClient.setQueryData(item.key, item.data);
        }
      }
    }
  }
} catch {
  // ignore corrupted cache
}

let saveTimer: number | undefined;
queryClient.getQueryCache().subscribe(() => {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      const queries = queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => q.state.status === "success" && q.state.data !== undefined)
        .slice(0, 25)
        .map((q) => ({ key: q.queryKey, data: q.state.data }));
      localStorage.setItem(CACHE_KEY, JSON.stringify(queries));
    } catch {
      // ignore quota errors
    }
  }, 500);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
