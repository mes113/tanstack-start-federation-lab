import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createRsbuild } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { tanstackStartModuleFederation } from "@module-federation/tanstack/rsbuild";
import nodeEntryLoader from "@module-federation/tanstack/node-entry-loader";
import { createInstance } from "@module-federation/runtime";
import React from "react";
import { renderToString } from "react-dom/server";
import { JSDOM } from "jsdom";

// Separate installations are intentional: npm aliases would let react-dom 18
// resolve the workspace's React 19 and invalidate the experiment.
const root = resolve("test-results/react-versions");
const results = [];
const originalNodeEnv = process.env.NODE_ENV;
for (const { version, classic } of [
  { version: "18.3.1", classic: false },
  { version: "18.3.1", classic: true },
  { version: "19.2.0", classic: false },
]) {
  const directory = join(root, version);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({
      name: `react-version-fixture-${version}`,
      private: true,
      dependencies: { react: version, "react-dom": version },
    }),
  );
  const npm = process.env.npm_execpath;
  assert.ok(
    npm,
    "Run with npm run test:react-versions so npm's CLI path is available",
  );
  const install = spawnSync(
    npm ? process.execPath : process.platform === "win32" ? "npm.cmd" : "npm",
    [
      ...(npm ? [npm] : []),
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ],
    { cwd: directory, stdio: "inherit", windowsHide: true },
  );
  if (install.error) throw install.error;
  assert.equal(install.status, 0, "fixture installation failed");
  await writeFile(
    join(directory, "probe.jsx"),
    `import React, { useState } from 'react';
export const runtimeReact = React;
export function Probe() {
  const [count] = useState(7);
  return <button data-version={React.version}>{count}</button>;
}
`,
  );
  await writeFile(join(directory, "index.js"), "export {};\n");
  const name = `react_${version.replaceAll(".", "_")}_${classic ? "classic" : "automatic"}`;
  const build = await createRsbuild({
    cwd: directory,
    rsbuildConfig: {
      root: directory,
      logLevel: "error",
      tools: {
        swc: {
          jsc: {
            transform: {
              react: { runtime: classic ? "classic" : "automatic" },
            },
          },
        },
      },
      environments: {
        client: { source: { entry: { index: "./index.js" } } },
      },
      plugins: [
        pluginReact(),
        ...tanstackStartModuleFederation({
          federation: {
            name,
            exposes: { "./Probe": "./probe.jsx" },
            dts: false,
          },
          server: true,
        }),
      ],
    },
  });
  await build.build();
  // Rsbuild sets NODE_ENV during builds; keep subsequently imported renderers
  // in the same mode as the host React imported at script startup.
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  const server = createServer(async (request, response) => {
    try {
      const path = resolve(directory, "dist", `.${request.url}`);
      if (
        !path.startsWith(join(directory, "dist") + "/") &&
        !path.startsWith(join(directory, "dist") + "\\")
      ) {
        response.writeHead(403).end();
        return;
      }
      response.end(await readFile(path));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const host = createInstance({
      name: `host_${name}`,
      shareStrategy: "loaded-first",
      remotes: [
        {
          name,
          entry: `http://127.0.0.1:${server.address().port}/remoteEntry.ssr.cjs`,
          type: "commonjs-module",
        },
      ],
      plugins: [nodeEntryLoader()],
      shared: {
        react: {
          version: React.version,
          lib: () => React,
          shareConfig: { singleton: true, requiredVersion: React.version },
        },
      },
    });
    let remote;
    try {
      remote = await host.loadRemote(`${name}/Probe`);
    } catch (error) {
      if (version !== "18.3.1" || classic) throw error;
      assert.match(error.message, /ReactCurrentOwner/);
      results.push({
        builtAgainst: version,
        jsx: "automatic",
        sharedSSR: "rejected",
        error: error.message,
      });
      continue;
    }
    assert.ok(
      version !== "18.3.1" || classic,
      "React 18 automatic JSX unexpectedly loaded; review the compatibility result",
    );
    assert.equal(
      remote.runtimeReact,
      React,
      "SSR must use the host React instance",
    );
    const html = renderToString(React.createElement(remote.Probe));
    assert.match(html, /7<\/button>/);
    assert.ok(html.includes(`data-version="${React.version}"`));
    results.push({
      builtAgainst: version,
      jsx: classic ? "classic" : "automatic",
      actualSharedSSR: remote.runtimeReact.version,
      ssr: "pass",
    });
  } finally {
    await new Promise((done) => server.close(done));
  }
}

const react18Require = createRequire(join(root, "18.3.1/package.json"));
const React18 = react18Require("react");
const server18 = react18Require("react-dom/server");
const React192 = createRequire(join(root, "19.2.0/package.json"))("react");
function Own18() {
  const [count] = React18.useState(18);
  return React18.createElement("span", null, count);
}
assert.match(server18.renderToString(React18.createElement(Own18)), /18/);
assert.throws(() => renderToString(React.createElement(Own18)));
assert.throws(() =>
  renderToString(React18.createElement("span", null, "old element")),
);
function Own19() {
  const [count] = React.useState(19);
  return React.createElement("span", null, count);
}
assert.throws(() => server18.renderToString(React18.createElement(Own19)));
function Own192() {
  const [count] = React192.useState(19);
  return React192.createElement("span", null, count);
}
assert.throws(() => renderToString(React.createElement(Own192)));
results.push({
  separate18Renderer: "pass",
  hooks18Inside19Renderer: "rejected",
  element18Inside19Renderer: "rejected",
  hooks19Inside18Renderer: "rejected",
});
results.push({ separateReact192Inside193Renderer: "rejected" });

// Simulated DOM: each root owns its matching React/ReactDOM pair. No component,
// element, or context is passed across the root boundary.
const dom = new JSDOM('<div id="r18"></div><div id="r19"></div>', {
  url: "http://localhost",
});
const saved = new Map();
for (const key of ["window", "document", "navigator"]) {
  saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: dom.window[key],
  });
}
const { createRoot: root18 } = react18Require("react-dom/client");
const { createRoot: root19 } = await import("react-dom/client");
const { flushSync: flush18 } = react18Require("react-dom");
const { flushSync: flush19 } = await import("react-dom");
const roots = [];
function Counter18() {
  const [count, setCount] = React18.useState(18);
  return React18.createElement(
    "button",
    { onClick: () => setCount(count + 1) },
    count,
  );
}
function Counter19() {
  const [count, setCount] = React.useState(19);
  return React.createElement(
    "button",
    { onClick: () => setCount(count + 1) },
    count,
  );
}
try {
  const a = root18(document.getElementById("r18"));
  roots.push(a);
  const b = root19(document.getElementById("r19"));
  roots.push(b);
  flush18(() => a.render(React18.createElement(Counter18)));
  flush19(() => b.render(React.createElement(Counter19)));
  flush18(() => document.querySelector("#r18 button").click());
  flush19(() => document.querySelector("#r19 button").click());
  assert.equal(document.querySelector("#r18 button").textContent, "19");
  assert.equal(document.querySelector("#r19 button").textContent, "20");
  results.push({
    independentDOMRoots: "pass",
    reactVersions: [React18.version, React.version],
    stateUpdates: "pass",
    environment: "jsdom",
  });
} finally {
  for (const root of roots) root.unmount();
  // Let both renderers finish their queued scheduler callbacks before removing
  // the simulated browser globals.
  await new Promise((done) => setTimeout(done, 50));
  dom.window.close();
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}
await writeFile(
  join(root, "results.json"),
  JSON.stringify(results, null, 2) + "\n",
);
console.log(JSON.stringify(results, null, 2));
