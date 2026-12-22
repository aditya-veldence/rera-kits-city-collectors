// Pull Bengaluru Urban + Rural approved projects from K-RERA viewAllProjects only.
// Writes lists/bengaluru-*-approved.json then rebuilds lists/upcoming.json via merge-lists.js.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const lib = require("./pull-k-rera-upcoming-lib");

const ROOT = path.join(__dirname, "..");
const OUT = lib.OUT;
const URL = lib.URL;
const DISTRICTS = lib.DISTRICTS;
const clean = lib.clean;
const districtFile = lib.districtFile;
const pullDistrict = lib.pullDistrict;

const MAX_ATTEMPTS = 3;
const FORCE = process.argv.includes("--force");
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1]?.trim();

function loadExistingDistrict(district) {
  const file = districtFile(district);
  if (!fs.existsSync(file)) return null;
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const projects = raw.projects || raw.all || [];
  if (!projects.length) return null;
  return {
    district: raw.district || district.label,
    total: raw.total || projects.length,
    approved: raw.approved || projects.length,
    statuses: raw.statuses || {},
    all: projects,
    tableStats: raw.tableStats || { skipped: true, recordsTotal: raw.total, rowsLoaded: projects.length },
    pulledAt: raw.pulledAt,
  };
}

function shouldSkipDistrict(district) {
  if (FORCE) return false;
  if (ONLY && !district.label.toLowerCase().includes(ONLY.toLowerCase())) return true;
  if (process.env.K_RERA_SKIP_EXISTING !== "1" && !process.argv.includes("--skip-existing")) return false;
  const existing = loadExistingDistrict(district);
  if (!existing) return false;
  if (existing.approved >= district.minApproved) {
    console.log("skip pull (on disk)", district.label, existing.approved, "pulledAt", existing.pulledAt);
    return true;
  }
  return false;
}

async function pullDistrictWithRetry(page, district) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      console.log("pull attempt", attempt, district.label);
      return await pullDistrict(page, district);
    } catch (err) {
      lastErr = err;
      console.warn("pull failed", district.label, attempt, err.message);
      await page.waitForTimeout(8000);
    }
  }
  throw lastErr;
}

async function main() {
  const playwright = require("playwright");
  const pulledAt = new Date().toISOString().slice(0, 10);
  // Headless often returns partial district tables; visible Chrome matches the portal.
  const headless = process.env.K_RERA_HEADLESS === "1";
  const launchOpts = { headless, slowMo: headless ? 0 : 50 };
  if (process.env.K_RERA_CHROME !== "0") {
    launchOpts.channel = "chrome";
  }
  console.log("launch", { headless, channel: launchOpts.channel || "bundled" });
  const results = {};
  const toPull = [];
  for (const district of DISTRICTS) {
    if (shouldSkipDistrict(district)) {
      results[district.label] = loadExistingDistrict(district);
    } else {
      toPull.push(district);
    }
  }

  if (toPull.length) {
    const browser = await playwright.chromium.launch(launchOpts);
    const context = await browser.newContext();
    context.on("page", (p) => {
      p.on("dialog", (dialog) => dialog.accept().catch(() => {}));
    });
    const page = await context.newPage();
    page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
    try {
      for (const district of toPull) {
        console.log("pulling", district.label, "...");
        const raw = await pullDistrictWithRetry(page, district);
        results[district.label] = raw;
        const file = districtFile(district);
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(
          file,
          JSON.stringify(
            {
              district: raw.district,
              total: raw.total,
              approved: raw.approved,
              statuses: raw.statuses,
              tableStats: raw.tableStats,
              pulledAt,
              source: URL,
              projects: (raw.all || []).map(clean),
            },
            null,
            2,
          ),
        );
        console.log("wrote", file, "approved", raw.approved);
      }
    } finally {
      await browser.close();
    }
  } else {
    console.log("no district pulls requested (all skipped or --only empty)");
  }

  const merge = spawnSync(process.execPath, [path.join(__dirname, "merge-lists.js")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (merge.status !== 0) process.exit(merge.status || 1);

  const scope = spawnSync(process.execPath, [path.join(__dirname, "build-rera-2026-scope.js")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (scope.status !== 0) process.exit(scope.status || 1);

  const buckets = spawnSync(process.execPath, [path.join(__dirname, "build-rera-2026-buckets.js")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (buckets.status !== 0) process.exit(buckets.status || 1);

  console.log("done", { pulledAt, urban: results["Bengaluru Urban"]?.approved, rural: results["Bengaluru Rural"]?.approved });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
