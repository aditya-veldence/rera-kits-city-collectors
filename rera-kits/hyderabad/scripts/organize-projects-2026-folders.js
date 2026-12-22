// Lay out 2026 archives: projects-2026/<MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/ (by Approved Date).
const fs = require("fs");
const path = require("path");
const { FILES, PROJECTS_2026, ensureDataDirs } = require("./lib/tg-paths");
const { slug, projectFolderAbs } = require("./lib/tg-project-folder");

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) copyRecursive(s, d);
    else if (!fs.existsSync(d)) fs.copyFileSync(s, d);
  }
}

function rmRecursive(dir) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) rmRecursive(p);
    else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

function findArchiveFolder(tgId) {
  const want = String(tgId);
  const hits = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (!fs.statSync(full).isDirectory()) continue;
      const detailsPath = path.join(full, "extract", "details.json");
      if (fs.existsSync(detailsPath)) {
        try {
          const id = String(JSON.parse(fs.readFileSync(detailsPath, "utf8")).tgId || "");
          if (id === want) hits.push(full);
        } catch {
          /* ignore */
        }
        continue;
      }
      walk(full);
    }
  }
  walk(PROJECTS_2026);
  if (!hits.length) return null;
  hits.sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  return hits[0];
}

function main() {
  ensureDataDirs();
  if (!fs.existsSync(FILES.approved2026)) {
    console.error("Missing", FILES.approved2026);
    process.exit(1);
  }
  const approved = JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || [];
  const moves = [];
  for (const p of approved) {
    const id = String(p.tgId);
    const dest = projectFolderAbs(PROJECTS_2026, p);
    if (fs.existsSync(path.join(dest, "extract", "details.json"))) {
      moves.push({ id, dest, skipped: true });
      continue;
    }
    const legacy = findArchiveFolder(id);
    if (!legacy) {
      moves.push({ id, dest, missing: true });
      continue;
    }
    if (path.resolve(legacy) === path.resolve(dest)) {
      moves.push({ id, dest, skipped: true });
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      fs.renameSync(legacy, dest);
      moves.push({ id, dest, from: legacy, moved: true });
    } catch {
      copyRecursive(legacy, dest);
      rmRecursive(legacy);
      moves.push({ id, dest, from: legacy, copied: true });
    }
  }
  fs.writeFileSync(
    path.join(PROJECTS_2026, "layout-manifest.json"),
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        layout: "projects-2026/<MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/",
        projects: moves,
      },
      null,
      2,
    ),
  );
  console.log(
    "by approved date — moved",
    moves.filter((m) => m.moved || m.copied).length,
    "skipped",
    moves.filter((m) => m.skipped).length,
    "missing",
    moves.filter((m) => m.missing).length,
  );
}

main();