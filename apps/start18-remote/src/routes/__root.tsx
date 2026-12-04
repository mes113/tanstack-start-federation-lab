import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  Link,
} from "@tanstack/react-router";
export const Route = createRootRoute({
  component: () => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <h1>TanStack Start · React 18</h1>
        <nav>
          <Link to="/">Home</Link>
          {" · "}
          <Link to="/details">Standalone details</Link>
        </nav>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
