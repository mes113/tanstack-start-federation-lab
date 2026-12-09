import { getRemoteStylesheets } from "@module-federation/tanstack/runtime";
import { start18Release } from "@lab/bridge-ssr/release";

const origin = "http://127.0.0.1:3009/";

type AssetManifest = {
  metaData?: {
    publicPath?: string;
    remoteEntry?: { path?: string; name?: string };
  };
  exposes?: Array<{
    name?: string;
    path?: string;
    assets?: { js?: { sync?: string[] } };
  }>;
};

async function scriptAssets(entry: string) {
  const response = await fetch(entry, { signal: AbortSignal.timeout(1500) });
  if (!response.ok || !response.body)
    throw new Error("Cannot read remote head manifest");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024)
        throw new Error("Remote head manifest too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const manifest: AssetManifest = JSON.parse(
    Buffer.concat(chunks).toString("utf8"),
  );
  const publicPath = manifest.metaData?.publicPath;
  const base = new URL(
    publicPath && publicPath !== "auto" ? publicPath : ".",
    entry,
  );
  const remoteEntry = manifest.metaData?.remoteEntry;
  const expose = manifest.exposes?.find(
    (item) => item.path === "./export-app" || item.name === "export-app",
  );
  return [
    ...new Set([
      new URL(
        `${remoteEntry?.path ?? ""}${remoteEntry?.name ?? "remoteEntry.js"}`,
        base,
      ).href,
      ...(expose?.assets?.js?.sync ?? []).map(
        (asset) => new URL(asset, base).href,
      ),
    ]),
  ];
}

export async function start18Assets(releaseId: string | null, base = origin) {
  const entry = releaseId
    ? start18Release(releaseId, base).entry
    : new URL("mf-manifest.json", base).href;
  const [stylesheets, scripts] = await Promise.all([
    getRemoteStylesheets(entry, "./export-app", {
      fetchTimeoutMs: 1500,
      maxAgeMs: 0,
    }),
    scriptAssets(entry),
  ]);
  // This plugin emits classic var/JSONP scripts, not ES modules. A script
  // preload is correct here; modulepreload is only appropriate for ESM output.
  return [
    ...stylesheets.map((href) => ({ rel: "stylesheet", href })),
    ...scripts.map((href) => ({
      rel: "preload",
      as: "script",
      href,
      crossOrigin: "anonymous" as const,
    })),
  ];
}
