/**
 * BridgeIsland owns the boundary between immutable SSR snapshots and a remote
 * provider. This oracle checks accepted snapshot data, container identity,
 * initial/live props and cleanup at controlled promise boundaries. It owns
 * packages/bridge-ssr/src/react.tsx through the functions named below.
 *
 * <BridgeIsland snapshot={snapshot} load={load} props={live} />
 * // → accepts TanStack-serializable snapshot data, including bigint
 * // → hydrates server props before the latest live props
 * // → preserves remote DOM on live updates; replaces it on a changed snapshot
 * unmount() // → waits for render, destroys provider, suppresses queued updates
 * // → successful hydration shows Hydrated; failures retain HTML and show recovery
 *
 * Why must a Map change replace the island even when its HTML is identical?
 * The snapshot is a mount boundary, while live props are an update boundary.
 * Losing that distinction preserves state from a previous snapshot.
 *
 * For every valid snapshot with TanStack-serializable data, rendering does not
 * throw because of its data representation (README.md:38, TanStack serializer).
 * For every successful load, the first provider render uses server props and
 * its settled output uses the latest live props (README.md:49).
 * For every live-props update with a fixed snapshot, remote DOM is preserved
 * (README.md:48). For every substantively changed snapshot a fresh container
 * is mounted (README.md:47). For every unmount, cleanup waits for pending work,
 * destroys its provider and suppresses late updates (README.md:49–50).
 * For every successful hydration the visible status is Hydrated; load, provider
 * or hydration failures show their reason and a reload link while retaining
 * available SSR HTML (README.md:53–54; tests/bridge-ssr.test.ts:82,167).
 * All README references are to packages/bridge-ssr/README.md.
 *
 * The model derives values and lifecycle obligations directly from the plan;
 * it does not import production behavior. Generated histories vary data,
 * update sequences and promise boundaries. Constructed histories force each
 * boundary. The driver mounts the real component with an instrumented provider;
 * checks compare its public calls and DOM at each promised checkpoint.
 *
 * Limits: bounded acyclic data samples cover primitives, objects, arrays,
 * bigint, Date, Map and Set, not every custom serializer adapter. No real
 * React 18 hydration or browser asset loading is claimed here. Whether later
 * live updates should stop after a recoverable error is not decided here;
 * existing integration tests cover the real renderer.
 */
