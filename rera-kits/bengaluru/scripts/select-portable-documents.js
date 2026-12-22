// Builds a manifest of documents to host on Vercel Blob.
// Default: every local brochure (so updated filings are not dropped).
// Pass --all to host every PDF on disk for the in-scope archive folders.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const RERA = path.resolve(__dirname, "..");
const PROJECTS_DIR = process.env.RERA_PROJECTS_DIR || "projects";
const FINDER = path.resolve(RERA, "..", "public", "clients", "nivasa", "project-finder");
const MANIFEST =
  process.env.PORTABLE_MANIFEST || path.join(RERA, "lists", "portable-documents.json");
const PLACEHOLDER = /^(rera-?na|not available|na)\b|^(rera-?na|not available|na)\.pdf$/i;
const DISK_FOLDERS = [
  "brochure",
  "floor-plans",
  "maps",
  "certificates",
  "legal",
  "escrow",
  "financial",
  "litigation",
  "nocs",
  "promoter",
  "other",
];

const allFlag = process.argv.includes("--all");
const brochuresOnly = !allFlag;

function loadOnlyProjectIds() {
  if (process.env.RERA_UPLOAD_WAVE2_DONE === "1") {
    const progressPath = path.join(RERA, "lists", "rera-2026-fetch-progress.json");
    if (fs.existsSync(progressPath)) {
      const progress = JSON.parse(fs.readFileSync(progressPath, "utf8"));
      return new Set((progress.wave2Done || []).map(String));
    }
  }
  const raw = String(process.env.RERA_ONLY_PROJECT_IDS || "").trim();
  if (!raw) return null;
  return new Set(raw.split(/[\s,]+/).filter(Boolean));
}

function safeKind(group, file) {
  const base = String(file || "document")
    .replace(/\.pdf$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "document";
  const hash = crypto.createHash("sha1").update(`${group}:${file}`).digest("hex").slice(0, 8);
  return `${group}/${base}-${hash}`;
}

function reraIdFromPath(localPath) {
  const normalized = String(localPath || "").replace(/\\/g, "/");
  const match = normalized.match(/^(?:projects(?:-2026)?)\/(\d+)/);
  return match ? match[1] : "";
}

function addSelection(selections, seen, sizes, projectId, group, file, localPath, label) {
  const absolute = path.join(RERA, localPath);
  if (!fs.existsSync(absolute) || seen.has(localPath)) return 0;
  seen.add(localPath);
  const size = fs.statSync(absolute).size;
  selections.push({
    projectId,
    kind: safeKind(group || "other", file),
    group: group || "other",
    label: label || file,
    file,
    localPath,
    bytes: size,
  });
  sizes.push(size);
  return size;
}

function main() {
  const finderIds = fs.existsSync(path.join(FINDER, "projects"))
    ? fs.readdirSync(path.join(FINDER, "projects")).map((f) => f.replace(/\.json$/, ""))
    : [];
  const selections = [];
  const seen = new Set();
  let bytes = 0;
  const sizes = [];
  const missingLocal = { brochure: 0, other: 0 };

  const onlyIds = loadOnlyProjectIds();

  if (allFlag) {
    const projectsRoot = path.join(RERA, PROJECTS_DIR);
    for (const name of fs.readdirSync(projectsRoot)) {
      const relBase = `${PROJECTS_DIR}/${name}`.replace(/\\/g, "/");
      const reraId = reraIdFromPath(relBase);
      if (!reraId) continue;
      if (onlyIds && !onlyIds.has(reraId)) continue;
      for (const group of DISK_FOLDERS) {
        const dir = path.join(projectsRoot, name, group);
        if (!fs.existsSync(dir)) continue;
        for (const file of fs.readdirSync(dir)) {
          if (!/\.pdf$/i.test(file) || PLACEHOLDER.test(file)) continue;
          bytes += addSelection(
            selections,
            seen,
            sizes,
            reraId,
            group,
            file,
            `${relBase}/${group}/${file}`.replace(/\\/g, "/")
          );
        }
      }
    }
  }

  for (const id of finderIds) {
    const detail = JSON.parse(fs.readFileSync(path.join(FINDER, "projects", `${id}.json`), "utf8"));
    const phases = detail.phases || [detail];
    for (const phase of phases) {
      for (const doc of phase.documents || []) {
        if (!doc.localPath || doc.placeholder || PLACEHOLDER.test(doc.file || "")) continue;
        if (brochuresOnly && doc.group !== "brochure") continue;
        const absolute = path.join(RERA, doc.localPath);
        if (!fs.existsSync(absolute)) {
          if (doc.group === "brochure") missingLocal.brochure += 1;
          else missingLocal.other += 1;
          continue;
        }
        const reraId = reraIdFromPath(doc.localPath);
        if (!reraId) continue;
        bytes += addSelection(
          selections,
          seen,
          sizes,
          reraId,
          doc.group || "other",
          doc.file || path.basename(doc.localPath),
          doc.localPath,
          doc.label || doc.file
        );
      }
    }
  }

  sizes.sort((a, b) => a - b);
  const mb = (n) => Math.round((n / 1048576) * 100) / 100;
  const projectCount = new Set(selections.map((s) => s.projectId)).size;
  fs.writeFileSync(MANIFEST, JSON.stringify({
    builtAt: new Date().toISOString(),
    mode: brochuresOnly ? "all-brochures" : "all-documents",
    projects: projectCount,
    files: selections.length,
    totalBytes: bytes,
    selections,
  }, null, 1));

  console.log(JSON.stringify({
    mode: brochuresOnly ? "all-brochures" : "all-documents",
    projects: projectCount,
    finderFamilies: finderIds.length,
    files: selections.length,
    totalGb: Math.round((bytes / 1073741824) * 100) / 100,
    averageMb: selections.length ? mb(bytes / selections.length) : 0,
    medianMb: sizes.length ? mb(sizes[Math.floor(sizes.length / 2)]) : 0,
    p90Mb: sizes.length ? mb(sizes[Math.floor(sizes.length * 0.9)]) : 0,
    largestMb: sizes.length ? mb(sizes[sizes.length - 1]) : 0,
    missingLocal,
    manifest: MANIFEST,
    tip: brochuresOnly
      ? "Re-run with --all to host maps, floor plans, and other fetched PDFs too."
      : "Upload with npm run data:docs-upload",
  }, null, 2));
}

main();
