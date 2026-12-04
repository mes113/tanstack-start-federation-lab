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
  return (
    <ConnectedIsland key={JSON.stringify(options.snapshot)} {...options} />
  );
}
function ConnectedIsland<P>({ snapshot, load, props }: IslandProps<P>) {
  const [initialSnapshot] = useState(snapshot);
  const dom = useRef<HTMLDivElement>(null);
  const currentProps = useRef(props);
  currentProps.current = props;
  const connection = useRef<{
    provider: Provider<P>;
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
        if (cancelled) return;
        provider = module.createSsrProvider(initialSnapshot, fail);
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
        connection.current = { provider, update };
        if (currentProps.current !== initialSnapshot.props) update();
        if (!failed) setStatus("Hydrated · remote React owns this DOM");
      })
      .catch(fail);
    return () => {
      cancelled = true;
      connection.current = null;
      // Queue cleanup after any outstanding Bridge render has registered its root.
      void pending
        .catch(() => {})
        .then(() =>
          provider?.destroy({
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
