// Greater Hyderabad: listings (if needed) → enrich 2026 → details + PDFs → index
const path = require("path");
const { spawnSync } = require("child_process");
const fs = require("fs");
const { FILES, DATA_ROOT } = require("./lib/tg-paths");

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const SKIP_PULL = args.includes("--skip-pull");
const PULL_ONLY = args.includes("--skip-enrich") && args.includes("--skip-details");

function run(script, extra = []) {
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...extra], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  return r.status === 0;
}

function listingsCount() {
  if (!fs.existsSync(FILES.listings)) return 0;
  return JSON.parse(fs.readFileSync(FILES.listings, "utf8")).total || 0;
}

function main() {
  process.stdout.write(`Data: ${DATA_ROOT}\n`);
  if (!SKIP_PULL && listingsCount() < 1500) {
    console.log("\n=== Phase 1: Pull Greater Hyderabad listings (3 districts × 3 types) ===\n");
    if (!run("pull-tg-rera-listings.js")) process.exit(1);
    if (!run("reexport-tg-listings.js")) process.exit(1);
  } else if (!SKIP_PULL) {
    run("reexport-tg-listings.js");
  }
  if (PULL_ONLY) return;

  if (!args.includes("--skip-enrich")) {
    console.log("\n=== Phase 2: 2026 scope (Approved Date, Playwright) ===\n");
    if (!run("enrich-tg-scope-2026-playwright.js")) process.exit(1);
  }
  if (args.includes("--skip-details")) return;

  console.log("\n=== Phase 3: Project details + PDFs (2026 only) ===\n");
  process.env.TG_FETCH_PROGRESS = process.env.TG_FETCH_PROGRESS || "tg-details-fetch-progress-2026.json";
  if (!run("fetch-tg-details.js", ["--wave=1"])) process.exit(1);
  if (!run("fetch-tg-details.js", ["--wave=2"])) process.exit(1);
  if (!run("organize-projects-2026-folders.js")) process.exit(1);
  if (!run("build-projects-2026-index.js")) process.exit(1);
}

main();