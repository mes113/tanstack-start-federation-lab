import { PassThrough, type Writable } from "node:stream";

// Buffer only the remote's completed stream. Its progressive protocol belongs
// to its renderer and must never be spliced into another React major's stream.
export function bufferRemoteStream<T>(
  tree: T,
  identifierPrefix: string,
  render: (
    tree: T,
    options: {
      identifierPrefix: string;
      onAllReady: () => void;
      onShellError: (error: unknown) => void;
      onError: (error: unknown) => void;
    },
  ) => { pipe: (destination: Writable) => unknown; abort: () => void },
  { timeoutMs = 10000, maxBytes = 4 * 1024 * 1024 } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    let stream: ReturnType<typeof render> | undefined;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      output.destroy();
      stream?.abort();
      reject(error);
    };
    const timer = setTimeout(
      () => fail(new Error("Remote SSR timed out")),
      timeoutMs,
    );
    output.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes)
        fail(new Error("Remote SSR exceeded its HTML budget"));
      else chunks.push(chunk);
    });
    output.on("error", fail);
    output.on("end", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    try {
      stream = render(tree, {
        identifierPrefix,
        onAllReady: () =>
          queueMicrotask(() => {
            if (!settled) stream!.pipe(output);
          }),
        onShellError: fail,
        onError: fail,
      });
      if (settled) stream.abort();
    } catch (error) {
      fail(error);
    }
  });
}
