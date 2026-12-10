/**
 * This oracle owns BridgeIsland's reconnection after its renderer destroys DOM,
 * and renderBridgeSnapshot's buffered renderer completion. Observations are
 * taken after controlled effect replay and after the renderer promise settles.
 *
 * <BridgeIsland snapshot={s} /> // -> hydrates once, then mounts CSR on reconnect
 * renderBridgeSnapshot({ renderToString: buffered }) // -> resolved HTML
 *
 * A detached root may clear all of its DOM before the host reactivates an
 * island. Hydrating that empty container cannot restore the original tree.
 * For every reconnect after teardown, the new provider must wait for disposal
 * and use client rendering. For every buffered server renderer, the snapshot
 * contains its completed HTML, or rejects its failure after cleanup. Decision
 * by Aleks (GitHub mes113), 2026-12-09: implement Nsttt's StrictMode and buffered
 * remote Suspense recommendations in PR 28.
 *
 * The models predict mounting mode and the resolved string from independent
 * inputs. Histories vary replay count and async completion/failure. The driver
 * calls real public APIs with a provider that clears its container on destroy.
 * Its observations include errors as data. These tests do not establish native
 * React 18 hydration, browser fetching or TanStack document streaming.
 */
import { Activity, StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import fc from "fast-check";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { BridgeIsland } from "../packages/bridge-ssr/src/react";
import {
  createHydratingProvider,
  renderBridgeSnapshot,
} from "../packages/bridge-ssr/src/producer";
import type {
  RemoteModule,
  Snapshot,
} from "../packages/bridge-ssr/src/protocol";

const authority =
  "Decision by Aleks (GitHub mes113), 2026-12-09: implement Nsttt's PR 28 recommendations.";
const limits =
  "Controlled provider/renderer; native React 18 and network streaming have separate tests.";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

oracleProperty({
  id: "cancelled-render-cannot-publish-success",
  owns: ["packages/bridge-ssr/src/react.tsx#ConnectedIsland"],
  law: {
    statement:
      "For every cancelled provider render, its completion cannot publish hydration success while its replacement is still pending.",
    authority:
      "packages/bridge-ssr/README.md: cleanup suppresses late updates after unmount; visible success follows completed hydration.",
    limits,
  },
  histories: {
    arbitrary: fc.record({
      value: fc.string({ maxLength: 20 }),
      interruptions: fc.integer({ min: 0, max: 3 }),
    }),
    runs: 10,
    fixedSeeds: [281210],
    bases: 1,
    states: ["pending-replacement"],
    constructed: [
      {
        name: "pending-replacement",
        enters: ["pending-replacement"],
        build: (h: { value: string; interruptions: number }) => ({
          ...h,
          interruptions: 2,
        }),
      },
    ],
  },
  model: () => ({
    initialRole: "status",
    failureRole: "alert",
    before: false,
    after: true,
    retryRole: "status",
    reload: false,
    events: ["render", "destroy", "render"],
  }),
  driver: async (h, observe) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let first!: () => void, second!: () => void;
    const gates = [
      new Promise<void>((yes) => {
        first = yes;
      }),
      new Promise<void>((yes) => {
        second = yes;
      }),
    ];
    let rendered = 0;
    const events: string[] = [];
    const snapshot: Snapshot<{ value: string }> = {
      protocol: 1,
      moduleName: "r",
      buildId: "a",
      reactVersion: "18",
      identifierPrefix: "i",
      html: "SSR",
      props: h,
    };
    let reportStaleError!: (reason: unknown) => void;
    const load = async () => ({
      createSsrProvider() {
        return {
          async render() {
            events.push("render");
            await gates[rendered++];
          },
          destroy() {
            events.push("destroy");
          },
        };
      },
    });
    const show = async (
      mode: "hidden" | "visible",
      loader: () => Promise<RemoteModule<typeof h>> = load,
    ) => {
      await act(async () =>
        root.render(
          <Activity mode={mode}>
            <BridgeIsland snapshot={snapshot} load={loader} props={h} />
          </Activity>,
        ),
      );
    };
    try {
      let finishLoad!: () => void;
      const loading = new Promise<void>((resolve) => {
        finishLoad = resolve;
      });
      await show("visible", async () => {
        await loading;
        return {
          createSsrProvider(_snapshot, onError) {
            reportStaleError = onError;
            return {
              render() {
                throw new Error("offline");
              },
              destroy() {},
            };
          },
        };
      });
      const role = () =>
        container
          .querySelector('[data-testid="bridge-status"]')
          ?.getAttribute("role");
      const initialRole = role();
      await act(async () => finishLoad());
      const failureRole = role();
      await show("visible");
      await show("hidden");
      await show("visible");
      for (let i = 0; i < h.interruptions; i++) {
        await show("hidden");
        await show("visible");
      }
      await act(async () => first());
      const before = container
        .querySelector('[data-testid="bridge-status"]')
        ?.textContent?.startsWith("Hydrated");
      await act(async () => second());
      await act(async () => reportStaleError("late failure"));
      const after = container
        .querySelector('[data-testid="bridge-status"]')
        ?.textContent?.startsWith("Hydrated");
      observe("result", {
        initialRole,
        failureRole,
        before,
        after,
        events: [...events],
        retryRole: role(),
        reload: Boolean(container.querySelector("a")),
      });
      observe("reach", "pending-replacement");
    } catch (error) {
      observe("error", String(error));
    } finally {
      await act(async () => {
        first();
        second();
        root.unmount();
      });
      container.remove();
    }
  },
  check: (_h, trace, model) =>
    differs(
      "error",
      "cancelled-render-cannot-publish-success",
      trace.find((o) => o.checkpoint === "error")?.value,
      undefined,
    ) ??
    differs(
      "result",
      "cancelled-render-cannot-publish-success",
      trace.find((o) => o.checkpoint === "result")?.value,
      model,
    ) ??
    pass,
  calibrations: [
    {
      name: "stale hydration success",
      law: "cancelled-render-cannot-publish-success",
      history: { constructed: "pending-replacement" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "result"
            ? { ...o, value: { ...(o.value as object), before: true } }
            : o,
        ),
    },
  ],
});

