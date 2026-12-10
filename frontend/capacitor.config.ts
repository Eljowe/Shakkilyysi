import type { CapacitorConfig } from "@capacitor/cli";

const liveUrl = process.env.CAPACITOR_LIVE_URL;

const config: CapacitorConfig = {
  appId: "app.chessanalyzer.mobile",
  appName: "Chess Analyzer",
  webDir: "dist",
  server: {
    androidScheme: liveUrl ? "http" : "https",
    cleartext: Boolean(liveUrl),
    ...(liveUrl ? { url: liveUrl } : {}),
  },
  plugins: {
    SystemBars: {
      style: "DARK",
      insetsHandling: "css",
      initialViewportFitValueHint: "cover",
    },
  },
  ios: {
    contentInset: "automatic",
  },
};

export default config;
