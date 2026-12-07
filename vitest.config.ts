import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// Separate from vite.config.ts so tests do not load the React Router plugin.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: { include: ["tests/**/*.test.{ts,tsx}"] },
});
