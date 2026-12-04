import React from "react";
import * as ReactDOM from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { createInstance } from "@module-federation/runtime";
import { createRemoteAppComponent } from "@module-federation/bridge-react/base";
import Shell from "./shell.mjs";

const config = await fetch("/config").then((response) => response.json());
const results = [];
const uncaught = [];
window.addEventListener("error", (event) => uncaught.push(event.message));
window.addEventListener("unhandledrejection", (event) =>
  uncaught.push(String(event.reason)),
);
const host = createInstance({
  name: `browser_host_${React.version.replaceAll(".", "_")}`,
  shareStrategy: "loaded-first",
  remotes: config.remotes,
  shared: {
    react: {
      version: React.version,
      lib: () => React,
      shareConfig: { singleton: true },
    },
    "react-dom": {
      version: ReactDOM.version.split("-")[0],
      lib: () => ReactDOM,
      shareConfig: { singleton: true },
    },
  },
});

function check(condition, message) {
  if (!condition) throw new Error(message);
}
async function until(predicate, message) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`Timed out: ${message}`);
}
function slot(title, html = "") {
  const section = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = title;
  const dom = document.createElement("div");
  dom.innerHTML = html;
  section.append(heading, dom);
  document.getElementById("cases").append(section);
  return dom;
}
async function test(name, fn) {
  try {
    const details = await fn();
    results.push({ name, status: "pass", ...details });
  } catch (error) {
    results.push({ name, status: "fail", error: error.stack });
  }
  document.getElementById("results").textContent = JSON.stringify(
    results,
    null,
    2,
  );
}

await test("real HTTP SSR shell + nested island hydration", async () => {
  const dom = document.getElementById("ssr-shell");
  const original = [...dom.querySelectorAll("button")];
  check(
    original.length === config.isolated.length,
    "HTTP response omitted remote SSR HTML",
  );
  const recoverable = [];
  let ready = false;
  const onReady = () => {
    ready = true;
  };
  const root = hydrateRoot(
    dom,
    React.createElement(Shell, { islands: config.isolated, onReady }),
    {
      onRecoverableError: (error) => recoverable.push(error.message),
    },
  );
  const islands = [];
  try {
    await until(() => ready, "host shell hydration");
    for (const remote of config.isolated) {
      const api = await host.loadRemote(`${remote.name}/island`);
      const target = dom.querySelector(`[data-shell-island="${remote.name}"]`);
      let mounted = false;
      const instance = api.mount(
        target,
        {
          label: "ssr",
          seed: 4,
          onLifecycle: (event) => {
            if (event === "mount") mounted = true;
          },
        },
        {
          hydrate: true,
          identifierPrefix: remote.prefix,
          onRecoverableError: (error) => recoverable.push(error.message),
        },
      );
      islands.push(instance);
      await until(() => mounted, `nested hydration ${remote.version}`);
    }
    check(
      original.every(
        (button, index) => dom.querySelectorAll("button")[index] === button,
      ),
      "nested hydration replaced server DOM",
    );
    for (const button of original) button.click();
    await until(
      () => original.every((button) => button.dataset.count === "5"),
      "nested island events",
    );
    root.render(
      React.createElement(Shell, {
        islands: config.isolated,
        title: "Updated host shell",
        onReady,
      }),
    );
    await until(
      () =>
        dom.querySelector("h2")?.textContent.startsWith("Updated host shell"),
      "host rerender",
    );
    check(
      original.every(
        (button) => button.isConnected && button.dataset.count === "5",
      ),
      "host rerender reset island state",
    );
    check(
      recoverable.length === 0,
      `nested hydration errors: ${recoverable.join("; ")}`,
    );
    return {
      hostReact: React.version,
      remoteVersions: config.isolated.map((remote) => remote.version),
      retainedServerDOM: true,
      hostRerenderPreservesState: true,
    };
  } finally {
    // Destroy remote roots before the owner removes their containers.
    for (const island of islands) island.destroy();
    root.unmount();
  }
});

