/**
 * Compare previous approved-2026 snapshot to freshly built scope; write new projects since last run.
 */
const fs = require("fs");
const path = require("path");
const { filesForRegion } = require("./lib/ncr-paths");
const { registrationYearUp, registrationYearHaryana } = require("./lib/ncr-residential");

const DELTA_DIR = path.join(
  process.env.NCR_DATA_ROOT || path.join("D:", "rera-data", "delhi-ncr"),
  "lists",
);

function key(region, row) {
  return region === "up" ? row.rera : String(row.projectId);
}

function snapshotPrev(region) {
  const { FILES } = filesForRegion(region);
  const prevPath = FILES.approved2026;
  if (!fs.existsSync(prevPath)) return { projects: [] };
  const raw = JSON.parse(fs.readFileSync(prevPath, "utf8"));
  return { projects: raw.projects || [], path: prevPath, updatedAt: raw.updatedAt };
}

function listingNew2026(region, listings) {
  const projects = listings.projects || [];
  const { FILES } = filesForRegion(region);
  let prevKeys = new Set();
  if (fs.existsSync(FILES.approved2026)) {
    prevKeys = new Set(
      (JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || []).map((p) => key(region, p)),
    );
  }
  const inList = projects.filter((p) =>
    region === "up" ? registrationYearUp(p) === 2026 : registrationYearHaryana(p) === 2026,
  );
  return inList.filter((p) => !prevKeys.has(key(region, p)));
}

function main() {
  const out = { generatedAt: new Date().toISOString(), regions: {} };
  for (const region of ["up", "haryana"]) {
    const { FILES } = filesForRegion(region);
    const prev = snapshotPrev(region);
    const backupPath = path.join(DELTA_DIR, `${region}-approved-2026.prev.json`);
    if (prev.projects.length && fs.existsSync(prev.path)) {
      fs.copyFileSync(prev.path, backupPath);
    }
    const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
    const newFromList = listingNew2026(region, listings);
    out.regions[region] = {
      listingsTotal: listings.count || listings.projects?.length,
      previousApprovedCount: prev.projects.length,
      previousApprovedAt: prev.updatedAt || null,
      newOnPortal2026: newFromList.length,
      newProjects: newFromList,
    };
  }
  const deltaPath = path.join(DELTA_DIR, "listing-delta-since-last-run.json");
  fs.writeFileSync(deltaPath, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  console.log("\nWrote", deltaPath);
}

main();