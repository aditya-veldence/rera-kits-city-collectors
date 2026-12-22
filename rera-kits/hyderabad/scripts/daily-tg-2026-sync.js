// Daily pipeline + email report: refresh approved list → fetch → Blob.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { FILES, DATA_ROOT, ensureDataDirs } = require("./lib/tg-paths");
const {
  loadState,
  saveState,
  readApprovedProjects,
  readArchivedIds,
  projectLines,
  diffNewIds,
  projectsByIds,
} = require("./lib/tg-sync-state");
const { sendSyncReport } = require("./lib/tg-notify-email");

const ROOT = path.join(__dirname, "..");
const LISTS = path.dirname(FILES.listings);
const UPLOAD_REPORT = path.join(LISTS, "tg-2026-last-upload-report.json");
const args = process.argv.slice(2);
const WITH_PULL = args.includes("--with-pull");
const WITH_ENRICH = args.includes("--with-enrich");
const SKIP_FETCH = args.includes("--skip-fetch");
const SKIP_BLOB = args.includes("--skip-blob");
const SKIP_PUBLISH = args.includes("--skip-publish");
const SKIP_EMAIL = args.includes("--skip-email");
const WITH_PDFS = args.includes("--pdfs");
const INCREMENTAL_BLOB = !args.includes("--full-blob");
const LOCK = path.join(LISTS, ".daily-tg-2026-sync.lock");

const report = {
  finishedAt: null,
  success: false,
  failedStep: null,
  errorMessage: null,
  newApproved: [],
  newApprovedCount: 0,
  newArchived: [],
  newArchivedCount: 0,
  blobSkipped: SKIP_BLOB,
  blobSuccess: null,
  blobUploaded: null,
  blobSkippedFiles: null,
  blobFailed: null,
  blobListUrl: null,
  approvedTotal: null,
  archivedTotal: null,
  logFile: process.env.TG_SYNC_LOG_FILE || null,
};

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  process.stdout.write(`${msg}\n`);
}

function run(script, extra = [], env = {}) {
  log(`→ ${script} ${extra.join(" ")}`.trim());
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...extra], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) {
    const err = new Error(`${script} exited ${r.status}`);
    err.failedStep = script;
    throw err;
  }
}

function applyUploadReport() {
  const up = loadUploadReport();
  report.blobSuccess = up ? up.success && up.indexPublishOk !== false : false;
  report.blobUploaded = up?.uploaded ?? 0;
  report.blobSkippedFiles = up?.skipped ?? 0;
  report.blobFailed = up?.failed ?? 0;
  report.blobListUrl = up?.listUrl || null;
}

function acquireLock() {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  if (fs.existsSync(LOCK)) {
    try {
      const prior = JSON.parse(fs.readFileSync(LOCK, "utf8"));
      process.kill(prior.pid, 0);
      console.error(`Daily sync already running (pid ${prior.pid}, since ${prior.at}).`);
      process.exit(1);
    } catch {
      fs.unlinkSync(LOCK);
    }
  }
  fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }, null, 2));
}

function releaseLock() {
  try {
    if (fs.existsSync(LOCK)) {
      const prior = JSON.parse(fs.readFileSync(LOCK, "utf8"));
      if (prior.pid === process.pid) fs.unlinkSync(LOCK);
    }
  } catch {
    /* ignore */
  }
}

function loadUploadReport() {
  if (!fs.existsSync(UPLOAD_REPORT)) return null;
  try {
    return JSON.parse(fs.readFileSync(UPLOAD_REPORT, "utf8"));
  } catch {
    return null;
  }
}

