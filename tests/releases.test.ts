import { expect, rstest, test } from "@rstest/core";
import { createInstance } from "@module-federation/runtime";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  createReleaseLoader,
  start18Release,
} from "../packages/bridge-ssr/src/release";
import { assertSnapshot } from "../packages/bridge-ssr/src/protocol";
import {
  publishStart18Release,
  restoreStart18Releases,
} from "../scripts/start18-release.mjs";

const id = () => randomBytes(16).toString("hex");

rstest.mock("node:fs/promises", () => {
  const fs = process.getBuiltinModule(
    "node:fs/promises",
  ) as typeof import("node:fs/promises");
  return { ...fs, cp: rstest.fn(fs.cp) };
});

test("an interrupted copy stays private and the same release can be retried", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "mfa-release-interrupted-"));
  const client = join(fixture, "client");
  const archive = join(fixture, "archive");
  const releaseId = id();
  try {
    await mkdir(client);
    await writeFile(
      join(client, "mf-manifest.json"),
      JSON.stringify({
        metaData: { globalName: `start18_${releaseId}`, buildInfo: {} },
      }),
    );
    await writeFile(join(client, "remoteEntry.js"), "complete");
    rstest.mocked(cp).mockImplementationOnce(async (_source, target) => {
      await mkdir(target, { recursive: true });
      await writeFile(join(String(target), "partial.js"), "incomplete");
      await restoreStart18Releases({ client, archive });
      throw new Error("copy interrupted");
    });
    await expect(
      publishStart18Release({ client, archive, releaseId }),
    ).rejects.toThrow("copy interrupted");
    for (const dir of [archive, join(client, "releases")]) {
      await expect(stat(join(dir, releaseId))).rejects.toMatchObject({
        code: "ENOENT",
      });
    }
    await publishStart18Release({ client, archive, releaseId });
    expect(
      await readFile(join(archive, releaseId, "remoteEntry.js"), "utf8"),
    ).toBe("complete");
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test("concurrent publishers cannot replace the winning release", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "mfa-release-race-"));
  const archive = join(fixture, "archive");
  const releaseId = id();
  const builds = ["build-a", "build-b"];
  try {
    for (const build of builds) {
      const client = join(fixture, build);
      await mkdir(client);
      await writeFile(
        join(client, "mf-manifest.json"),
        JSON.stringify({
          metaData: { globalName: `start18_${releaseId}`, buildInfo: {} },
        }),
      );
      await writeFile(join(client, "remoteEntry.js"), build);
    }
    const results = await Promise.allSettled(
      builds.map((build) =>
        publishStart18Release({
          client: join(fixture, build),
          archive,
          releaseId,
        }),
      ),
    );
    const winners = builds.filter(
      (_, index) => results[index].status === "fulfilled",
    );
    const retained = await readFile(
      join(archive, releaseId, "remoteEntry.js"),
      "utf8",
    );
    expect(winners).toEqual([retained]);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test("production preview loads without build environment while production builds still require a release", async () => {
  // Load the real config through Rsbuild without starting any application server.
  // A subprocess keeps NODE_ENV and config-loader caches out of other tests.
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { loadConfig } from '@rsbuild/core';
        process.env.NODE_ENV = 'production';
        delete process.env.START18_SSR_RELEASE_ID;
        const cwd = process.cwd() + '/apps/host';
        await loadConfig({ cwd, command: 'preview' });
        let missingRelease;
        try { await loadConfig({ cwd, command: 'build' }); }
        catch (error) { missingRelease = error.message; }
        process.env.START18_SSR_RELEASE_ID = 'a'.repeat(32);
        await loadConfig({ cwd, command: 'build' });
        console.log(JSON.stringify({ preview: true, pinnedBuild: true, missingRelease }));
      `,
    ],
    { windowsHide: true },
  );
  expect(JSON.parse(stdout.trim())).toEqual({
    preview: true,
    pinnedBuild: true,
    missingRelease:
      "Set START18_SSR_RELEASE_ID to a retained remote release, or use the root build command",
  });
});

test("the actual MF runtime selects retained A after latest becomes B, and A/B coexist", async () => {
  const a = id(),
    b = id();
  const origin = "https://retained.example/";
  const requests: string[] = [];
  const entries: string[] = [];
  const load = createReleaseLoader<{ buildId: string }>(origin, (options) =>
    createInstance({
      ...options,
      plugins: [
        {
          name: "retained-release-fixture",
          async fetch(url) {
            requests.push(url);
            const releaseId = url.includes(a) ? a : b;
            const remote = start18Release(releaseId, origin);
            return new Response(
              JSON.stringify({
                id: "start18",
                name: "start18",
                metaData: {
                  globalName: remote.name,
                  name: "start18",
                  publicPath: `${origin}releases/${releaseId}/`,
                  buildInfo: { buildVersion: releaseId },
                  remoteEntry: {
                    name: "remoteEntry.js",
                    path: "",
                    type: "global",
                  },
                },
                exposes: [],
                shared: [],
                remotes: [],
              }),
              { headers: { "content-type": "application/json" } },
            );
          },
          async loadEntry({ remoteInfo }) {
            entries.push(remoteInfo.entry);
            const buildId = remoteInfo.name.includes(a) ? a : b;
            return {
              init() {},
              async get(expose: string) {
                if (expose !== "./export-app") throw new Error("Wrong expose");
                return () => ({ buildId });
              },
            };
          },
        },
      ],
    }),
  );
  const cachedSnapshotA = {
    protocol: 1 as const,
    moduleName: "start18/export-app",
    buildId: a,
    reactVersion: "18.3.1",
    identifierPrefix: "instance-",
    html: "SSR A",
    props: {},
  };
  // The unversioned URL is B throughout this test. Any accidental latest load
  // gets B and fails the real hydration version guard for the cached A snapshot.
  const moduleA = await load(a);
  expect(() =>
    assertSnapshot(cachedSnapshotA, moduleA.buildId, "18.3.1"),
  ).not.toThrow();
  expect((await load(b)).buildId).toBe(b);
  expect((await load(a)).buildId).toBe(a);
  expect(requests).toEqual([
    `${origin}releases/${a}/mf-manifest.json`,
    `${origin}releases/${b}/mf-manifest.json`,
  ]);
  expect(entries).toEqual([
    `${origin}releases/${a}/remoteEntry.js`,
    `${origin}releases/${b}/remoteEntry.js`,
  ]);
});

test("an unavailable retained release never falls back to the current deployment", async () => {
  const a = id();
  const requests: string[] = [];
  const load = createReleaseLoader("https://missing.example/", (options) =>
    createInstance({
      ...options,
      plugins: [
        {
          name: "missing-fixture",
          async fetch(url) {
            requests.push(url);
            return new Response("gone", { status: 404 });
          },
        },
      ],
    }),
  );
  await expect(load(a)).rejects.toThrow();
  expect(requests.length).toBeGreaterThan(0);
  expect(
    requests.every(
      (url) => url === `https://missing.example/releases/${a}/mf-manifest.json`,
    ),
  ).toBe(true);
});