import { Activity, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import fc from "fast-check";
import {
  oracleProperty,
  differs,
  pass,
  type Observation,
} from "@tanstack/oracles";
import { BridgeIsland } from "../packages/bridge-ssr/src/react";
import type {
  RemoteModule,
  Snapshot,
} from "../packages/bridge-ssr/src/protocol";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
type Observe = (checkpoint: string, value: unknown) => void;
type Props = { value: unknown };
const authority = "packages/bridge-ssr/README.md:47–50";
const limits =
  "Bounded data and schedules; instrumented provider, no real remote hydration or error UI policy.";
const budget = { runs: 25, fixedSeeds: [281207], bases: 1 };
const text = fc.string({ maxLength: 20 });
const series = fc.array(text, { maxLength: 4 });
function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function snapshot(value: unknown): Snapshot<Props> {
  return {
    protocol: 1,
    moduleName: "remote",
    buildId: "build",
    reactVersion: "18.3.1",
    identifierPrefix: "oracle-",
    html: '<input value="SSR">',
    props: { value },
  };
}
function observed(trace: ReadonlyArray<Observation>, checkpoint: string) {
  return trace.find((entry) => entry.checkpoint === checkpoint)?.value;
}
function corrupt(checkpoint: string, value: unknown) {
  return (trace: ReadonlyArray<Observation>) =>
    trace.map((entry) =>
      entry.checkpoint === checkpoint ? { ...entry, value } : entry,
    );
}

// Test mechanics control load and render completion independently. Errors are
// data for the check, never a successful mutation kill by themselves.
async function mounted(
  run: (h: Awaited<ReturnType<typeof harness>>) => Promise<void>,
  observe: Observe,
  fault?: { stage: string; reason: unknown },
) {
  const h = await harness(fault);
  try {
    await run(h);
  } catch (error) {
    observe("error", String(error));
  } finally {
    observe("routing", h.routing());
    try {
      await h.dispose();
    } catch (error) {
      observe("error", String(error));
    }
  }
}
async function harness(fault?: { stage: string; reason: unknown }) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const loading = deferred();
  const calls: unknown[] = [];
  let gate: ReturnType<typeof deferred> | undefined;
  const gates: Array<ReturnType<typeof deferred>> = [];
  let currentSnapshot: Snapshot<Props>;
  let currentProps: Props;
  let destroyed = 0;
  let created = 0;
  let active = true;
  const routing: boolean[] = [];
  const module: RemoteModule<Props> = {
    createSsrProvider(_snapshot, onError) {
      if (fault?.stage === "factory") throw fault.reason;
      created++;
      return {
        render(info) {
          routing.push(
            info.dom === container.querySelector("[data-bridge-island]") &&
              info.moduleName === "remote",
          );
          calls.push(info.props.value);
          if (fault?.stage === "recoverable") onError(fault.reason);
          if (
            fault?.stage === "render" ||
            (fault?.stage === "update" && calls.length > 1)
          )
            return Promise.reject(fault.reason);
          const current = gate;
          gate = undefined;
          return current?.promise ?? Promise.resolve();
        },
        destroy(info) {
          routing.push(
            info.dom instanceof HTMLElement &&
              info.dom.hasAttribute("data-bridge-island") &&
              info.moduleName === "remote",
          );
          destroyed++;
        },
      };
    },
  };
  const load = async () => {
    await loading.promise;
    if (fault?.stage === "load") throw fault.reason;
    return module;
  };
  return {
    container,
    calls,
    counts: () => ({ created, destroyed, renders: calls.length }),
    routing: () => routing.every(Boolean),
    hold() {
      gate = deferred();
      gates.push(gate);
      return gate;
    },
    async render(s: Snapshot<Props>, ...values: unknown[]) {
      currentSnapshot = s;
      currentProps = values.length ? { value: values[0] } : s.props;
      await act(async () => {
        root.render(
          <Activity mode="visible">
            <BridgeIsland snapshot={s} load={load} props={currentProps} />
          </Activity>,
        );
      });
    },
    async visibility(mode: "hidden" | "visible") {
      await act(async () => {
        root.render(
          <Activity mode={mode}>
            <BridgeIsland
              snapshot={currentSnapshot}
              props={currentProps}
              load={load}
            />
          </Activity>,
        );
      });
    },
    async releaseLoad() {
      await act(async () => loading.resolve());
    },
    async unmount() {
      if (active) {
        await act(async () => root.unmount());
        active = false;
      }
    },
    async dispose() {
      await this.unmount();
      await act(async () => {
        loading.resolve();
        for (const waiting of gates) waiting.resolve();
      });
      container.remove();
    },
  };
}

type DataPlan = { kind: string; n: number; text: string };
const kinds = [
  "bigint",
  "map",
  "set",
  "date",
  "number",
  "nan",
  "infinity",
  "undefined",
  "object",
  "array",
  "string",
  "boolean",
  "null",
] as const;
const dataArbitrary = fc.record({
  kind: fc.constantFrom(...kinds),
  n: fc.integer(),
  text,
});

