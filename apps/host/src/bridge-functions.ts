import { createServerFn } from "@tanstack/react-start";

export const getBridgeExamples = createServerFn({ method: "GET" }).handler(
  async () => {
    const { render } = await import("legacy/ssr");
    return Promise.all([
      render(
        { label: "Inventory team · React 18", initialCount: 0 },
        "legacy-inventory-",
      ),
      render(
        { label: "Pricing team · React 18", initialCount: 10 },
        "legacy-pricing-",
      ),
    ]);
  },
);
