import { createBridgeComponent } from "@module-federation/bridge-react/v18";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, version, type ReactNode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { createHydratingProvider } from "@lab/bridge-ssr/producer";
import type { Snapshot } from "@lab/bridge-ssr/protocol";
import type { Start18Data } from "./functions";
import { createEmbeddedRouter } from "./embedded-router";
export interface AppProps {
  initialData?: Start18Data;
  value?: string;
}
declare const START18_BUILD_ID: string;
declare const START18_RELEASE_ID: string | null;
export const buildId = START18_BUILD_ID;
export const releaseId = START18_RELEASE_ID;
export function makeBridge(
  render: (tree: ReactNode, dom: HTMLElement) => Root,
  ready?: () => void,
) {
  let router: ReturnType<typeof createEmbeddedRouter> | undefined;
  function RootApp() {
    useEffect(() => {
      ready?.();
    }, []);
    return <RouterProvider router={router!} />;
  }
  const provider = createBridgeComponent({
    rootComponent: RootApp,
    render: (tree, dom) => {
      if (!dom || typeof dom === "string")
        throw new Error("Missing island container");
      return render(tree as unknown as ReactNode, dom);
    },
  })();
  return {
    async render(info: {
      dom: HTMLElement;
      moduleName: string;
      props: AppProps;
    }) {
      if (!router) {
        const initialData =
          info.props.initialData ??
          (await (
            await import("./functions")
          ).getStart18Data({
            data: { value: info.props.value ?? "Client recovery" },
          }));
        router = createEmbeddedRouter(initialData);
        await router.load();
      }
      await provider.render({ ...info });
    },
    destroy(info: { dom: HTMLElement; moduleName: string }) {
      provider.destroy(info);
    },
  };
}
export function createSsrProvider(
  snapshot: Snapshot<AppProps>,
  onError: (error: unknown) => void,
) {
  let signalReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    signalReady = resolve;
  });
  const provider = createHydratingProvider({
    snapshot,
    buildId,
    reactVersion: version,
    hydrateRoot,
    createRoot,
    onError,
    makeBridge: (render) => makeBridge(render, signalReady),
  });
  let first = true;
  return {
    async render(info: Parameters<typeof provider.render>[0]) {
      await provider.render(info);
      if (first) {
        first = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            ready,
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error("Start 18 hydration timed out")),
                10000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
    },
    destroy: provider.destroy,
  };
}
