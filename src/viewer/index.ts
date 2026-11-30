import {
  readdirSync,
  readFileSync,
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
  rmSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  resolve,
  join,
  relative,
  basename,
  extname,
  dirname,
  isAbsolute,
  sep,
} from "node:path";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
export interface Entry {
  file: string;
  title: string;
  kind: string;
  /** Directory the entry belongs to: "" for the repo root, else a product
   * (`products/<name>`) or platform (`web`, `products/<name>/web`) root. */
  scope: string;
  format: string;
  status?: string;
  spec?: string;
  sections: string[];
  fragmentStyles?: string[];
  sitemap?: { file: string; anchor: string };
}
export interface Viewport {
  id: string;
  label: string;
  width: number;
  height: number;
}
/** Optional Viewer settings from the design repo's planchest.json. */
export interface ViewerConfig {
  viewports?: Viewport[];
  default?: string;
  compare?: string[];
}
export interface Catalog {
  version: 1;
  name: string;
  generatedAt: string;
  viewer?: ViewerConfig;
  entries: Entry[];
}
/** Read and validate `viewer` from planchest.json at the repo root, if present. */
export function readViewerConfig(root: string): ViewerConfig | undefined {
  const file = join(resolve(root), "planchest.json");
  if (!existsSync(file)) return undefined;
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`planchest.json is not valid JSON: ${(e as Error).message}`, { cause: e });
  }
  const viewer = raw?.viewer;
  if (viewer === undefined) return undefined;
  const fail = (message: string): never => {
    throw new Error(`planchest.json viewer: ${message}`);
  };
  if (typeof viewer !== "object" || viewer === null) fail("must be an object");
  const config: ViewerConfig = {};
  if (viewer.viewports !== undefined) {
    if (!Array.isArray(viewer.viewports) || !viewer.viewports.length)
      fail("viewports must be a non-empty array");
    const ids = new Set<string>();
    config.viewports = viewer.viewports.map((v: any, i: number) => {
      const id = typeof v?.id === "string" ? v.id : "";
      if (!id || ["compare", "fill"].includes(id) || ids.has(id))
        fail(`viewports[${i}].id must be a unique string other than compare or fill`);
      ids.add(id);
      for (const key of ["width", "height"])
        if (!Number.isInteger(v[key]) || v[key] < 1 || v[key] > 10000)
          fail(`viewports[${i}].${key} must be a positive integer`);
      return {
        id,
        label: typeof v.label === "string" && v.label ? v.label : `${v.width} × ${v.height}`,
        width: v.width,
        height: v.height,
      };
    });
  }
  const known = (id: unknown) =>
    typeof id === "string" &&
    (config.viewports ? config.viewports.some((v) => v.id === id) : true);
  if (viewer.default !== undefined) {
    if (!known(viewer.default)) fail("default must be the id of a viewport");
    config.default = viewer.default;
  }
  if (viewer.compare !== undefined) {
    if (!Array.isArray(viewer.compare) || viewer.compare.length < 2 || !viewer.compare.every(known))
      fail("compare must list at least two viewport ids");
    config.compare = viewer.compare;
  }
  return config;
}
const roots = new Set([
  "prototypes",
  "concepts",
  "flows",
  "system",
  "decisions",
  "sources",
  "assets",
]);
const pages = new Set([".html", ".htm"]);
const documents = new Set([".md", ".txt"]);
const images = new Set([
  ".avif", ".bmp", ".gif", ".ico", ".jpeg", ".jpg", ".png", ".svg", ".webp",
]);
const media = new Set([
  ".eot", ".otf", ".ttf", ".woff", ".woff2",
  ".mp3", ".mp4", ".ogg", ".wav", ".webm",
]);
const resources = new Set([".css", ".json", ".js", ".mjs"]);
const extensions = new Set([...pages, ...documents, ...images, ...media, ...resources]);
/**
 * A scope is a directory laid out like a design repo root: the repo root,
 * each `products/<name>/`, and any platform directory inside either one
 * (a subdirectory with its own `DESIGN.md`, such as `web/` or `mobile/`).
 */
