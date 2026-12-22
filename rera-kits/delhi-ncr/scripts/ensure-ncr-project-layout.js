/**
 * Create standard empty document folders on every archived project (matches Bangalore/Maha layout).
 */
const fs = require("fs");
const path = require("path");
const { ensureDocFolders } = require("./lib/ncr-doc-folders");
const { filesForRegion, projectDir } = require("./lib/ncr-paths");

function walkProjectRoots(regionRoot) {
  const roots = [];
  if (!fs.existsSync(regionRoot)) return roots;
  function walk(dir, depth) {
    if (fs.existsSync(path.join(dir, "extract"))) {
      roots.push(dir);
      return;
    }
    if (depth > 2) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(path.join(dir, ent.name), depth + 1);
    }
  }
  walk(regionRoot, 0);
  return roots;
}

function ensureManifest(dir) {
  const manifest = path.join(dir, "extract", "documents.md");
  if (!fs.existsSync(manifest)) {
    fs.writeFileSync(
      manifest,
      "# Documents\n\n| Folder | File | Label | Status |\n|---|---|---|---|\n| — | — | (no PDFs yet) | pending |\n",
    );
  }
}

function main() {
  const regions = (process.argv.find((a) => a.startsWith("--region="))?.split("=")[1] || "all")
    .split(",")
    .map((s) => s.trim());
  const list = regions[0] === "all" ? ["up", "haryana"] : regions;
  let count = 0;
  for (const region of list) {
    const { PROJECTS_2026 } = filesForRegion(region);
    for (const root of walkProjectRoots(PROJECTS_2026)) {
      ensureDocFolders(root);
      ensureManifest(root);
      count += 1;
    }
    console.log(`${region}: layout ensured on ${walkProjectRoots(PROJECTS_2026).length} projects`);
  }
  console.log(`Total: ${count}`);
}

main();