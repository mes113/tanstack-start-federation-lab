import { createFileRoute } from "@tanstack/react-router";
import { useState, version } from "react";
import { BridgeIsland } from "@lab/bridge-ssr/react";
import { getStart18Example } from "../start18-functions";
import { BoundaryFrame } from "../components/HandbookShell";
import { CodeExample } from "../components/CodeExample";

const load = () => import("start18/export-app");
export const Route = createFileRoute("/start-react-versions")({
  validateSearch: (search: Record<string, unknown>) => ({
    value:
      typeof search.value === "string"
        ? search.value.slice(0, 100)
        : "Federated Start 18 SSR",
  }),
  loaderDeps: ({ search }) => ({ value: search.value }),
  loader: ({ deps }) => getStart18Example({ data: deps }),
  errorComponent: ({ error }) => (
    <main className="handbook-page">
      <h1>Start & React versions</h1>
      <p role="alert">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <a href="/start-react-versions">Retry Start example</a>
    </main>
  ),
  component: Example,
});

function Example() {
  const snapshot = Route.useLoaderData();
  const [count, setCount] = useState(0);
  return (
    <main className="handbook-page react-versions-page">
      <header className="chapter-heading" id="demo-content">
        <p className="lab-kicker">TWO TANSTACK START APPLICATIONS</p>
        <h1>Start with React 19 and React 18</h1>
        <p>
          Host React {version} composes a real Start remote on React 18.3.1.
          Both use Start 1.169.7 and Router 1.170.46.
        </p>
      </header>
      <section
        className="chapter-reading"
        aria-labelledby="bridge-wrapper-heading"
      >
        <h2 id="bridge-wrapper-heading">What the wrapper does</h2>
        <p>
          This example includes a small adapter we wrote in this repository:
          <strong> @lab/bridge-ssr</strong>. It connects the HTML rendered by
          the remote on the server to that remote&apos;s React root in the
          browser. The host owns the container. The remote owns the interface
          inside it.
        </p>
        <p>
          React 19 renders the host page. React 18 renders and updates the
          remote interface. Each uses its matching ReactDOM version. The wrapper
          keeps these two component trees separate while presenting them on one
          page.
        </p>
        <h3>From a page request to an interactive remote</h3>
        <ol>
          <li>
            <strong>Load the data.</strong> The host calls the remote&apos;s SSR
            export. That export calls a Start server function through the
            federation gateway; the function executes in the remote backend.
          </li>
          <li>
            <strong>Render the remote HTML.</strong> The remote creates its own
            router and Bridge provider. Its ReactDOM 18 renders the interface to
            an HTML string.
          </li>
          <li>
            <strong>Return a snapshot.</strong> The adapter packages the HTML
            with the initial props, React version, build ID and an ID prefix for
            useId. These describe what the browser must hydrate.
          </li>
          <li>
            <strong>Include it in the host response.</strong> BridgeIsland puts
            the remote HTML inside a stable container. The remote content is
            already readable before JavaScript loads.
          </li>
          <li>
            <strong>Attach the remote in the browser.</strong> The wrapper loads
            the remote module and checks the snapshot against its build and
            React version. The remote&apos;s hydrateRoot attaches event handlers
            to the existing HTML using the same initial props and ID prefix.
            This is hydration: the initial DOM is reused.
          </li>
          <li>
            <strong>Keep ownership separate.</strong> Later host renders leave
            the remote DOM intact. The wrapper forwards prop updates after
            hydration and destroys the remote root when the island unmounts.
          </li>
        </ol>
        <h3>Which part provides which behavior?</h3>
        <div className="compat-table-wrap">
          <table className="compat-table">
            <thead>
              <tr>
                <th>Part</th>
                <th>Responsibility in this example</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Module Federation</th>
                <td>
                  Loads the remote modules and selects dependencies from the
                  configured share scopes.
                </td>
              </tr>
              <tr>
                <th>Official React Bridge</th>
                <td>
                  Provides the remote application&apos;s render and destroy
                  lifecycle.
                </td>
              </tr>
              <tr>
                <th>Our @lab/bridge-ssr adapter</th>
                <td>
                  Creates the SSR snapshot, embeds its HTML, connects remote
                  hydration and manages the island lifecycle in the host.
                </td>
              </tr>
              <tr>
                <th>TanStack Start gateway</th>
                <td>
                  Forwards server-function requests to the remote backend. This
                  is configured separately from the HTML wrapper.
                </td>
              </tr>
              <tr>
                <th>Remote TanStack Router</th>
                <td>
                  Owns navigation inside the island, with its own memory history
                  and explicit SSR boundary setup.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <h3>What you need to bring to another project</h3>
        <p>
          The adapter is local example code, not an installed Bridge feature or
          a published package. Reuse packages/bridge-ssr together with the
          remote SSR/provider exports and the host BridgeIsland integration.
          Keep the share scopes, backend gateway and router setup shown below.
          Merely wrapping a React 18 component in a React 19 component does not
          create this isolation.
        </p>
        <p>
          The boundary passes data and lifecycle calls; it does not merge React
          contexts, routers or Suspense boundaries. Embedded SSR is buffered
          HTML, with no progressive streaming or RSC. A share scope also does
          not isolate CSS or browser globals.
        </p>
      </section>
      <section className="chapter-reading">
        <h2>Try the isolated application</h2>
        <p>
          The remote produces its HTML using React 18. Its own renderer hydrates
          that same DOM. Change both counters, edit the input, navigate inside
          the remote and call its backend.
        </p>
        <div className="compat-controls">
          <button type="button" onClick={() => setCount(count + 1)}>
            Host React 19 count: {count}
          </button>
        </div>
        <BoundaryFrame owner="Start18">
          <BridgeIsland
            snapshot={snapshot}
            load={load}
            props={snapshot.props}
          />
        </BoundaryFrame>
      </section>
      <section className="chapter-reading">
        <h2>Standalone Start versus embedded Start</h2>
        <p>
          <a href="http://127.0.0.1:3009/">Open standalone React 18 Start</a> ·{" "}
          <a href="http://127.0.0.1:3009/details">
            Open a standalone deep link
          </a>
        </p>
        <p>
          Standalone uses native Start document SSR, file routes, Scripts and
          hydration. Embedded mode uses our Bridge SSR adapter, a separate
          TanStack memory router and preloaded server data. It does not nest a
          second Start document or share host router context. Remote navigation
          leaves the host URL unchanged.
        </p>
        <h2>Required integration</h2>
        <p>
          The embedded router explicitly keeps its SSR boundary layout
          (router.ssr) in the browser. The adapter supplies the initial data;
          this island does not consume the host document hydration state.
          Omitting that setup produces a Suspense hydration mismatch.
        </p>
        <p>
          Keep React and ReactDOM together in the isolated start18-react18 share
          scope on server and browser. Pass serializable props and HTML across
          the boundary. The adapter verifies the build and React version before
          hydration.
        </p>
        <p>
          This stack also needs a narrow Rspack parser adjustment: Router probes
          optional React.use, which React 18 lacks. Router implements a
          fallback, but static export validation rejects the probe. The rule
          only disables that validation for Router utils.js.
          START18_STRICT_EXPORTS=1 restores the failing unadjusted build.
          React.use is not polyfilled.
        </p>
        <p>
          Server functions retain remote ownership and use the federation
          gateway. Each render creates its own router and data snapshot. React
          contexts, document ownership and browser history remain separate.
          Embedded progressive streaming, RSC and automatic cross-app routing
          are not provided.
        </p>
        <h2>Reuse in your project</h2>
        <CodeExample
          file="apps/host/rsbuild.config.ts"
          title="Give the React 18 application its own share scope"
          code={`// Remote federation configuration:
name: "start18",
shareScope: "start18-react18",
exposes: {
  "./export-app": "./src/export-app.tsx",
  "./ssr": "./src/ssr.tsx",
},

// Host federation configuration:
remotes: {
  start18: {
    external: "start18@http://127.0.0.1:3009/mf-manifest.json",
    shareScope: "start18-react18",
  },
}`}
        />
        <CodeExample
          file="apps/start18-remote/src/embedded-router.tsx"
          title="Prepare the remote router before rendering"
          code={`// One router per Bridge provider; data was loaded on the remote backend.
const router = createRouter({
  routeTree,
  history: createMemoryHistory({ initialEntries: ["/"] }),
});
router.ssr = { manifest: undefined };
await router.load();
// Use this same RouterProvider tree in renderToString and hydrateRoot.
// The Bridge SSR adapter supplies initial props and identifierPrefix.
<RouterProvider router={router} />;`}
        />
        <CodeExample
          file="apps/host/src/start.ts"
          title="Route server functions to the owning Start backend"
          code={`const remoteFunctions = createRemoteServerFunctions({
  remotes: { start18: { origin: "http://127.0.0.1:3009" } },
});
// Register as host request middleware:
createMiddleware().server(({ next, request }) =>
  remoteFunctions.handle(request) ?? next(),
);

// In the remote Start plugin configuration:
tanstackStart({
  serverFns: { base: "/_federation/start18/_serverFn" },
});`}
        />
        <CodeExample
          file="Repository commands"
          title="Reproduce the compatibility checks"
          code={`npm test -- tests/start-react-versions.test.ts
npm run test:dev -- tests/start-react-versions.test.ts
npm run typecheck`}
        />
        <p>
          In development, Router also logs a known fetchPriority attribute
          warning with React 18. The integration checks allow only that specific
          warning and reject hydration errors.
        </p>
        <p>
          See apps/start18-remote for the producer, packages/bridge-ssr for the
          adapter, apps/host/src/start18-functions.ts for server composition and
          tests/start-react-versions.test.ts for executable checks. Align Start
          and Router versions first; this example tests the React major
          boundary.
        </p>
        <a href="/react-versions">Compare with a plain React remote</a>
      </section>
    </main>
  );
}
