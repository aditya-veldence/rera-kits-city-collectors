// Build completed-delivery manifest for 117-project 2026 scope (local + blob refs).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { hasLocalArchive } = require("./lib/rera-2026-archive");

const RERA = path.resolve(__dirname, "..");
const TARGETS = path.join(RERA, "lists", "rera-2026-targets.json");
const BLOB_2026 = path.join(RERA, "lists", "portable-documents-blob-2026.json");
const OUT = path.join(RERA, "lists", "rera-2026-delivery-manifest.json");
const PROJECTS_DIR = path.join(RERA, "projects-2026");
const BLOB_PREFIX = "clients/nivasa/rera-2026";
const EXTRACT_BLOB_DIR = "extracts";

const EXTRACT_FILES = ["details.json", "project-details.html", "documents.md"];

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function findProjectFolder(projectId) {
  const prefix = `${projectId}-`;
  return fs.readdirSync(PROJECTS_DIR).find((name) => name.startsWith(prefix)) || "";
}

function loadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function main() {
  const scope = loadJson(TARGETS, null);
  if (!scope?.targets?.length) {
    console.error("Missing or empty lists/rera-2026-targets.json");
    process.exit(1);
  }

  const blobIndex = loadJson(BLOB_2026, { files: {} });
  const pdfByProject = new Map();
  for (const [key, entry] of Object.entries(blobIndex.files || {})) {
    const projectId = key.split(":")[0];
    if (!pdfByProject.has(projectId)) pdfByProject.set(projectId, { count: 0, bytes: 0, samples: [] });
    const row = pdfByProject.get(projectId);
    row.count += 1;
    row.bytes += entry.bytes || 0;
    if (row.samples.length < 3 && entry.url) row.samples.push(entry.url);
  }

  let sampleUrl = "";
  for (const entry of Object.values(blobIndex.files || {})) {
    if (entry?.url) {
      sampleUrl = entry.url;
      break;
    }
  }
  const blobHost = sampleUrl ? new URL(sampleUrl).origin : "";

  const projects = [];
  let extractBytes = 0;
  let missingExtract = 0;

  for (const target of scope.targets) {
    const folderSlug = findProjectFolder(target.projectId);
    const extractLocal = folderSlug ? path.join(PROJECTS_DIR, folderSlug, "extract") : "";
    const extracts = {};
    for (const name of EXTRACT_FILES) {
      const localPath = extractLocal ? path.join(extractLocal, name) : "";
      if (!localPath || !fs.existsSync(localPath)) {
        missingExtract += 1;
        extracts[name] = { localPath: localPath.replace(/\\/g, "/"), missing: true };
        continue;
      }
      const stat = fs.statSync(localPath);
      extractBytes += stat.size;
      const rel = `projects-2026/${folderSlug}/extract/${name}`;
      const pathname = `${BLOB_PREFIX}/${target.projectId}/${EXTRACT_BLOB_DIR}/${name}`;
      extracts[name] = {
        localPath: rel,
        bytes: stat.size,
        sha256: sha256File(localPath),
        blobPathname: pathname,
        blobUrl: blobHost ? `${blobHost}/${pathname}` : "",
      };
    }

    const pdfs = pdfByProject.get(target.projectId) || { count: 0, bytes: 0, samples: [] };
    projects.push({
      projectId: target.projectId,
      folderSlug,
      society: target.society,
      phase: target.phase,
      grade: target.grade,
      rera: target.rera,
      approvedOn: target.approvedOn,
      bucket: target.bucket,
      pdfs: { count: pdfs.count, bytes: pdfs.bytes, sampleUrls: pdfs.samples },
      extracts,
    });
  }

  const manifest = {
    schemaVersion: 1,
    kind: "rera-2026-completed-delivery",
    builtAt: new Date().toISOString(),
    finalized: scope.finalized === true,
    scopeLogic: scope.scopeLogic,
    cutoff: scope.cutoff,
    year2026Start: scope.year2026Start,
    projectsDir: "projects-2026",
    blobPrefix: BLOB_PREFIX,
    blobHost,
    extractBlobSubdir: EXTRACT_BLOB_DIR,
    fetch: {
      wave1: "complete",
      wave2: "complete",
      projectCount: scope.totalUnique,
      locallyArchived: projects.filter((p) => hasLocalArchive(RERA, p.projectId)).length,
    },
    totals: {
      projects: projects.length,
      pdfFilesIndexed: Object.keys(blobIndex.files || {}).length,
      extractFilesExpected: projects.length * EXTRACT_FILES.length,
      extractBytes,
      missingExtractFiles: missingExtract,
    },
    projects,
  };

  fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ out: OUT, ...manifest.totals, missingExtractFiles: missingExtract }, null, 2));
  if (missingExtract) {
    console.warn(
      "warning: some scope targets lack local extract/; manifest written anyway (nightly may still publish archived rows)",
    );
  }
}

main();
