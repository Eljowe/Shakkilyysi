import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.chessanalyzer.mobile",
  appName: "Chess Analyzer",
  webDir: "dist",
  server: {
    androidScheme: "http",
    cleartext: true,
  },
  ios: {
    contentInset: "automatic",
  },
};

export default config;
