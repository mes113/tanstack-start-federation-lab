import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { createRsbuild } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { tanstackStartModuleFederation } from "@module-federation/tanstack/rsbuild";
import nodeEntryLoader from "@module-federation/tanstack/node-entry-loader";
import { createInstance } from "@module-federation/runtime";

const sources = join(dirname(fileURLToPath(import.meta.url)), "react-compat");
const root = resolve("test-results/react-isolation");
const builds = join(root, "builds");
const versions = ["18.3.1", "19.2.0", "19.3.1"];
const hosts = [
  ["host18", "18.3.1"],
  ["host192", "19.2.0"],
  ["host19", "19.3.1"],
];
const bridgeVersion = "2.9.4";
const npm = process.env.npm_execpath;
assert.ok(npm, "Run with npm run test:react-isolation");
const originalNodeEnv = process.env.NODE_ENV;
const runId = new Date().toISOString();
const config = {
  runId,
  remotes: [],
  isolated: [],
  shared: [],
  bridgeShells: {},
};
const serverResults = [];
const reports = new Map();
const bridgeModules = new Map();
const hostShells = new Map();
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".json": "application/json",
  ".css": "text/css",
};
let resolveComplete;
const complete = new Promise((done) => (resolveComplete = done));

await mkdir(builds, { recursive: true });
// Every run must get fresh reports; old files are not treated as evidence.
await writeFile(join(root, "server-results.json"), "[]\n");
for (const [, version] of hosts) {
  await writeFile(
    join(root, `browser-${version}.json`),
    JSON.stringify({ runId, status: "not-run" }) + "\n",
  );
}
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    response.setHeader("Cache-Control", "no-store");
    if (url.pathname === "/config") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(config));
      return;
    }
    if (url.pathname.startsWith("/report/") && request.method === "POST") {
      const version = url.pathname.slice("/report/".length);
      assert.ok(hosts.some(([, hostVersion]) => hostVersion === version));
      let body = "";
      for await (const chunk of request) {
        body += chunk;
        assert.ok(body.length < 1_000_000, "report too large");
      }
      const report = JSON.parse(body);
      assert.equal(report.hostReact, version);
      assert.equal(report.runId, runId);
      assert.ok(Array.isArray(report.results));
      reports.set(version, report);
      await writeFile(
        join(root, `browser-${version}.json`),
        JSON.stringify(report, null, 2) + "\n",
      );
      response.end("saved");
      const failed = report.results.filter((item) => item.status !== "pass");
      console.log(
        `Browser host ${version}: ${report.results.length - failed.length}/${report.results.length} passed; uncaught=${report.uncaught.length}`,
      );
      for (const item of failed) console.error(item.name, item.error);
      if (reports.size === hosts.length) resolveComplete();
      return;
    }
    if (url.pathname === "/") {
      response.setHeader("Content-Type", "text/html");
      response.end(
        "<h1>React compatibility lab</h1>" +
          hosts
            .map(
              ([name, version]) =>
                `<p><a href="/${name}/">React ${version} host</a></p>`,
            )
            .join(""),
      );
      return;
    }
    const path = resolve(
      builds,
      "." + decodeURIComponent(url.pathname),
      url.pathname.endsWith("/") ? "index.html" : "",
    );
    const pathFromBuilds = relative(builds, path);
    if (
      pathFromBuilds.startsWith(".." + sep) ||
      pathFromBuilds === ".." ||
      resolve(path) === builds
    ) {
      response.writeHead(403).end();
      return;
    }
    const extension = path.slice(path.lastIndexOf("."));
    response.setHeader(
      "Content-Type",
      mime[extension] ?? "application/octet-stream",
    );
    let content = await readFile(path);
    const hostVersion = hosts.find(
      ([name]) =>
        url.pathname === `/${name}/` || url.pathname === `/${name}/index.html`,
    )?.[1];
    if (hostVersion)
      content = content
        .toString()
        .replace(
          '<div id="ssr-shell"></div>',
          `<div id="ssr-shell">${hostShells.get(hostVersion)}</div>`,
        );
    response.end(content);
  } catch (error) {
    response.writeHead(404).end(error.message);
  }
});
await new Promise((done) =>
  server.listen(Number(process.env.REACT_COMPAT_PORT ?? 0), "127.0.0.1", done),
);
const baseURL = `http://127.0.0.1:${server.address().port}`;

