/**
 * Attach haryanaSegment / isResidential from Form A HTML (field-based) on listings.
 */
const fs = require("fs");
const path = require("path");
const { filesForRegion, projectDir } = require("./lib/ncr-paths");
const { parseHaryanaProjectType } = require("./lib/parse-haryana-project-type");

const { FILES, PROJECTS_2026 } = filesForRegion("haryana");
const OUT = path.join(path.dirname(FILES.listings), "haryana-project-types.json");

function main() {
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  const byId = {};
  let fromDisk = 0;
  for (const row of listings.projects) {
    const dir = projectDir({ ...row, region: "haryana" }, row.projectId, "haryana");
    const form = path.join(dir, "extract", "form-a-preview.html");
    if (!fs.existsSync(form)) continue;
    const html = fs.readFileSync(form, "utf8");
    const t = parseHaryanaProjectType(html);
    byId[row.projectId] = t;
    row.haryanaSegment = t.segment;
    row.isResidentialField = t.isResidential;
    fromDisk += 1;
  }
  listings.haryanaTypesAt = new Date().toISOString();
  fs.writeFileSync(FILES.listings, JSON.stringify(listings, null, 2));
  fs.writeFileSync(
    OUT,
    JSON.stringify({ updatedAt: new Date().toISOString(), count: fromDisk, byId }, null, 2),
  );
  console.log(`Typed ${fromDisk} projects from Form A on disk → ${OUT}`);
}

main();