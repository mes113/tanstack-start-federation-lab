import { version, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { renderBridgeSnapshot } from "@lab/bridge-ssr/producer";
import { makeBridge, buildId, type AppProps } from "./export-app";
import { getStart18Data } from "./functions";
export async function render(value: string) {
  const initialData = await getStart18Data({ data: { value } });
  return renderBridgeSnapshot<ReactNode, AppProps>({
    makeBridge,
    renderToString,
    props: { initialData },
    identifierPrefix: "start18-island-",
    buildId,
    reactVersion: version,
    moduleName: "start18/export-app",
  });
}
