/**
 * This oracle owns release selection through createReleaseLoader: an SSR
 * snapshot's release must keep choosing its own remote even after deployment
 * changes the current manifest. It owns release.ts and checks every load result
 * and the runtime descriptor sent to the federation boundary.
 *
 * load(releaseA) // -> module A, while the current deployment is B
 * load(releaseB) // -> module B in a different runtime name and share scope
 * load(missingA) // -> failure; never a fallback to current B
 * load("../latest") // -> failure before a runtime is created
 *
 * A cached server module can keep producing HTML A after deployment B. Reloading
 * the page cannot repair that mismatch if the browser always selects B. The
 * snapshot therefore selects an immutable manifest; container globals and share
 * scopes must also distinguish releases that coexist in one browser.
 *
 * For every release-bound load, only that release's immutable manifest,
 * container name and share scope are selected, or the load fails without falling
 * back to a different release. Decision by Aleks (GitHub mes113), 2026-12-09:
 * implement deployment A-to-B with retained assets and browser selection of the
 * SSR release. Invalid release IDs fail before federation loading.
 *
 * The pure model maps each requested ID to its fixture release or refusal. The
 * driver calls the real loader with an instrumented runtime factory, records
 * requests and errors as data, and leaves comparison to the check. Histories
 * vary IDs, request order, the current deployment, origins and asset removal.
 *
 * Limits: at most six sequential loads; runtime factories are controlled test
 * dependencies. Actual federation manifest/entry loading and file retention
 * have separate integration tests. Backend RPC compatibility, cache eviction
 * and browser hydration are separate contracts.
 *
 * Three extra-work gaps triggered design grammar. The named release law is
 * preserved at each load result; IDs, availability and descriptor observations
 * remain the parts with witnesses skew/coexist/missing/invalid. No model part
 * was removed. A work bound of 1.06 follows the measured 63-to-67 site increase
 * for repeated loads. Alternatives are a runtime per call (more registrations)
 * or a shared mutable runtime (release alias replacement); the per-release
 * cache retains independent identities without repeated global registrations.
 * This strengthens cost observation, not allowed load results.
 */
import fc from "fast-check";
import {
  differs,
  oracleProperty,
  pass,
  type Observation,
} from "@tanstack/oracles";
import { createReleaseLoader } from "../packages/bridge-ssr/src/release";

