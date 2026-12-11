import { afterAll, beforeAll, expect, test } from "@rstest/playwright";
import { createTestLab } from "./test-lab.mjs";
const host = "http://127.0.0.1:3005";
const remote = "http://127.0.0.1:3009";
let lab: Awaited<ReturnType<typeof createTestLab>>;
beforeAll(async () => {
  lab = await createTestLab();
});
afterAll(async () => {
  await lab?.cleanup();
});

test("native Start 18 and composed Start 19 return isolated SSR data without JavaScript", async ({
  browser,
}) => {
  const values = ["team-alpha", "team-beta", "team-gamma"];
  const html = await Promise.all(
    values.map(async (value) => {
      const response = await fetch(
        `${host}/start-react-versions?value=${value}`,
      );
      expect(response.status).toBe(200);
      return response.text();
    }),
  );
  for (const [i, body] of html.entries()) {
    expect(body).toContain('data-react-version="18.3.1"');
    expect(body).toContain(values[i]!);
    for (const other of values.filter((value) => value !== values[i]))
      expect(body).not.toContain(other);
  }
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${remote}/`);
    await expect(page.getByTestId("start18-panel")).toHaveAttribute(
      "data-react-version",
      "18.3.1",
    );
    await expect(page.getByTestId("start18-value")).toHaveText(
      "Standalone Start 18 SSR",
    );
    await page.goto(`${remote}/details`);
    await expect(
      page.getByText("Standalone details rendered with React 18.3.1"),
    ).toBeVisible();
    await page.goto(`${host}/start-react-versions?value=no-js-composition`);
    await expect(page.getByTestId("start18-value")).toHaveText(
      "no-js-composition",
    );
    await expect(page.getByTestId("start18-backend")).toContainText("start18");
  } finally {
    await context.close();
  }
});

test("React 18 hydrates existing island DOM and preserves its state across React 19 renders", async ({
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
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${remote}/**`, async (route) => {
      // Head CSS is allowed through; only delay the remote renderer scripts.
      if (route.request().resourceType() === "script") await gate;
      await route.continue();
    });
    await page.goto(`${host}/start-react-versions`, {
      waitUntil: "domcontentloaded",
    });
    const input = page.getByLabel("Start 18 input", { exact: true });
    const id = await input.getAttribute("id");
    await input.evaluate((element) =>
      Object.defineProperty(element, "ssrRetained", { value: true }),
    );
    release();
    await expect(page.getByTestId("bridge-status")).toContainText("Hydrated");
    expect(
      await input.evaluate((element) => Object.hasOwn(element, "ssrRetained")),
    ).toBe(true);
    await page
      .getByRole("button", { name: "Start 18 count: 0", exact: true })
      .click();
    await input.fill("state survives host render");
    await page
      .getByRole("button", { name: "Host React 19 count: 0", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Host React 19 count: 1", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start 18 count: 1", exact: true }),
    ).toBeVisible();
    await expect(input).toHaveValue("state survives host render");
    expect(await input.getAttribute("id")).toBe(id);
    const originalUrl = page.url();
    const nav = page.getByRole("navigation", {
      name: "Start 18 island",
      exact: true,
    });
    await nav.getByRole("link", { name: "Details route", exact: true }).click();
    await expect(page.getByTestId("start18-details")).toBeVisible();
    expect(page.url()).toBe(originalUrl);
    await nav.getByRole("link", { name: "Counter route", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Start 18 count: 0", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Handbook topics" })
      .getByRole("link", { name: /Overview/ })
      .click();
    await expect(page.getByTestId("start18-panel")).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "Handbook topics" })
      .getByRole("link", { name: /Start & React versions/ })
      .click();
    await expect(page.getByTestId("bridge-status")).toContainText("Hydrated");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("client-only island recovery keeps the host interactive and remote assets are announced in head", async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(
      `${host}/start-react-versions?clientOnly=true&value=client-recovery`,
    );
    await expect(page.getByTestId("start18-value")).toHaveText(
      "client-recovery",
    );
    await expect(page.getByTestId("bridge-status")).toContainText("Hydrated");
    await page
      .getByRole("button", { name: "Host React 19 count: 0", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Host React 19 count: 1", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('head link[rel="stylesheet"][href*="3009/"]'),
    ).not.toHaveCount(0);
    await expect(
      page.locator('head link[rel="preload"][as="script"][href*="3009/"]'),
    ).not.toHaveCount(0);
    await expect(page.getByTestId("bridge-payload")).toContainText(
      "HTML: 0 bytes",
    );
  } finally {
    await context.close();
  }
});

test("embedded Start server functions use the remote backend, recover from failure and avoid hydration RPCs", async ({
  browser,
}) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/_federation/start18/_serverFn/"))
        requests.push(request.url());
    });
    await page.goto(`${host}/start-react-versions?value=backend-owned`);
    await expect(page.getByTestId("bridge-status")).toContainText("Hydrated");
    expect(requests).toEqual([]);
    const initialRequest = await page
      .getByTestId("start18-request")
      .textContent();
    const backend = await page.getByTestId("start18-backend").textContent();
    const hostMetrics = await (await fetch(`${host}/_lab/metrics`)).json();
    expect(Number(backend?.match(/PID (\d+)/)?.[1])).toBeGreaterThan(0);
    expect(Number(backend?.match(/PID (\d+)/)?.[1])).not.toBe(hostMetrics.pid);
    await page
      .getByRole("button", { name: "Refresh Start 18 backend", exact: true })
      .click();
    await expect(page.getByTestId("start18-request")).not.toHaveText(
      initialRequest!,
    );
    await expect(page.getByTestId("start18-backend")).toHaveText(backend!);
    expect(requests).toHaveLength(1);
    expect(new URL(requests[0]!).origin).toBe(host);
    await page
      .getByRole("button", { name: "Fail Start 18 backend", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Intentional Start 18 server-function failure",
    );
    await page
      .getByRole("button", { name: "Refresh Start 18 backend", exact: true })
      .click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("start18-value")).toHaveText("backend-owned");
  } finally {
    await context.close();
  }
});

test("standalone React 18 Start hydrates, navigates file routes and calls its server function", async ({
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
    await page.goto(remote);
    await page
      .getByRole("button", { name: "Start 18 count: 0", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Start 18 count: 1", exact: true }),
    ).toBeVisible();
    const initial = await page.getByTestId("start18-request").textContent();
    await page
      .getByRole("button", { name: "Refresh Start 18 backend", exact: true })
      .click();
    await expect(page.getByTestId("start18-request")).not.toHaveText(initial!);
    await page
      .getByRole("link", { name: "Standalone details", exact: true })
      .click();
    await expect(page).toHaveURL(`${remote}/details`);
    await expect(
      page.getByText("Standalone details rendered with React 18.3.1"),
    ).toBeVisible();
    // Router emits React 19's fetchPriority spelling on React 18 link tags.
    // Keep this known dev warning visible; reject every other console/runtime error.
    const knownWarnings = errors.filter(
      (message) =>
        message.includes("does not recognize") &&
        message.includes("fetchPriority"),
    );
    expect(
      errors.filter((message) => !knownWarnings.includes(message)),
    ).toEqual([]);
    expect(knownWarnings).toHaveLength(
      process.env.LAB_RUNTIME === "dev" ? 1 : 0,
    );
  } finally {
    await context.close();
  }
});
