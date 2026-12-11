export interface Snapshot<P> {
  protocol: 1;
  moduleName: string;
  buildId: string;
  reactVersion: string;
  identifierPrefix: string;
  html: string;
  props: P;
  renderMode?: "client";
  releaseId?: string | null;
}
export interface BridgeInfo<P> {
  dom: HTMLElement;
  moduleName: string;
  props: P;
}
export interface Provider<P> {
  render(info: BridgeInfo<P>): Promise<void>;
  destroy(info: { dom: HTMLElement; moduleName: string }): void;
}
export interface RemoteModule<P> {
  createSsrProvider(
    snapshot: Snapshot<P>,
    onError: (error: unknown) => void,
  ): Provider<P>;
}
export function assertSnapshot<P>(
  snapshot: Snapshot<P>,
  buildId: string,
  reactVersion: string,
) {
  if (
    snapshot.protocol !== 1 ||
    snapshot.buildId !== buildId ||
    snapshot.reactVersion !== reactVersion
  )
    throw new Error(
      "Remote deployment changed. Reload this page before hydrating.",
    );
}