async function fixture(version) {
  const directory = join(root, "packages", version);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify(
      {
        name: `react-compat-${version.replaceAll(".", "-")}`,
        private: true,
        dependencies: {
          react: version,
          "react-dom": version,
          "@module-federation/bridge-react": bridgeVersion,
        },
      },
      null,
      2,
    ),
  );
  const child = spawnSync(
    process.execPath,
    [npm, "install", "--ignore-scripts", "--no-audit", "--no-fund"],
    {
      cwd: directory,
      stdio: "inherit",
      windowsHide: true,
    },
  );
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `installation failed for ${version}`);
  for (const file of [
    "probe.jsx",
    "island.jsx",
    "ssr.jsx",
    "browser.jsx",
    "shell.mjs",
  ]) {
    await copyFile(join(sources, file), join(directory, file));
  }
  await writeFile(join(directory, "empty.js"), "export {};\n");
  await writeFile(
    join(directory, "template.html"),
    '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><h1>React compatibility lab</h1><div id="ssr-shell"></div><pre id="results">Running…</pre><div id="cases"></div></body></html>',
  );
  await writeFile(
    join(directory, "bridge.jsx"),
    `import { createBridgeComponent } from '@module-federation/bridge-react/v${version.split(".")[0]}';
import { Probe } from './probe.jsx';
export default createBridgeComponent({ rootComponent: Probe });\n`,
  );
  return directory;
}

