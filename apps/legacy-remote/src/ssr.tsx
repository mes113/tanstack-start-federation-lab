import { version, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { renderBridgeSnapshot } from "@lab/bridge-ssr/producer";
import { makeBridge, buildId } from "./export-app";
import type { CounterData } from "./App";
export function render(props: CounterData, identifierPrefix: string) {
  return renderBridgeSnapshot<ReactNode, CounterData>({
    makeBridge,
    renderToString,
    props,
    identifierPrefix,
    buildId,
    reactVersion: version,
    moduleName: "legacy/export-app",
  });
}
