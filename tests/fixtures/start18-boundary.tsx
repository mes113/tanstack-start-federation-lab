import { RouterProvider } from "@tanstack/react-router";
import { useEffect } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { createEmbeddedRouter } from "../../apps/start18-remote/src/embedded-router";
import {
  makeBridge,
  buildId,
  releaseId,
} from "../../apps/start18-remote/src/export-app";
import { version } from "react";
import { renderBridgeSnapshot } from "../../packages/bridge-ssr/src/producer";

const data = {
  value: "boundary probe",
  reactVersion: "18.3.1",
  app: "start18" as const,
  pid: 1,
  requestId: "probe",
};
export async function snapshot(identifierPrefix: string) {
  return {
    ...(await renderBridgeSnapshot({
      makeBridge,
      renderToString,
      props: { initialData: data },
      buildId,
      reactVersion: version,
      identifierPrefix,
      moduleName: "start18/export-app",
    })),
    releaseId,
  };
}
export async function serverHtml(prefix: string) {
  const router = createEmbeddedRouter(data);
  await router.load();
  return renderToString(<RouterProvider router={router} />, {
    identifierPrefix: prefix,
  });
}
export async function hydrate(
  dom: HTMLElement,
  prefix: string,
  keepBoundary: boolean,
  onError: (error: unknown) => void,
) {
  const router = createEmbeddedRouter(data);
  if (!keepBoundary) router.ssr = undefined;
  await router.load();
  let ready!: () => void;
  const committed = new Promise<void>((resolve) => {
    ready = resolve;
  });
  function Tree() {
    useEffect(() => ready(), []);
    return <RouterProvider router={router} />;
  }
  const root = hydrateRoot(dom, <Tree />, {
    identifierPrefix: prefix,
    onRecoverableError: onError,
  });
  return { root, committed };
}
