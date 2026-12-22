const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const SKIP_PULL = args.includes("--skip-pull");
const PULL_ONLY = args.includes("--pull-only");

function run(script, extra = []) {
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...extra], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  return r.status === 0;
}

function main() {
  if (!SKIP_PULL) {
    console.log("\n=== Phase 1: TG-RERA listings (Greater Hyderabad — multi-district, housing types) ===\n");
    if (!run("pull-tg-rera-listings.js", args.filter((a) => a.startsWith("--")))) process.exit(1);
  }
  if (PULL_ONLY) return;
  if (!args.includes("--skip-scope")) {
    console.log("\n=== Phase 2: 2026 scope (Approved Date from PrintPreview) ===\n");
    if (!run("enrich-tg-scope-2026.js")) process.exit(1);
  }
  if (args.includes("--skip-details")) return;
  console.log("\n=== Phase 3a: details HTML (wave 1) ===\n");
  if (!run("fetch-tg-details.js", ["--wave=1", ...args.filter((a) => a.startsWith("--pilot"))])) process.exit(1);
  if (args.includes("--wave1-only")) return;
  console.log("\n=== Phase 3b: PDFs (wave 2) ===\n");
  if (!run("fetch-tg-details.js", ["--wave=2", ...args.filter((a) => a.startsWith("--pilot"))])) process.exit(1);
}

main();