// Design grammar (>=3 gaps in createHydratingProvider/ConnectedIsland): keep
// named laws at load, render and dispose checkpoints. Model parts are mounting
// mode (fresh SSR/reconnect/fallback), renderer availability and completed root
// events. Witnesses are native hydration, fallback without matching metadata,
// reconnect after DOM clearing and refusal without a CSR renderer. Existing
// output/cleanup histories remain fixed. A transition table was considered;
// input-to-event traces are sufficient and avoid duplicating a root registry.
// No promise or model domain is weakened by recording these missing events.
oracleProperty({
  id: "client-root-selection",
  owns: ["packages/bridge-ssr/src/producer.ts#createHydratingProvider"],
  law: {
    statement:
      "For every explicit client-only fallback or reconnect, create and render one client root with the island prefix and error callback, update that root and destroy it; refuse unsupported client rendering.",
    authority,
    limits,
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom("hydrate", "reconnect", "fallback", "unsupported"),
      text: fc.string({ maxLength: 20 }),
    }),
    runs: 15,
    fixedSeeds: [281210],
    bases: 1,
    states: ["hydrate", "reconnect", "fallback", "unsupported"],
    constructed: ["hydrate", "reconnect", "fallback", "unsupported"].map(
      (kind) => ({
        name: kind,
        enters: [kind],
        build: (h: { kind: string; text: string }) => ({ ...h, kind }),
      }),
    ),
  },
  model: (h) =>
    h.kind === "unsupported"
      ? {
          events: [],
          errors: [],
          failure: "Remote does not support client rendering",
        }
      : {
          events: [
            {
              kind: h.kind === "hydrate" ? "hydrate" : "client",
              prefix: h.text,
            },
            ...(h.kind === "hydrate" ? [] : [{ tree: "first" }]),
            { tree: "next" },
            "destroy",
          ],
          errors: [h.text],
          failure: null,
        },
  driver: async (h, observe) => {
    const events: unknown[] = [];
    const errors: unknown[] = [];
    let failure: string | null = null;
    const dom = document.createElement("div");
    const snapshot: Snapshot<{ value: string }> = {
      protocol: 1,
      moduleName: "r",
      buildId: h.kind === "fallback" ? "client-only" : "build",
      reactVersion: h.kind === "fallback" ? "client-only" : "18",
      identifierPrefix: h.text,
      html: "SSR",
      props: { value: "first" },
      ...(h.kind === "hydrate" ? {} : { renderMode: "client" as const }),
    };
    const root = {
      render(tree: string) {
        events.push({ tree });
      },
      unmount() {
        events.push("destroy");
      },
    };
    try {
      let heldRoot: typeof root;
      const provider = createHydratingProvider({
        snapshot,
        buildId: "build",
        reactVersion: "18",
        onError: (error) => errors.push(error),
        makeBridge: (render) => ({
          async render(info) {
            heldRoot = render(info.props.value, info.dom);
          },
          destroy() {
            heldRoot.unmount();
          },
        }),
        hydrateRoot(_dom, _tree, options) {
          events.push({ kind: "hydrate", prefix: options.identifierPrefix });
          options.onRecoverableError(h.text);
          return root;
        },
        ...(h.kind === "unsupported"
          ? {}
          : {
              createRoot(
                _dom: HTMLElement,
                options: {
                  identifierPrefix: string;
                  onRecoverableError: (error: unknown) => void;
                },
              ) {
                events.push({
                  kind: "client",
                  prefix: options.identifierPrefix,
                });
                options.onRecoverableError(h.text);
                return root;
              },
            }),
      });
      await provider.render({
        dom,
        moduleName: "r",
        props: { value: "first" },
      });
      await provider.render({ dom, moduleName: "r", props: { value: "next" } });
      provider.destroy({ dom, moduleName: "r" });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    observe("result", { events, errors, failure });
    observe("reach", h.kind);
  },
  check: (_h, trace, model) =>
    differs(
      "result",
      "client-root-selection",
      trace.find((o) => o.checkpoint === "result")?.value,
      model,
    ) ?? pass,
  calibrations: [
    {
      name: "hydrated fallback",
      law: "client-root-selection",
      history: { constructed: "fallback" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "result" ? { ...o, value: null } : o,
        ),
    },
  ],
});
oracleProperty({
  id: "reconnect-after-disposal",
  owns: ["packages/bridge-ssr/src/react.tsx#ConnectedIsland"],
  law: {
    statement:
      "For every reconnect after teardown, wait for disposal and mount with client rendering rather than hydrating emptied DOM.",
    authority,
    limits,
  },
  histories: {
    arbitrary: fc.record({
      replays: fc.integer({ min: 1, max: 3 }),
      strict: fc.boolean(),
    }),
    runs: 15,
    fixedSeeds: [281210],
    bases: 1,
    states: ["strict", "ordinary"],
    constructed: [true, false].map((strict) => ({
      name: strict ? "strict" : "ordinary",
      enters: [strict ? "strict" : "ordinary"],
      build: (h: { replays: number; strict: boolean }) => ({ ...h, strict }),
    })),
  },
  model: (h) => [
    "hydrate",
    ...Array.from({ length: h.replays }, () => "client"),
  ],
  driver: async (h, observe) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const modes: string[] = [];
    let active = false;
    const s: Snapshot<Record<string, never>> = {
      protocol: 1,
      moduleName: "remote",
      buildId: "a",
      reactVersion: "18",
      identifierPrefix: "instance-",
      html: "<p>SSR</p>",
      props: {},
    };
    const load = async () => ({
      createSsrProvider(
        snapshot: Snapshot<Record<string, never>> & { renderMode?: string },
      ) {
        return {
          async render({ dom }: { dom: HTMLElement }) {
            modes.push(
              active
                ? "overlap"
                : snapshot.renderMode === "client"
                  ? "client"
                  : dom.innerHTML
                    ? "hydrate"
                    : "empty-hydration",
            );
            active = true;
            dom.textContent = "remote";
          },
          destroy({ dom }: { dom: HTMLElement }) {
            active = false;
            dom.replaceChildren();
          },
        };
      },
    });
    const show = async (mode: "visible" | "hidden") => {
      await act(async () => {
        const island = (
          <Activity mode={mode}>
            <BridgeIsland snapshot={s} load={load} props={s.props} />
          </Activity>
        );
        root.render(h.strict ? <StrictMode>{island}</StrictMode> : island);
      });
    };
    try {
      await show("visible");
      for (let i = 0; i < h.replays; i++) {
        await show("hidden");
        await show("visible");
      }
      observe("modes", modes);
      observe("reach", h.strict ? "strict" : "ordinary");
    } catch (error) {
      observe("error", String(error));
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  },
  check: (_h, trace, model) =>
    differs(
      "error",
      "reconnect-after-disposal",
      trace.find((o) => o.checkpoint === "error")?.value,
      undefined,
    ) ??
    differs(
      "modes",
      "reconnect-after-disposal",
      trace.find((o) => o.checkpoint === "modes")?.value,
      model,
    ) ??
    pass,
  calibrations: [
    {
      name: "hydrate destroyed DOM",
      law: "reconnect-after-disposal",
      history: { constructed: "ordinary" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "modes"
            ? { ...o, value: ["hydrate", "empty-hydration"] }
            : o,
        ),
    },
  ],
});

