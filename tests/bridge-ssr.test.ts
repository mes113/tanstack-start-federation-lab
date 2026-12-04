import { afterAll, beforeAll, expect, test } from "@rstest/playwright";
import { createTestLab } from "./test-lab.mjs";
const base = "http://127.0.0.1:3005";
let lab: Awaited<ReturnType<typeof createTestLab>>;
beforeAll(async () => {
  lab = await createTestLab();
});
afterAll(async () => {
  await lab?.cleanup();
});

test("React 18 remote HTML is present in concurrent TanStack SSR responses without JavaScript", async ({
  browser,
}) => {
  const responses = await Promise.all(
    Array.from({ length: 4 }, () => fetch(`${base}/react-versions`)),
  );
  for (const response of responses) {
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('data-react-version="18.3.1"');
    expect(html).toContain("legacy-inventory-");
    expect(html).toContain("legacy-pricing-");
    expect(html).not.toContain('data-react-version="19.3.1"');
  }
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${base}/react-versions`);
    await expect(page.getByTestId("legacy-counter")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Remote count: 10", exact: true }),
    ).toBeVisible();
    const inputs = page.getByLabel("Remote-owned input", { exact: true });
    expect(await inputs.nth(0).getAttribute("id")).not.toBe(
      await inputs.nth(1).getAttribute("id"),
    );
  } finally {
    await context.close();
  }
});

test("Bridge hydrates existing DOM, retains remote state across host updates and cleans up on navigation", async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    // Hold remote browser assets so we can mark the original server-rendered DOM.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("http://127.0.0.1:3008/**", async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto(`${base}/react-versions`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .locator("[data-bridge-island] input")
      .first()
      .evaluate((element) => {
        Object.defineProperty(element, "ssrRetained", { value: true });
      });
    const initialId = await page
      .getByLabel("Remote-owned input", { exact: true })
      .first()
      .getAttribute("id");
    // Apply newer host props while remote assets are still downloading.
    await page
      .getByRole("button", { name: "Change host props", exact: true })
      .click();
    release();
    await expect(page.getByTestId("bridge-status").first()).toContainText(
      "Hydrated",
    );
    await expect(page.getByTestId("bridge-status").nth(1)).toContainText(
      "Hydrated",
    );
    await expect(
      page.getByRole("heading", {
        name: "Updated by React 19 host",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page
        .getByLabel("Remote-owned input", { exact: true })
        .first()
        .evaluate((element) => Object.hasOwn(element, "ssrRetained")),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Remote count: 0", exact: true })
      .click();
    await expect(page.getByTestId("bridge-callback")).toHaveText(
      "Host received: 1",
    );
    await page
      .getByLabel("Remote-owned input", { exact: true })
      .first()
      .fill("user input survives");
    await page
      .getByRole("button", { name: "Change host props", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Inventory team · React 18",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remote count: 1", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Remote-owned input", { exact: true }).first(),
    ).toHaveValue("user input survives");
    expect(
      await page
        .getByLabel("Remote-owned input", { exact: true })
        .first()
        .getAttribute("id"),
    ).toBe(initialId);
    await page
      .getByRole("button", { name: "Unmount first remote", exact: true })
      .click();
    await expect(page.getByTestId("legacy-counter")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Remount first remote", exact: true })
      .click();
    await expect(page.getByTestId("bridge-status").first()).toContainText(
      "Hydrated",
    );
    await expect(
      page.getByRole("button", { name: "Remote count: 0", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Handbook topics" })
      .getByRole("link", { name: /Overview/ })
      .click();
    await expect(page.getByTestId("legacy-counter")).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "Handbook topics" })
      .locator('a[href="/react-versions"]')
      .click();
    await expect(page.getByTestId("bridge-status").first()).toContainText(
      "Hydrated",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("a failed browser download leaves server HTML readable and reports recovery", async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route("http://127.0.0.1:3008/**", (route) => route.abort());
    await page.goto(`${base}/react-versions`);
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByTestId("legacy-counter")).toHaveCount(2);
    await expect(
      page.getByRole("link", { name: "Reload example", exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByTestId("bridge-status").first()).not.toContainText(
      "Hydrated",
    );
  } finally {
    await context.close();
  }
});

test("a deployment mismatch refuses hydration while preserving readable SSR output", async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const originalHtml = await (await fetch(`${base}/react-versions`)).text();
    const buildId = originalHtml.match(/buildId:"([a-f0-9]{16})"/)?.[1];
    expect(buildId).toBeTruthy();
    let replacements = 0;
    await page.route("http://127.0.0.1:3008/**", async (route) => {
      if (!new URL(route.request().url()).pathname.endsWith(".js"))
        return route.continue();
      const response = await route.fetch();
      const body = await response.text();
      const changed = body.replaceAll(buildId!, "outdated-build");
      if (changed !== body) replacements++;
      await route.fulfill({ response, body: changed });
    });
    await page.goto(`${base}/react-versions`);
    await expect(page.getByRole("alert").first()).toContainText(
      "Remote deployment changed",
    );
    expect(replacements).toBeGreaterThan(0);
    await expect(page.getByTestId("legacy-counter")).toHaveCount(2);
    await expect(page.getByTestId("bridge-status").first()).not.toContainText(
      "Hydrated",
    );
  } finally {
    await context.close();
  }
});
