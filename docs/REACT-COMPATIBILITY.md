# React versions across team boundaries

[Documentation home](../README.md) · [Testing](../TESTING.md) · [Architecture](ARCHITECTURE.md)

## Verified baseline

The December 4 compatibility run used `@module-federation/tanstack` 0.4.0, MF runtime 2.9.3,
React Bridge 2.9.4 and separate installations of React/ReactDOM 18.3.1, 19.2.0,
and 19.3.1. Probe packages and builds live under ignored `test-results/`
directories. The actual handbook now also includes a React 18 workspace and a
reusable Bridge SSR adapter, described below.

The real-browser matrix passed **66 checks: 22 for each host version** on
2026-12-04, on Node 24.22.1 and Chromium. Each host loads all three isolated remote
versions, including its own version as a control. Expected incompatibilities count
as passing negative checks only when the expected error is observed. No uncaught
browser errors remained. Raw reports record the browser user agent and run timestamp.

| Integration                                                  | Client rendering                  | Server output                                                           | Hydration                                                   |
| ------------------------------------------------------------ | --------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| Shared component, matching React 18                          | Passes                            | Not separately tested in Node                                           | Browser hydration passes                                    |
| Shared component, 19.2 remote / 19.3 host                    | Passes using host React           | Node SSR passes                                                         | Browser hydration passes                                    |
| Shared component, 19.3 remote / 19.2 host                    | Common APIs pass using host React | Not separately tested in Node                                           | Browser-rendered SSR markup hydrates                        |
| Shared component, automatic JSX across React 18/19 majors    | Rejected in both directions       | 18 remote / 19 host fails loading                                       | No supported shared-tree hydration established              |
| Independent roots via runtime, every tested host/remote pair | Passes                            | Remote's own string and stream renderer pass                            | Remote's own renderer retains server DOM and handles events |
| Official Bridge, every tested host/remote pair               | Passes                            | Standard consumer emits loading/wrapper, not remote application content | Wrapper hydrates, then remote mounts on the client          |

The shared browser cases use `react-dom/server`'s browser build to generate their
markup before hydration. They are distinct from the real Node SSR checks. The
isolated-shell case serves actual Node-rendered host and remote HTML in the HTTP
response before any client script runs.

These are probe applications using hooks, IDs, props, effects and callbacks.
Passing common APIs does not establish compatibility of every library or a newer
React API on an older host. Different installations of the same major can still
break hooks when a host renderer calls a component using another React object.

## Running and extending the lab

```sh
npm ci
npm run test:react-versions
npm run test:react-isolation
```

The first command tests the shared Node SSR baseline and deliberately incompatible
React objects, plus independent roots in jsdom. The isolation command builds six
remote containers and three runtime-only browser hosts, runs Node SSR assertions,
then prints a loopback URL. Open **all three printed host pages** in a browser.
Each page runs its own assertions and posts its report to the lab server. The
process exits successfully only after every host completes and every check passes;
it closes the server afterward. It times out after 15 minutes without all reports.
Use `REACT_COMPAT_PORT` to choose a fixed port if necessary.

For SSR-only preparation, use:

```sh
npm run test:react-isolation -- --prepare-only
```

This explicitly skips browser verification and closes the server. It must not be
reported as a complete compatibility run. Registry access is required for fixture
installation; pinned fixture lockfiles remain local under `test-results/`.
These commands are opt-in and are not currently part of GitHub CI.

Reports under `test-results/react-isolation/`:

- `server-results.json`: actual React/renderer versions, string and stream SSR,
  concurrent request separation, and Bridge consumer server behavior.
- `browser-18.3.1.json`, `browser-19.2.0.json`, `browser-19.3.1.json`: each host's
  complete results, expected errors, timestamp and user agent. These are reset to
  `not-run` at startup so old browser reports cannot masquerade as fresh evidence.
- `results.json`: combined successful run. Match its timestamp to the current run;
  it is written only after all browser hosts pass.

The version matrix is declared in `scripts/test-react-isolation.mjs`. The tracked
sources in `scripts/react-compat/` are copied into each isolated package so both
the component and its renderer resolve the intended React installation. Do not
replace these installations with npm aliases: renderer resolution could then
silently pick workspace React.

## What each browser host checks

- All three remotes: runtime loading, actual React/ReactDOM pair, local state,
  callback payloads, prop updates that preserve state, effect cleanup and remount.
- All three remotes: string and buffered stream SSR followed by hydration, stable
  `useId`, original DOM-node retention, interactive state and no recoverable errors.
- An actual HTTP SSR host shell containing all three remote versions: host
  hydration, nested remote hydration, events, and state retained after host rerender.
- All three remotes through official Bridge: loading, events, prop updates, state
  retention, cleanup, and hydration of the server wrapper followed by client mount.
- Simultaneous isolated roots with independent state.
- A deliberate server/client data mismatch detected through `onRecoverableError`.
- All shared-version combinations, including expected cross-major JSX failures.
- A rejected Bridge loader displayed through its fallback.

The stream test uses `renderToPipeableStream` with `onAllReady` and buffers the
result. It does not establish progressive Suspense streaming, abort/retry behavior,
or interleaving streams from multiple independent renderers.

