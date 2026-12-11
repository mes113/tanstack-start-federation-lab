import { beforeAll, expect, test } from "@rstest/core";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require18 = createRequire(
  new URL("../../apps/start18-remote/package.json", import.meta.url),
);
let probe: typeof import("../fixtures/start18-boundary");
beforeAll(async () => {
  const bin = fileURLToPath(
    new URL("../../node_modules/@rsbuild/core/bin/rsbuild.js", import.meta.url),
  );
  await promisify(execFile)(process.execPath, [bin, "build"], {
    cwd: dirname(require18.resolve("./package.json")),
    env: { ...process.env, START18_BOUNDARY_PROBE: "1" },
    windowsHide: true,
  });
  const container = require18("./dist/client/remoteEntry.ssr.cjs");
  await container.init({});
  probe = (await container.get("./boundary-probe"))();
}, 30000);

test.each([true, false])(
  "the actual React 18 Router hydration boundary: retained=%s",
  async (keepBoundary) => {
    const dom = document.createElement("div");
    document.body.append(dom);
    dom.innerHTML = await probe.serverHtml("router-probe-");
    const original = dom.querySelector("input");
    const errors: unknown[] = [];
    const { root, committed } = await probe.hydrate(
      dom,
      "router-probe-",
      keepBoundary,
      (error) => errors.push(error),
    );
    try {
      await committed;
      if (keepBoundary) {
        expect(errors).toEqual([]);
        expect(dom.querySelector("input")).toBe(original);
      } else {
        expect(errors.length).toBeGreaterThan(0);
        expect(dom.querySelector("input")).not.toBe(original);
      }
    } finally {
      root.unmount();
      dom.remove();
    }
  },
);