type Outcome = {
  stage: "success" | "load" | "factory" | "render" | "recoverable" | "update";
  message: string;
  reasonKind: "error" | "string";
  resume: boolean;
};
const outcomes = [
  "success",
  "load",
  "factory",
  "render",
  "recoverable",
  "update",
] as const;
// Outcome is independent of the component's flags: an explicit provider event
// determines the owed public status. Pending renders cannot imply success.
oracleProperty({
  id: "visible-outcome",
  owns: ["packages/bridge-ssr/src/react.tsx#ConnectedIsland"],
  law: {
    statement:
      "For every successful hydration the visible status is Hydrated; load, provider or hydration failures show their reason and a reload link, retaining available SSR HTML without a successful status masking the error.",
    authority:
      "packages/bridge-ssr/README.md:53–54; tests/bridge-ssr.test.ts:82,167",
    limits:
      "Instrumented provider; Error and string reasons, including empty strings. No policy for stopping subsequent updates after recoverable errors or real browser hydration recovery.",
  },
  histories: {
    ...budget,
    arbitrary: fc.record({
      stage: fc.constantFrom(...outcomes),
      message: text,
      reasonKind: fc.constantFrom("error" as const, "string" as const),
      resume: fc.boolean(),
    }),
    states: [...outcomes, "resumed-success"],
    constructed: [
      {
        name: "resumed-success",
        enters: ["resumed-success"],
        build: (p: Outcome): Outcome => ({
          ...p,
          stage: "success",
          resume: true,
        }),
      },
      ...outcomes.map((stage) => ({
        name: stage,
        enters: [stage],
        build: (p: Outcome): Outcome => ({ ...p, stage }),
      })),
    ],
  },
  model: (p) => ({
    alert: p.stage !== "success",
    message:
      p.stage === "success"
        ? "Hydrated · remote React owns this DOM"
        : p.message,
    reload: p.stage !== "success",
    retained: true,
    value: "SSR",
  }),
  driver: async (p, observe) => {
    const reason = p.reasonKind === "error" ? new Error(p.message) : p.message;
    await mounted(
      async (h) => {
        const s = snapshot("initial");
        const oldRender =
          p.resume && p.stage === "success" ? h.hold() : undefined;
        await h.render(s);
        const original = h.container.querySelector("input");
        await h.releaseLoad();
        if (oldRender) {
          await h.visibility("hidden");
          await h.visibility("visible");
          await act(async () =>
            oldRender.reject(new Error("stale provider failed")),
          );
          observe("reach", "resumed-success");
        }
        if (p.stage === "update") await h.render(s, "changed");
        const status = h.container.querySelector(
          '[data-testid="bridge-status"]',
        );
        observe("outcome", {
          alert: status?.getAttribute("role") === "alert",
          message: status?.textContent,
          reload:
            h.container.querySelector('a[href=""]')?.textContent ===
            "Reload example",
          retained: original === h.container.querySelector("input"),
          value: h.container.querySelector("input")?.value,
        });
        observe("reach", p.stage);
      },
      observe,
      { stage: p.stage, reason },
    );
  },
  check: (_p, trace, expected) =>
    differs("error", "visible-outcome", observed(trace, "error"), undefined) ??
    differs(
      "outcome",
      "visible-outcome",
      observed(trace, "outcome"),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: "error hidden by success",
      law: "visible-outcome",
      history: { constructed: "recoverable" },
      corrupt: corrupt("outcome", {
        alert: false,
        message: "Hydrated · remote React owns this DOM",
        reload: false,
        retained: true,
        value: "SSR",
      }),
    },
  ],
});
function data(plan: DataPlan, changed = false): unknown {
  const n = plan.n + (changed ? 1 : 0);
  switch (plan.kind) {
    case "bigint":
      return BigInt(n);
    case "map":
      return new Map([[plan.text, n]]);
    case "set":
      return new Set([n]);
    case "date":
      return changed ? new Date(plan.n).toISOString() : new Date(plan.n);
    case "nan":
      return changed ? null : NaN;
    case "infinity":
      return changed ? null : Infinity;
    case "undefined":
      return changed ? {} : { missing: undefined };
    case "object":
      return { [plan.text]: n };
    case "array":
      return [n, plan.text];
    case "string":
      return plan.text + (changed ? "!" : "");
    case "boolean":
      return changed;
    case "null":
      return changed ? false : null;
    default:
      return n;
  }
}
const dataHistories = {
  ...budget,
  arbitrary: dataArbitrary,
  states: [...kinds],
  constructed: kinds.map((kind) => ({
    name: kind,
    enters: [kind],
    build: (base: DataPlan): DataPlan => ({ ...base, kind }),
  })),
};

oracleProperty({
  id: "snapshot-data",
  work: { ratio: 1.01 },
  owns: ["packages/bridge-ssr/src/react.tsx#BridgeIsland"],
  law: {
    statement:
      "For every valid snapshot with TanStack-serializable data, rendering does not throw because of data representation.",
    authority:
      "packages/bridge-ssr/README.md:38; @tanstack/router-core DefaultSerializable",
    limits,
  },
  histories: dataHistories,
  model: () => ({ ssr: true, client: true }),
  driver: async (plan, observe) => {
    const s = snapshot(data(plan));
    try {
      renderToString(
        createElement(BridgeIsland, {
          snapshot: s,
          load: async () => {
            throw new Error("SSR must not load");
          },
          props: s.props,
        }),
      );
      observe("ssr", true);
    } catch (error) {
      observe("ssr", String(error));
    }
    await mounted(async (h) => {
      await h.render(s);
      observe("client", true);
    }, observe);
    observe("reach", plan.kind);
  },
  check: (_plan, trace, expected) =>
    differs("error", "snapshot-data", observed(trace, "error"), undefined) ??
    differs("ssr", "snapshot-data", observed(trace, "ssr"), expected.ssr) ??
    differs(
      "client",
      "snapshot-data",
      observed(trace, "client"),
      expected.client,
    ) ??
    pass,
  calibrations: [
    {
      name: "data rejected",
      law: "snapshot-data",
      history: { constructed: "number" },
      corrupt: corrupt("ssr", "TypeError"),
    },
  ],
});

