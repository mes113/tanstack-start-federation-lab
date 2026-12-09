import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { tanstackStart } from "@tanstack/react-start/plugin/rsbuild";
import { tanstackStartModuleFederation } from "@module-federation/tanstack/rsbuild";
import { start18Release } from "../../packages/bridge-ssr/src/release";

export default defineConfig(({ command }) => {
  const start18 = process.env.START18_SSR_RELEASE_ID
    ? start18Release(
        process.env.START18_SSR_RELEASE_ID,
        "http://127.0.0.1:3009/",
      )
    : null;
  if (command === "build" && process.env.NODE_ENV === "production" && !start18)
    throw new Error(
      "Set START18_SSR_RELEASE_ID to a retained remote release, or use the root build command",
    );

  // Preview serves the already compiled deployment; it must not need the build's
  // environment variables again or resolve a new release from the current remote.
  return {
    dev: { lazyCompilation: false },
    server: { host: "127.0.0.1", port: 3005, strictPort: true },
    plugins: [
      pluginReact(),
      tanstackStart(),
      ...tanstackStartModuleFederation({
        federation: {
          name: "host",
          dev: { disableDynamicRemoteTypeHints: true },
          shareStrategy: "loaded-first",
          remotes: {
            catalog: "catalog@http://127.0.0.1:3004/mf-manifest.json",
            orders: "orders@http://127.0.0.1:3006/mf-manifest.json",
            warehouse: "warehouse@http://127.0.0.1:3007/mf-manifest.json",
            legacy: {
              external: "legacy@http://127.0.0.1:3008/mf-manifest.json",
              shareScope: "legacy-react18",
            },
            start18: {
              external: `start18@${start18?.entry ?? "http://127.0.0.1:3009/mf-manifest.json"}`,
              shareScope: start18?.shareScope ?? "start18-react18",
            },
          },
          dts: {
            generateTypes: false,
            consumeTypes: {
              typesOnBuild: true,
              abortOnError: process.env.MF_OFFLINE_TYPES !== "1",
            },
          },
        },
        server: { ssrEntryLoader: { fetchTimeoutMs: 1500 } },
      }),
    ],
  };
});
