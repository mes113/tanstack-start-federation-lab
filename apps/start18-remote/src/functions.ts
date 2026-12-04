import { createServerFn } from "@tanstack/react-start";
import { version } from "react";
export const getStart18Data = createServerFn({ method: "POST" })
  .validator((input: { value: string; fail?: boolean }) => {
    if (typeof input.value !== "string" || input.value.length > 100)
      throw new Error("Invalid probe value");
    return input;
  })
  .handler(async ({ data }) => {
    if (data.fail)
      throw new Error("Intentional Start 18 server-function failure");
    return {
      value: data.value,
      reactVersion: version,
      app: "start18" as const,
      pid: process.pid,
      requestId: crypto.randomUUID(),
    };
  });
export type Start18Data = Awaited<ReturnType<typeof getStart18Data>>;
