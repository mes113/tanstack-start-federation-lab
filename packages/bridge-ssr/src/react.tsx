import { memo, useEffect, useRef, useState } from "react";
import type { Provider, RemoteModule, Snapshot } from "./protocol";

// React in the host must never reconcile the DOM owned by the remote renderer.
const HtmlBoundary = memo(function HtmlBoundary({
  html,
  container,
}: {
  html: string;
  container: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={container}
      data-bridge-island
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

interface IslandProps<P> {
  snapshot: Snapshot<P>;
  load: () => Promise<RemoteModule<P>>;
  props: P;
}
export function BridgeIsland<P>(options: IslandProps<P>) {
  // A new server snapshot gets a fresh container instead of rewriting a live root.
  // Snapshots are immutable: use their identity, not a lossy JSON representation.
  const [mount, setMount] = useState({
    snapshot: options.snapshot,
    revision: 0,
  });
  if (mount.snapshot !== options.snapshot) {
    setMount({ snapshot: options.snapshot, revision: mount.revision + 1 });
  }
  return <ConnectedIsland key={mount.revision} {...options} />;
}
function ConnectedIsland<P>({ snapshot, load, props }: IslandProps<P>) {
  const [initialSnapshot] = useState(snapshot);
  const dom = useRef<HTMLDivElement>(null);
  const currentProps = useRef(props);
  const disposal = useRef<Promise<void> | undefined>(undefined);
  const connected = useRef(false);
  currentProps.current = props;
  const connection = useRef<{
    update: () => void;
  } | null>(null);
  const [status, setStatus] = useState("Server HTML · waiting for hydration");
  const [error, setError] = useState(false);
  useEffect(() => {
    const element = dom.current!;
    let cancelled = false;
    let failed = false;
    let provider: Provider<P> | undefined;
    let pending = Promise.resolve();
    const fail = (reason: unknown) => {
      failed = true;
      if (!cancelled) {
        setError(true);
        setStatus(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void load()
      .then(async (module) => {
        // A previous effect may still be awaiting a Bridge render. Its root
        // must finish disposal before another provider can own this element.
        await disposal.current;
        if (cancelled) return;
        provider = module.createSsrProvider(
          connected.current
            ? { ...initialSnapshot, renderMode: "client" }
            : initialSnapshot,
          fail,
        );
        connected.current = true;
        const render = (next: P) =>
          provider!.render({
            dom: element,
            moduleName: initialSnapshot.moduleName,
            props: next,
          });
        // Initial props must be exactly those that produced the server HTML.
        pending = render(initialSnapshot.props);
        await pending;
        if (cancelled) return;
        const update = () => {
          pending = pending
            .then(() => {
              if (!cancelled) return render(currentProps.current);
            })
            .catch(fail);
        };
        connection.current = { update };
        if (currentProps.current !== initialSnapshot.props) update();
        if (!failed) {
          setError(false);
          setStatus("Hydrated · remote React owns this DOM");
        }
      })
      .catch(fail);
    return () => {
      cancelled = true;
      connection.current = null;
      // An interrupted load never owned this element. Preserve its predecessor's disposal.
      const owner = provider;
      if (!owner) return;
      // Queue cleanup after any outstanding Bridge render has registered its root.
      disposal.current = pending
        .catch(() => {})
        .then(() =>
          owner.destroy({
            dom: element,
            moduleName: initialSnapshot.moduleName,
          }),
        )
        .catch(fail);
    };
  }, [load, initialSnapshot]);
  useEffect(() => connection.current?.update(), [props]);
  return (
    <section>
      <HtmlBoundary html={initialSnapshot.html} container={dom} />
      <p role={error ? "alert" : "status"} data-testid="bridge-status">
        {status}
      </p>
      {error && <a href="">Reload example</a>}
    </section>
  );
}
