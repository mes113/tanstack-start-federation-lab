import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  Link,
  Outlet,
} from "@tanstack/react-router";
import { Panel } from "./Panel";
import type { Start18Data } from "./functions";
// A memory history is an explicit routing boundary. It never mutates host history.
export function createEmbeddedRouter(initialData: Start18Data) {
  const root = createRootRoute({
    component: () => (
      <div data-testid="start18-router">
        <nav aria-label="Start 18 island">
          <Link to="/">Counter route</Link>
          {" · "}
          <Link to="/details">Details route</Link>
        </nav>
        <Outlet />
      </div>
    ),
  });
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <Panel initialData={initialData} />,
  });
  const details = createRoute({
    getParentRoute: () => root,
    path: "/details",
    component: () => (
      <p data-testid="start18-details">
        Remote TanStack Router on React 18 · {initialData.value}
      </p>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([index, details]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  // This is a hydrated SSR island, not a CSR router. Preserve Router's SSR
  // boundary layout on the client; the adapter supplies initial data separately.
  // No Start document manifest or global window.$_TSR hydration is consumed here.
  router.ssr = { manifest: undefined };
  return router;
}