async function build(directory, name, federation) {
  console.log(`Building ${name}`);
  const instance = await createRsbuild({
    cwd: directory,
    rsbuildConfig: {
      root: directory,
      logLevel: "error",
      source: { entry: { index: federation ? "./empty.js" : "./browser.jsx" } },
      environments: { client: {} },
      output: {
        distPath: { root: join(builds, name) },
        assetPrefix: `${baseURL}/${name}/`,
      },
      html: {
        title: `React compatibility ${name}`,
        template: join(directory, "template.html"),
      },
      plugins: [
        pluginReact(),
        ...(federation
          ? tanstackStartModuleFederation({
              client: { environment: "client" },
              federation,
              server: {
                exposes: { ...federation.exposes, "./ssr": "./ssr.jsx" },
              },
            })
          : []),
      ],
    },
  });
  try {
    await instance.build();
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
}

try {
  const directories = new Map();
  for (const version of versions)
    directories.set(version, await fixture(version));
  for (const version of versions) {
    const name = `isolated_${version.replaceAll(".", "_")}`;
    await build(directories.get(version), name, {
      name,
      shareScope: name,
      dts: false,
      bridge: { enableBridgeRouter: false },
      exposes: {
        "./Probe": "./probe.jsx",
        "./island": "./island.jsx",
        "./export-app": "./bridge.jsx",
      },
      // The TanStack plugin injects singleton defaults. Use a distinct share
      // scope per application so host React cannot replace its own pair.
    });
    config.remotes.push({
      name,
      entry: `${baseURL}/${name}/remoteEntry.js`,
      shareScope: name,
    });
    const host = createInstance({
      name: `server_${name}`,
      remotes: [
        {
          name,
          entry: `${baseURL}/${name}/remoteEntry.ssr.cjs`,
          type: "commonjs-module",
          shareScope: name,
        },
      ],
      plugins: [nodeEntryLoader()],
    });
    const ssr = await host.loadRemote(`${name}/ssr`);
    assert.equal(ssr.versions.react, version);
    // ReactDOM 18.3.1's production export includes a -next build suffix while
    // its development export does not. Verify the pinned release portion.
    assert.equal(ssr.versions.renderer.split("-")[0], version);
    const expectedRenderer = ssr.versions.renderer;
    const prefix = `${name}-`;
    const html = {
      string: ssr.render(
        { label: "ssr", seed: 4 },
        { identifierPrefix: prefix },
      ),
      stream: await ssr.stream(
        { label: "ssr", seed: 4 },
        { identifierPrefix: prefix },
      ),
    };
    for (const value of Object.values(html)) {
      assert.ok(value.includes(`data-react="${version}"`));
      assert.ok(value.includes('data-count="4"'));
    }
    const concurrent = await Promise.all([
      ssr.stream({ label: "request-a", seed: 1 }),
      ssr.stream({ label: "request-b", seed: 8 }),
    ]);
    assert.ok(concurrent[0].includes('data-label="request-a"'));
    assert.ok(!concurrent[0].includes("request-b"));
    assert.ok(concurrent[1].includes('data-count="8"'));
    const bridge = await host.loadRemote(`${name}/export-app`);
    bridgeModules.set(version, bridge);
    const provider = bridge.default();
    assert.equal(typeof provider.render, "function");
    assert.equal(typeof provider.destroy, "function");
    assert.equal(provider.renderToString, undefined);
    config.isolated.push({ name, version, expectedRenderer, prefix, html });
    serverResults.push({
      name,
      version,
      ssr: "pass",
      streaming: "pass",
      concurrentRequests: "pass",
      actualVersions: ssr.versions,
      bridgeProvider: Object.keys(provider),
    });
  }
  // Ordinary shared remotes keep the plugin defaults. Browser hosts are built
  // without an MF build plugin, testing the pure runtime API too.
  for (const version of versions) {
    const name = `shared_${version.replaceAll(".", "_")}`;
    await build(directories.get(version), name, {
      name,
      dts: false,
      bridge: { enableBridgeRouter: false },
      exposes: { "./Probe": "./probe.jsx" },
    });
    config.remotes.push({ name, entry: `${baseURL}/${name}/remoteEntry.js` });
    config.shared.push({ name, version });
  }
  for (const [name, version] of hosts) {
    const directory = directories.get(version);
    await build(directory, name);
    const require = createRequire(join(directory, "package.json"));
    const React = require("react");
    const {
      renderToString,
      renderToPipeableStream,
    } = require("react-dom/server");
    const {
      createRemoteAppComponent,
    } = require("@module-federation/bridge-react/base");
    const Shell = require("./shell.mjs").default;
    hostShells.set(
      version,
      renderToString(React.createElement(Shell, { islands: config.isolated })),
    );
    config.bridgeShells[version] = {};
    for (const remote of config.isolated) {
      let loadedOnServer = false;
      let renderedOnServer = false;
      const App = createRemoteAppComponent({
        loader: async () => {
          loadedOnServer = true;
          const module = bridgeModules.get(remote.version);
          const wrapped = {
            ...module,
            default: () => ({
              ...module.default(),
              render: () => {
                renderedOnServer = true;
              },
            }),
          };
          Object.defineProperty(wrapped, Symbol.for("mf_module_id"), {
            value: module[Symbol.for("mf_module_id")],
          });
          return wrapped;
        },
        loading: React.createElement("i", null, "loading"),
        fallback: () => React.createElement("i", null, "failed"),
      });
      const html = renderToString(React.createElement(App));
      const streamed = await new Promise((done, reject) => {
        const output = new PassThrough();
        let value = "";
        output.setEncoding("utf8");
        output.on("data", (chunk) => (value += chunk));
        output.on("end", () => done(value));
        output.on("error", reject);
        const stream = renderToPipeableStream(React.createElement(App), {
          onAllReady() {
            stream.pipe(output);
          },
          onError: reject,
        });
      });
      assert.equal(loadedOnServer, true);
      assert.equal(renderedOnServer, false);
      assert.ok(!html.includes("data-react"));
      assert.ok(!streamed.includes("data-react"));
      assert.ok(streamed.includes("loading"));
      config.bridgeShells[version][remote.name] = streamed;
      serverResults.push({
        name: `Bridge consumer SSR ${remote.version} on ${version}`,
        shellSSR: "pass",
        remoteContentSSR: false,
        loaderCalled: loadedOnServer,
        providerRenderCalled: renderedOnServer,
        html,
        streamed,
      });
    }
  }
  await writeFile(
    join(root, "server-results.json"),
    JSON.stringify(serverResults, null, 2) + "\n",
  );
  console.log(`READY ${baseURL}`);
  for (const [name] of hosts)
    console.log(`Open ${baseURL}/${name}/ to execute the real-browser matrix.`);
  if (process.argv.includes("--prepare-only")) {
    console.log(
      "Preparation and SSR checks passed. Browser checks were not run.",
    );
  } else {
    // The browser runs each matrix and posts its report. Bound the wait so a
    // missing browser never leaves an apparently successful process running.
    let timeout;
    try {
      await Promise.race([
        complete,
        new Promise((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new Error("Browser reports not received within 15 minutes"),
              ),
            15 * 60_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    assert.equal(reports.size, hosts.length);
    for (const report of reports.values()) {
      assert.equal(report.uncaught.length, 0, "uncaught browser errors");
      assert.equal(
        report.results.length,
        config.isolated.length * 5 + config.shared.length + 4,
        "browser matrix incomplete",
      );
      assert.ok(
        report.results.every((item) => item.status === "pass"),
        `browser matrix failed for ${report.hostReact}`,
      );
    }
    await writeFile(
      join(root, "results.json"),
      JSON.stringify(
        {
          runId,
          node: process.version,
          bridgeVersion,
          serverResults,
          browsers: [...reports.values()],
        },
        null,
        2,
      ) + "\n",
    );
    console.log("React compatibility matrix passed (SSR + all browser hosts).");
  }
} finally {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