for (const remote of config.isolated) {
  await test(`runtime CSR ${remote.version}`, async () => {
    const api = await host.loadRemote(`${remote.name}/island`);
    check(
      api.versions.react === remote.version,
      "remote React was substituted",
    );
    check(
      api.versions.renderer === remote.expectedRenderer,
      "renderer version mismatch",
    );
    const dom = slot(`Runtime ${remote.version}`);
    const lifecycle = [];
    const changes = [];
    const props = {
      label: "runtime",
      seed: 4,
      onChange: (value) => changes.push(value),
      onLifecycle: (event) => lifecycle.push(event),
    };
    const instance = api.mount(dom, props);
    try {
      await until(() => lifecycle.includes("mount"), "mount/effect");
      dom.querySelector("button").click();
      await until(
        () => dom.querySelector("button")?.dataset.count === "5",
        "state",
      );
      check(changes[0] === 5, "callback data did not cross the boundary");
      instance.update({ ...props, label: "updated" });
      await until(
        () => dom.querySelector("button")?.dataset.label === "updated",
        "props",
      );
      check(
        dom.querySelector("button").dataset.count === "5",
        "update reset state",
      );
    } finally {
      instance.destroy();
    }
    check(!dom.querySelector("button"), "destroy did not remove the root");
    check(lifecycle.join(",") === "mount,unmount", "effect cleanup missing");
    const remount = api.mount(dom, { label: "remount", seed: 9 });
    try {
      await until(
        () => dom.querySelector("button")?.dataset.count === "9",
        "remount",
      );
    } finally {
      remount.destroy();
    }
    return {
      versions: api.versions,
      callbacks: true,
      update: true,
      cleanup: true,
      remount: true,
    };
  });

  for (const mode of ["string", "stream"]) {
    await test(`runtime SSR ${mode} + hydration ${remote.version}`, async () => {
      const api = await host.loadRemote(`${remote.name}/island`);
      const dom = slot(`SSR ${mode} ${remote.version}`, remote.html[mode]);
      const serverButton = dom.querySelector("button");
      const serverId = serverButton.id;
      const errors = [];
      const lifecycle = [];
      const instance = api.mount(
        dom,
        {
          label: "ssr",
          seed: 4,
          onLifecycle: (event) => lifecycle.push(event),
        },
        {
          hydrate: true,
          identifierPrefix: remote.prefix,
          onRecoverableError: (error) => errors.push(error.message),
        },
      );
      try {
        await until(() => lifecycle.includes("mount"), "hydration/effect");
        check(
          dom.querySelector("button") === serverButton,
          "hydration replaced server DOM",
        );
        check(serverButton.id === serverId, "useId changed during hydration");
        serverButton.click();
        await until(() => serverButton.dataset.count === "5", "hydrated click");
        check(errors.length === 0, `hydration errors: ${errors.join("; ")}`);
      } finally {
        instance.destroy();
      }
      check(lifecycle.includes("unmount"), "hydration root leaked effects");
      return {
        versions: api.versions,
        retainedServerDOM: true,
        recoverableErrors: errors,
      };
    });
  }

  await test(`Bridge CSR ${remote.version}`, async () => {
    const dom = slot(`Bridge ${remote.version}`);
    const lifecycle = [];
    const changes = [];
    const props = {
      label: "bridge",
      seed: 4,
      onChange: (value) => changes.push(value),
      onLifecycle: (event) => lifecycle.push(event),
    };
    const RemoteApp = createRemoteAppComponent({
      loader: () => host.loadRemote(`${remote.name}/export-app`),
      loading: React.createElement("i", null, "loading"),
      fallback: ({ error }) =>
        React.createElement("pre", { "data-error": true }, String(error)),
    });
    const root = createRoot(dom);
    try {
      root.render(React.createElement(RemoteApp, props));
      await until(() => lifecycle.includes("mount"), "Bridge mount");
      const button = dom.querySelector("button");
      check(
        button.dataset.react === remote.version,
        "Bridge React was substituted",
      );
      check(
        button.dataset.renderer === remote.expectedRenderer,
        "Bridge renderer mismatch",
      );
      button.click();
      await until(() => button.dataset.count === "5", "Bridge state");
      check(changes[0] === 5, "Bridge callback missing");
      root.render(
        React.createElement(RemoteApp, { ...props, label: "bridge-updated" }),
      );
      await until(
        () => dom.querySelector("button")?.dataset.label === "bridge-updated",
        "Bridge props",
      );
      check(
        dom.querySelector("button").dataset.count === "5",
        "Bridge props reset state",
      );
    } finally {
      root.unmount();
    }
    await until(() => lifecycle.includes("unmount"), "Bridge cleanup");
    check(!dom.querySelector("button"), "Bridge root not removed");
    return {
      react: remote.version,
      callbacks: true,
      update: true,
      cleanup: true,
    };
  });

  await test(`Bridge SSR shell + client mount ${remote.version}`, async () => {
    const dom = slot(
      `Bridge shell ${remote.version}`,
      config.bridgeShells[React.version][remote.name],
    );
    check(
      !dom.querySelector("button"),
      "Bridge unexpectedly server-rendered remote content",
    );
    const serverContainer = dom.querySelector("div");
    check(serverContainer, "Bridge SSR wrapper absent");
    const errors = [];
    const lifecycle = [];
    const RemoteApp = createRemoteAppComponent({
      loader: () => host.loadRemote(`${remote.name}/export-app`),
      loading: React.createElement("i", null, "loading"),
      fallback: ({ error }) => React.createElement("pre", null, String(error)),
    });
    const root = hydrateRoot(
      dom,
      React.createElement(RemoteApp, {
        label: "bridge-hydrated-shell",
        onLifecycle: (event) => lifecycle.push(event),
      }),
      { onRecoverableError: (error) => errors.push(error.message) },
    );
    try {
      await until(
        () => lifecycle.includes("mount"),
        "Bridge hydrated shell mount",
      );
      check(
        dom.querySelector("div") === serverContainer,
        "Bridge hydration replaced server wrapper",
      );
      const button = dom.querySelector("button");
      check(
        button.dataset.react === remote.version,
        "Bridge hydration used host React",
      );
      button.click();
      await until(
        () => button.dataset.count === "5",
        "Bridge hydrated shell event",
      );
      check(
        errors.length === 0,
        `Bridge shell hydration errors: ${errors.join("; ")}`,
      );
    } finally {
      root.unmount();
    }
    await until(
      () => lifecycle.includes("unmount"),
      "Bridge hydrated shell cleanup",
    );
    return {
      shellHydration: true,
      remoteContentSSR: false,
      clientMount: true,
      recoverableErrors: errors,
    };
  });
}

