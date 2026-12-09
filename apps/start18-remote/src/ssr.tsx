import { version, type ReactNode } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { renderBridgeSnapshot } from "@lab/bridge-ssr/producer";
import { bufferRemoteStream } from "@lab/bridge-ssr/server";
import { makeBridge, buildId, releaseId, type AppProps } from "./export-app";
import { getStart18Data } from "./functions";
export { buildId, releaseId };
export async function render(
  value: string,
  identifierPrefix = `start18-${crypto.randomUUID()}-`,
) {
  const initialData = await getStart18Data({ data: { value } });
  const snapshot = await renderBridgeSnapshot<ReactNode, AppProps>({
    makeBridge,
    renderToString: (tree, options) =>
      bufferRemoteStream(
        tree,
        options.identifierPrefix,
        renderToPipeableStream,
      ),
    props: { initialData },
    identifierPrefix,
    buildId,
    reactVersion: version,
    moduleName: "start18/export-app",
  });
  return { ...snapshot, releaseId };
}