## Findings that affect implementation

### Sharing and isolation

The TanStack plugin injects singleton defaults for React, ReactDOM and TanStack
router packages. **`shared: {}` does not disable sharing.** The isolated fixtures
set a distinct `federation.shareScope` for each application and use that same
`shareScope` on the host's runtime remote registration, in Node and in the browser.
Actual runtime version assertions prove that a remote did not quietly run on host
React instead.

The browser hosts have no Module Federation build plugin: they use `createInstance`
and `loadRemote` directly. This proves runtime-only loading works alongside both
Bridge and an explicit DOM lifecycle contract. Runtime loading alone does not make
different React objects safe inside one component tree.

For shared components, register **both React and ReactDOM** from the host. An early
run that supplied only host React let a ReactDOM 18 fallback from a failed remote
enter the default scope; it then broke a later React 19 remote. The final host
provides a matching pair. When sharing renderer subpaths intentionally, account
for `react-dom/client` and JSX-runtime subpaths too; an exact package key does not
cover all subpath imports.

### Host DOM ownership

In the React 19.2 host, rerendering a plain `dangerouslySetInnerHTML` wrapper reset
DOM already owned by the hydrated remote. Remote cleanup then failed with
`removeChild`. The final `shell.mjs` uses a memoized island boundary with stable
HTML props. Remote updates go through its own lifecycle API; host rerenders must
not rewrite the island's HTML. Destroy the remote root before removing its container.
The rerender/state-retention assertion protects this boundary.

### Bridge server behavior

For the tested Bridge 2.9.4 API, `createRemoteAppComponent` invokes its async loader
during SSR, but the provider's `render` runs in a client effect. Even streamed host
SSR emits only the wrapper/loading UI. The `/v18` and `/v19` producers expose
`render` and `destroy`, not a remote HTML renderer. Wrapper hydration followed by
client mounting passes; it must not be described as SSR of the remote content.

Use `/v18` or `/v19` for the producer matching its React version. The lab consumes
through `/base` and disables `enableBridgeRouter`; automatic Bridge routing targets
React Router, not TanStack Router.

## Recommended contracts for teams

### Working TanStack Start example

