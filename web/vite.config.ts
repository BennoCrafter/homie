import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";

// dev: `homie serve --demo` answers /api on :8000. The build goes into the Python package, which serves it.
export default defineConfig({
  plugins: [solid(), tailwindcss()],
  server: { host: true, proxy: { "/api": `http://localhost:${process.env.PORT || 8000}` } },
  build: { target: "es2022", outDir: "../homie/web", emptyOutDir: true },
  test: { environment: "node", include: ["src/**/*.test.ts"] }, // e2e/ is Playwright
});
