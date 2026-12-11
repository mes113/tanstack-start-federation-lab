import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["oracles/**/*.oracle.tsx"],
    environment: "jsdom",
    maxWorkers: 1,
  },
});