await test("simultaneous isolated roots", async () => {
  const instances = [];
  try {
    for (const remote of config.isolated) {
      const api = await host.loadRemote(`${remote.name}/island`);
      const dom = slot(`Concurrent ${remote.version}`);
      instances.push({
        instance: api.mount(dom, { label: remote.version, seed: 0 }),
        dom,
        remote,
      });
    }
    await until(
      () => instances.every(({ dom }) => dom.querySelector("button")),
      "concurrent roots",
    );
    instances[0].dom.querySelector("button").click();
    await until(
      () => instances[0].dom.querySelector("button").dataset.count === "1",
      "isolated update",
    );
    for (const { dom, remote } of instances.slice(1)) {
      check(
        dom.querySelector("button").dataset.count === "0",
        "state leaked between roots",
      );
      check(
        dom.querySelector("button").dataset.react === remote.version,
        "concurrent React mismatch",
      );
    }
    return {
      versions: instances.map(({ remote }) => remote.version),
      independentState: true,
    };
  } finally {
    for (const { instance } of instances) instance.destroy();
  }
});

// This is an intentional mismatch: confirm that our hydration diagnostics see
// a broken server/client contract instead of silently reporting success.
await test("negative: hydration data mismatch is detected", async () => {
  const remote = config.isolated[0];
  const api = await host.loadRemote(`${remote.name}/island`);
  const dom = slot("Expected hydration mismatch", remote.html.string);
  const errors = [];
  const instance = api.mount(
    dom,
    { label: "different-client-data", seed: 8 },
    {
      hydrate: true,
      identifierPrefix: remote.prefix,
      onRecoverableError: (error) => errors.push(error.message),
    },
  );
  try {
    await until(() => errors.length > 0, "expected hydration error");
    await until(
      () => dom.querySelector("button")?.dataset.count === "8",
      "mismatch recovery",
    );
    return { expectedRejection: true, errors };
  } finally {
    instance.destroy();
  }
});