oracleProperty({
  id: "buffered-server-renderer",
  owns: ["packages/bridge-ssr/src/producer.ts#renderBridgeSnapshot"],
  law: {
    statement:
      "For every buffered renderer, await its HTML or reject its failure, and release the provider once.",
    authority,
    limits,
  },
  histories: {
    arbitrary: fc.record({
      html: fc.string({ maxLength: 40 }),
      fail: fc.boolean(),
    }),
    runs: 15,
    fixedSeeds: [281210],
    bases: 1,
    states: ["resolved", "rejected"],
    constructed: [true, false].map((fail) => ({
      name: fail ? "rejected" : "resolved",
      enters: [fail ? "rejected" : "resolved"],
      build: (h: { html: string; fail: boolean }) => ({ ...h, fail }),
    })),
  },
  model: (h) => ({
    result: h.fail
      ? { error: "buffer failed" }
      : { html: h.html, htmlType: "string" },
    destroyed: 1,
  }),
  driver: async (h, observe) => {
    let destroyed = 0;
    let result: unknown;
    try {
      const s = await renderBridgeSnapshot({
        props: {},
        buildId: "a",
        reactVersion: "18",
        identifierPrefix: "i-",
        moduleName: "r",
        renderToString: async () => {
          if (h.fail) throw new Error("buffer failed");
          return h.html;
        },
        makeBridge: (render) => ({
          async render({ dom }) {
            render(null, dom);
          },
          destroy() {
            destroyed++;
          },
        }),
      });
      // Record the boundary's value shape before draining anything an invalid
      // implementation leaked; a Promise itself is not oracle observation data.
      result = {
        html: typeof s.html === "string" ? s.html : undefined,
        htmlType: typeof s.html,
      };
      await Promise.resolve(s.html).catch(() => {});
    } catch (error) {
      result = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
    observe("result", { result, destroyed });
    observe("reach", h.fail ? "rejected" : "resolved");
  },
  check: (_h, trace, model) =>
    differs(
      "result",
      "buffered-server-renderer",
      trace.find((o) => o.checkpoint === "result")?.value,
      model,
    ) ?? pass,
  calibrations: [
    {
      name: "promise leaked",
      law: "buffered-server-renderer",
      history: { constructed: "resolved" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "result"
            ? { ...o, value: { result: { html: null }, destroyed: 1 } }
            : o,
        ),
    },
  ],
});
