// Run after listing pull: reexport → enrich (2-pass) → fetch 2026 archives
const path = require("path");
const { spawnSync } = require("child_process");
const fs = require("fs");
const { FILES } = require("./lib/tg-paths");

const ROOT = path.join(__dirname, "..");

function run(script, extra = [], env = {}) {
  return (
    spawnSync(process.execPath, [path.join(__dirname, script), ...extra], {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, ...env },
    }).status === 0
  );
}

function main() {
  if (process.env.TG_SKIP_REEXPORT !== "1") {
    if (!run("reexport-tg-listings.js")) process.exit(1);
  } else {
    process.stdout.write("Skipping reexport (TG_SKIP_REEXPORT=1); using existing tg-listings.json\n");
  }
  const n = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).total || 0;
  process.stdout.write(`Listings total: ${n}\n`);

  process.stdout.write("\n--- Enrich: Approved Date via grid jobs (all listings) ---\n");
  if (!run("enrich-tg-approved-by-jobs.js")) process.exit(1);

  process.env.TG_FETCH_PROGRESS = "tg-details-fetch-progress-2026.json";
  fs.writeFileSync(
    path.join(path.dirname(FILES.listings), "tg-details-fetch-progress-2026.json"),
    JSON.stringify({ wave1Done: [], wave2Done: [], failed: [] }, null, 2),
  );

  process.stdout.write("\n--- Fetch 2026 details + PDFs ---\n");
  if (!run("fetch-tg-details.js", ["--wave=1"])) process.exit(1);
  if (!run("fetch-tg-details.js", ["--wave=2"])) process.exit(1);
  if (!run("organize-projects-2026-folders.js")) process.exit(1);
  if (!run("build-projects-2026-index.js")) process.exit(1);
  if (!run("write-tg-2026-project-list.js")) process.exit(1);

  const c2 = JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).total || 0;
  console.log("Done. 2026 in scope:", c2);
}

main();