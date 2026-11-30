// The Viewer's state machine panel in a real browser, against the stride
// example's run screen. Skipped when Playwright's Chromium is not installed
// (`npx playwright install chromium`); CI installs it. PLANCHEST_BROWSER
// picks another Chromium, as it does for `planchest shots`.

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser } from "../src/browser.ts";
import type { Browser, Frame, Page } from "playwright";
import { serve } from "../src/diff/serve.ts";
import { publishViewer } from "../src/viewer/index.ts";

const example = new URL("../examples/stride/b/", import.meta.url).pathname;

const frameText = (frame: Frame, bind: string) =>
  frame.locator(`[data-bind="${bind}"]`).innerText();
const hash = (page: Page) =>
  page.evaluate(() => Object.fromEntries(new URLSearchParams(location.hash.slice(1))));

test("the Viewer drives a page's state machine and keeps the snapshot in its hash", async (t) => {
  let browser: Browser;
  try {
    browser = await launchBrowser(process.cwd());
  } catch {
    t.skip("Chromium is not installed");
    return;
  }
  const out = mkdtempSync(join(tmpdir(), "planchest-viewer-"));
  publishViewer(example, out);
  const { server, url } = await serve(out, 0);
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url + "#file=prototypes/run/active.html&viewport=Mobile");
    const panel = page.locator("section.machine");
    await panel.waitFor();
    const frame = () => page.frames().find((f) => f.url().endsWith("/run/active.html"))!;
    const pressed = (group: string) =>
      panel.locator(`.${group} button[aria-pressed="true"]`).innerText();

    // The page's report fills the panel; the default is not in the hash.
    assert.equal(await pressed("states"), "Running");
    assert.match(await pressed("presets"), /Default/);
    assert.deepEqual(Object.keys(await hash(page)).sort(), ["file", "viewport"]);

    // Only events that leave the current state are offered.
    assert.deepEqual(await panel.locator(".events button span").allInnerTexts(), ["Pause"]);
    await panel.locator(".events button", { hasText: "Pause" }).click();
    assert.equal(await pressed("states"), "Paused");
    await frame().locator('[data-bind="toggle"]', { hasText: "Resume" }).waitFor();
    assert.equal((await hash(page)).state, "paused");

    // A preset sets the state and the context; the toolbar select follows.
    await panel.locator(".presets button", { hasText: "Almost there" }).click();
    await frame().locator('[data-bind="distance"]', { hasText: "4.86" }).waitFor();
    assert.equal(await pressed("states"), "Running");
    assert.equal(await page.locator(".toolbar select").inputValue(), "p:almost-there");

    // Editing a field is a custom snapshot, kept as a diff from the defaults.
    const distance = panel.locator(".field", { hasText: "Distance" }).locator("input");
    await distance.fill("4.99");
    await frame().locator('[data-bind="distance"]', { hasText: "4.99" }).waitFor();
    assert.equal(await page.locator(".toolbar select").inputValue(), "custom");
    assert.equal(JSON.parse((await hash(page)).ctx).distanceKm, 4.99);
    await panel.locator(".field", { hasText: "GPS" }).locator("select").selectOption("lost");
    assert.match(await frameText(frame(), "gps"), /lost/);

    // A tap inside the page is reported back as a step.
    await frame().locator('[data-bind="toggle"]').click();
    await panel.locator('.states button[aria-pressed="true"]', { hasText: "Paused" }).waitFor();
    assert.match(await panel.locator(".history li").first().innerText(), /In the page/);

    // Back undoes it; a reload restores the snapshot from the hash.
    await panel.getByRole("button", { name: "Back" }).click();
    assert.equal(await pressed("states"), "Running");
    await page.reload();
    await panel.waitFor();
    await frame().locator('[data-bind="distance"]', { hasText: "4.99" }).waitFor();
    assert.match(await frameText(frame(), "gps"), /lost/);

    // A reload inside the frame starts the page from its defaults; the Viewer
    // hands it the hash's snapshot again instead of taking that as a step.
    const before = await hash(page);
    await frame().evaluate(() => ((window as any).__old = true));
    await frame().evaluate(() => location.reload()).catch(() => {});
    await frame().waitForFunction(() => !(window as any).__old && document.readyState === "complete");
    await frame().locator('[data-bind="distance"]', { hasText: "4.99" }).waitFor();
    assert.match(await frameText(frame(), "gps"), /lost/);
    assert.deepEqual(await hash(page), before);
    assert.equal(await panel.locator(".history li").count(), 0);

    // A page that reports back a little more than it was sent (here, a key it
    // works out) is still echoing the Viewer, not taking a step of its own.
    await frame().evaluate(() => {
      const viewer = parent;
      (window as any).parent = {
        postMessage: (data: any, origin: string) =>
          viewer.postMessage({ ...data, context: { ...data.context, derived: true } }, origin),
      };
    });
    await panel.locator(".presets button", { hasText: "Just started" }).click();
    await frame().locator('[data-bind="distance"]', { hasText: "0.18" }).waitFor();
    await page.waitForTimeout(100);
    assert.equal(await panel.locator(".history li").count(), 1);
    assert.match(await panel.locator(".history li").first().innerText(), /Just started/);

    // Compare: every frame shows the same snapshot.
    await page.getByRole("button", { name: "Compare" }).click();
    await page.waitForFunction(() => document.querySelectorAll("iframe").length > 1);
    await panel.locator(".events button", { hasText: "Pause" }).click();
    const count = await page.locator("iframe").count();
    for (let i = 0; i < count; i++)
      await page
        .frameLocator(`iframe >> nth=${i}`)
        .locator('[data-bind="toggle"]', { hasText: "Resume" })
        .waitFor();

    // The JSON editor applies a whole context.
    await panel.getByRole("button", { name: "Edit as JSON" }).click();
    const json = panel.locator('textarea[aria-label="Context JSON"]');
    const context = JSON.parse(await json.inputValue());
    await json.fill(JSON.stringify({ ...context, kcal: 999 }));
    await panel.getByRole("button", { name: "Apply" }).click();
    await frame().locator('[data-bind="kcal"]', { hasText: "999" }).waitFor();
    await json.fill("{");
    await panel.getByRole("button", { name: "Apply" }).click();
    await panel.locator(".error").waitFor();

    assert.deepEqual(errors, []);
  } finally {
    server.close();
    await browser.close();
    rmSync(out, { recursive: true, force: true });
  }
});

