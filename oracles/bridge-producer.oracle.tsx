/**
 * This oracle owns request-local SSR snapshots and a provider's first hydration
 * and subsequent updates, through renderBridgeSnapshot and
 * createHydratingProvider in packages/bridge-ssr/src/producer.ts.
 *
 * renderBridgeSnapshot(request) // -> this request's HTML, props and metadata
 * renderBridgeSnapshot(failingRequest) // -> rejection, after releasing provider
 * createHydratingProvider(staleSnapshot) // -> refusal before Bridge or hydration
 * provider.render(first); provider.render(next) // -> hydrate once, update root
 *
 * A render failure followed by a cleanup failure must retain both causes.
 * The request boundary owns its provider and captured output; the hydration
 * boundary owns exactly one remote root until destroy. Schedules may interleave
 * requests, but never transfer their output or cleanup to a different request.
 *
 * For every successful SSR request, its own HTML, props and metadata are
 * returned without throwing or cross-request mixing (README.md:23-25).
 * For every created provider, cleanup happens exactly once after render settles,
 * including rejection (README.md:24, "always destroys the provider").
 * Decision by Aleks (GitHub mes113), 2026-12-07: simultaneous render and cleanup
 * failures retain both causes in AggregateError; a single failure stays intact.
 * For every incompatible protocol/build/React version, no Bridge or hydration
 * starts (README.md:27-28). For every compatible provider lifetime, the first
 * tree hydrates with its prefix and error callback, later trees update the same
 * root and destroy releases it (README.md:27-29,48). README references are to
 * packages/bridge-ssr/README.md; Snapshot's fields are in src/protocol.ts.
 *
 * The model computes request outcomes and root events from the input plan.
 * Generated histories vary request batches, completion order, errors (including
 * thrown undefined/null), snapshot versions and update sequences. Constructed
 * histories force failures, empty HTML and every mismatch. The driver invokes
 * real adapter exports with controlled provider/renderer dependencies, recording
 * errors as data. Checks compare results, routing and lifetime events.
 *
 * Limits: batches contain at most six requests; dependencies are instrumented,
 * not a browser or an actual React renderer. Real Bridge integration is covered
 * by the separate scratch probes and existing integration tests. A provider is
 * used with one container and is not reused after destroy. Progressive SSR and
 * cancellation are outside this buffered API.
 */
import fc from "fast-check";
import {
  differs,
  oracleProperty,
  pass,
  type Observation,
} from "@tanstack/oracles";
import {
  renderBridgeSnapshot,
  createHydratingProvider,
} from "../packages/bridge-ssr/src/producer";
import type { Snapshot } from "../packages/bridge-ssr/src/protocol";

