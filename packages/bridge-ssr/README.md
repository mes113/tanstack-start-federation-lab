# Bridge SSR adapter

Private reference implementation for a React 19 TanStack Start host and an
independent React 18 application. This extends official Bridge 2.9.4; standard
`createRemoteAppComponent` does not server-render the remote application.

The basic integration is in `apps/legacy-remote` and `/react-versions`.
`apps/start18-remote` and `/start-react-versions` add retained releases,
buffered Suspense and a remote-owned Start router. Copy the chosen producer and
this package together; this is not a published SDK or a production compatibility
guarantee.

## Producer

Import `@lab/bridge-ssr/producer`, which imports no React. Supply the remote's
own renderer and a `makeBridge(render)` function that creates a fresh official
Bridge provider with a custom renderer. Use the same root component and wrappers
for server and browser trees. The reference uses `/v18` and an effect to signal
that initial hydration has committed before accepting later updates.

The remote's default export remains a standard Bridge provider factory for CSR.
The additional `createSsrProvider(snapshot, onError)` export serves this
adapter's host consumer, keeping the SSR extension separate from Bridge's API.

`renderBridgeSnapshot` runs a request-local provider, captures its tree with the
remote's renderer, awaits its HTML, and always destroys the provider. The basic
example uses `renderToString`; Start18 buffers `renderToPipeableStream`.
Initial props must be
serializable and the ID prefix must be unique for each island on a page.

`createHydratingProvider` checks the protocol, build ID and React version before
calling the remote's `hydrateRoot`. One provider belongs to one container; create
a new provider for every island. Use immutable release IDs in production.

In a workspace, explicitly resolve React and ReactDOM from the remote's own
installation. Otherwise a hoisted Bridge dependency can pick the host's React.
Use a unique federation share scope on both the producer and host descriptor.

## Host

Import `BridgeIsland` from `@lab/bridge-ssr/react`. Call the remote SSR export from
a server function and return the snapshot using TanStack's serializer. Browser
callbacks go in live props, never in the server snapshot.

```tsx
const load = () => import("legacy/export-app"); // stable, outside the component

<BridgeIsland snapshot={snapshot} load={load} props={currentProps} />;
```

Snapshots are immutable serialized data. A changed snapshot mounts a fresh
container. Ordinary prop updates preserve the remote-owned DOM. Initial hydration
always uses the server props, then applies the latest browser props. Cleanup
waits for pending provider work and suppresses late updates after unmount.
Do not change the `load` function identity during an island's lifetime.

Load/version/hydration errors are shown beside the remaining HTML with a reload
link. An incompatible release is never deliberately hydrated. This is a
buffered HTML contract: cross-root React context, automatic routing and CSS
isolation are outside it. The Start18 integration below adds deployment retention
and host-shell streaming without mixing the renderers' progressive protocols.

## Start18 deployment and recovery

The more complete integration is `apps/start18-remote` and
`/start-react-versions`. Mixed React majors are outside Bridge's official tested
matrix; this local adapter supplies SSR/hydration integration for this pinned
stack. It is not official Bridge SSR support for Start/Rsbuild.

Each production build receives a fresh release ID, also used as its build ID.
The ID identifies that build invocation, including its resolved dependencies and
lockfile, rather than a selected-source hash. `scripts/start18-release.mjs`
archives the complete client output, including its Node container and chunks,
under `.release-artifacts/start18/<id>` and restores all releases to
`dist/client/releases/<id>`. Reusing an archived ID is refused before cleaning.
The logical federation name remains `start18` for server-function routing;
container globals, chunk namespaces and share scopes distinguish releases.

The root build wires `START18_SSR_RELEASE_ID` into the host. A direct production
host build must supply that ID. Both its Node manifest and each browser snapshot
select `/releases/<id>/mf-manifest.json`. A host cached on A keeps loading A's
chunks after B deploys. Never delete A while a host build or page can reference
it. Upload archived assets before switching the current deployment, preserve
them across machines/CI jobs, and serve immutable paths with long-lived cache
headers; the local archive alone is not a distributed publishing service.
Use a persistent artifact store for real deployments. Retention and deletion
policy belong to the deployment owner. Dev/HMR deliberately uses mutable URLs.

Retained scripts do not retain a running RPC backend. The `start18` gateway must
remain backward compatible with retained clients, or a deployment must add
version-aware backend routing and keep those backends alive. Do not claim
backend rollback safety from static asset retention alone.

`composeIsland` catches remote import/render failures and returns an explicit
client-only snapshot. Its remote fetches initial data and uses `createRoot` in
the browser, leaving the host shell intact. Missing browser assets/backend can
still fail locally in the island. A valid SSR snapshot never silently selects
latest on a missing retained release. The `?clientOnly=true` example exercises
the same CSR path. Per-instance ID prefixes are generated before composition.

Effects wait for prior disposal on reconnect. A root that was destroyed is
recreated with CSR rather than hydrated against its cleared DOM. Ordinary live
updates keep the remote root and its DOM. StrictMode's immediate setup replay
cancels the obsolete load before creating a provider.

Remote render callbacks may return `Promise<string>`. `bufferRemoteStream`
uses the remote's `renderToPipeableStream`, pipes only at `onAllReady`, bounds
time and HTML size, and rejects errors. The host route returns its snapshot
promise and renders `<Suspense><Await>` so the host can stream independently.
No React 18 stream instructions are inserted into React 19's protocol.

The route calls `getRemoteStylesheets` for the same retained release before
streaming its head. This plugin emits classic var/JSONP scripts, so it uses
`preload as=script` for the entry and synchronous expose JS assets; an ESM
container would use `modulepreload`. The Start18 example
reports UTF-8 markup bytes, JSON-encoded HTML bytes and their sum. That is a
duplication baseline, not TanStack's full wire size or compressed transfer size.

## Trust boundary

Remote Node code and remote HTML are fully trusted. Server container loading is
code execution; `dangerouslySetInnerHTML` embeds the remote's markup directly.
Use only configured, trusted origins and releases. Share scopes do not isolate
scripts, HTML, CSS, globals, cookies or privileges. Do not accept manifest URLs
from user input. This is not a sandbox for third-party or user-generated code.

## Checks

```sh
npm run test -- tests/bridge-ssr.test.ts
npm run test:dev -- tests/bridge-ssr.test.ts
```

See `docs/REACT-COMPATIBILITY.md` for the wider version matrix and open production
validation areas.
