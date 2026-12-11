import { createFileRoute } from "@tanstack/react-router";
import { getStart18Data } from "../functions";
import { Panel } from "../Panel";
export const Route = createFileRoute("/")({
  loader: () => getStart18Data({ data: { value: "Standalone Start 18 SSR" } }),
  component: Home,
});
function Home() {
  const initialData = Route.useLoaderData();
  return <Panel initialData={initialData} />;
}
