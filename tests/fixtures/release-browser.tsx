import { createRoot } from "react-dom/client";
import { createInstance } from "@module-federation/runtime";
import { BridgeIsland } from "../../packages/bridge-ssr/src/react";
import { createReleaseLoader } from "../../packages/bridge-ssr/src/release";
import type { Snapshot } from "../../packages/bridge-ssr/src/protocol";
import type { AppProps } from "../../apps/start18-remote/src/export-app";

declare const RELEASE_SNAPSHOTS: Array<
  Snapshot<AppProps> & { releaseId: string }
>;
const load = createReleaseLoader<
  import("../../packages/bridge-ssr/src/protocol").RemoteModule<AppProps>
>("http://remote.fixture/", createInstance);
const islands = RELEASE_SNAPSHOTS.map((snapshot) => ({
  snapshot,
  load: () => load(snapshot.releaseId),
}));
createRoot(document.getElementById("root")!).render(
  <main>
    <h1>Host React 19 shell</h1>
    {islands.map(({ snapshot, load }) => (
      <BridgeIsland
        key={snapshot.releaseId}
        snapshot={snapshot}
        load={load}
        props={snapshot.props}
      />
    ))}
  </main>,
);