const hex = fc.string({
  unit: fc.constantFrom(..."0123456789abcdef"),
  minLength: 16,
  maxLength: 64,
});
const arbitrary = fc.record({
  a: hex,
  b: hex,
  origin: fc.constantFrom(
    "https://remote.example/",
    "https://cdn.example/start18/",
    "http://127.0.0.1:3009/",
  ),
  requests: fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
  missing: fc.boolean(),
  invalid: fc.boolean(),
});
type History = typeof arbitrary extends fc.Arbitrary<infer T> ? T : never;
function distinct(h: History): History {
  return { ...h, b: (h.a[0] === "a" ? "b" : "a") + h.a.slice(1) };
}
function requested(h: History) {
  return h.requests.map((b) => (h.invalid ? "../latest" : b ? h.b : h.a));
}
function expected(h: History) {
  return requested(h).map((id) => {
    if (h.invalid) return { error: true, requests: [] };
    const request = {
      host: `host-start18_${id}`,
      name: `start18_${id}`,
      entry: `${h.origin}releases/${id}/mf-manifest.json`,
      scope: `start18-react18-${id}`,
      module: `start18_${id}/export-app`,
    };
    return {
      ...(h.missing && id === h.a ? { error: true } : { release: id }),
      requests: [request],
    };
  });
}
oracleProperty({
  id: "snapshot-release-selection",
  owns: ["packages/bridge-ssr/src/release.ts"],
  work: { ratio: 1.06 },
  law: {
    statement:
      "For every release-bound load, select only that immutable release's manifest, container and share scope, or fail without falling back; reject invalid IDs before federation loading.",
    authority:
      "Decision by Aleks (GitHub mes113), 2026-12-09: deployment A-to-B with retained assets and browser selection of the SSR release.",
    limits:
      "Up to six sequential loads, controlled runtime dependencies; backend RPC and runtime eviction are separate contracts.",
  },
  histories: {
    arbitrary,
    runs: 25,
    fixedSeeds: [281209],
    bases: 1,
    states: [
      "skew",
      "coexist",
      "missing",
      "invalid",
      "minimum-id",
      "maximum-id",
    ],
    constructed: [
      {
        name: "skew",
        enters: ["skew"],
        build: (h): History => ({
          ...distinct(h),
          requests: [false],
          missing: false,
          invalid: false,
        }),
      },
      {
        name: "coexist",
        enters: ["coexist"],
        build: (h): History => ({
          ...distinct(h),
          requests: [false, true, false],
          missing: false,
          invalid: false,
        }),
      },
      {
        name: "missing",
        enters: ["missing"],
        build: (h): History => ({
          ...distinct(h),
          requests: [false, true],
          missing: true,
          invalid: false,
        }),
      },
      {
        name: "invalid",
        enters: ["invalid"],
        build: (h): History => ({ ...h, invalid: true }),
      },
      {
        name: "minimum-id",
        enters: ["minimum-id"],
        build: (h): History => ({
          ...h,
          a: h.a.slice(0, 16),
          requests: [false],
          missing: false,
          invalid: false,
        }),
      },
      {
        name: "maximum-id",
        enters: ["maximum-id"],
        build: (h): History => ({
          ...h,
          a: h.a.padEnd(64, "0"),
          requests: [false],
          missing: false,
          invalid: false,
        }),
      },
    ],
  },
  model: expected,
  driver: async (h, observe) => {
    const requests: unknown[] = [];
    const load = createReleaseLoader<{ release: string }>(
      h.origin,
      (options) => ({
        async loadRemote(module) {
          const remote = options.remotes[0]!;
          requests.push({
            host: options.name,
            name: remote.name,
            entry: remote.entry,
            scope: remote.shareScope,
            module,
          });
          const match = new URL(remote.entry).pathname.match(
            /\/releases\/([a-f0-9]+)\/mf-manifest.json$/,
          );
          const release = match?.[1] ?? h.b;
          return h.missing && release === h.a ? null : { release };
        },
      }),
    );
    const outcomes: unknown[] = [];
    for (const id of requested(h)) {
      requests.length = 0;
      try {
        outcomes.push({ ...(await load(id)), requests: [...requests] });
      } catch {
        outcomes.push({ error: true, requests: [...requests] });
      }
    }
    observe("outcomes", outcomes);
    if (!h.invalid && !h.missing && h.a !== h.b && h.requests.includes(false))
      observe("reach", "skew");
    if (
      !h.invalid &&
      !h.missing &&
      h.a !== h.b &&
      h.requests.includes(false) &&
      h.requests.includes(true)
    )
      observe("reach", "coexist");
    if (!h.invalid && h.missing && h.requests.includes(false))
      observe("reach", "missing");
    if (h.invalid) observe("reach", "invalid");
    if (!h.invalid && h.requests.includes(false) && h.a.length === 16)
      observe("reach", "minimum-id");
    if (!h.invalid && h.requests.includes(false) && h.a.length === 64)
      observe("reach", "maximum-id");
  },
  check: (_h, trace, model) =>
    differs(
      "outcomes",
      "snapshot-release-selection",
      trace.find((o: Observation) => o.checkpoint === "outcomes")?.value,
      model,
    ) ?? pass,
  calibrations: [
    {
      name: "wrong release accepted",
      law: "snapshot-release-selection",
      history: { constructed: "skew" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "outcomes" ? { ...o, value: [] } : o,
        ),
    },
  ],
});
