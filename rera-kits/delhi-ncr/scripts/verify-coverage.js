/**
 * Reconcile: listings scope ↔ on-disk projects ↔ fetch progress.
 * Cannot prove 100% portal completeness without portal ground-truth export;
 * this reports gaps in *our* pipeline for a given scope profile.
 */
const fs = require("fs");
const path = require("path");
const { filesForRegion, resolveApprovedList } = require("./lib/ncr-paths");
const {
  registrationYearFromUpRera,
  registrationYearHaryana,
  isUpProjectType,
  isHaryanaResidentialHeuristic,
} = require("./lib/ncr-residential");

const TARGET = Number(process.env.NCR_TARGET_YEAR || "2026");

function readJson(p) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
}

function walkDirs(root, filename) {
  const found = new Set();
  if (!fs.existsSync(root)) return found;
  function walk(d) {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name === filename) found.add(d);
    }
  }
  walk(root);
  return found;
}

function projectKey(region, row) {
  if (region === "up") return row.rera;
  return String(row.projectId);
}

function diskKeyFromApproved(region, row) {
  const id = region === "up" ? row.reraId : row.projectId;
  const slug = String(row.project || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50);
  const prefix = `${id}-${slug}`;
  const sub = region === "up" && row.districtKey ? path.join(row.districtKey, prefix) : prefix;
  return sub.replace(/\\/g, "/");
}

function verifyRegion(region, profile) {
  process.env.NCR_REGION = region;
  if (profile === "all-2026") process.env.NCR_TARGET_LIST = "approved-2026-all-types.json";
  else process.env.NCR_TARGET_LIST = "approved-2026.json";
  const { FILES, PROJECTS_2026 } = filesForRegion(region);
  const listings = readJson(FILES.listings)?.projects || [];
  const targetPath = resolveApprovedList(region);
  const approved = readJson(targetPath)?.projects || [];
  const progress = readJson(FILES.fetchProgress)?.done || {};

  const listing2026 = listings.filter((p) => {
    if (region === "up") return registrationYearFromUpRera(p.rera) === TARGET;
    return registrationYearHaryana(p) === TARGET;
  });

  const detailFile = region === "up" ? "registration-details.html" : "form-a-preview.html";
  const diskDirs = walkDirs(PROJECTS_2026, path.join("extract", detailFile));

  const missingWave1 = [];
  const missingWave2 = [];
  const noDisk = [];

  for (const row of approved) {
    const key = projectKey(region, row);
    const prog = progress[key] || {};
    const expectedRel = diskKeyFromApproved(region, row);
    const onDisk = [...diskDirs].some((d) => d.replace(/\\/g, "/").includes(expectedRel.split("/").pop()));
    if (!onDisk) noDisk.push({ key, project: row.project });
    if (!prog.wave1) missingWave1.push({ key, project: row.project });
    if (!prog.wave2 && region === "haryana") missingWave2.push({ key, project: row.project });
    if (region === "up" && !prog.wave2 && prog.wave1) {
      const manifest = path.join(
        PROJECTS_2026,
        expectedRel.replace(/\//g, path.sep),
        "extract",
        "uploaded-documents.json",
      );
      const m = readJson(manifest);
      const saved =
        m?.filter((x) => x.bytes || (!x.error && x.path && fs.existsSync(x.path))).length || 0;
      if (saved === 0 && m?.length) missingWave2.push({ key, project: row.project, note: "UP PDFs failed" });
    }
  }

  const inListNotScoped =
    region === "up"
      ? listing2026.filter(
          (p) =>
            !approved.find((a) => a.rera === p.rera) &&
            isUpProjectType(p, { residential: true, commercial: true, mixed: true }),
        )
      : listing2026.filter(
          (p) => !approved.find((a) => String(a.projectId) === String(p.projectId)),
        );

  const upNoSuffix = region === "up" ? listings.filter((p) => !registrationYearFromUpRera(p.rera)).length : 0;

  return {
    region,
    profile,
    targetList: path.basename(targetPath),
    listingsTotal: listings.length,
    listingRowsWithYear2026OnList: listing2026.length,
    approvedScopeCount: approved.length,
    onDiskDetailHtml: diskDirs.size,
    progressWave1Done: Object.values(progress).filter((p) => p.wave1).length,
    progressWave2Done: Object.values(progress).filter((p) => p.wave2).length,
    gaps: {
      approvedMissingWave1: missingWave1.length,
      approvedMissingWave2: missingWave2.length,
      approvedMissingOnDisk: noDisk.length,
      listing2026NotInApproved: inListNotScoped.length,
      listing2026NotInApprovedSample: inListNotScoped.slice(0, 10).map((p) =>
        region === "up" ? { rera: p.rera, project: p.project, type: p.projectType } : { project: p.project, id: p.projectId },
      ),
    },
    upListingRowsUnknownYear: upNoSuffix,
    certainty: {
      captureCompleteness:
        inListNotScoped.length === 0 && missingWave1.length === 0
          ? "PASS for list-based 2026 scope"
          : "FAIL or INCOMPLETE — see gaps",
      detailCompleteness:
        region === "haryana"
          ? missingWave1.length === 0 && missingWave2.length === 0
            ? "PASS wave1+2 for approved list"
            : "INCOMPLETE"
          : missingWave1.length === 0
            ? "PASS wave1; UP PDFs not guaranteed (legacy host)"
            : "INCOMPLETE",
      portalGroundTruth:
        "NOT PROVABLE from listing HTML alone — UP has " +
        upNoSuffix +
        " rows without /MM/YYYY suffix; possible 2026 regs hidden until detail enrich",
    },
    sampleMissingWave1: missingWave1.slice(0, 8),
    sampleMissingWave2: missingWave2.slice(0, 8),
  };
}

function main() {
  const regions = ["up", "haryana"];
  const report = {
    generatedAt: new Date().toISOString(),
    targetYear: TARGET,
    regions: {},
  };
  for (const r of regions) {
    report.regions[r] = {
      residential2026: verifyRegion(r, "residential-2026"),
      allTypes2026: verifyRegion(r, "all-2026"),
    };
  }
  const out = path.join(
    process.env.NCR_DATA_ROOT || path.join("D:", "rera-data", "delhi-ncr"),
    "lists",
    "coverage-verification.json",
  );
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log("\nWrote", out);
}

main();