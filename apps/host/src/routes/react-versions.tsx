import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useMemo, useState, version } from "react";
import { BridgeIsland } from "@lab/bridge-ssr/react";
import { getBridgeExamples } from "../bridge-functions";
import { CodeExample } from "../components/CodeExample";
import { BoundaryFrame } from "../components/HandbookShell";

const loadLegacy = () => import("legacy/export-app");
export const Route = createFileRoute("/react-versions")({
  loader: () => getBridgeExamples(),
  errorComponent: () => (
    <main className="handbook-page">
      <h1>React versions</h1>
      <p role="alert">The React 18 remote could not prepare its server HTML.</p>
      <a href="/react-versions">Retry example</a>
    </main>
  ),
  component: ReactVersions,
});

function ReactVersions() {
  const snapshots = Route.useLoaderData();
  const [label, setLabel] = useState("Inventory team · React 18");
  const [mounted, setMounted] = useState(true);
  const [reported, setReported] = useState<number | null>(null);
  const onCount = useCallback((count: number) => setReported(count), []);
  const props = useMemo(
    () => ({ label, initialCount: 0, onCount }),
    [label, onCount],
  );
  return (
    <main className="handbook-page react-versions-page">
      <header className="chapter-heading" id="demo-content">
        <p className="lab-kicker">REACT COMPATIBILITY</p>
        <h1>Different React versions. One server-rendered page.</h1>
        <p>
          A TanStack Start host on React {version} loads a React 18.3.1
          application through Module Federation Bridge. Each renderer owns its
          own tree.
        </p>
      </header>
      <section className="chapter-reading">
        <p>
          <a href="/start-react-versions">
            Try two real TanStack Start apps on React 18 and 19
          </a>
        </p>
        <h2>Choose the boundary first</h2>
        <div className="compat-table-wrap">
          <table className="compat-table">
            <thead>
              <tr>
                <th>Approach</th>
                <th>React ownership</th>
                <th>Server HTML</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Shared components</th>
                <td>One shared React and renderer</td>
                <td>
                  Host renders the component. Align supported versions and APIs.
                </td>
              </tr>
              <tr>
                <th>Standard Bridge</th>
                <td>Independent React roots</td>
                <td>
                  Bridge 2.9.4 consumer renders an outer shell; the remote
                  mounts in the browser.
                </td>
              </tr>
              <tr>
                <th>Bridge + this SSR adapter</th>
                <td>Independent React roots</td>
                <td>
                  Remote React renders HTML on the server and hydrates it in the
                  browser.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <strong>This is an additional integration.</strong> Full remote HTML
          and hydration across React majors are provided by the local{" "}
          <code>@lab/bridge-ssr</code> adapter. Standard Bridge and the TanStack
          plugin alone do not provide this behavior.
        </p>
        <p>
          Runtime Federation controls how a module is loaded. It can load a
          shared component or an isolated application, but does not by itself
          supply a separate renderer, server HTML or hydration.
        </p>
      </section>
      <section className="compat-example" aria-labelledby="live-example">
        <h2 id="live-example">Live example: host 19 + remote 18</h2>
        <p>
          These two counters arrive as HTML before JavaScript runs. After
          hydration, try changing host props: the remote counter and input
          retain their state.
        </p>
        <div className="compat-controls">
          <button
            type="button"
            onClick={() =>
              setLabel(
                label === "Updated by React 19 host"
                  ? "Inventory team · React 18"
                  : "Updated by React 19 host",
              )
            }
          >
            Change host props
          </button>
          <button type="button" onClick={() => setMounted(!mounted)}>
            {mounted ? "Unmount first remote" : "Remount first remote"}
          </button>
          <p data-testid="bridge-callback">
            Host received: {reported ?? "no events yet"}
          </p>
        </div>
        <div className="compat-islands">
          {mounted && snapshots[0] && (
            <BoundaryFrame owner="Legacy">
              <BridgeIsland
                snapshot={snapshots[0]}
                load={loadLegacy}
                props={props}
              />
            </BoundaryFrame>
          )}
          {snapshots[1] && (
            <BoundaryFrame owner="Legacy">
              <BridgeIsland
                snapshot={snapshots[1]}
                load={loadLegacy}
                props={snapshots[1].props}
              />
            </BoundaryFrame>
          )}
        </div>
      </section>
      <section className="chapter-reading">
        <h2>How the SSR contract works</h2>
        <ol>
          <li>
            The server function loads the remote Node container in its own{" "}
            <code>legacy-react18</code> share scope.
          </li>
          <li>
            A request-local Bridge provider creates the wrapped application
            tree. React 18 renders it to a string with a unique ID prefix.
          </li>
          <li>
            TanStack Start serializes the HTML, initial props, React version and
            build ID. The host renders an opaque HTML boundary.
          </li>
          <li>
            The browser loads the matching remote build. Its React 18 renderer
            hydrates that existing DOM using the same props and ID prefix.
          </li>
          <li>
            Later props and events cross a plain data boundary. Bridge destroys
            the remote root when the island unmounts.
          </li>
        </ol>
        <h2>Use it in your project</h2>
        <p>
          Copy the adapter package and the producer example together. Keep the
          producer entry free of host React imports. Use the consumer entry only
          in the host.
        </p>
        <p>
          In a workspace, resolve React and ReactDOM from the remote’s own
          installation, as shown in the full remote config. A hoisted Bridge
          dependency can otherwise pick the host’s React. The default producer
          remains compatible with Bridge CSR; the SSR adapter uses an explicit{" "}
          <code>createSsrProvider</code> export.
        </p>
        <CodeExample
          title="Keep the remote renderer isolated"
          file="apps/legacy-remote/rsbuild.config.ts"
          code={`federation: {
  name: "legacy",
  shareScope: "legacy-react18",
  exposes: {
    "./export-app": "./src/export-app.tsx",
    "./ssr": "./src/ssr.tsx",
  },
}
// Host remote descriptor must use the SAME shareScope.
legacy: {
  external: "legacy@http://127.0.0.1:3008/mf-manifest.json",
  shareScope: "legacy-react18",
}`}
        />
        <CodeExample
          title="Render on the server; hydrate with the remote"
          file="apps/host/src/routes/react-versions.tsx"
          code={`// Server function (browser never imports react-dom/server):
const { render } = await import("legacy/ssr");
const snapshot = await render(initialProps, "unique-island-prefix-");

// Host component; keep load stable, e.g. at module scope:
const load = () => import("legacy/export-app");
<BridgeIsland snapshot={snapshot} load={load} props={currentProps} />`}
        />
        <h2>What this example proves</h2>
        <p>
          Real TanStack SSR, remote HTML without JavaScript, separate React
          18/19 renderers, DOM-preserving hydration, useId, two islands, state,
          host props, callbacks and unmount/remount. The compatibility scripts
          also exercise host 18.3.1, 19.2.0 and 19.3.1.
        </p>
        <h2>Limits to carry into production</h2>
        <ul>
          <li>
            This adapter buffers remote HTML. Progressive Suspense streaming and
            React Server Components are not implemented.
          </li>
          <li>
            Host context does not cross roots. Pass serializable initial props
            and browser callbacks; do not pass React elements.
          </li>
          <li>
            Bridge routing does not automatically integrate TanStack Router.
            This example has no remote router.
          </li>
          <li>
            HTML is trusted remote application output. Scope isolation does not
            sandbox CSS, JavaScript or security privileges.
          </li>
          <li>
            A build/version mismatch stops hydration and asks for a reload.
            Production needs immutable asset URLs and a deployment retention
            strategy.
          </li>
          <li>
            Share scopes must match on both sides. An empty shared configuration
            does not disable the TanStack plugin’s shared defaults.
          </li>
        </ul>
        <h2>Reproduce the checks</h2>
        <CodeExample
          title="Run from the repository root"
          file="Repository commands"
          code={`npm run test:react-versions
npm run test:react-isolation
npm run test -- tests/bridge-ssr.test.ts`}
        />
        <p>
          Source: <code>packages/bridge-ssr</code>,{" "}
          <code>apps/legacy-remote</code> and{" "}
          <code>tests/bridge-ssr.test.ts</code>. The detailed matrix and
          remaining validation areas are in{" "}
          <code>docs/REACT-COMPATIBILITY.md</code>.
        </p>
      </section>
    </main>
  );
}
