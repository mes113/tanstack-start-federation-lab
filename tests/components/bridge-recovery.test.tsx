import { beforeAll, expect, test } from "@rstest/core";
import { Activity, StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { BridgeIsland } from "../../packages/bridge-ssr/src/react";
import { composeIsland } from "../../packages/bridge-ssr/src/composition";

const require18 = createRequire(
  new URL("../../apps/legacy-remote/package.json", import.meta.url),
);
let remote: typeof import("../../apps/legacy-remote/src/export-app");
let ssr: typeof import("../../apps/legacy-remote/src/ssr");
beforeAll(async () => {
  // Compile the actual remote with its own aliases and share scope. Importing
  // its source into the host test bundle would erase that isolation.
  const bin = fileURLToPath(
    new URL("../../node_modules/@rsbuild/core/bin/rsbuild.js", import.meta.url),
  );
  await promisify(execFile)(process.execPath, [bin, "build"], {
    cwd: dirname(require18.resolve("./package.json")),
    windowsHide: true,
  });
  const container = require18("./dist/remoteEntry.ssr.cjs");
  await container.init({});
  remote = (await container.get("./export-app"))();
  ssr = (await container.get("./ssr"))();
}, 30000);
const load = async () => remote;

test("an SSR failure recovers through the actual React 18 client root while the host stays rendered", async () => {
  const props = { label: "Recovered island", initialCount: 3 };
  const snapshot = await composeIsland({
    render: async () => {
      throw new Error("SSR unavailable");
    },
    props,
    moduleName: "legacy/export-app",
    identifierPrefix: "client-recovery-",
  });
  render(
    <main>
      <h1>Host shell</h1>
      <BridgeIsland snapshot={snapshot} load={load} props={props} />
    </main>,
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Remote-owned input")).toBeTruthy(),
  );
  expect(screen.getByText("Host shell")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("real Bridge React 18 hydrates under host StrictMode and reconnects after root disposal", async () => {
  const props = { label: "Strict island", initialCount: 2 };
  const snapshot = await ssr.render(props, "strict-real-");
  const view = (mode: "visible" | "hidden") => (
    <StrictMode>
      <Activity mode={mode}>
        <BridgeIsland snapshot={snapshot} load={load} props={props} />
      </Activity>
    </StrictMode>
  );
  const mounted = render(view("visible"));
  await waitFor(() =>
    expect(screen.getByTestId("bridge-status").textContent).toContain(
      "Hydrated",
    ),
  );
  expect(screen.getByLabelText("Remote-owned input").id).toContain(
    "strict-real-",
  );
  mounted.rerender(view("hidden"));
  // Let the old renderer finish teardown before reconnecting its container.
  await waitFor(() =>
    expect(
      mounted.container.querySelector("[data-bridge-island]")?.childNodes
        .length,
    ).toBe(0),
  );
  mounted.rerender(view("visible"));
  await waitFor(() =>
    expect(screen.getByLabelText("Remote-owned input")).toBeTruthy(),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByTestId("bridge-status").textContent).toContain("Hydrated");
});