oracleProperty({
  id: "snapshot-boundary",
  owns: ["packages/bridge-ssr/src/react.tsx#BridgeIsland"],
  law: {
    statement:
      "For every substantively changed snapshot, BridgeIsland mounts a fresh container.",
    authority,
    limits,
  },
  histories: dataHistories,
  model: () => ({ fresh: true, created: 2, destroyed: 1 }),
  driver: async (plan, observe) => {
    await mounted(async (h) => {
      await h.render(snapshot(data(plan)));
      await h.releaseLoad();
      const first = h.container.querySelector("[data-bridge-island]");
      await h.render(snapshot(data(plan, true)));
      observe("boundary", {
        fresh: first !== h.container.querySelector("[data-bridge-island]"),
        created: h.counts().created,
        destroyed: h.counts().destroyed,
      });
      const second = h.container.querySelector("[data-bridge-island]");
      await h.render(snapshot(data(plan)));
      observe("repeat-boundary", {
        fresh: second !== h.container.querySelector("[data-bridge-island]"),
        created: h.counts().created,
        destroyed: h.counts().destroyed,
      });
    }, observe);
    observe("reach", plan.kind);
  },
  check: (_plan, trace, expected) =>
    differs(
      "repeat-boundary",
      "snapshot-boundary",
      observed(trace, "repeat-boundary"),
      { fresh: true, created: 3, destroyed: 2 },
    ) ??
    differs(
      "error",
      "snapshot-boundary",
      observed(trace, "error"),
      undefined,
    ) ??
    differs(
      "boundary",
      "snapshot-boundary",
      observed(trace, "boundary"),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: "old container reused",
      law: "snapshot-boundary",
      history: { constructed: "number" },
      corrupt: corrupt("boundary", { fresh: false, created: 1, destroyed: 0 }),
    },
  ],
});

type Updates = {
  initial: string;
  before: string[];
  during: string[];
  after: string[];
  resume: boolean;
};
const updateHistories = {
  ...budget,
  arbitrary: fc.record({
    initial: text,
    before: series,
    during: series,
    after: series,
    resume: fc.boolean(),
  }),
  states: [
    "loading-updates",
    "hydrating-updates",
    "live-updates",
    "no-updates",
    "resumed",
  ],
  constructed: [
    {
      name: "resumed",
      enters: ["resumed"],
      build: (p: Updates): Updates => ({
        ...p,
        resume: true,
        after: [p.initial.slice(0, 19) + "!"],
      }),
    },
    {
      name: "loading-updates",
      enters: ["loading-updates"],
      build: (p: Updates): Updates => ({
        ...p,
        before: [p.initial.slice(0, 19) + "!"],
      }),
    },
    {
      name: "hydrating-updates",
      enters: ["hydrating-updates"],
      build: (p: Updates): Updates => ({
        ...p,
        during: [p.initial.slice(0, 19) + "!"],
      }),
    },
    {
      name: "live-updates",
      enters: ["live-updates"],
      build: (p: Updates): Updates => ({
        ...p,
        after: [p.initial.slice(0, 19) + "!"],
      }),
    },
    {
      name: "no-updates",
      enters: ["no-updates"],
      build: (p: Updates): Updates => ({
        ...p,
        before: [],
        during: [],
        after: [],
      }),
    },
  ],
};
async function updatesDriver(plan: Updates, observe: Observe) {
  await mounted(async (h) => {
    const s = snapshot(plan.initial);
    const pending = h.hold();
    await h.render(s);
    const original = h.container.querySelector("input")!;
    original.value = "remote-owned";
    for (const value of plan.before) await h.render(s, value);
    await h.releaseLoad();
    observe("initial", h.calls[0]);
    for (const value of plan.during) await h.render(s, value);
    if (plan.resume) {
      await h.visibility("hidden");
      await h.visibility("visible");
    }
    await act(async () => pending.resolve());
    for (const value of plan.after) await h.render(s, value);
    observe("latest", h.calls.at(-1));
    observe("dom", {
      same: original === h.container.querySelector("input"),
      value: h.container.querySelector("input")?.value,
    });
    for (const [phase, values] of [
      ["loading-updates", plan.before],
      ["hydrating-updates", plan.during],
      ["live-updates", plan.after],
    ] as const)
      if (values.length) observe("reach", phase);
    if (![...plan.before, ...plan.during, ...plan.after].length)
      observe("reach", "no-updates");
    if (plan.resume) observe("reach", "resumed");
  }, observe);
}
oracleProperty({
  id: "hydration-order",
  owns: ["packages/bridge-ssr/src/react.tsx#ConnectedIsland"],
  law: {
    statement:
      "For every successful load, initial hydration uses server props, then applies the latest browser props.",
    authority,
    limits,
  },
  histories: updateHistories,
  model: (p) => ({
    initial: p.initial,
    latest: [...p.before, ...p.during, ...p.after].at(-1) ?? p.initial,
  }),
  driver: updatesDriver,
  check: (_p, trace, expected) =>
    differs("routing", "hydration-order", observed(trace, "routing"), true) ??
    differs("error", "hydration-order", observed(trace, "error"), undefined) ??
    differs(
      "initial",
      "hydration-order",
      observed(trace, "initial"),
      expected.initial,
    ) ??
    differs(
      "latest",
      "hydration-order",
      observed(trace, "latest"),
      expected.latest,
    ) ??
    pass,
  calibrations: [
    {
      name: "wrong hydration props",
      law: "hydration-order",
      history: { constructed: "loading-updates" },
      corrupt: corrupt("initial", null),
    },
  ],
});
oracleProperty({
  id: "live-dom",
  owns: [
    "packages/bridge-ssr/src/react.tsx#HtmlBoundary",
    "packages/bridge-ssr/src/react.tsx#BridgeIsland",
  ],
  law: {
    statement:
      "For every live-props update with an unchanged snapshot, remote-owned DOM is preserved.",
    authority,
    limits,
  },
  histories: updateHistories,
  model: () => ({ same: true, value: "remote-owned" }),
  driver: updatesDriver,
  check: (_p, trace, expected) =>
    differs("routing", "live-dom", observed(trace, "routing"), true) ??
    differs("error", "live-dom", observed(trace, "error"), undefined) ??
    differs("dom", "live-dom", observed(trace, "dom"), expected) ??
    pass,
  calibrations: [
    {
      name: "DOM rewritten",
      law: "live-dom",
      history: { constructed: "live-updates" },
      corrupt: corrupt("dom", { same: false, value: "SSR" }),
    },
  ],
});