function inventory(root: string): string[] {
  const files: string[] = [];
  const visible = (dir: string) =>
    readdirSync(dir, { withFileTypes: true }).filter(
      (item) => !item.name.startsWith(".") && item.name !== "node_modules" && !item.isSymbolicLink(),
    );
  // A platform directory has its own DESIGN.md: exactly that name, a real
  // file, so the result does not depend on the file system's case rules and
  // matches `scopeOf`, which only sees the listed files.
  const isScope = (dir: string) =>
    visible(dir).some((item) => item.isFile() && item.name === "DESIGN.md");
  const add = (abs: string) => {
    if (extensions.has(extname(abs).toLowerCase()))
      files.push(relative(root, abs).split("\\").join("/"));
  };
  function visit(dir: string) {
    for (const item of visible(dir)) {
      const abs = join(dir, item.name);
      if (item.isDirectory()) visit(abs);
      else if (item.isFile()) add(abs);
    }
  }
  function scope(dir: string, top: boolean) {
    for (const item of visible(dir)) {
      const abs = join(dir, item.name);
      // A scope root contributes its documents and its design-system.html
      // overview only; images and media come from collections such as
      // assets/, not loose files beside DESIGN.md.
      if (item.isFile()) {
        if (item.name === "design-system.html" || documents.has(extname(item.name).toLowerCase()))
          add(abs);
      } else if (!item.isDirectory()) continue;
      else if (roots.has(item.name)) visit(abs);
      else if (top && item.name === "products") {
        for (const product of visible(abs))
          if (product.isDirectory()) scope(join(abs, product.name), false);
      } else if (isScope(abs)) scope(abs, false);
    }
  }
  scope(root, true);
  return files.sort();
}
/** The scope a catalog path belongs to, by the same rules as `inventory`. */
export function scopeOf(file: string, files: Set<string>): string {
  const parts = file.split("/");
  let depth = 0;
  while (parts.length - depth > 1 && !roots.has(parts[depth])) {
    if (depth === 0 && parts[0] === "products" && parts.length > 2) depth = 2;
    else if (files.has([...parts.slice(0, depth + 1), "DESIGN.md"].join("/"))) depth += 1;
    else break;
  }
  return parts.slice(0, depth).join("/");
}
const HTML_NS = "http://www.w3.org/1999/xhtml";
function inspectHtml(text: string) {
  const document = parse(text, { sourceCodeLocationInfo: true });
  let title: string | undefined;
  let standalone = false;
  const sections = new Set<string>();
  const flowAnchors = new Set<string>();
  const styles: string[] = [];
  function walk(node: DefaultTreeAdapterTypes.Node) {
    if (node.nodeName === "#documentType") standalone = true;
    if ("tagName" in node) {
      const attr = (name: string) => node.attrs.find((a) => a.name === name)?.value;
      const section = attr("data-page");
      if (section) sections.add(section);
      if (node.namespaceURI !== HTML_NS) {
        node.childNodes.forEach(walk);
        return;
      }
      if (["html", "head", "body", "title"].includes(node.tagName) && node.sourceCodeLocation)
        standalone = true;
      if (node.tagName === "title" && title === undefined)
        title = node.childNodes.map((child) => "value" in child ? child.value : "")
          .join("").replace(/\s+/g, " ").trim();
      const id = attr("id");
      if (node.tagName === "section" && id && attr("class")?.split(/\s+/).includes("area"))
        flowAnchors.add(id);
      const href = attr("href");
      if (node.tagName === "link" && href && attr("rel")?.toLowerCase() === "stylesheet")
        styles.push(href);
    }
    if ("childNodes" in node) node.childNodes.forEach(walk);
  }
  walk(document);
  return { title, standalone, sections: [...sections], flowAnchors, styles };
}
/**
 * `files` defaults to the repo's inventory. A list passed in must include each
 * platform directory's `DESIGN.md`, or that directory's files are not given
 * its scope.
 */
