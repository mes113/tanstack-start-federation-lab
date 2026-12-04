# Bridge SSR adapter

Private reference implementation for a React 19 TanStack Start host and an
independent React 18 application. This extends official Bridge 2.9.4; standard
`createRemoteAppComponent` does not server-render the remote application.

The runnable integration is in `apps/legacy-remote` and the host's
`/react-versions` route. Copy that producer and this package together; this is
not a published SDK or a production compatibility guarantee.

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
remote's `renderToString`, and always destroys the provider. Initial props must be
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
buffered HTML contract: progressive streaming, cross-root React context,
automatic routing, CSS isolation and deployment asset retention are outside it.

## Checks

```sh
npm run test -- tests/bridge-ssr.test.ts
npm run test:dev -- tests/bridge-ssr.test.ts
```

See `docs/REACT-COMPATIBILITY.md` for the wider version matrix and open production
validation areas.
