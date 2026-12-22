/**
 * Compare full portal listings vs our 2026 residential scope — shows what we filter out.
 */
const fs = require("fs");
const path = require("path");
const {
  isUpResidential,
  isHaryanaResidentialHeuristic,
  registrationYearFromUpRera,
  registrationYearFromHaryanaCert,
} = require("./lib/ncr-residential");
const { filesForRegion } = require("./lib/ncr-paths");

const TARGET = Number(process.env.NCR_TARGET_YEAR || "2026");

function loadListings(region) {
  const { FILES } = filesForRegion(region);
  return JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
}

function summarizeUp(projects) {
  const byYear = {};
  const byType = {};
  for (const p of projects) {
    const y = registrationYearFromUpRera(p.rera) || "no-suffix";
    byYear[y] = (byYear[y] || 0) + 1;
    const t = p.projectType || "?";
    byType[t] = (byType[t] || 0) + 1;
  }
  const y2026 = projects.filter((p) => registrationYearFromUpRera(p.rera) === TARGET);
  const res2026 = y2026.filter(isUpResidential);
  const nonRes2026 = y2026.filter((p) => !isUpResidential(p));
  const resOtherYears = projects.filter(
    (p) => registrationYearFromUpRera(p.rera) !== TARGET && isUpResidential(p),
  );
  return {
    total: projects.length,
    byRegistrationYearSuffix: byYear,
    byProjectType: byType,
    [`year${TARGET}_all`]: y2026.length,
    [`year${TARGET}_residential`]: res2026.length,
    [`year${TARGET}_excluded_non_residential`]: nonRes2026.length,
    excludedNonResidential2026: nonRes2026.slice(0, 15).map((p) => ({
      rera: p.rera,
      project: p.project,
      type: p.projectType,
    })),
    residentialOtherYears: resOtherYears.length,
    noRegistrationSuffix: projects.filter((p) => !registrationYearFromUpRera(p.rera)).length,
  };
}

function summarizeHaryana(projects) {
  const byYear = {};
  for (const p of projects) {
    const y = registrationYearFromHaryanaCert(p.registrationCertificate) || "no-cert";
    byYear[y] = (byYear[y] || 0) + 1;
  }
  const y2026 = projects.filter((p) => registrationYearFromHaryanaCert(p.registrationCertificate) === TARGET);
  const res2026 = y2026.filter(isHaryanaResidentialHeuristic);
  const heurOut2026 = y2026.filter((p) => !isHaryanaResidentialHeuristic(p));
  return {
    total: projects.length,
    byCertYear: byYear,
    [`year${TARGET}_all`]: y2026.length,
    [`year${TARGET}_residential_heuristic`]: res2026.length,
    [`year${TARGET}_excluded_by_name_heuristic`]: heurOut2026.length,
    excludedByName2026: heurOut2026.map((p) => ({
      cert: p.registrationCertificate,
      project: p.project,
    })),
    gurugramOnly: projects.filter((p) => /gurugram/i.test(p.district || "")).length,
  };
}

function main() {
  const out = { generatedAt: new Date().toISOString(), targetYear: TARGET };
  for (const [region, fn] of [
    ["up", summarizeUp],
    ["haryana", summarizeHaryana],
  ]) {
    const { FILES } = filesForRegion(region);
    if (!fs.existsSync(FILES.listings)) {
      out[region] = { error: "no listings" };
      continue;
    }
    out[region] = fn(loadListings(region));
    if (fs.existsSync(FILES.approved2026)) {
      out[region].approved2026FileCount = JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).count;
    }
  }
  const reportPath = path.join(
    filesForRegion("up").REGION_ROOT,
    "..",
    "lists",
    "scope-audit.json",
  );
  const listDir = path.dirname(reportPath);
  fs.mkdirSync(listDir, { recursive: true });
  const realPath = path.join(
    process.env.NCR_DATA_ROOT || path.join("D:", "rera-data", "delhi-ncr"),
    "lists",
    "scope-audit.json",
  );
  fs.mkdirSync(path.dirname(realPath), { recursive: true });
  fs.writeFileSync(realPath, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  console.log("\nWrote", realPath);
}

main();