export function buildCatalog(
  root: string,
  files: string[] = inventory(resolve(root)),
): Catalog {
  root = resolve(root);
  const available = new Set(files);
  const entries: Entry[] = [];
  const html = new Map<string, ReturnType<typeof inspectHtml>>();
  const pageInfo = (file: string) => {
    if (!html.has(file)) html.set(file, inspectHtml(readFileSync(join(root, file), "utf8")));
    return html.get(file)!;
  };
  for (const file of files) {
    const ext = extname(file).toLowerCase();
    if (!extensions.has(ext)) continue;
    const scope = scopeOf(file, available);
    const local = scope ? file.slice(scope.length + 1) : file;
    const [first, ...path] = local.split("/");
    const collection = local === "design-system.html" ? "system"
      : path.length ? first : "documents";
    const flow = collection === "flows" && path.length === 2 && path[1] === "FLOW.md";
    if (resources.has(ext)) continue;
    if (collection === "flows" && path[0] === "shots" && images.has(ext)) continue;
    if (ext === ".md" && collection !== "documents" && collection !== "decisions" && !flow)
      continue;
    const isPage = pages.has(ext);
    const isDocument = documents.has(ext);
    const format = isPage ? "html"
      : flow ? "flow"
      : ext === ".md" ? "markdown"
      : ext === ".txt" ? "text"
      : images.has(ext) ? "image"
      : "asset";
    const text = ext === ".md" ? readFileSync(join(root, file), "utf8") : "";
    const page = isPage ? pageInfo(file) : undefined;
    const heading = ext === ".md" ? /^#\s+(.+)$/m.exec(text)?.[1] : undefined;
    const adjacent = (name: string) => join(dirname(file), name).split(sep).join("/");
    const examples = adjacent("examples.html");
    const fragmentStyles = page && !page.standalone
      ? collection === "system" && examples !== file && available.has(examples)
        ? pageInfo(examples).styles
        : []
      : undefined;
    const sitemap = scope ? `${scope}/flows/sitemap.html` : "flows/sitemap.html";
    const anchor = path[0];
    const spec = adjacent("SPEC.md");
    // Only pages and documents carry a status; assets beside a SPEC.md do not.
    const described = isPage || isDocument;
    const meta = described && available.has(spec)
      ? readFileSync(join(root, spec), "utf8")
      : text;
    entries.push({
      file,
      title: (page?.title || heading) ?? (flow ? anchor : basename(file)),
      sections: page?.sections ?? [],
      // Pages and documents belong to their collection (documents at a scope
      // root to "documents", its design-system.html to "system"); every other
      // file is an asset.
      kind: isPage || isDocument ? collection : "assets",
      scope,
      format,
      status: !described || file.split("/").includes("prototypes")
        ? undefined
        : /^status:\s*([^\s#]+)/m.exec(meta)?.[1],
      spec: available.has(spec) && spec !== file ? spec : undefined,
      ...(fragmentStyles && { fragmentStyles }),
      ...(flow && available.has(sitemap) && pageInfo(sitemap).flowAnchors.has(anchor)
        ? { sitemap: { file: sitemap, anchor } }
        : {}),
    });
  }
  const viewer = readViewerConfig(root);
  return {
    version: 1,
    name: basename(root),
    generatedAt: new Date().toISOString(),
    ...(viewer ? { viewer } : {}),
    entries,
  };
}
/** True when `child` is strictly inside `parent` (platform separators). */
function contains(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}
/** Real path of `path`, resolving symlinks in its nearest existing ancestor. */
function realOutput(path: string): string {
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing)
    existing = dirname(existing);
  return resolve(realpathSync(existing), relative(existing, path));
}
export function publishViewer(source: string, destination: string): Catalog {
  const root = realpathSync(resolve(source)),
    out = resolve(destination);
  const ancestor = realOutput(out);
  if (
    root === ancestor ||
    contains(ancestor, root) ||
    (contains(root, ancestor) &&
      relative(root, ancestor).split(sep)[0] !== ".planchest")
  )
    throw new Error(
      "Viewer output must be outside source content (or inside .planchest).",
    );
  const marker = join(out, ".planchest-viewer");
  if (existsSync(out) && !statSync(out).isDirectory())
    throw new Error("Viewer output path exists and is not a directory.");
  if (existsSync(out) && !existsSync(marker) && readdirSync(out).length)
    throw new Error("Refusing to replace an unrelated output directory.");
  const assets = new URL("../../viewer-dist/", import.meta.url);
  if (!existsSync(assets))
    throw new Error("Viewer assets are missing. Run npm run build first.");
  const files = inventory(root),
    catalog = buildCatalog(root, files);
  if (existsSync(out)) rmSync(out, { recursive: true });
  mkdirSync(join(out, "repo"), { recursive: true });
  cpSync(assets, out, { recursive: true });
  for (const file of files) {
    const target = join(out, "repo", file);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(root, file), target);
  }
  writeFileSync(marker, "1\n");
  writeFileSync(join(out, "catalog.json"), JSON.stringify(catalog, null, 2));
  return catalog;
}
