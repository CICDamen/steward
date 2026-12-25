import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so tests don't pick up the UI root or the PWA plugin.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  test: { include: ["src/**/*.test.ts", "web/src/**/*.test.{ts,tsx}"] },
});
