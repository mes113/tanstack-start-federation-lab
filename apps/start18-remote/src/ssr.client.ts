import type { Snapshot } from "@lab/bridge-ssr/protocol";
import type { AppProps } from "./export-app";
export { buildId, releaseId } from "./export-app";

// Node's stream renderer is only in the mf-server expose. Preserve the public
// type surface while refusing accidental server composition in the browser.
export async function render(
  _value: string,
  _identifierPrefix?: string,
): Promise<Snapshot<AppProps>> {
  throw new Error("Start18 SSR is only available on the server");
}
