import { randomBytes } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { start18Release } from "../packages/bridge-ssr/src/release.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

export async function publishStart18Release({ client, archive, releaseId }) {
  start18Release(releaseId, "http://127.0.0.1:3009/");
  const destination = join(archive, releaseId);
  // Never overwrite an immutable release, even when a CI job reuses its ID.
  try {
    await stat(destination);
    throw new Error(`Release ${releaseId} already exists`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const manifestPath = join(client, "mf-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.metaData.globalName !== `start18_${releaseId}`)
    throw new Error("Manifest does not belong to this release");
  manifest.metaData.buildInfo.buildVersion = releaseId;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  const staging = join(archive, ".staging");
  await mkdir(staging, { recursive: true });
  const pending = await mkdtemp(join(staging, releaseId + "-"));
  try {
    await cp(client, pending, {
      recursive: true,
      // Older restored releases must not be copied inside the new release.
      filter: (source) => source !== join(client, "releases"),
    });
    await rename(pending, destination);
  } finally {
    await rm(pending, { recursive: true, force: true });
  }
  await restoreStart18Releases({ client, archive });
}

export async function restoreStart18Releases({ client, archive }) {
  const releases = await readdir(archive, { withFileTypes: true });
  for (const release of releases) {
    if (!release.isDirectory() || release.name === ".staging") continue;
    start18Release(release.name, "http://127.0.0.1:3009/");
    await cp(
      join(archive, release.name),
      join(client, "releases", release.name),
      {
        recursive: true,
      },
    );
  }
}

async function main() {
  const app = join(root, "apps/start18-remote");
  const archive = join(root, ".release-artifacts/start18");
  const releaseId =
    process.env.START18_RELEASE_ID ?? randomBytes(16).toString("hex");
  start18Release(releaseId, "http://127.0.0.1:3009/");
  // Refuse a reused ID before Rsbuild can replace the current output.
  try {
    await stat(join(archive, releaseId));
    throw new Error(`Release ${releaseId} already exists; choose a fresh ID`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const require = createRequire(join(app, "package.json"));
  const bin = join(
    dirname(require.resolve("@rsbuild/core/package.json")),
    "bin/rsbuild.js",
  );
  const child = spawn(process.execPath, [bin, "build"], {
    cwd: app,
    env: {
      ...process.env,
      NODE_ENV: "production",
      START18_RELEASE_ID: releaseId,
    },
    stdio: "inherit",
  });
  const [code] = await once(child, "exit");
  if (code !== 0) {
    process.exitCode = code ?? 1;
    return;
  }
  // The DTS worker can report a compilation failure without failing Rsbuild.
  // Never publish a release whose declarations consumers cannot download.
  await stat(join(app, "dist/client/@mf-types.zip"));
  await publishStart18Release({
    client: join(app, "dist/client"),
    archive,
    releaseId,
  });
  console.log(
    `Retained Start18 release ${releaseId} at /releases/${releaseId}/`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  await main();
