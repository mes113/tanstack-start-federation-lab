import { expect, test } from "@rstest/core";
import { createRequire } from "node:module";
import { createElement, Suspense } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { PassThrough } from "node:stream";
import {
  composeIsland,
  snapshotPayload,
} from "../packages/bridge-ssr/src/composition";
import { bufferRemoteStream } from "../packages/bridge-ssr/src/server";

test("SSR import/render failures degrade just the island without disclosing upstream details", async () => {
  const props = { value: "team" };
  const snapshot = await composeIsland({
    render: async () => {
      throw new Error("secret backend address");
    },
    props,
    moduleName: "r",
    identifierPrefix: "unique-",
  });
  expect(snapshot).toEqual({
    protocol: 1,
    moduleName: "r",
    identifierPrefix: "unique-",
    buildId: "client-only",
    reactVersion: "client-only",
    html: "",
    props,
    renderMode: "client",
  });
  expect(JSON.stringify(snapshot)).not.toContain("secret");
});
test("payload accounting includes UTF-8 bytes and JSON escaping", () => {
  const html = '<p>é "quoted"</p>';
  expect(
    snapshotPayload({
      protocol: 1,
      moduleName: "r",
      identifierPrefix: "i",
      buildId: "b",
      reactVersion: "18",
      html,
      props: {},
    }),
  ).toEqual({
    htmlBytes: Buffer.byteLength(html),
    serializedHtmlBytes: Buffer.byteLength(JSON.stringify(html)),
    duplicatedHtmlBytes:
      Buffer.byteLength(html) + Buffer.byteLength(JSON.stringify(html)),
  });
});

const require18 = createRequire(
  new URL("../apps/start18-remote/package.json", import.meta.url),
);
const react18: typeof import("react") = require18("react");
const renderer18: typeof import("react-dom/server") =
  require18("react-dom/server");

test("the actual React 18 renderer buffers resolving remote Suspense instead of returning its fallback", async () => {
  let release!: () => void;
  let resolved = false;
  const gate = new Promise<void>((yes) => {
    release = () => {
      resolved = true;
      yes();
    };
  });
  function Remote() {
    if (!resolved) throw gate;
    return react18.createElement("strong", null, "remote resolved");
  }
  const promise = bufferRemoteStream(
    react18.createElement(
      react18.Suspense,
      { fallback: react18.createElement("span", null, "remote pending") },
      react18.createElement(Remote),
    ),
    "remote-",
    renderer18.renderToPipeableStream,
  );
  release();
  const html = await promise;
  expect(html).toContain("remote resolved");
  expect(html).not.toContain("remote pending");
  expect(html).not.toContain("$RC(");
});

test("React 19 streams its shell while the buffered React 18 island is still pending", async () => {
  let resolve!: (html: string) => void;
  let html: string | undefined;
  const deferred = new Promise<string>((yes) => {
    resolve = yes;
  });
  const finished = deferred.then((value) => {
    html = value;
  });
  function Island() {
    if (html === undefined) throw finished;
    return createElement("div", { dangerouslySetInnerHTML: { __html: html } });
  }
  const output = new PassThrough();
  let received = "";
  output.on("data", (chunk) => {
    received += chunk.toString();
  });
  const ended = new Promise<void>((yes, no) => {
    output.on("end", yes);
    output.on("error", no);
  });
  let shell!: () => void;
  const shellReady = new Promise<void>((yes) => {
    shell = yes;
  });
  const stream = renderToPipeableStream(
    createElement(
      "main",
      null,
      createElement("h1", null, "host shell"),
      createElement(
        Suspense,
        { fallback: createElement("p", null, "island pending") },
        createElement(Island),
      ),
    ),
    {
      onShellReady() {
        stream.pipe(output);
        shell();
      },
      onError(error) {
        output.destroy(
          error instanceof Error ? error : new Error(String(error)),
        );
      },
    },
  );
  try {
    await shellReady;
    expect(received).toContain("host shell");
    expect(received).toContain("island pending");
    expect(received).not.toContain("remote resolved");
    resolve(
      await bufferRemoteStream(
        react18.createElement("strong", null, "remote resolved"),
        "remote-",
        renderer18.renderToPipeableStream,
      ),
    );
    await ended;
    expect(received).toContain("remote resolved");
  } finally {
    stream.abort();
    output.destroy();
  }
});
test("buffered remote rendering rejects oversized HTML and server errors", async () => {
  await expect(
    bufferRemoteStream(
      react18.createElement("p", null, "too much"),
      "r-",
      renderer18.renderToPipeableStream,
      { maxBytes: 1 },
    ),
  ).rejects.toThrow("HTML budget");
  function Broken(): never {
    throw new Error("remote render failed");
  }
  await expect(
    bufferRemoteStream(
      react18.createElement(Broken),
      "r-",
      renderer18.renderToPipeableStream,
    ),
  ).rejects.toThrow("remote render failed");
});
