// Phase 3a: Certificate PDFs + details.json for approved-2026 (registration year filter).
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { FILES } = require("./lib/maha-paths");
const { loadFetchProgress, saveFetchProgress } = require("./lib/maha-fetch-progress");
const {
  saveCertificatesForProject,
  writeProjectDetailsJson,
} = require("./lib/maha-fetch-certs");

const DOC_DELAY_MS = Number(process.env.MAHA_FETCH_DOC_DELAY_MS || "80");
const CONCURRENCY = Math.max(
  1,
  Number(
    process.argv.find((a) => a.startsWith("--concurrency="))?.split("=")[1] ||
      process.env.MAHA_FETCH_CONCURRENCY ||
      "4",
  ),
);
const INCREMENTAL = process.argv.includes("--incremental");
const POLL_MS = Number(process.env.MAHA_FETCH_POLL_MS || "45000");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function rebuildApproved2026() {
  const r = spawnSync(process.execPath, [path.join(__dirname, "build-maha-approved-2026.js")], {
    stdio: "pipe",
    encoding: "utf8",
  });
  if (r.status !== 0) {
    process.stderr.write(r.stderr || r.stdout || "build-maha-approved-2026 failed\n");
  }
}

function loadApprovedProjects() {
  if (!fs.existsSync(FILES.approved2026)) return [];
  return JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || [];
}

async function fetchOneProject(row, progress) {
  const viewId = String(row.viewId || "");
  if (!viewId || progress.certs.done[viewId]) return false;

  const { folder, documents } = await saveCertificatesForProject(row, { docDelayMs: DOC_DELAY_MS });
  writeProjectDetailsJson(row, folder, documents);
  progress.certs.done[viewId] = {
    at: new Date().toISOString(),
    folder: path.basename(folder),
    files: documents.length,
  };
  return true;
}

async function fetchPendingBatch(projects, progress) {
  const pending = projects.filter((row) => {
    const viewId = String(row.viewId || "");
    return viewId && !progress.certs.done[viewId];
  });
  if (!pending.length) return 0;

  let saved = 0;
  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    const batch = pending.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((row) => fetchOneProject(row, progress)));
    saved += results.filter(Boolean).length;
    saveFetchProgress(progress);
    process.stdout.write(`fetch saved ${saved}/${pending.length} this cycle (concurrency=${CONCURRENCY})\n`);
  }
  return saved;
}

async function runOnce() {
  rebuildApproved2026();
  const projects = loadApprovedProjects();
  const progress = loadFetchProgress();
  console.log(
    "approved-2026 projects:",
    projects.length,
    "certificates fetched:",
    Object.keys(progress.certs.done).length,
  );
  const saved = await fetchPendingBatch(projects, progress);
  console.log("fetch cycle complete, new projects:", saved);
  return saved;
}

async function main() {
  if (INCREMENTAL) {
    console.log(
      `incremental fetch — rebuilds approved-2026 from enrich every ${POLL_MS}ms (parallel with Phase 2)`,
    );
    while (true) {
      await runOnce();
      await sleep(POLL_MS);
    }
  }
  await runOnce();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
