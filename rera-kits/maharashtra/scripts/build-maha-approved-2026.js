// Build lists/approved-2026.json from listings + enrich progress (Date of Registration filter).
const fs = require("fs");
const { DISTRICTS } = require("./lib/maha-districts");
const { registeredInYear } = require("./lib/maha-search-parse");
const { FILES } = require("./lib/maha-paths");
const { isProjectAllowed, projectTypeName } = require("./lib/maha-project-filter");

const YEAR = Number(process.env.MAHA_APPROVAL_YEAR || "2026");

function main() {
  if (!fs.existsSync(FILES.listings)) {
    console.error("Missing", FILES.listings, "— run pull-maha-rera-listings.js first.");
    process.exit(1);
  }
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  const all = listings.projects || [];
  const enrich = fs.existsSync(FILES.enrichProgress)
    ? JSON.parse(fs.readFileSync(FILES.enrichProgress, "utf8"))
    : { byViewId: {} };
  const byView = enrich.byViewId || {};

  const projects = [];
  let droppedType = 0;
  for (const row of all) {
    const id = String(row.viewId || "");
    const e = byView[id];
    if (!e?.dateOfRegistration) continue;
    if (!registeredInYear(e.dateOfRegistration, YEAR)) continue;
    const project = {
      ...row,
      dateOfRegistration: e.dateOfRegistration,
      dateOfRegistrationDisplay: e.dateOfRegistrationDisplay || "",
      approvedOn: e.dateOfRegistration,
      listingLastModified: row.lastModified,
      generalDetails: e.generalDetails || {},
      enrichedAt: e.enrichedAt,
    };
    if (!isProjectAllowed(project)) {
      droppedType += 1;
      continue;
    }
    projects.push(project);
  }

  projects.sort((a, b) => String(a.dateOfRegistration).localeCompare(String(b.dateOfRegistration)));

  fs.writeFileSync(
    FILES.approved2026,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        registrationYear: YEAR,
        filterField: "dateOfRegistration",
        filterNote:
          "Projects whose Date of Registration falls in the registration year. Commercial and Plotted are excluded (lists/maha-project-filter.json).",
        districts: DISTRICTS.map((d) => d.label),
        listingsTotal: all.length,
        enrichedTotal: Object.keys(byView).length,
        droppedByType: droppedType,
        total: projects.length,
        typeCounts: projects.reduce((acc, p) => {
          const t = projectTypeName(p) || "?";
          acc[t] = (acc[t] || 0) + 1;
          return acc;
        }, {}),
        projects,
      },
      null,
      2,
    ),
  );
  console.log("wrote", FILES.approved2026, "total", projects.length, "droppedByType", droppedType);
}

main();
