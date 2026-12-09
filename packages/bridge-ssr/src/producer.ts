import { assertSnapshot, type Provider, type Snapshot } from "./protocol";

// No React imports here: the producer supplies its own React and renderer.
interface Root<T> {
  render(tree: T): void;
  unmount(): void;
}
type MakeBridge<T, P> = (
  render: (tree: T, dom: HTMLElement) => Root<T>,
) => Provider<P>;

export async function renderBridgeSnapshot<T, P>(options: {
  makeBridge: MakeBridge<T, P>;
  renderToString: (tree: T, options: { identifierPrefix: string }) => string;
  props: P;
  buildId: string;
  reactVersion: string;
  identifierPrefix: string;
  moduleName: string;
}): Promise<Snapshot<P>> {
  let html: string | undefined;
  // Bridge only uses this key in its root map; the custom renderer never reads DOM.
  const dom = {} as HTMLElement;
  const provider = options.makeBridge((tree) => {
    html = options.renderToString(tree, {
      identifierPrefix: options.identifierPrefix,
    });
    return { render() {}, unmount() {} };
  });
  let renderFailure: { cause: unknown } | undefined;
  let snapshot!: Snapshot<P>;
  try {
    await provider.render({
      dom,
      moduleName: options.moduleName,
      props: options.props,
    });
    if (html === undefined)
      throw new Error("Bridge did not render the application");
    snapshot = {
      protocol: 1,
      moduleName: options.moduleName,
      buildId: options.buildId,
      reactVersion: options.reactVersion,
      identifierPrefix: options.identifierPrefix,
      html,
      props: options.props,
    };
  } catch (error) {
    renderFailure = { cause: error };
  }
  try {
    provider.destroy({ dom, moduleName: options.moduleName });
  } catch (cleanupError) {
    if (renderFailure) {
      throw new AggregateError(
        [renderFailure.cause, cleanupError],
        "Bridge render and cleanup failed",
        { cause: cleanupError },
      );
    }
    throw cleanupError;
  }
  if (renderFailure) throw renderFailure.cause;
  return snapshot;
}

export function createHydratingProvider<T, P>(options: {
  snapshot: Snapshot<P>;
  buildId: string;
  reactVersion: string;
  makeBridge: MakeBridge<T, P>;
  hydrateRoot: (
    dom: HTMLElement,
    tree: T,
    options: {
      identifierPrefix: string;
      onRecoverableError: (error: unknown) => void;
    },
  ) => Root<T>;
  onError: (error: unknown) => void;
}): Provider<P> {
  assertSnapshot(options.snapshot, options.buildId, options.reactVersion);
  let root: Root<T> | undefined;
  return options.makeBridge((tree, dom) => {
    if (root) root.render(tree);
    else
      root = options.hydrateRoot(dom, tree, {
        identifierPrefix: options.snapshot.identifierPrefix,
        onRecoverableError: options.onError,
      });
    return root;
  });
}
