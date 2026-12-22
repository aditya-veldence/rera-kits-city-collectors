// Nightly: K-RERA sync → new 2026 approvals → refresh archived scope → publish to Blob.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { buildNightlyPlan } = require("./lib/rera-2026-nightly-plan");

const ROOT = path.join(__dirname, "..");
const UPCOMING = path.join(ROOT, "lists", "upcoming.json");
const PLAN_OUT = path.join(ROOT, "lists", "rera-2026-nightly-plan.json");
const QUEUE = path.join(ROOT, "lists", "rera-2026-new-queue.json");
const MANIFEST_2026 = path.join(ROOT, "lists", "portable-documents-2026.json");
const RUN_LOG = path.join(ROOT, "lists", "rera-2026-nightly-runs.jsonl");

const SKIP_PULL = process.argv.includes("--skip-pull");
const SKIP_PUBLISH = process.argv.includes("--skip-publish");
const SKIP_REFRESH = process.argv.includes("--skip-refresh");
const DRY_RUN = process.argv.includes("--dry-run");

function logRun(entry) {
  fs.appendFileSync(RUN_LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}

function runNode(script, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...(args || [])], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  return r.status === 0;
}

function mergePortableManifest(partialPath, mainPath) {
  const main = fs.existsSync(mainPath)
    ? JSON.parse(fs.readFileSync(mainPath, "utf8"))
    : { selections: [] };
  const partial = JSON.parse(fs.readFileSync(partialPath, "utf8"));
  const byPath = new Map();
  for (const row of main.selections || []) {
    if (row.localPath) byPath.set(row.localPath, row);
  }
  for (const row of partial.selections || []) {
    if (row.localPath) byPath.set(row.localPath, row);
  }
  const selections = [...byPath.values()];
  const totalBytes = selections.reduce((sum, row) => sum + (row.bytes || 0), 0);
  fs.writeFileSync(
    mainPath,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        mode: "all-documents-merged",
        projects: new Set(selections.map((s) => s.projectId)).size,
        files: selections.length,
        totalBytes,
        selections,
      },
      null,
      1,
    ),
  );
}

function runFetchBatch(label, projectIds, refresh) {
  if (!projectIds.length) return true;
  const ids = projectIds.join(",");
  const fetchEnv = {
    RERA_PROJECTS_DIR: "projects-2026",
    RERA_FETCH_PROGRESS: "lists/rera-2026-fetch-progress.json",
    RERA_TARGET_LIST: "lists/rera-2026-targets.json",
    RERA_ONLY_PROJECT_IDS: ids,
    GRADE: "",
    ...(refresh ? { RERA_REFRESH: "1" } : {}),
  };

  console.log(`\n=== ${label} — wave 1 (${projectIds.length} projects) ===`);
  if (!runNode("fetch-details.js", [], { ...fetchEnv, WAVE: "1" })) return false;

  console.log(`\n=== ${label} — wave 2 ===`);
  return runNode("fetch-details.js", [], {
    ...fetchEnv,
    WAVE: "2",
    PROJECT_TIMEOUT_MS: "600000",
  });
}