for (const remote of config.shared) {
  await test(`shared component ${remote.version} on host ${React.version}`, async () => {
    const module = await host.loadRemote(`${remote.name}/Probe`);
    if (remote.version.startsWith("18") && React.version.startsWith("19")) {
      throw new Error(
        "React 18 automatic JSX unexpectedly loaded; review expectation",
      );
    }
    check(
      module.runtimeReact === React,
      "shared component did not get host React",
    );
    const dom = slot(`Shared ${remote.version}`);
    // This SSR is deliberately performed with the browser server renderer to
    // inspect shared hydration; real Node SSR is covered by test:react-versions.
    dom.innerHTML = renderToString(
      React.createElement(module.Probe, { label: "shared" }),
    );
    const original = dom.querySelector("button");
    const errors = [];
    const root = hydrateRoot(
      dom,
      React.createElement(module.Probe, { label: "shared" }),
      {
        onRecoverableError: (error) => errors.push(error.message),
      },
    );
    try {
      original.click();
      await until(
        () => original.dataset.count === "5",
        "shared hydration event",
      );
      check(
        dom.querySelector("button") === original,
        "shared hydration replaced DOM",
      );
      check(errors.length === 0, "shared hydration errors");
    } finally {
      root.unmount();
    }
    return {
      builtAgainst: remote.version,
      actualReact: module.runtimeReact.version,
      hydration: true,
    };
  });
  const latest = results.at(-1);
  if (
    remote.version.startsWith("18") &&
    React.version.startsWith("19") &&
    /ReactCurrentOwner/.test(latest.error ?? "")
  ) {
    latest.status = "pass";
    latest.expectedRejection = true;
  }
  if (
    remote.version.startsWith("19") &&
    React.version.startsWith("18") &&
    /Minified React error #31/.test(latest.error ?? "")
  ) {
    latest.status = "pass";
    latest.expectedRejection = true;
  }
}

await test("Bridge load failure uses fallback", async () => {
  const dom = slot("Expected load failure");
  const Missing = createRemoteAppComponent({
    loader: () => Promise.reject(new Error("expected remote unavailable")),
    loading: React.createElement("i", null, "loading"),
    fallback: ({ error }) =>
      React.createElement("pre", { "data-fallback": true }, error.message),
  });
  const root = createRoot(dom);
  try {
    root.render(React.createElement(Missing));
    await until(
      () => dom.querySelector("[data-fallback]"),
      "Bridge failure fallback",
    );
    check(
      dom.textContent.includes("expected remote unavailable"),
      "fallback lost error",
    );
    return { expectedRejection: true };
  } finally {
    root.unmount();
  }
});

const report = {
  runId: config.runId,
  hostReact: React.version,
  environment: "browser",
  userAgent: navigator.userAgent,
  results,
  uncaught,
};
document.getElementById("results").textContent = JSON.stringify(
  report,
  null,
  2,
);
await fetch(`/report/${React.version}`, {
  method: "POST",
  body: JSON.stringify(report),
});
document.title =
  results.some((result) => result.status === "fail") || uncaught.length
    ? "React compatibility: FAIL"
    : "React compatibility: PASS";