type Observe = (checkpoint: string, value: unknown) => void;
const budget = { runs: 25, fixedSeeds: [281208], bases: 1 };
const word = fc.string({ maxLength: 20 });
function value(trace: ReadonlyArray<Observation>, checkpoint: string) {
  return trace.find((o) => o.checkpoint === checkpoint)?.value;
}
function corrupt(checkpoint: string, replacement: unknown) {
  return (trace: ReadonlyArray<Observation>) =>
    trace.map((o) =>
      o.checkpoint === checkpoint ? { ...o, value: replacement } : o,
    );
}
function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
const faults = [
  "none",
  "sync",
  "async",
  "renderer",
  "missing",
  "factory",
] as const;
const reasonKinds = ["error", "string", "undefined", "null"] as const;
type Job = {
  payload: string;
  prefix: string;
  build: string;
  module: string;
  fault: (typeof faults)[number];
  cleanup: boolean;
  reason: (typeof reasonKinds)[number];
};
type Batch = { jobs: Job[]; reverse: boolean };
const jobArbitrary = fc.record({
  payload: word,
  prefix: word,
  build: word,
  module: word,
  fault: fc.constantFrom(...faults),
  cleanup: fc.boolean(),
  reason: fc.constantFrom(...reasonKinds),
});
const batchArbitrary = fc.record({
  jobs: fc.array(jobArbitrary, { minLength: 1, maxLength: 6 }),
  reverse: fc.boolean(),
});
function reason(kind: Job["reason"], text: string): unknown {
  return kind === "error"
    ? new Error(text)
    : kind === "string"
      ? text
      : kind === "null"
        ? null
        : undefined;
}
function describe(error: unknown): unknown {
  if (error instanceof AggregateError)
    return { aggregate: error.errors.map(describe) };
  return error instanceof Error ? { error: error.message } : { thrown: error };
}
function expectedError(kind: Job["reason"], text: string): unknown {
  return kind === "error"
    ? { error: text }
    : { thrown: kind === "string" ? text : kind === "null" ? null : undefined };
}
function captured(job: Job, index: number) {
  return {
    protocol: 1,
    moduleName: job.module,
    buildId: job.build,
    reactVersion: "remote-react",
    identifierPrefix: job.prefix + index,
    html: job.payload === "" ? "" : job.prefix + index + job.payload,
    props: { payload: job.payload, request: index },
  };
}
const ssrHistories = {
  ...budget,
  arbitrary: batchArbitrary,
  states: [...faults, "double-failure", "empty-html", ...reasonKinds],
  constructed: [
    ...faults.map((fault) => ({
      name: fault,
      enters: [fault],
      build: (b: Batch): Batch => ({
        ...b,
        jobs: [{ ...b.jobs[0]!, fault, cleanup: false }],
      }),
    })),
    {
      name: "double-failure",
      enters: ["double-failure"],
      build: (b: Batch): Batch => ({
        ...b,
        jobs: [{ ...b.jobs[0]!, fault: "sync", cleanup: true }],
      }),
    },
    {
      name: "empty-html",
      enters: ["empty-html"],
      build: (b: Batch): Batch => ({
        ...b,
        jobs: [
          {
            ...b.jobs[0]!,
            payload: "",
            prefix: "",
            fault: "none",
            cleanup: false,
          },
        ],
      }),
    },
    ...reasonKinds.map((reason) => ({
      name: reason,
      enters: [reason],
      build: (b: Batch): Batch => ({
        ...b,
        jobs: [{ ...b.jobs[0]!, reason, fault: "sync", cleanup: true }],
      }),
    })),
  ],
};
async function ssrDriver(batch: Batch, observe: Observe) {
  const gates = batch.jobs.map(deferred);
  const destroyed = batch.jobs.map(() => 0);
  const ready = batch.jobs.map(() => false);
  const routing: boolean[] = [];
  const containers: HTMLElement[] = [];
  const jobs = batch.jobs.map((job, index) => {
    let container: HTMLElement;
    const renderFailure = reason(job.reason, "render");
    const cleanupFailure = reason(job.reason, "cleanup");
    const props = { payload: job.payload, request: index };
    return renderBridgeSnapshot<string, typeof props>({
      props,
      identifierPrefix: job.prefix + index,
      buildId: job.build,
      reactVersion: "remote-react",
      moduleName: job.module,
      makeBridge: (render) => {
        if (job.fault === "factory") throw renderFailure;
        return {
          render(info) {
            container = info.dom;
            containers.push(container);
            routing.push(
              info.moduleName === job.module && info.props === props,
            );
            if (job.fault === "sync") {
              ready[index] = true;
              throw renderFailure;
            }
            return (async () => {
              await gates[index]!.promise;
              try {
                if (job.fault === "async") throw renderFailure;
                if (job.fault !== "missing") {
                  const root = render(info.props.payload, info.dom);
                  // The SSR root is a harmless Bridge-compatible stub.
                  root.render(info.props.payload);
                  root.unmount();
                }
              } finally {
                ready[index] = true;
              }
            })();
          },
          destroy(info) {
            routing.push(
              ready[index]! &&
                info.dom === container &&
                info.moduleName === job.module,
            );
            destroyed[index]!++;
            if (job.cleanup) throw cleanupFailure;
          },
        };
      },
      renderToString: (tree, opts) => {
        if (job.fault === "renderer") throw renderFailure;
        return tree === "" ? "" : opts.identifierPrefix + tree;
      },
    }).then(
      (snapshot) => ({ snapshot }),
      (error: unknown) => {
        const primaryKnown = job.fault !== "missing";
        const hasPrimary = job.fault !== "none";
        const hasCleanup = job.cleanup && job.fault !== "factory";
        const intact =
          hasPrimary && hasCleanup
            ? error instanceof AggregateError &&
              (!primaryKnown || error.errors[0] === renderFailure) &&
              error.errors[1] === cleanupFailure
            : hasPrimary
              ? !primaryKnown || error === renderFailure
              : error === cleanupFailure;
        return { failure: describe(error), intact };
      },
    );
  });
  const before = [...destroyed];
  const order = gates.map((_g, i) => i);
  if (batch.reverse) order.reverse();
  for (const index of order) {
    gates[index]!.release();
    await Promise.resolve();
  }
  observe("results", await Promise.all(jobs));
  observe("cleanup", {
    counts: destroyed,
    before,
    routing: routing.every(Boolean),
    unique: new Set(containers).size,
  });
  for (const [index, job] of batch.jobs.entries()) {
    observe("reach", job.fault);
    observe("reach", job.reason);
    if (job.cleanup && job.fault !== "none" && job.fault !== "factory")
      observe("reach", "double-failure");
    if (
      job.fault === "none" &&
      job.prefix === "" &&
      job.payload === "" &&
      index === 0
    )
      observe("reach", "empty-html");
  }
}
// Request models retain no shared HTML or mutable provider state.
function resultsModel(batch: Batch) {
  return batch.jobs.map((job, index) => {
    const renderFailed = job.fault !== "none";
    const first =
      job.fault === "missing"
        ? { error: "Bridge did not render the application" }
        : expectedError(job.reason, "render");
    const cleanup = expectedError(job.reason, "cleanup");
    if (renderFailed && job.cleanup && job.fault !== "factory")
      return { failure: { aggregate: [first, cleanup] }, intact: true };
    if (renderFailed) return { failure: first, intact: true };
    if (job.cleanup) return { failure: cleanup, intact: true };
    return { snapshot: captured(job, index) };
  });
}
oracleProperty({
  id: "ssr-request-output",
  owns: ["packages/bridge-ssr/src/producer.ts#renderBridgeSnapshot"],
  law: {
    statement:
      "For every valid successful SSR request its own HTML, props and metadata are returned without throwing or cross-request mixing; failures retain both render and cleanup causes in AggregateError when both fail.",
    authority:
      "packages/bridge-ssr/README.md:23-25; protocol.ts Snapshot; Decision by Aleks (GitHub mes113), 2026-12-07: keep both failures in AggregateError.",
    limits:
      "Batches of one to six requests; controlled Bridge-compatible provider and string renderer; no input mutation during a request.",
  },
  histories: ssrHistories,
  model: resultsModel,
  driver: ssrDriver,
  check: (_b, trace, expected) =>
    differs(
      "results",
      "ssr-request-output",
      value(trace, "results"),
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: "request output lost",
      law: "ssr-request-output",
      history: { constructed: "none" },
      corrupt: corrupt("results", []),
    },
  ],
});
oracleProperty({
  id: "ssr-provider-cleanup",
  owns: ["packages/bridge-ssr/src/producer.ts#renderBridgeSnapshot"],
  law: {
    statement:
      "For every created SSR provider cleanup runs exactly once after its render settles, including synchronous and asynchronous failure.",
    authority:
      "packages/bridge-ssr/README.md:24, always destroys the provider; approved lifecycle contract, 2026-12-07.",
    limits:
      "A factory that throws creates no usable provider. No cancellation or input mutation.",
  },
  histories: ssrHistories,
  model: (b) => ({
    counts: b.jobs.map((j) => (j.fault === "factory" ? 0 : 1)),
    before: b.jobs.map((j) => (j.fault === "sync" ? 1 : 0)),
    routing: true,
    unique: b.jobs.filter((j) => j.fault !== "factory").length,
  }),
  driver: ssrDriver,
  check: (_b, trace, expected) =>
    differs(
      "cleanup",
      "ssr-provider-cleanup",
      value(trace, "cleanup"),
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: "cleanup lost",
      law: "ssr-provider-cleanup",
      history: { constructed: "none" },
      corrupt: corrupt("cleanup", null),
    },
  ],
});

