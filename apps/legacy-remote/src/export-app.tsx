import { createBridgeComponent } from "@module-federation/bridge-react/v18";
import { useEffect, version, type ReactNode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { createHydratingProvider } from "@lab/bridge-ssr/producer";
import type { Snapshot } from "@lab/bridge-ssr/protocol";
import { App, type CounterProps } from "./App";
declare const LEGACY_BUILD_ID: string;
export const buildId = LEGACY_BUILD_ID;
export function makeBridge(
  render: (tree: ReactNode, dom: HTMLElement) => Root,
  ready?: () => void,
) {
  function RootApp({ props }: { props: CounterProps }) {
    useEffect(() => {
      ready?.();
    }, []);
    return <App {...props} />;
  }
  const provider = createBridgeComponent({
    rootComponent: RootApp,
    render: (tree, dom) => {
      if (!dom || typeof dom === "string")
        throw new Error("SSR adapter requires a container");
      // Bridge's published declarations reference hoisted React 19 types, while
      // its /v18 implementation creates this element with the remote React 18.
      return render(tree as unknown as ReactNode, dom);
    },
  })();
  return {
    render: (info: {
      dom: HTMLElement;
      moduleName: string;
      props: CounterProps;
    }) => provider.render({ ...info }),
    destroy: (info: { dom: HTMLElement; moduleName: string }) =>
      provider.destroy(info),
  };
}
// Keep the default factory compatible with the standard Bridge CSR consumer.
function ClientApp({ props }: { props: CounterProps }) {
  return <App {...props} />;
}
export default createBridgeComponent({ rootComponent: ClientApp });
export function createSsrProvider(
  snapshot: Snapshot<CounterProps>,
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
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            ready,
            new Promise<never>((_, reject) => {
              timeout = setTimeout(
                () => reject(new Error("Remote hydration timed out")),
                10000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timeout);
        }
      }
    },
    destroy: provider.destroy,
  };
}
