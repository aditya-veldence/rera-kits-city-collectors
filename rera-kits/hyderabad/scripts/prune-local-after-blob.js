// Remove on-disk project archives that are fully covered by tg-2026-blob-index.json.
const fs = require("fs");
const path = require("path");
const { PROJECTS_2026, ensureDataDirs } = require("./lib/tg-paths");

const LISTS = process.env.TG_DATA_ROOT
  ? path.join(process.env.TG_DATA_ROOT, "lists")
  : path.join(PROJECTS_2026, "..", "lists");
const INDEX_PATH = path.join(LISTS, "tg-2026-blob-index.json");
const DRY_RUN = process.argv.includes("--dry-run");
const EXTRACT_NAMES = ["details.json", "project-details.html", "documents.md", "downloaded-documents.json"];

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

function dirSize(dir) {
  let bytes = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) bytes += dirSize(p);
    else bytes += st.size;
  }
  return bytes;
}

function walkProjectDirs(root, out = []) {
  if (!fs.existsSync(root)) return out;
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    if (!fs.statSync(full).isDirectory()) continue;
    if (name === "README.md") continue;
    const details = path.join(full, "extract", "details.json");
    if (fs.existsSync(details)) {
      out.push(full);
      continue;
    }
    walkProjectDirs(full, out);
  }
  return out;
}

function pruneEmptyParents(startDir, stopAt) {
  let dir = startDir;
  while (dir && path.resolve(dir) !== path.resolve(stopAt)) {
    if (!fs.existsSync(dir)) break;
    const kids = fs.readdirSync(dir).filter((n) => !n.startsWith("."));
    if (kids.length > 0) break;
    if (DRY_RUN) {
      console.log("would rmdir empty", dir);
      break;
    }
    fs.rmdirSync(dir);
    dir = path.dirname(dir);
  }
}

function blobHas(files, key) {
  const row = files[key];
  return !!(row && row.url);
}

function projectFullyOnBlob(tgId, projectDir, files) {
  if (!blobHas(files, `${tgId}:extract/details.json`)) {
    return { ok: false, reason: "missing blob details.json" };
  }
  const extractDir = path.join(projectDir, "extract");
  for (const name of EXTRACT_NAMES) {
    const abs = path.join(extractDir, name);
    if (!fs.existsSync(abs)) continue;
    if (!blobHas(files, `${tgId}:extract/${name}`)) {
      return { ok: false, reason: `missing blob extract/${name}` };
    }
  }
  for (const sub of fs.readdirSync(projectDir)) {
    const subPath = path.join(projectDir, sub);
    if (!fs.statSync(subPath).isDirectory() || sub === "extract") continue;
    for (const file of fs.readdirSync(subPath)) {
      if (!file.toLowerCase().endsWith(".pdf")) continue;
      const key = `${tgId}:pdf/${sub}/${file}`;
      if (!blobHas(files, key)) {
        return { ok: false, reason: `missing blob ${sub}/${file}` };
      }
    }
  }
  return { ok: true };
}

function main() {
  ensureDataDirs();
  if (!fs.existsSync(INDEX_PATH)) {
    console.error("Missing", INDEX_PATH);
    process.exit(1);
  }
  const files = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8")).files || {};
  const folders = walkProjectDirs(PROJECTS_2026);
  let deleted = 0;
  let kept = 0;
  let freed = 0;
  const skipped = [];

  for (const projectDir of folders) {
    let tgId;
    try {
      tgId = String(JSON.parse(fs.readFileSync(path.join(projectDir, "extract", "details.json"), "utf8")).tgId);
    } catch {
      kept += 1;
      skipped.push({ dir: projectDir, reason: "bad details.json" });
      continue;
    }
    const check = projectFullyOnBlob(tgId, projectDir, files);
    if (!check.ok) {
      kept += 1;
      skipped.push({ tgId, dir: projectDir, reason: check.reason });
      continue;
    }
    const bytes = dirSize(projectDir);
    if (DRY_RUN) {
      console.log("would delete", tgId, projectDir, `(${(bytes / 1048576).toFixed(1)} MB)`);
    } else {
      rmRecursive(projectDir);
      pruneEmptyParents(path.dirname(projectDir), PROJECTS_2026);
    }
    deleted += 1;
    freed += bytes;
  }

  console.log(
    JSON.stringify(
      {
        dryRun: DRY_RUN,
        projectFoldersScanned: folders.length,
        deleted,
        kept,
        freedMb: Math.round(freed / 1048576),
        skipped: skipped.slice(0, 20),
        skippedTotal: skipped.length,
      },
      null,
      2,
    ),
  );
  if (skipped.length > deleted && kept <= 5) {
    for (const s of skipped) console.log("keep", s.tgId || "", s.reason, s.dir);
  }
}

main();