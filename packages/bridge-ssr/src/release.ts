export interface ReleaseRemote {
  name: string;
  entry: string;
  shareScope: string;
}
export type ReleaseRuntimeFactory<T> = (options: {
  name: string;
  remotes: ReleaseRemote[];
}) => { loadRemote(id: string): Promise<T | null> };

export function start18Release(
  releaseId: string,
  origin: string,
): ReleaseRemote {
  if (!/^[a-f0-9]{16,64}$/.test(releaseId))
    throw new Error("Invalid remote release ID");
  return {
    name: `start18_${releaseId}`,
    entry: new URL(`releases/${releaseId}/mf-manifest.json`, origin).href,
    shareScope: `start18-react18-${releaseId}`,
  };
}

export function createReleaseLoader<T>(
  origin: string,
  createRuntime: ReleaseRuntimeFactory<T>,
) {
  const runtimes = new Map<string, ReturnType<ReleaseRuntimeFactory<T>>>();
  return async (releaseId: string): Promise<T> => {
    const remote = start18Release(releaseId, origin);
    let runtime = runtimes.get(remote.name);
    if (!runtime) {
      runtime = createRuntime({
        name: `host-${remote.name}`,
        remotes: [remote],
      });
      runtimes.set(remote.name, runtime);
    }
    const module = await runtime.loadRemote(`${remote.name}/export-app`);
    if (module === null) throw new Error("Remote release is unavailable");
    return module;
  };
}
