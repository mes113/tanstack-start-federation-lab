import { createServerFn } from "@tanstack/react-start";
import { composeIsland } from "@lab/bridge-ssr/composition";
import { start18Assets } from "./start18-assets";

export const getStart18Head = createServerFn({ method: "GET" }).handler(
  async () => {
    try {
      const { releaseId } = await import("start18/ssr");
      return await start18Assets(releaseId);
    } catch {
      return [];
    }
  },
);

export const getStart18Example = createServerFn({ method: "GET" })
  .validator((input: { value: string; clientOnly?: boolean }) => {
    if (typeof input.value !== "string" || input.value.length > 100)
      throw new Error("Expected a value of at most 100 characters");
    return { value: input.value, clientOnly: input.clientOnly === true };
  })
  .handler(async ({ data }) => {
    const identifierPrefix = `start18-${crypto.randomUUID()}-`;
    return composeIsland<import("start18/export-app").AppProps>({
      render: async () => {
        if (data.clientOnly) throw new Error("Client-only demonstration");
        return (await import("start18/ssr")).render(
          data.value,
          identifierPrefix,
        );
      },
      props: { value: data.value },
      moduleName: "start18/export-app",
      identifierPrefix,
    });
  });
