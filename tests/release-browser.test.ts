import { afterAll, beforeAll, expect, test } from "@rstest/playwright";
import { createRsbuild } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { snapshot } from "./fixtures/start18-boundary";

const root = fileURLToPath(new URL("../", import.meta.url));
const require18 = createRequire(
  new URL("../apps/start18-remote/package.json", import.meta.url),
);
const releases = [
  randomBytes(16).toString("hex"),
  randomBytes(16).toString("hex"),
];
let fixture: string;
let html: string;
const snapshots: Array<Awaited<ReturnType<typeof snapshot>>> = [];
beforeAll(async () => {
  fixture = await mkdtemp(join(tmpdir(), "mfa-browser-release-"));
  for (const [index, releaseId] of releases.entries()) {
    await promisify(execFile)(
      process.execPath,
      [join(root, "scripts/start18-release.mjs")],
      {
        cwd: root,
        env: {
          ...process.env,
          START18_RELEASE_ID: releaseId,
          START18_BOUNDARY_PROBE: "1",
        },
        windowsHide: true,
      },
    );
    const container = require18(
      `./dist/client/releases/${releaseId}/remoteEntry.ssr.cjs`,
    );
    await container.init({});
    snapshots.push(
      await (
        await container.get("./boundary-probe")
      )().snapshot(`release-${index}-`),
    );
  }
  const build = await createRsbuild({
    rsbuildConfig: {
      root,
      mode: "production",
      plugins: [pluginReact()],
      source: {
        entry: { index: join(root, "tests/fixtures/release-browser.tsx") },
        define: { RELEASE_SNAPSHOTS: JSON.stringify(snapshots) },
      },
      output: { distPath: { root: fixture }, cleanDistPath: false },
    },
  });
  await build.build();
  html = await readFile(join(fixture, "index.html"), "utf8");
}, 120000);
afterAll(async () => {
  if (
    fixture &&
    dirname(fixture) === resolve(tmpdir()) &&
    fixture.includes("mfa-browser-release-")
  )
    await rm(fixture, { recursive: true, force: true });
});

test("missing retained A stays an island error and never loads mutable latest B", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const requests: string[] = [];
  try {
    await context.route("http://host.fixture/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/")
        return route.fulfill({ contentType: "text/html", body: html });
      const file = resolve(fixture, "." + path);
      return file.startsWith(resolve(fixture) + sep)
        ? route.fulfill({ path: file })
        : route.fulfill({ status: 404 });
    });
    await context.route("http://remote.fixture/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (path.startsWith(`/releases/${releases[0]}/`))
        return route.fulfill({
          status: 404,
          body: "removed",
          headers: { "access-control-allow-origin": "*" },
        });
      const base = resolve(root, "apps/start18-remote/dist/client");
      const file = resolve(base, "." + path);
      return file.startsWith(base + sep)
        ? route.fulfill({
            path: file,
            headers: { "access-control-allow-origin": "*" },
          })
        : route.fulfill({ status: 404 });
    });
    const page = await context.newPage();
    await page.goto("http://host.fixture/");
    await expect(page.getByTestId("bridge-status").nth(0)).toHaveAttribute(
      "role",
      "alert",
    );
    await expect(page.getByTestId("bridge-status").nth(1)).toContainText(
      "Hydrated",
    );
    await expect(
      page.getByRole("heading", { name: "Host React 19 shell" }),
    ).toBeVisible();
    expect(requests).toContain(`/releases/${releases[0]}/mf-manifest.json`);
    expect(requests).not.toContain("/mf-manifest.json");
  } finally {
    await context.close();
  }
});

test("actual browser hydration pins retained A after B deployment and both releases coexist", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const requests: string[] = [];
  const errors: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((yes) => {
    release = yes;
  });
  try {
    await context.route("http://host.fixture/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/")
        return route.fulfill({ contentType: "text/html", body: html });
      const file = resolve(fixture, "." + path);
      if (!file.startsWith(resolve(fixture) + sep))
        return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
    await context.route("http://remote.fixture/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      // The mutable root always serves B; retained paths choose their own build.
      const selected = path.startsWith("/releases/")
        ? path
        : `/releases/${releases[1]}${path}`;
      const base = resolve(root, "apps/start18-remote/dist/client");
      const file = resolve(base, "." + selected);
      if (!file.startsWith(base + sep)) return route.fulfill({ status: 404 });
      if (extname(file) === ".js") await gate;
      await route.fulfill({
        path: file,
        headers: { "access-control-allow-origin": "*" },
      });
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("http://host.fixture/", { waitUntil: "domcontentloaded" });
    const inputs = page.getByLabel("Start 18 input", { exact: true });
    await expect(inputs).toHaveCount(2);
    await inputs.evaluateAll((elements) =>
      elements.forEach((element) =>
        Object.defineProperty(element, "retainedSSR", { value: true }),
      ),
    );
    const ids = await inputs.evaluateAll((elements) =>
      elements.map((element) => element.id),
    );
    expect(ids[0]).not.toBe(ids[1]);
    release();
    await expect(page.getByTestId("bridge-status").nth(0)).toContainText(
      "Hydrated",
    );
    await expect(page.getByTestId("bridge-status").nth(1)).toContainText(
      "Hydrated",
    );
    expect(
      await inputs.evaluateAll((elements) =>
        elements.every((element) => Object.hasOwn(element, "retainedSSR")),
      ),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Start 18 count: 0", exact: true })
      .nth(0)
      .click();
    await expect(
      page.getByRole("button", { name: "Start 18 count: 1", exact: true }),
    ).toBeVisible();
    expect(requests).toContain(`/releases/${releases[0]}/mf-manifest.json`);
    expect(requests).toContain(`/releases/${releases[1]}/mf-manifest.json`);
    expect(requests).not.toContain("/mf-manifest.json");
    expect(errors).toEqual([]);
  } finally {
    release();
    await context.close();
  }
});