type Hydration = {
  protocol: number;
  build: string;
  version: string;
  prefix: string;
  trees: string[];
  recoverable: string;
};
const hydrationArbitrary = fc.record({
  protocol: fc.integer({ min: 0, max: 2 }),
  build: fc.constantFrom("current", "other", ""),
  version: fc.constantFrom("18.3.1", "19.3.1", ""),
  prefix: word,
  trees: fc.array(word, { minLength: 1, maxLength: 5 }),
  recoverable: word,
});
const compatible = (p: Hydration) =>
  p.protocol === 1 && p.build === "current" && p.version === "18.3.1";
const hydrationHistories = {
  ...budget,
  arbitrary: hydrationArbitrary,
  states: [
    "compatible",
    "protocol-mismatch",
    "build-mismatch",
    "react-mismatch",
    "updates",
  ],
  constructed: [
    {
      name: "compatible",
      enters: ["compatible"],
      build: (p: Hydration): Hydration => ({
        ...p,
        protocol: 1,
        build: "current",
        version: "18.3.1",
      }),
    },
    {
      name: "protocol-mismatch",
      enters: ["protocol-mismatch"],
      build: (p: Hydration): Hydration => ({
        ...p,
        protocol: 0,
        build: "current",
        version: "18.3.1",
      }),
    },
    {
      name: "build-mismatch",
      enters: ["build-mismatch"],
      build: (p: Hydration): Hydration => ({
        ...p,
        protocol: 1,
        build: "other",
        version: "18.3.1",
      }),
    },
    {
      name: "react-mismatch",
      enters: ["react-mismatch"],
      build: (p: Hydration): Hydration => ({
        ...p,
        protocol: 1,
        build: "current",
        version: "19.3.1",
      }),
    },
    {
      name: "updates",
      enters: ["compatible", "updates"],
      build: (p: Hydration): Hydration => ({
        ...p,
        protocol: 1,
        build: "current",
        version: "18.3.1",
        trees: [p.trees[0]!, p.trees[0]!.slice(0, 19) + "!"],
      }),
    },
  ],
};
async function hydrationDriver(p: Hydration, observe: Observe) {
  const dom = document.createElement("div");
  const events: unknown[] = [];
  let factory = 0;
  let recover: ((reason: unknown) => void) | undefined;
  const s = {
    protocol: p.protocol,
    moduleName: "remote",
    buildId: p.build,
    reactVersion: p.version,
    identifierPrefix: p.prefix,
    html: "SSR",
    props: p.trees[0]!,
  } as Snapshot<string>;
  let provider:
    ReturnType<typeof createHydratingProvider<string, string>> | undefined;
  try {
    provider = createHydratingProvider<string, string>({
      snapshot: s,
      buildId: "current",
      reactVersion: "18.3.1",
      onError: (reason) => events.push(["recoverable", reason]),
      hydrateRoot: (container, tree, options) => {
        events.push([
          "hydrate",
          tree,
          container === dom,
          options.identifierPrefix,
        ]);
        recover = options.onRecoverableError;
        return {
          render: (next) => events.push(["update", next]),
          unmount: () => {
            events.push(["unmount"]);
          },
        };
      },
      makeBridge: (render) => {
        factory++;
        let root: ReturnType<typeof render>;
        return {
          async render(info) {
            root = render(info.props, info.dom);
          },
          destroy() {
            root?.unmount();
          },
        };
      },
    });
    for (const tree of p.trees)
      await provider.render({ dom, moduleName: "remote", props: tree });
    recover?.(p.recoverable);
    observe("accepted", true);
  } catch (error) {
    observe("accepted", false);
    observe("failure", describe(error));
  } finally {
    try {
      provider?.destroy({ dom, moduleName: "remote" });
    } catch (error) {
      observe("destroy-error", describe(error));
    }
    dom.remove();
  }
  observe("factory", factory);
  observe("events", events);
  if (p.protocol !== 1) observe("reach", "protocol-mismatch");
  if (p.build !== "current") observe("reach", "build-mismatch");
  if (p.version !== "18.3.1") observe("reach", "react-mismatch");
  if (compatible(p)) {
    observe("reach", "compatible");
    if (p.trees.length > 1) observe("reach", "updates");
  }
}
oracleProperty({
  id: "hydration-version-guard",
  // The directive measured 31 -> 32 site evaluations when || becomes &&.
  work: { ratio: 1.03 },
  owns: ["packages/bridge-ssr/src/producer.ts#createHydratingProvider"],
  law: {
    statement:
      "For every incompatible protocol, build or React version, hydration is refused before creating Bridge or a root; compatible inputs are accepted.",
    authority: "packages/bridge-ssr/README.md:27-28",
    limits:
      "Runtime malformed protocol numbers are exercised; strings represent exact immutable release identities.",
  },
  histories: hydrationHistories,
  model: (p) => compatible(p),
  driver: hydrationDriver,
  check: (_p, trace, accepted) =>
    differs(
      "accepted",
      "hydration-version-guard",
      value(trace, "accepted"),
      accepted,
    ) ??
    differs(
      "factory",
      "hydration-version-guard",
      value(trace, "factory"),
      accepted ? 1 : 0,
    ) ??
    (!accepted
      ? differs("events", "hydration-version-guard", value(trace, "events"), [])
      : undefined) ??
    pass,
  calibrations: [
    {
      name: "incompatible accepted",
      law: "hydration-version-guard",
      history: { constructed: "protocol-mismatch" },
      corrupt: corrupt("accepted", true),
    },
  ],
});
oracleProperty({
  id: "hydration-root-lifetime",
  owns: ["packages/bridge-ssr/src/producer.ts#createHydratingProvider"],
  law: {
    statement:
      "For every compatible provider lifetime, the first tree hydrates once with its ID prefix and error callback; later trees update that root and destroy unmounts it.",
    authority:
      "packages/bridge-ssr/README.md:27-29,48; approved provider lifetime contract, 2026-12-07.",
    limits:
      "One container, no provider reuse after destroy, controlled renderer; no hydration-commit barrier (the remote wrapper supplies it).",
  },
  histories: hydrationHistories,
  model: (p) =>
    compatible(p)
      ? [
          ["hydrate", p.trees[0], true, p.prefix],
          ...p.trees.slice(1).map((t) => ["update", t]),
          ["recoverable", p.recoverable],
          ["unmount"],
        ]
      : [],
  driver: hydrationDriver,
  check: (_p, trace, expected) =>
    differs(
      "events",
      "hydration-root-lifetime",
      value(trace, "events"),
      expected,
    ) ??
    differs(
      "destroy-error",
      "hydration-root-lifetime",
      value(trace, "destroy-error"),
      undefined,
    ) ??
    pass,
  calibrations: [
    {
      name: "root events lost",
      law: "hydration-root-lifetime",
      history: { constructed: "updates" },
      corrupt: corrupt("events", []),
    },
  ],
});
