import { defineConfig } from "@playwright/test";

// The whole flow against `homie serve --demo` (fake Docker, temp ~/srv): needs `pnpm build` first.
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  use: { baseURL: "http://localhost:8130", reducedMotion: "reduce" }, // wiggling cards never settle for a click
  webServer: { command: "cd .. && uv run homie serve --demo --port 8130", url: "http://localhost:8130/api/health", reuseExistingServer: false },
});
