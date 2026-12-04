import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { tanstackStart } from "@tanstack/react-start/plugin/rsbuild";
import { tanstackStartModuleFederation } from "@module-federation/tanstack/rsbuild";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const buildId = createHash("sha256")
  .update(
    [
      "src/Panel.tsx",
      "src/export-app.tsx",
      "src/ssr.tsx",
      "src/functions.ts",
      "src/embedded-router.tsx",
      "package.json",
      "rsbuild.config.ts",
      "tsconfig.build.json",
      "../../packages/bridge-ssr/src/producer.ts",
      "../../packages/bridge-ssr/src/protocol.ts",
    ]
      .map((file) => readFileSync(new URL(file, import.meta.url)))
      .join("\n"),
  )
  .digest("hex")
  .slice(0, 16);
export default defineConfig({
  tools: {
    rspack: {
      module: {
        rules:
          process.env.START18_STRICT_EXPORTS === "1"
            ? []
            : [
                {
                  // Router intentionally probes optional React.use and has a React 18 fallback.
                  // Rspack's static export validation mistakes this namespace lookup for an import.
                  test: /[\\/]@tanstack[\\/]react-router[\\/]dist[\\/]esm[\\/]utils\.js$/,
                  parser: { importExportsPresence: false },
                },
              ],
      },
    },
  },
  resolve: {
    alias: {
      react: dirname(require.resolve("react/package.json")),
      "react-dom": dirname(require.resolve("react-dom/package.json")),
    },
  },
  source: {
    tsconfigPath: "./tsconfig.build.json",
    define: { START18_BUILD_ID: JSON.stringify(buildId) },
  },
  dev: { lazyCompilation: false },
  server: {
    host: "127.0.0.1",
    port: 3009,
    strictPort: true,
    cors: { origin: ["http://127.0.0.1:3005"] },
  },
  plugins: [
    pluginReact(),
    tanstackStart({ serverFns: { base: "/_federation/start18/_serverFn" } }),
    ...tanstackStartModuleFederation({
      federation: {
        name: "start18",
        shareScope: "start18-react18",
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
