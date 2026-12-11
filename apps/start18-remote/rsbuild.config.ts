import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { tanstackStart } from "@tanstack/react-start/plugin/rsbuild";
import { tanstackStartModuleFederation } from "@module-federation/tanstack/rsbuild";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { start18Release } from "../../packages/bridge-ssr/src/release";
const require = createRequire(import.meta.url);
const releaseId = process.env.START18_RELEASE_ID;
const release = releaseId
  ? start18Release(releaseId, "http://127.0.0.1:3009/")
  : null;
export default defineConfig({
  tools: {
    rspack: {
      output: { uniqueName: release?.name ?? "start18" },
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
    define: {
      START18_BUILD_ID: JSON.stringify(releaseId ?? "development"),
      START18_RELEASE_ID: JSON.stringify(releaseId ?? null),
    },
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
        library: { type: "var", name: release?.name ?? "start18" },
        shareScope: release?.shareScope ?? "start18-react18",
        shared: {
          react: {
            singleton: true,
            requiredVersion: "18.3.1",
            strictVersion: true,
          },
          "react-dom": {
            singleton: true,
            requiredVersion: "18.3.1",
            strictVersion: true,
          },
        },
        dev: { disableDynamicRemoteTypeHints: true },
        exposes: {
          "./export-app": "./src/export-app.tsx",
          "./ssr": "./src/ssr.tsx",
          ...(process.env.START18_BOUNDARY_PROBE === "1"
            ? {
                "./boundary-probe": "../../tests/fixtures/start18-boundary.tsx",
              }
            : {}),
        },
        dts: { generateTypes: { abortOnError: true }, consumeTypes: false },
      },
      client: {
        chunkLoadingGlobal: `chunk_${release?.name ?? "start18"}`,
        exposes: {
          "./export-app": "./src/export-app.tsx",
          "./ssr": "./src/ssr.client.ts",
        },
      },
      server: { library: { type: "commonjs-module" } },
    }),
  ],
});