Open [/react-versions](http://127.0.0.1:3005/react-versions) after `npm run dev`
or a build followed by `npm run preview`. The React 19.3.1 host composes two
React 18.3.1 islands with real remote HTML in the initial response.

- `apps/legacy-remote`: React/ReactDOM 18.3.1, official Bridge 2.9.4 `/v18`,
  port 3008, isolated `legacy-react18` share scope.
- `packages/bridge-ssr`: framework-neutral producer functions and a React host
  consumer. Producer code imports no React; the remote injects its own renderer.
- `apps/host/src/bridge-functions.ts`: a TanStack server function calls the
  remote's `./ssr` export. Only serializable data crosses this server boundary.
- `apps/host/src/routes/react-versions.tsx`: explanation, two live islands,
  host props, callbacks, unmount/remount, code examples and limitations.

The producer uses Bridge's custom `render` callback to render **the same wrapped
tree** on the server and in the browser. Each SSR call creates and destroys its
own provider. A snapshot contains a protocol version, module name, build digest,
React version, HTML, initial props and unique `identifierPrefix`. The client checks
the digest/version before hydration and uses the remote's `hydrateRoot` with
those same initial props and prefix. Later updates wait for the remote's first
effect, so they cannot interrupt hydration.

The host memoizes the opaque HTML boundary. Its state updates do not overwrite
remote DOM. Cleanup waits for outstanding Bridge work before destroying the root;
when navigation has detached the container, cleanup operates on that detached tree.
Standard Bridge's `createRemoteAppComponent` is **not** the SSR consumer here:
this behavior comes from the additional local adapter.

The example's build digest covers its source, config, manifest and producer
protocol. It detects the tested source/build mismatch; it is not an immutable
deployment system. Production should stamp a release artifact ID, retain assets,
and ensure the server and browser resolve the same release.

Run `npm run test -- tests/bridge-ssr.test.ts` and
`npm run test:dev -- tests/bridge-ssr.test.ts`. The integration tests check actual
HTML with JavaScript disabled, concurrent HTTP responses, preserved DOM/useId,
state/props/events, two instances, navigation/remount, mobile overflow, failed
browser downloads and refusal to hydrate a changed build. The mismatch test
changes the browser remote's build metadata; it does not simulate a CDN rollout.

This example uses buffered `renderToString`, not progressive streaming. It has no
remote router, authentication or shared React context. Copying it does not make
those concerns automatic.

For a shared component tree, agree on one runtime React object, a matching host
ReactDOM, supported API versions, and shared context/provider ownership. Build-time
dependency versions alone are insufficient evidence of compatibility.

For independent versions, expose an application boundary. Bridge is a tested client
integration option. If remote content must appear in SSR, the explicit lab contract
is a separate alternative:

1. A Node `render(props, { identifierPrefix })` export uses the remote's renderer.
2. The host embeds the returned HTML in a stable island container.
3. The browser loads the same remote release and calls its `mount` with hydration,
   the same props and the same ID prefix.
4. `update(props)` and `destroy()` control subsequent lifecycle operations.

This is a custom protocol demonstrated by the fixtures, not a feature supplied
automatically by TanStack Start or Bridge. Serialize initial data safely in a real
integration, use unique prefixes per island instance, and pin the server/client
remote release together. Pass data and callbacks across boundaries; do not assume
React elements, portals, contexts, Suspense boundaries or router providers cross them.

## Two real TanStack Start applications on React 18 and 19

`/start-react-versions` extends the plain React example with
`apps/start18-remote` (port 3009). Host uses React/ReactDOM 19.3.1, and this remote
uses React/ReactDOM 18.3.1. Both currently pin Start 1.170.1 and Router 1.171.0.
Start and Router declare React 18 support, but this exact Rsbuild stack requires
the following integration:

- Own React/ReactDOM aliases and matching share scopes on both sides:
  `start18-react18` in dev, `start18-react18-<releaseId>` for retained builds.
  React-aware Router dependencies remain in that scope as well.
- Separate runtime and type-resolution tsconfigs: hoisted declarations resolve
  to the remote's React 18 types without bundling those declarations as runtime code.
- A narrow Rspack parser rule for Router's `utils.js`. Router probes optional
  `React.use` and supplies a React 18 fallback; static export checking rejects the
  missing export. `START18_STRICT_EXPORTS=1` reproduces the unadjusted build failure.
  No React API is polyfilled and no dependency source is patched.
- The reusable Bridge SSR adapter renders and hydrates the same remote-owned tree.
  A per-instance TanStack memory router loads before rendering and sets
  `router.ssr = { manifest: undefined }` to preserve the SSR boundary layout in
  the browser. Omitting that integration causes a Suspense hydration mismatch.
  The island supplies initial data itself and never consumes the host's document
  hydration globals.
- Host registers `start18` with `createRemoteServerFunctions`. Initial SSR and
  subsequent browser calls execute the actual Start server function in the
  remote process. Browser requests use the host's namespaced gateway.

Standalone mode is a native Start document with file routes, HeadContent, Scripts,
SSR and hydration. Embedded mode is a Bridge SSR island with a memory router and
preloaded backend data. It does **not** embed a second Start document, merge
router contexts, share history or provide embedded progressive streaming/RSC.
This is evidence for this pinned combination, not arbitrary Start/Router versions.

Run `npm test -- tests/start-react-versions.test.ts` and
`npm run test:dev -- tests/start-react-versions.test.ts`. The checks cover concurrent
SSR request isolation, HTML without JavaScript, retained DOM/useId, independent
counters/input state, host navigation and remount, embedded router navigation,
remote process identity, no duplicate hydration RPC, server-function failure and
recovery, standalone routing and native Start hydration.

Known upstream dev warning: Router emits `fetchPriority` on a link element;
React 18 reports an unrecognized prop. The standalone dev test allows only this
specific warning; every hydration/runtime error still fails the test.

## Remaining production validation

The Start18 reference now pins the Node and browser manifest to immutable build
releases, retains assets through subsequent builds, distinguishes container and
chunk globals, and uses an island-only CSR fallback. Every SSR instance gets a
fresh ID prefix. Head CSS discovery and classic-script preloads precede the
deferred snapshot; the page reports markup/JSON duplication in UTF-8 bytes.
Mixed React majors remain outside Bridge's official tested/supported matrix.

`tests/release-browser.test.ts` builds A then B, serves their actual retained
artifacts through browser request interception, and confirms that real MF browser
loading hydrates both React 18 islands under a React 19 fixture, retains original
DOM and keeps their counters separate. Removing A produces an island error and
never selects mutable latest. It starts no application servers. It is not the
complete Start document/gateway transport test.

Component tests build/load actual Bridge and Start18 Node containers: StrictMode
hydration and reconnect after teardown pass; deliberately omitting Router's SSR
boundary reproduces errors and DOM replacement. Node tests use the real React 18
stream renderer to resolve remote Suspense into buffered HTML and the real React
19 renderer to stream a host shell while that HTML remains pending. They do not
splice progressive protocols across React majors.

The changed complete Start route/browser suite still needs its integration CI
run; it was not rerun locally because the existing application servers must not
be restarted. Re-run it for document serialization, standalone routing and
gateway behavior. See [the review follow-up](releases/pr28-review-followup.md)
and [upstream drafts](UPSTREAM-BRIDGE-SSR.md).

Before production adoption, validate auth/context propagation, your artifact
publishing/retention/rollback policy and backward-compatible or retained RPC
backends. Static assets do not retain running backends. Other untested areas
include HMR, React 17, Safari/Firefox, portals, React 19 Actions, resource/listener
leaks, CSS isolation, CORS/CSP and slow downloads. Remote Node code and HTML are
fully trusted. A `shareScope` isolates dependency selection; it is not a security,
CSS or global-JavaScript sandbox.

Official references: [React Bridge](https://module-federation.io/guide/bridge/react/getting-started),
[application loading](https://module-federation.io/guide/bridge/react/load-app),
and [shared dependencies](https://module-federation.io/configure/shared).
