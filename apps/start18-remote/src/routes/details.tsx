import { createFileRoute } from "@tanstack/react-router";
import { version } from "react";
export const Route = createFileRoute("/details")({
  component: () => <p>Standalone details rendered with React {version}</p>,
});
