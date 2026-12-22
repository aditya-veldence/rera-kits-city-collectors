// Orchestrate: listings pull → (manual) enrich → build approved → fetch documents
const fs = require("fs");
const { spawnSync } = require("child_process");
const path = require("path");
const { FILES } = require("./lib/maha-paths");
const { DISTRICTS } = require("./lib/maha-districts");

function listingsPullComplete() {
  if (!fs.existsSync(FILES.pullProgress)) return false;
  const progress = JSON.parse(fs.readFileSync(FILES.pullProgress, "utf8"));
  return DISTRICTS.every((d) => progress.districts?.[d.label]?.done === true);
}

const ROOT = path.join(__dirname, "..");
const scripts = path.join(__dirname);

const FRESH_LISTINGS = process.argv.includes("--fresh-listings");
const SKIP_PULL =
  process.argv.includes("--skip-pull") || (!FRESH_LISTINGS && listingsPullComplete());
const SKIP_ENRICH = process.argv.includes("--skip-enrich");
const SKIP_FETCH = process.argv.includes("--skip-fetch");
const PULL_ONLY = process.argv.includes("--pull-only");
const ENRICH_ONLY = process.argv.includes("--enrich-only");

function run(script, args = []) {
  const r = spawnSync(process.execPath, [path.join(scripts, script), ...args], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function main() {
  if (!SKIP_PULL && !ENRICH_ONLY) {
    console.log("\n=== Phase 1: MahaRERA listings (Mumbai City + Mumbai Suburban) ===\n");
    run("pull-maha-rera-listings.js", process.argv.slice(2).filter((a) => a.startsWith("--")));
  } else if (!ENRICH_ONLY && SKIP_PULL) {
    const n = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).total || 0;
    console.log(`\n=== Phase 1 skipped — using existing maha-listings.json (${n} projects) ===`);
    console.log("    (Pass --fresh-listings to rescan the portal from scratch.)\n");
  }

  if (PULL_ONLY) return;

  if (!SKIP_ENRICH) {
    console.log("\n=== Phase 2: Date of Registration enrich (CAPTCHA once) ===\n");
    run("enrich-maha-registration.js", process.argv.slice(2).filter((a) => a.startsWith("--")));
  }

  if (ENRICH_ONLY) return;

  if (!SKIP_FETCH) {
    const spa = process.argv.includes("--spa-docs") || process.env.MAHA_FETCH_SPA === "1";
    const fetchScript = spa ? "fetch-maha-phase3-full.js" : "fetch-maha-approved-docs.js";
    console.log(
      spa
        ? "\n=== Phase 3: Certificates + SPA/DMS documents for 2026 registrations ===\n"
        : "\n=== Phase 3: Certificates + details for 2026 registrations ===\n",
    );
    run(fetchScript, process.argv.slice(2).filter((a) => a.startsWith("--")));
  }

  console.log("\n=== Complete ===");
  console.log("Listings:     lists/maha-listings.json");
  console.log("2026 scope:   lists/approved-2026.json  (Date of Registration in 2026)");
  console.log("Project data: projects/<viewId>-*/");
}

main();
