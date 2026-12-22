const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);

function region() {
  return (
    args.find((a) => a.startsWith("--region="))?.split("=")[1] ||
    process.env.NCR_REGION ||
    "up"
  ).toLowerCase();
}

function run(script, extra = []) {
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...extra, ...args.filter((a) => !a.startsWith("--region="))], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, NCR_REGION: region() },
  });
  return r.status === 0;
}

function main() {
  const reg = region();
  const PULL_ONLY = args.includes("--pull-only");
  const SKIP_PULL = args.includes("--skip-pull");
  const SKIP_SCOPE = args.includes("--skip-scope");
  const SKIP_DETAILS = args.includes("--skip-details");
  const WAVE1_ONLY = args.includes("--wave1-only");

  if (!SKIP_PULL) {
    console.log(`\n=== Phase 1: listings (${reg}) ===\n`);
    const pullScript = reg === "haryana" ? "pull-haryana-listings.js" : "pull-up-listings.js";
    if (reg === "delhi") {
      console.error("Delhi listings not implemented — run probe-delhi.js first.");
      process.exit(1);
    }
    if (!run(pullScript)) process.exit(1);
  }
  if (PULL_ONLY) return;

  if (!SKIP_SCOPE) {
    console.log(`\n=== Phase 2: 2026 residential scope (${reg}) ===\n`);
    if (!run("build-approved-2026.js", [`--region=${reg}`])) process.exit(1);
  }

  if (SKIP_DETAILS) return;

  if (reg === "haryana") {
    console.log("\n=== Phase 3a: HARERA details (wave 1) ===\n");
    if (!run("fetch-haryana-details.js", ["--wave=1"])) process.exit(1);
    if (WAVE1_ONLY) return;
    console.log("\n=== Phase 3b: HARERA PDFs (wave 2) ===\n");
    if (!run("fetch-haryana-details.js", ["--wave=2"])) process.exit(1);
  } else if (reg === "up") {
    console.log("\n=== Phase 3a: UP-RERA registration (wave 1) ===\n");
    if (!run("fetch-up-details.js", ["--wave=1"])) process.exit(1);
    if (WAVE1_ONLY) return;
    console.log("\n=== Phase 3b: UP-RERA documents (wave 2) ===\n");
    if (!run("fetch-up-details.js", ["--wave=2"])) process.exit(1);
  }
}

main();