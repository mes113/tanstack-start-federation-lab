import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { tanstackStartModuleFederation } from "@module-federation/tanstack/rsbuild";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const buildId = createHash("sha256")
  .update(
    [
      "src/App.tsx",
      "src/export-app.tsx",
      "src/ssr.tsx",
      "package.json",
      "rsbuild.config.ts",
      "../../packages/bridge-ssr/src/producer.ts",
      "../../packages/bridge-ssr/src/protocol.ts",
    ]
      .map((file) => readFileSync(new URL(file, import.meta.url)))
      .join("\n"),
  )
  .digest("hex")
  .slice(0, 16);
export default defineConfig({
  resolve: {
    alias: {
      react: fileURLToPath(new URL("./node_modules/react", import.meta.url)),
      "react-dom": fileURLToPath(
        new URL("./node_modules/react-dom", import.meta.url),
      ),
    },
  },
  dev: { lazyCompilation: false },
  server: {
    host: "127.0.0.1",
    port: 3008,
    strictPort: true,
    cors: { origin: ["http://127.0.0.1:3005"] },
  },
  source: { define: { LEGACY_BUILD_ID: JSON.stringify(buildId) } },
  environments: { client: { source: { entry: { index: "./src/index.ts" } } } },
  plugins: [
    pluginReact(),
    ...tanstackStartModuleFederation({
      federation: {
        name: "legacy",
        shareScope: "legacy-react18",
        dev: { disableDynamicRemoteTypeHints: true },
        exposes: {
          "./export-app": "./src/export-app.tsx",
          "./ssr": "./src/ssr.tsx",
        },
        dts: { generateTypes: { abortOnError: true }, consumeTypes: false },
      },
      server: true,
    }),
  ],
});
