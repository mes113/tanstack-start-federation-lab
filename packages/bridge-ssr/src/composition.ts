import type { Snapshot } from "./protocol";

// Only the island degrades. Never serialize upstream exceptions into the page.
export async function composeIsland<P>(options: {
  render: () => Promise<Snapshot<P>>;
  props: P;
  moduleName: string;
  identifierPrefix: string;
}): Promise<Snapshot<P>> {
  try {
    return await options.render();
  } catch {
    return {
      protocol: 1,
      moduleName: options.moduleName,
      identifierPrefix: options.identifierPrefix,
      buildId: "client-only",
      reactVersion: "client-only",
      html: "",
      props: options.props,
      renderMode: "client",
    };
  }
}

export function snapshotPayload(snapshot: Snapshot<unknown>) {
  const bytes = (value: string) => new TextEncoder().encode(value).length;
  return {
    htmlBytes: bytes(snapshot.html),
    // A JSON baseline, not TanStack's full wire format or compressed HTTP size.
    serializedHtmlBytes: bytes(JSON.stringify(snapshot.html)),
    duplicatedHtmlBytes:
      bytes(snapshot.html) + bytes(JSON.stringify(snapshot.html)),
  };
}