function finalizeMetrics(priorState, archivedAtStart) {
  const approved = readApprovedProjects();
  const approvedIds = approved.map((p) => String(p.tgId));
  const archivedIds = readArchivedIds();
  const baseline = !priorState.lastRunAt;
  const newApprovedIds = baseline ? [] : diffNewIds(approvedIds, priorState.approvedTgIds);
  const newArchivedIds = baseline ? [] : diffNewIds(archivedIds, archivedAtStart);
  report.newApproved = projectLines(projectsByIds(approved, newApprovedIds));
  report.newApprovedCount = report.newApproved.length;
  report.newArchived = projectLines(projectsByIds(approved, newArchivedIds));
  report.newArchivedCount = report.newArchived.length;
  report.approvedTotal = approved.length;
  report.archivedTotal = archivedIds.length;
  report.baselineRun = baseline;
  saveState({
    lastRunAt: new Date().toISOString(),
    approvedTgIds: approvedIds,
    archivedTgIds: archivedIds,
  });
}

async function sendEmail() {
  if (SKIP_EMAIL) return;
  report.finishedAt = new Date().toISOString();
  try {
    const result = await sendSyncReport(report);
    if (result.reportUrl) log(`Report published → ${result.reportUrl}`);
    if (!result.sent) log(`Email not sent: ${result.reason}`);
    else log(`Email sent (${result.provider}) → ${result.to.join(", ")}`);
  } catch (err) {
    log(`Email failed: ${err.message}`);
  }
}

async function main() {
  ensureDataDirs();
  acquireLock();
  process.on("exit", releaseLock);
  process.on("SIGINT", () => {
    releaseLock();
    process.exit(130);
  });

  const priorState = loadState();
  const archivedAtStart = new Set(readArchivedIds());

  log(`Daily TG 2026 sync | data ${DATA_ROOT}`);
  process.env.TG_FETCH_PROGRESS = process.env.TG_FETCH_PROGRESS || "tg-details-fetch-progress-2026.json";

  try {
    if (WITH_PULL) {
      run("pull-tg-rera-listings.js");
      run("reexport-tg-listings.js");
    }

    if (WITH_ENRICH) {
      run("enrich-tg-approved-by-jobs.js");
    } else if (fs.existsSync(path.join(LISTS, "tg-enrich-progress.json"))) {
      run("rebuild-approved-from-enrich.js");
    }

    if (!SKIP_FETCH) {
      run("enrich-tg-official-rera.js");
      run("fetch-tg-details.js", ["--wave=1"]);
      run("fetch-tg-details.js", ["--wave=2"]);
      run("organize-projects-2026-folders.js");
      run("build-projects-2026-index.js");
      run("enrich-tg-official-rera.js");
      run("write-tg-2026-project-list.js");
    }

    if (!SKIP_PUBLISH) {
      run("publish-tg-2026-to-workspace.js");
    }

    if (!SKIP_BLOB) {
      const blobArgs = [];
      if (WITH_PDFS) blobArgs.push("--pdfs");
      if (INCREMENTAL_BLOB) blobArgs.push("--incremental");
      try {
        run("upload-tg-2026-blob.js", blobArgs);
      } finally {
        applyUploadReport();
      }
    }

    finalizeMetrics(priorState, [...archivedAtStart]);
    report.success = SKIP_BLOB ? true : report.blobSuccess !== false;
    log(
      `Summary — new in list ${report.newApprovedCount}, new archived ${report.newArchivedCount}, blob ${SKIP_BLOB ? "n/a" : report.blobSuccess ? "ok" : "fail"}`,
    );
  } catch (err) {
    report.failedStep = err.failedStep || err.message?.split(" exited")[0];
    report.errorMessage = err.message;
    if (!SKIP_BLOB) applyUploadReport();
    try {
      finalizeMetrics(priorState, [...archivedAtStart]);
    } catch {
      /* ignore partial */
    }
    report.success = false;
    log(`FAILED: ${err.message}`);
    await sendEmail();
    process.exit(1);
  }

  await sendEmail();
  log("Done.");
}

main().catch(async (e) => {
  report.success = false;
  report.errorMessage = e.message;
  await sendEmail();
  console.error(e);
  process.exit(1);
});