function main() {
  const started = Date.now();
  console.log("rera-2026 nightly", {
    skipPull: SKIP_PULL,
    skipPublish: SKIP_PUBLISH,
    skipRefresh: SKIP_REFRESH,
    dryRun: DRY_RUN,
  });

  if (!SKIP_PULL) {
    console.log("\n=== K-RERA listing sync (since 2026-01-01) ===");
    if (!runNode("sync-k-rera-new-filings.js", ["--since=2026-01-01"])) {
      logRun({ ok: false, step: "sync-k-rera-new-filings" });
      process.exit(1);
    }
    if (!runNode("build-rera-2026-scope.js")) {
      logRun({ ok: false, step: "build-rera-2026-scope" });
      process.exit(1);
    }
  } else if (!fs.existsSync(UPCOMING)) {
    console.error("Missing lists/upcoming.json; run without --skip-pull first.");
    process.exit(1);
  }

  const upcoming = JSON.parse(fs.readFileSync(UPCOMING, "utf8")).projects || [];
  const plan = buildNightlyPlan(ROOT, upcoming);
  fs.writeFileSync(PLAN_OUT, JSON.stringify(plan, null, 2));
  fs.writeFileSync(
    QUEUE,
    JSON.stringify(
      {
        builtAt: plan.builtAt,
        count: plan.newProjects.length,
        projectIds: plan.newProjects.map((r) => r.projectId),
        queue: plan.newProjects,
      },
      null,
      2,
    ),
  );

  console.log("\n=== Nightly plan ===");
  console.log(
    JSON.stringify(
      {
        new: plan.counts.new,
        refresh: SKIP_REFRESH ? 0 : plan.counts.refresh,
        scopeTargets: plan.counts.scopeTargets,
        newIds: plan.newProjects.map((r) => r.projectId),
        refreshIds: SKIP_REFRESH ? [] : plan.refreshProjects.map((r) => r.projectId).slice(0, 20),
        refreshIdsTruncated: !SKIP_REFRESH && plan.refreshProjects.length > 20,
      },
      null,
      2,
    ),
  );

  const hasWork =
    plan.newProjects.length > 0 || (!SKIP_REFRESH && plan.refreshProjects.length > 0);

  if (!hasWork) {
    logRun({ ok: true, newProjects: 0, refreshed: 0, minutes: Math.round((Date.now() - started) / 60000) });
    console.log("no new approvals and refresh skipped or empty; done");
    return;
  }

  if (DRY_RUN) {
    logRun({
      ok: true,
      dryRun: true,
      newProjects: plan.newProjects.length,
      refreshed: plan.refreshProjects.length,
    });
    console.log("dry run; skipping fetch and publish");
    return;
  }

  if (plan.newProjects.length && !runNode("append-rera-2026-targets.js")) {
    logRun({ ok: false, step: "append-rera-2026-targets" });
    process.exit(1);
  }

  const newIds = plan.newProjects.map((r) => r.projectId);
  const refreshIds = SKIP_REFRESH ? [] : plan.refreshProjects.map((r) => r.projectId);

  if (newIds.length && !runFetchBatch("New 2026 approvals", newIds, false)) {
    logRun({ ok: false, step: "fetch-new", projectIds: newIds });
    process.exit(1);
  }

  if (refreshIds.length && !runFetchBatch("Refresh existing 2026 scope", refreshIds, true)) {
    logRun({ ok: false, step: "fetch-refresh", projectIds: refreshIds });
    process.exit(1);
  }

  const touchedIds = [...new Set([...newIds, ...refreshIds])];
  if (!touchedIds.length) {
    logRun({ ok: true, newProjects: 0, refreshed: 0, minutes: Math.round((Date.now() - started) / 60000) });
    return;
  }

  if (SKIP_PUBLISH) {
    logRun({
      ok: true,
      newProjects: newIds.length,
      refreshed: refreshIds.length,
      publish: "skipped",
      minutes: Math.round((Date.now() - started) / 60000),
    });
    console.log("fetch complete; publish skipped (--skip-publish)");
    return;
  }

  const partialManifest = path.join(ROOT, "lists", "portable-documents-2026-nightly-partial.json");
  const touchedCsv = touchedIds.join(",");
  console.log("\n=== Manifest (touched projects) ===");
  if (
    !runNode("select-portable-documents.js", ["--all"], {
      RERA_PROJECTS_DIR: "projects-2026",
      RERA_ONLY_PROJECT_IDS: touchedCsv,
      PORTABLE_MANIFEST: partialManifest,
    })
  ) {
    logRun({ ok: false, step: "select-portable-documents" });
    process.exit(1);
  }
  mergePortableManifest(partialManifest, MANIFEST_2026);

  console.log("\n=== Upload PDFs to Blob (clients/nivasa/rera/) ===");
  if (!runNode("upload-portable-documents.js", [], { PORTABLE_MANIFEST: MANIFEST_2026 })) {
    logRun({ ok: false, step: "upload-portable-documents" });
    process.exit(1);
  }

  console.log("\n=== Copy to clients/nivasa/rera-2026/ ===");
  if (!runNode("copy-rera-2026-blob-prefix.js", [])) {
    logRun({ ok: false, step: "copy-rera-2026-blob" });
    process.exit(1);
  }

  console.log("\n=== Handoff extracts + delivery manifest ===");
  if (!runNode("build-rera-2026-delivery-manifest.js", [])) {
    logRun({ ok: false, step: "build-delivery-manifest" });
    process.exit(1);
  }
  if (
    !runNode("upload-rera-2026-handoff.js", [], {
      RERA_HANDOFF_REFRESH_IDS: touchedCsv,
    })
  ) {
    logRun({ ok: false, step: "upload-handoff" });
    process.exit(1);
  }

  logRun({
    ok: true,
    newProjects: newIds.length,
    refreshed: refreshIds.length,
    touchedProjectIds: touchedIds,
    minutes: Math.round((Date.now() - started) / 60000),
  });
  console.log("\nnightly complete");
}

main();