type Cleanup = {
  phase: "loading" | "hydrating" | "updating" | "settled";
  queued: number;
  reject: boolean;
};
const phases = ["loading", "hydrating", "updating", "settled"] as const;
oracleProperty({
  id: "unmount",
  owns: ["packages/bridge-ssr/src/react.tsx#ConnectedIsland"],
  law: {
    statement:
      "For every unmount, cleanup waits for pending work, destroys the provider and suppresses late updates.",
    authority,
    limits,
  },
  histories: {
    ...budget,
    arbitrary: fc.record({
      phase: fc.constantFrom(...phases),
      queued: fc.integer({ min: 0, max: 4 }),
      reject: fc.boolean(),
    }),
    states: [...phases],
    constructed: phases.map((phase) => ({
      name: phase,
      enters: [phase],
      build: (p: Cleanup): Cleanup => ({ ...p, phase }),
    })),
  },
  // The obligation depends only on whether load completed and render is held.
  model: (p) => ({
    before: p.phase === "settled" ? 1 : 0,
    after: p.phase === "loading" ? 0 : 1,
    renders: p.phase === "loading" ? 0 : p.phase === "updating" ? 2 : 1,
  }),
  driver: async (p, observe) => {
    await mounted(async (h) => {
      const s = snapshot("initial");
      let held = p.phase === "hydrating" ? h.hold() : undefined;
      await h.render(s);
      if (p.phase !== "loading") await h.releaseLoad();
      if (p.phase === "updating") {
        held = h.hold();
        await h.render(s, "update");
      }
      if (p.phase !== "settled")
        for (let n = 0; n < p.queued; n++) await h.render(s, "queued-" + n);
      await h.unmount();
      observe("before", h.counts().destroyed);
      await h.releaseLoad();
      await act(async () => {
        if (p.reject) held?.reject(new Error("render failure"));
        else held?.resolve();
      });
      observe("after", h.counts().destroyed);
      observe("renders", h.counts().renders);
      observe("reach", p.phase);
    }, observe);
  },
  check: (_p, trace, expected) =>
    differs("routing", "unmount", observed(trace, "routing"), true) ??
    differs("error", "unmount", observed(trace, "error"), undefined) ??
    differs("before", "unmount", observed(trace, "before"), expected.before) ??
    differs("after", "unmount", observed(trace, "after"), expected.after) ??
    differs(
      "renders",
      "unmount",
      observed(trace, "renders"),
      expected.renders,
    ) ??
    pass,
  calibrations: [
    {
      name: "provider leaked",
      law: "unmount",
      history: { constructed: "hydrating" },
      corrupt: corrupt("after", 0),
    },
  ],
});
