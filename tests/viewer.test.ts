import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildCatalog, publishViewer } from "../src/viewer/index.ts";
test("catalog discovers real design content and parsed sections without exposing unrelated files", () => {
  const root = mkdtempSync(join(tmpdir(), "viewer-"));
  try {
    mkdirSync(join(root, "concepts/demo"), { recursive: true });
    writeFileSync(
      join(root, "concepts/demo/index.html"),
      '<title>\n  A &amp; B\n</title><svg><title>Icon</title></svg><section data-page="one"></section>',
    );
    writeFileSync(
      join(root, "concepts/demo/SPEC.md"),
      "status: review\n# Demo",
    );
    writeFileSync(join(root, ".env"), "SECRET");
    symlinkSync("/etc", join(root, "system"));
    const catalog = buildCatalog(root);
    const page = catalog.entries.find((e) => e.format === "html")!;
    assert.equal(page.title, "A & B");
    assert.equal(page.status, "review");
    assert.deepEqual(page.sections, ["one"]);
    assert.equal(page.spec, "concepts/demo/SPEC.md");
    assert.equal(catalog.entries.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("prototypes have no catalog status, including legacy specs and platform paths", () => {
  const root = mkdtempSync(join(tmpdir(), "viewer-prototype-"));
  try {
    const files: string[] = [];
    for (const [dir, spec] of [
      ["prototypes/legacy", "status: draft\n# Legacy"],
      ["prototypes/current", "# Current"],
      ["web/prototypes/demo", "status: review\n# Web"],
      ["products/app/mobile/prototypes/demo", "status: approved\n# Mobile"],
    ]) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, "index.html"), "<title>Prototype</title>");
      writeFileSync(join(root, dir, "SPEC.md"), spec);
      files.push(`${dir}/index.html`, `${dir}/SPEC.md`);
    }
    // Pass the file list explicitly to exercise metadata for nested platform paths.
    const entries = buildCatalog(root, files).entries;
    assert.ok(entries.length > 0);
    for (const entry of entries) {
      assert.equal(entry.status, undefined, entry.file);
    }
    assert.ok(entries.some((e) => e.file === "prototypes/current/index.html"));
    assert.ok(entries.some((e) => e.file === "web/prototypes/demo/index.html"));
    assert.ok(entries.some((e) => e.file === "products/app/mobile/prototypes/demo/index.html"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("publication preserves assets, protects input and refuses unrelated output", () => {
  const root = mkdtempSync(join(tmpdir(), "viewer-publish-"));
  const source = resolve("examples/stride/a");
  try {
    const out = join(root, "export");
    publishViewer(source, out);
    assert.ok(existsSync(join(out, "repo/prototypes/run/start.html")));
    assert.equal(
      readFileSync(join(out, "repo/prototypes/run/start.html"), "utf8"),
      readFileSync(join(source, "prototypes/run/start.html"), "utf8"),
    );
    assert.ok(existsSync(join(out, "assets")));
    publishViewer(source, out);
    assert.ok(publishViewer(source, join(root, "deep/nested/out")).entries.length);
    assert.throws(() => publishViewer(source, source), /output/);
    assert.throws(() => publishViewer(source, join(source, "prototypes/out")), /output/);
    const unrelated = join(root, "unrelated");
    mkdirSync(unrelated);
    writeFileSync(join(unrelated, "keep"), "keep");
    assert.throws(() => publishViewer(source, unrelated), /unrelated/);
    assert.equal(readFileSync(join(unrelated, "keep"), "utf8"), "keep");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("viewer settings come from planchest.json and are validated", () => {
  const root = mkdtempSync(join(tmpdir(), "viewer-config-"));
  try {
    mkdirSync(join(root, "prototypes/a"), { recursive: true });
    writeFileSync(join(root, "prototypes/a/index.html"), "<title>A</title>");
    assert.equal(buildCatalog(root).viewer, undefined);
    writeFileSync(
      join(root, "planchest.json"),
      JSON.stringify({
        viewer: {
          viewports: [
            { id: "320", label: "Smallest", width: 320, height: 568 },
            { id: "390", width: 390, height: 844 },
          ],
          default: "390",
          compare: ["320", "390"],
        },
      }),
    );
    const viewer = buildCatalog(root).viewer!;
    assert.equal(viewer.default, "390");
    assert.deepEqual(viewer.compare, ["320", "390"]);
    assert.equal(viewer.viewports![1].label, "390 × 844");
    for (const bad of [
      { viewports: [] },
      { viewports: [{ id: "fill", width: 1, height: 1 }] },
      { viewports: [{ id: "a", width: 0, height: 1 }] },
      { viewports: [{ id: "a", width: 1, height: 1 }], default: "b" },
      { viewports: [{ id: "a", width: 1, height: 1 }], compare: ["a"] },
    ]) {
      writeFileSync(join(root, "planchest.json"), JSON.stringify({ viewer: bad }));
      assert.throws(() => buildCatalog(root), /planchest\.json viewer/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("served previews may fetch design files from an opaque origin only", async () => {
  const { serve } = await import("../src/diff/serve.ts");
  const root = mkdtempSync(join(tmpdir(), "viewer-serve-"));
  mkdirSync(join(root, "repo"), { recursive: true });
  writeFileSync(join(root, "repo/strings.json"), "{}");
  writeFileSync(join(root, "index.html"), "<title>Viewer</title>");
  const { server, url } = await serve(root, 0);
  try {
    const repo = await fetch(url + "repo/strings.json");
    assert.equal(repo.headers.get("access-control-allow-origin"), "null");
    const shell = await fetch(url + "index.html");
    assert.equal(shell.headers.get("access-control-allow-origin"), null);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test("catalog discovers product and platform scopes of a product line", () => {
  const root = mkdtempSync(join(tmpdir(), "viewer-line-"));
  try {
    const write = (file: string, text = "# Doc") => {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    write("DESIGN.md");
    write("system/components/card/examples.html", "<title>Card</title>");
    write("products/crm/DESIGN.md");
    write("products/crm/CONTEXT.md");
    write("CONTRIBUTING.md");
    write("products/crm/notes.txt", "Plain text");
    write("products/crm/web/assets/type.woff2", "font");
    write("products/crm/web/assets/logo.SVG", "<svg/>");
    write("products/crm/web/assets/theme.css", "body {}");
    write("products/crm/web/assets/tokens.json", "{}");
    write("products/crm/web/assets/demo.js", "");
    write("products/crm/scratch/page.html", "<title>Not a scope</title>");
    write("products/crm/flows/sitemap.html", '<title>Sitemap</title><section class="panel area" id="auth"></section>');
    write("products/crm/flows/shots/a.png", "png");
    write("products/crm/flows/README.md");
    write("products/crm/flows/auth/FLOW.md", "status: draft\n\n# Sign in");
    write("products/crm/flows/profile/FLOW.md", "# Profile");
    write("decisions/0001-no-modals.md", "# 0001. No modals\n\nstatus: accepted");
    write("sources/brand-guide.md");
    write("sources/screen.png", "png");
    write("system/components/card/SPEC.md", "status: approved\n# Card");
    write("system/components/card/card.css", "status: draft\n.card {}");
    write("products/crm/system/patterns/shell/shell.html", "<header>導覽</header>");
    write("products/crm/system/patterns/shell/examples.html", '<!doctype html><link rel="stylesheet" href="shell.css">');
    write("products/crm/system/patterns/shell/shell.css", "header {}");
    write("products/crm/web/DESIGN.md");
    write("products/crm/web/prototypes/login/index.html", "<title>Login</title>");
    write("web/DESIGN.md");
    write("web/concepts/home/index.html", "<title>Home</title>");
    write("misc/DESIGN.md");
    write("misc/page.html", "<title>Platform without collections</title>");
    // Not platforms: the name must be exactly DESIGN.md, in a real file.
    write("lower/design.md");
    write("lower/prototypes/x/index.html", "<title>Lowercase</title>");
    write("linked/prototypes/x/index.html", "<title>Linked</title>");
    symlinkSync(join(root, "DESIGN.md"), join(root, "linked/DESIGN.md"));
    // A scope root contributes documents only, not loose images or media.
    write("root.png", "png");
    write("products/crm/demo.mp4", "mp4");
    // Each scope root's design-system.html is its overview; other loose pages are not listed.
    write("design-system.html", "<title>Overview</title>");
    write("products/crm/design-system.html", "<title>CRM overview</title>");
    write("products/crm/web/design-system.html", "<title>CRM web overview</title>");
    write("index.html", "<title>Entry</title>");
    write("products/crm/index.html", "<title>CRM entry</title>");
    write("products/crm/web/hero.svg", "<svg/>");
    const out = join(root, ".planchest/viewer");
    const byFile = new Map(publishViewer(root, out).entries.map((e) => [e.file, e]));
    const scoped = (file: string) => {
      const e = byFile.get(file);
      assert.ok(e, `${file} is listed`);
      return [e.scope, e.kind];
    };
    assert.deepEqual(scoped("DESIGN.md"), ["", "documents"]);
    assert.deepEqual(scoped("system/components/card/examples.html"), ["", "system"]);
    assert.deepEqual(scoped("products/crm/DESIGN.md"), ["products/crm", "documents"]);
    assert.deepEqual(scoped("products/crm/CONTEXT.md"), ["products/crm", "documents"]);
    assert.deepEqual(scoped("products/crm/flows/sitemap.html"), ["products/crm", "flows"]);
    assert.deepEqual(scoped("CONTRIBUTING.md"), ["", "documents"]);
    assert.deepEqual(scoped("products/crm/notes.txt"), ["products/crm", "documents"]);
    assert.equal(byFile.get("products/crm/notes.txt")?.format, "text");
    assert.deepEqual(scoped("products/crm/flows/auth/FLOW.md"), ["products/crm", "flows"]);
    const flow = byFile.get("products/crm/flows/auth/FLOW.md");
    assert.deepEqual([flow?.format, flow?.title, flow?.status, flow?.sitemap], [
      "flow", "Sign in", "draft", { file: "products/crm/flows/sitemap.html", anchor: "auth" },
    ]);
    assert.equal(byFile.get("products/crm/flows/profile/FLOW.md")?.sitemap, undefined);
    assert.deepEqual(scoped("decisions/0001-no-modals.md"), ["", "decisions"]);
    assert.deepEqual(scoped("sources/screen.png"), ["", "assets"]);
    assert.equal(byFile.get("system/components/card/examples.html")?.status, "approved");
    assert.equal(byFile.get("system/components/card/examples.html")?.spec, "system/components/card/SPEC.md");
    for (const file of ["type.woff2", "logo.SVG"]) {
      assert.deepEqual(scoped(`products/crm/web/assets/${file}`), ["products/crm/web", "assets"]);
    }
    assert.equal(byFile.get("products/crm/web/assets/type.woff2")?.format, "asset");
    assert.equal(byFile.get("products/crm/web/assets/logo.SVG")?.format, "image");
    assert.deepEqual(scoped("products/crm/system/patterns/shell/shell.html"), ["products/crm", "system"]);
    assert.deepEqual(byFile.get("products/crm/system/patterns/shell/shell.html")?.fragmentStyles, ["shell.css"]);
    assert.equal(byFile.get("products/crm/system/patterns/shell/examples.html")?.fragmentStyles, undefined);
    assert.deepEqual(scoped("products/crm/web/DESIGN.md"), ["products/crm/web", "documents"]);
    assert.deepEqual(scoped("products/crm/web/prototypes/login/index.html"), ["products/crm/web", "prototypes"]);
    assert.deepEqual(scoped("web/concepts/home/index.html"), ["web", "concepts"]);
    assert.deepEqual(scoped("misc/DESIGN.md"), ["misc", "documents"]);
    assert.deepEqual(scoped("design-system.html"), ["", "system"]);
    assert.deepEqual(scoped("products/crm/design-system.html"), ["products/crm", "system"]);
    assert.deepEqual(scoped("products/crm/web/design-system.html"), ["products/crm/web", "system"]);
    for (const file of [
      "sources/brand-guide.md",
      "system/components/card/SPEC.md",
      "system/components/card/card.css",
      "products/crm/flows/README.md",
      "products/crm/flows/shots/a.png",
      "products/crm/web/assets/theme.css",
      "products/crm/web/assets/tokens.json",
      "products/crm/web/assets/demo.js",
    ]) {
      assert.equal(byFile.has(file), false, file);
      assert.ok(existsSync(join(out, "repo", file)), file);
    }
    for (const file of [
      "products/crm/scratch/page.html",
      "misc/page.html",
      "lower/design.md",
      "lower/prototypes/x/index.html",
      "linked/prototypes/x/index.html",
      "root.png",
      "products/crm/demo.mp4",
      "products/crm/web/hero.svg",
      "index.html",
      "products/crm/index.html",
    ])
      assert.equal(byFile.has(file), false, file);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
