/**
 * Phase 2 — build target project list from portal listings.
 *
 * Scope profiles ( --profile= ):
 *   residential-2026     default — new residential only (was 45 UP / 66 GGM)
 *   all-2026             every project with 2026 registration signal (82 UP / ~69 GGM)
 *   all-listed           entire district listings (1665 UP / 1058 GGM) — slow archive
 *
 * Filters (env or flags):
 *   NCR_INCLUDE_COMMERCIAL=1  /  --commercial
 *   NCR_INCLUDE_MIXED=1       /  --mixed
 *   NCR_TARGET_YEAR=2026
 */
const fs = require("fs");
const {
  isHaryanaResidentialHeuristic,
  registrationYearUp,
  registrationYearHaryana,
  isUpProjectType,
} = require("./lib/ncr-residential");
const { parseHaryanaProjectType } = require("./lib/parse-haryana-project-type");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");

const TARGET_YEAR = Number(process.env.NCR_TARGET_YEAR || "2026");

function parseRegion() {
  const arg = process.argv.find((a) => a.startsWith("--region="))?.split("=")[1];
  return (arg || process.env.NCR_REGION || "up").toLowerCase();
}

function parseProfile() {
  return (
    process.argv.find((a) => a.startsWith("--profile="))?.split("=")[1] ||
    process.env.NCR_SCOPE_PROFILE ||
    "residential-2026"
  ).toLowerCase();
}

function typeFlags() {
  const profile = parseProfile();
  if (profile === "all-listed") {
    return { residential: true, commercial: true, mixed: true, skipYear: true };
  }
  if (profile === "all-2026") {
    return {
      residential: true,
      commercial: process.argv.includes("--commercial") || process.env.NCR_INCLUDE_COMMERCIAL === "1" || true,
      mixed: process.argv.includes("--mixed") || process.env.NCR_INCLUDE_MIXED === "1" || true,
      skipYear: false,
    };
  }
  return {
    residential: true,
    commercial: process.argv.includes("--commercial") || process.env.NCR_INCLUDE_COMMERCIAL === "1",
    mixed: process.argv.includes("--mixed") || process.env.NCR_INCLUDE_MIXED === "1",
    skipYear: false,
  };
}

function isHaryanaResidential(row) {
  if (row.haryanaSegment) {
    return (
      row.haryanaSegment === "residential_apartment" ||
      row.haryanaSegment === "residential_plotted" ||
      row.haryanaSegment === "residential_other"
    );
  }
  return isHaryanaResidentialHeuristic(row);
}

function scopeUp(projects, flags, profile) {
  return projects.filter((p) => {
    if (!flags.skipYear) {
      const y = registrationYearUp(p);
      if (y !== TARGET_YEAR) return false;
    }
    if (profile === "all-listed") return true;
    return isUpProjectType(p, flags);
  });
}

function scopeHaryana(projects, flags, profile) {
  return projects.filter((p) => {
    if (!flags.skipYear) {
      const y = registrationYearHaryana(p);
      if (y !== TARGET_YEAR) return false;
    }
    if (profile === "all-listed" || profile === "all-2026") return true;
    return isHaryanaResidential(p);
  });
}

function main() {
  const region = parseRegion();
  const profile = parseProfile();
  const flags = typeFlags();
  process.env.NCR_REGION = region;
  const { FILES } = filesForRegion(region);
  ensureRegionDirs(region);
  if (!fs.existsSync(FILES.listings)) {
    console.error(`Missing listings: ${FILES.listings}`);
    process.exit(1);
  }
  const all = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  let scoped;
  if (region === "up") scoped = scopeUp(all, flags, profile);
  else if (region === "haryana") scoped = scopeHaryana(all, flags, profile);
  else {
    console.error(`Scope not implemented for region: ${region}`);
    process.exit(1);
  }
  scoped.sort((a, b) => {
    const ka = a.rera || a.reraProjectId || "";
    const kb = b.rera || b.reraProjectId || "";
    return String(ka).localeCompare(String(kb));
  });

  const outName =
    profile === "residential-2026"
      ? "approved-2026.json"
      : profile === "all-2026"
        ? "approved-2026-all-types.json"
        : "approved-all-listed.json";
  const outPath = FILES.approved2026.replace(/approved-2026\.json$/, outName);
  const primaryPath = profile === "residential-2026" ? FILES.approved2026 : outPath;

  const out = {
    updatedAt: new Date().toISOString(),
    region,
    profile,
    targetYear: flags.skipYear ? null : TARGET_YEAR,
    typeFlags: flags,
    scopeNote: profile,
    listingsTotal: all.length,
    count: scoped.length,
    projects: scoped,
  };
  fs.writeFileSync(primaryPath, JSON.stringify(out, null, 2));
  if (profile !== "residential-2026") {
    console.log(`Also use: set NCR_TARGET_LIST=${outName} for fetch scripts`);
  }
  console.log(`${region} [${profile}]: ${scoped.length} of ${all.length} listing rows`);
  console.log(`→ ${primaryPath}`);
}

main();