# PR 28 review follow-up

This implements Nsttt's recommendations from December 9, 2026. Mixed React
18/19 is still outside the official Bridge tested matrix. Start/Rsbuild still
needs the local adapter; the Vite ISLAND API is not claimed to work here.

| Recommendation                                      | Implementation                                                                                             | Evidence                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Pin server and browser to a retained release        | Fresh build IDs, immutable archive, host `START18_SSR_RELEASE_ID`, snapshot-bound runtime loader           | Real builds A→B and browser hydration of A+B; removed A remains an island error                |
| Include dependency/build changes in identity        | Fresh release ID per build, no selected-source hash for Start18, refuse reused archive IDs before cleaning | Publisher tests and real builds                                                                |
| Degrade only the island on SSR failure              | `composeIsland`, explicit client-only snapshot, remote `createRoot` and browser-owned data load            | Unit and real Bridge component recovery; page `?clientOnly=true` example                       |
| Unique `identifierPrefix`                           | UUID per host composition and remote default render; same snapshot prefix used for hydration/CSR           | Independent real browser islands have different input IDs                                      |
| Cheaper snapshot key                                | Snapshot identity and revision key; no JSON stringify                                                      | Previously committed BigInt/Map/Set boundary oracles                                           |
| Measure HTML duplication                            | UTF-8 HTML bytes, JSON-encoded HTML bytes and sum visible in the page                                      | Escaping/Unicode unit test; explicitly a pre-compression baseline                              |
| Discover head assets                                | `getRemoteStylesheets` against the retained manifest, scoped remote CSS, entry and expose JS preloads      | Head helper HTTP test; full page assertion added for CI                                        |
| JS preload                                          | `preload as=script` for emitted var/JSONP scripts                                                          | `modulepreload` is intentionally reserved for ESM output                                       |
| Document full remote trust                          | Adapter README and application explanation                                                                 | Explicit Node-code/HTML/CSS/global privileges and trusted origins                              |
| StrictMode/effect replay                            | Await previous teardown; reconnected roots use CSR instead of hydrating cleared DOM                        | Oracle schedules and actual Bridge 18 under host StrictMode 19                                 |
| Pin Router internals and reproduce missing boundary | Existing exact Start/Router versions retained                                                              | Real Start18 container tests show retained DOM with boundary and replacement/errors without it |
| Prepare upstream Router question                    | `docs/UPSTREAM-BRIDGE-SSR.md`                                                                              | Draft only, not submitted                                                                      |
| Stream host shell                                   | Deferred route snapshot and `<Suspense><Await>`                                                            | React 19 stream test delivers shell while remote buffer is pending                             |
| Resolve remote Suspense                             | `renderToPipeableStream`, buffer at `onAllReady`, timeout/HTML-size bound, cleanup                         | Actual React 18 resolving-Suspense/error/size tests and async-render oracle                    |
| Optional upstream MF adapter                        | Same draft document                                                                                        | Draft only, not submitted                                                                      |

## Deployment contract

Use the root build to archive the remote and pass its release ID into the host.
For an independently built host, set `START18_SSR_RELEASE_ID` to an already
published, retained Start18 build. A production host build refuses an omitted ID.
The logical remote name and RPC URL stay `start18`; its container global, chunk
namespace and share scope identify the release. Explicit CommonJS library output
is retained for its Node container, while browser output remains classic scripts.

Persist `.release-artifacts/start18` between build machines/jobs or replace it
with an immutable artifact service. Publish retained assets before promoting the
new root manifest, retain everything referenced by host deployments/pages, and
configure immutable HTTP caching on release URLs. The local wrapper implements
retention, not a distributed/atomic CDN deployment system.

The gateway still addresses the current backend. Keep its RPC contract compatible
with retained clients, or implement version-aware backend routing and retain the
old processes. This work does not claim that retaining static assets preserves
an old running Start backend. The plain legacy React demo continues to use its
older unversioned build flow; the retained deployment reference is Start18.

## Validation and limits

Local checks use no application server restart: unit/coverage tests, compiled
container component tests, oracle gap checks, retained-artifact browser fixtures,
workspace typechecking, lint, formatting and production remote/host compilation.
The new full Start route/browser assertions are authored for the existing
integration suite; they still need a CI run. Actual CDN caching, authorization,
backend rollback, browser matrix and HMR remain deployment-specific validation.

Recorded local results: 136 unit/component tests pass with coverage thresholds;
two retained-release browser fixture tests pass; 378 oracle tests pass with
159/163 mutants rejected and all six authored regression controls rejected.
Production Start18 and pinned host builds, workspace/oracle typechecks, Rslint,
Prettier and `git diff --check` pass. The existing remote PR checks cover its
older published commit, not these local changes.

Oracle results are reported separately from Istanbul line coverage in the GitHub
comment. Four older oracle gaps remain visible; see `docs/ORACLE-TESTING.md` and
the hashed evidence record. None is claimed as a killed mutant.