test("the Viewer filters documents and assets and renders SVG and plain text", async (t) => {
  let browser: Browser;
  try {
    browser = await launchBrowser(process.cwd());
  } catch {
    t.skip("Chromium is not installed");
    return;
  }
  const root = mkdtempSync(join(tmpdir(), "planchest-viewer-assets-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.after(() => browser.close());
  const source = join(root, "source");
  mkdirSync(join(source, "assets"), { recursive: true });
  writeFileSync(join(source, "assets", "logo.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"><rect width="24" height="16"/></svg>');
  const notes = "# Plain text\n  literal **text**";
  writeFileSync(join(source, "notes.txt"), notes);
  writeFileSync(join(source, "README.md"), "# Design notes");
  const out = join(root, "viewer");
  publishViewer(source, out);
  const { server, url } = await serve(out, 0);
  t.after(() => server.close());

  const page = await browser.newPage();
  await page.goto(url);
  const library = page.getByRole("navigation", { name: "Design library" });
  const collection = library.getByRole("combobox", { name: "Filter collection" });
  const logo = library.getByRole("button", { name: /logo\.svg/ });
  await collection.selectOption("assets");
  await logo.click();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>("main img")?.naturalWidth === 24);
  assert.equal(await library.getByRole("button", { name: /notes\.txt/ }).count(), 0);

  await collection.selectOption("documents");
  await library.getByRole("button", { name: /notes\.txt/ }).click();
  await page.waitForFunction((text) => document.querySelector("main pre")?.textContent === text, notes);
  assert.equal(await logo.count(), 0);
  await library.getByRole("button", { name: /Design notes/ }).click();
  await page.getByRole("main").getByRole("heading", { name: "Design notes" }).waitFor();
});

test("the Viewer's overview counts and opens collections in the chosen scope", async (t) => {
  let browser: Browser;
  try {
    browser = await launchBrowser(process.cwd());
  } catch {
    t.skip("Chromium is not installed");
    return;
  }
  const root = mkdtempSync(join(tmpdir(), "planchest-viewer-scope-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.after(() => browser.close());
  const source = join(root, "source");
  const write = (file: string, text: string) => {
    mkdirSync(join(source, file, ".."), { recursive: true });
    writeFileSync(join(source, file), text);
  };
  write("DESIGN.md", "# Root design");
  write("design-system.html", "<title>System overview</title><section id=typography>Typography</section>");
  write("system/components/card/examples.html", "<title>Card</title>");
  write("concepts/root/index.html", "<title>Root concept</title>");
  write("concepts/root/SPEC.md", "# Root concept specification");
  write("web/DESIGN.md", "# Web design");
  write("web/concepts/home/index.html", "<title>Web concept</title>");
  write("web/design-system.html", "<title>Web overview</title><section id=typography>Web typography</section>");
  write("web/system/components/button/examples.html", "<title>Button</title>");
  const out = join(root, "viewer");
  publishViewer(source, out);
  const { server, url } = await serve(out, 0);
  t.after(() => server.close());

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(url);
  const cards = page.locator(".overview .cards button");
  await cards.first().waitFor();
  assert.deepEqual(await cards.allInnerTexts(), ["Concepts\n2", "Design System\n4", "Documents\n2"]);
  await cards.filter({ hasText: "Design System" }).click();
  await page.frameLocator("main iframe").getByText("Typography").waitFor();
  assert.equal((await hash(page)).file, "design-system.html");
  // Each scope's overview leads its own system pages; scopes stay together.
  const system = page.locator("nav section", { has: page.getByRole("heading", { name: /^Design System/ }) });
  assert.deepEqual(await system.locator("button.item").evaluateAll((items) => items.map((i) => i.getAttribute("title"))), [
    "design-system.html",
    "system/components/card/examples.html",
    "web/design-system.html",
    "web/system/components/button/examples.html",
  ]);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await cards.first().waitFor();

  await page.getByRole("combobox", { name: "Filter scope" }).selectOption("web");
  assert.deepEqual(await cards.allInnerTexts(), ["Concepts\n1", "Design System\n2", "Documents\n1"]);
  assert.match(await page.locator(".overview p").first().innerText(), /^4 files\./);
  await cards.filter({ hasText: "Design System" }).click();
  await page.frameLocator("main iframe").getByText("Web typography").waitFor();
  assert.equal((await hash(page)).file, "web/design-system.html");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await cards.first().waitFor();
  await cards.filter({ hasText: "Concepts" }).click();
  await page.waitForFunction(() => location.hash.includes("file="));
  assert.equal((await hash(page)).file, "web/concepts/home/index.html");
});

test("the Viewer opens individual flows and renders styled UTF-8 fragments on static hosting", async (t) => {
  let browser: Browser;
  try {
    browser = await launchBrowser(process.cwd());
  } catch {
    t.skip("Chromium is not installed");
    return;
  }
  const root = mkdtempSync(join(tmpdir(), "planchest-viewer-library-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.after(() => browser.close());
  const source = join(root, "source");
  const write = (file: string, text: string) => {
    mkdirSync(join(source, file, ".."), { recursive: true });
    writeFileSync(join(source, file), text);
  };
  write("flows/sitemap.html", '<title>Sitemap</title><section class="area" id="leave"><h2>請假流程</h2><img src="shots/leave.svg"></section>');
  write("flows/leave/FLOW.md", "# 請假流程\n\n## 送出申請");
  write("flows/shots/leave.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"/>');
  write("system/components/modal/modal.html", '<div role="dialog">新增請假</div>');
  write("system/components/modal/examples.html", '<title>Modal example</title><link rel="stylesheet" href="modal.css">');
  write("system/components/modal/modal.css", '[role="dialog"] { color: rgb(10, 20, 30); }');
  write("system/components/modal/SPEC.md", "# Modal specification");
  const host = join(root, "host");
  publishViewer(source, join(host, "preview"));
  const { server, url } = await serve(host, 0);
  t.after(() => server.close());

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(url + "preview/");
  const library = page.getByRole("navigation", { name: "Design library" });
  await library.getByRole("button", { name: /請假流程/ }).click();
  await page.getByRole("main").getByRole("heading", { name: "送出申請" }).waitFor();
  assert.equal(await library.getByText(/FLOW\.md|SPEC\.md|leave\.svg|modal\.css/).count(), 0);
  await page.getByRole("button", { name: "View in sitemap" }).click();
  assert.equal((await hash(page)).anchor, "leave");
  await page.locator('main iframe[src$="sitemap.html#leave"]').waitFor();
  assert.equal(await page.frameLocator("main iframe").locator("img").evaluate(
    async (img: HTMLImageElement) => {
      await img.decode();
      return img.naturalWidth;
    },
  ), 24);

  await library.getByRole("button", { name: /modal\.html/ }).click();
  assert.equal((await hash(page)).anchor, undefined);
  const modal = page.frameLocator("main iframe").getByRole("dialog");
  assert.equal(await modal.innerText(), "新增請假");
  assert.equal(await modal.evaluate((node) => getComputedStyle(node).color), "rgb(10, 20, 30)");
  await page.getByRole("complementary", { name: "Details" })
    .getByRole("heading", { name: "Modal specification" }).waitFor();
});
