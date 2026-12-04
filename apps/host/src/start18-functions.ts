import { createServerFn } from "@tanstack/react-start";

export const getStart18Example = createServerFn({ method: "GET" })
  .validator((input: { value: string }) => {
    if (typeof input.value !== "string" || input.value.length > 100)
      throw new Error("Expected a value of at most 100 characters");
    return input;
  })
  .handler(async ({ data }) => {
    const { render } = await import("start18/ssr");
    try {
      return await render(data.value);
    } catch (error) {
      console.error("Start 18 SSR composition failed", error);
      throw error;
    }
  });
