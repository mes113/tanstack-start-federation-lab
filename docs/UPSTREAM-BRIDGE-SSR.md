# Unpublished upstream discussion drafts

Prepared for PR #28. These are drafts to copy after review, not submitted issues.
The examples use the first person as requested.

## TanStack Router: public boundary API for independently hydrated islands

**Suggested title:** Preserve Router SSR boundaries when hydrating an independent
React root without Start document hydration

I have a React 19.3.1 TanStack Start 1.169.7 host and a separately rendered React
18.3.1 remote using Router 1.170.46. Each remote instance owns a memory router,
initial data, React/ReactDOM renderer and hydration root. I do not consume the
host's `window.$_TSR` state in that root.

The server loads the memory router and renders `<RouterProvider>`. In the
browser, I recreate/load the router with the same initial data and hydrate the
same container. Removing `router.ssr = { manifest: undefined }` changes the
Suspense boundary layout: hydration reports recoverable errors and replaces the
server DOM. Keeping it preserves the DOM without recoverable errors.

Reproduction in this repository:

```sh
npm ci
npm run test:components
```

`tests/fixtures/start18-boundary.tsx` provides the small producer/hydrator.
`tests/components/start18-boundary.test.tsx` builds the actual Start18 Node
container with a test-only expose, hydrates it in jsdom, and checks both retained
and omitted SSR boundary state. The expose is absent from ordinary builds.
This is a renderer-level reproduction, not a browser or transport proof.

Is there a supported public API for independently hydrating a Router root with
preloaded data, without a nested Start document or the host's document hydration
state? Is the explicit SSR boundary state appropriate here, and could this use
case have a supported replacement for assigning `router.ssr`?

## Module Federation: optional buffered Bridge SSR adapter for Start/Rsbuild

**Suggested title:** Optional Bridge SSR snapshot/provider contract for isolated
React roots in TanStack Start with Rsbuild

I tested an isolated React 18.3.1 remote in a React 19.3.1 Start host with
`@module-federation/tanstack` 0.4.0, Bridge 2.9.4 and Rsbuild 2.3.4. I understand
that mixed React majors are outside the official tested Bridge matrix, and
that Start/Rsbuild has no built-in Bridge SSR path. This is a local reference
adapter, not a claim of official support.

The remote uses its own matching ReactDOM renderer and share scope. A custom
Bridge renderer produces a buffered snapshot: HTML, initial props, protocol,
build/release ID, React version and per-instance `identifierPrefix`. The host
embeds HTML in an opaque container and loads that exact immutable release.
The remote's provider hydrates its own root, then accepts updates and destroy.

The adapter now includes island-local CSR fallback, cleanup serialization on
effect reconnect, retained release assets, distinct container/chunk identities,
head CSS discovery and classic-script preloads, and HTML duplication accounting.
Remote Suspense is resolved with `renderToPipeableStream` / `onAllReady` and
buffered before returning HTML. The host separately streams its shell through a
deferred loader promise and `<Suspense><Await>`. I never mix React 18 progressive
stream instructions into React 19's stream.

The server function gateway retains the logical remote name. Static release
retention requires a separate compatible-backend/retained-backend policy. Remote
code and HTML are fully trusted; these boundaries provide no security sandbox.

Would an optional Bridge adapter contract for buffered render, hydrate/client
mount, update and destroy be useful upstream? Which snapshot fields, error
semantics, resource discovery and cancellation guarantees would fit Bridge's
direction? I would keep streaming protocols and Router-specific integration out
of a generic adapter, and compare the public lifecycle with Vite ISLAND mode
without treating it as an implementation for this stack.

Relevant files: `packages/bridge-ssr`, `apps/start18-remote`,
`apps/host/src/routes/start-react-versions.tsx` and the component/oracle tests.
The unit/component evidence includes real React 18 Bridge and Router rendering;
the new complete Start/browser routes still need the full integration CI run.