test.each([
  "../latest",
  "",
  "a".repeat(15),
  "a".repeat(65),
  "A".repeat(16),
  "a".repeat(16) + "\n",
])("refuses an unsafe or malformed release ID %j", (releaseId) => {
  expect(() => start18Release(releaseId, "https://remote.example/")).toThrow();
});

test("publishing B retains immutable A after the current client output is cleaned", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "mfa-release-test-"));
  if (
    dirname(fixture) !== resolve(tmpdir()) ||
    !fixture.includes("mfa-release-test-")
  )
    throw new Error("Unsafe fixture cleanup path");
  const client = join(fixture, "client"),
    archive = join(fixture, "archive");
  const a = id(),
    b = id();
  async function build(releaseId: string) {
    await mkdir(client, { recursive: true });
    await writeFile(
      join(client, "mf-manifest.json"),
      JSON.stringify({
        metaData: { globalName: `start18_${releaseId}`, buildInfo: {} },
      }),
    );
    await writeFile(join(client, "remoteEntry.js"), releaseId);
    await mkdir(join(client, "assets"), { recursive: true });
    await writeFile(join(client, "assets/chunk.js"), `chunk ${releaseId}`);
  }
  try {
    await build(a);
    await publishStart18Release({ client, archive, releaseId: a });
    await expect(
      publishStart18Release({ client, archive, releaseId: a }),
    ).rejects.toThrow("already exists");
    // Both paths are children of the fresh temporary fixture allocated above.
    expect(
      resolve(client).startsWith(resolve(fixture) + "/") ||
        dirname(client) === fixture,
    ).toBe(true);
    await rm(client, { recursive: true });
    await build(b);
    await publishStart18Release({ client, archive, releaseId: b });
    for (const releaseId of [a, b]) {
      expect(
        await readFile(
          join(client, "releases", releaseId, "remoteEntry.js"),
          "utf8",
        ),
      ).toBe(releaseId);
      expect(
        await readFile(
          join(client, "releases", releaseId, "assets/chunk.js"),
          "utf8",
        ),
      ).toBe(`chunk ${releaseId}`);
      const manifest = JSON.parse(
        await readFile(
          join(client, "releases", releaseId, "mf-manifest.json"),
          "utf8",
        ),
      );
      expect(manifest.metaData.buildInfo.buildVersion).toBe(releaseId);
    }
    expect(await readFile(join(client, "remoteEntry.js"), "utf8")).toBe(b);
    await expect(stat(join(archive, b, "releases"))).rejects.toThrow();
    await restoreStart18Releases({ client, archive });
    expect(
      await readFile(join(client, "releases", a, "remoteEntry.js"), "utf8"),
    ).toBe(a);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
