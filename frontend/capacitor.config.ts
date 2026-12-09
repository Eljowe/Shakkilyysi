import type { CapacitorConfig } from "@capacitor/cli";

const liveUrl = process.env.CAPACITOR_LIVE_URL;

const config: CapacitorConfig = {
  appId: "app.chessanalyzer.mobile",
  appName: "Chess Analyzer",
  webDir: "dist",
  server: {
    androidScheme: "http",
    cleartext: true,
    ...(liveUrl ? { url: liveUrl } : {}),
  },
  ios: {
    contentInset: "automatic",
  },
};

export default config;
