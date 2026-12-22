// Build lists/approved-2026.json from tg-listings (registration date on listing when present).
const fs = require("fs");
const { FILES } = require("./lib/tg-paths");
const { registeredInYear } = require("./lib/tg-search-parse");
const { isProjectAllowed, projectTypeName } = require("./lib/tg-project-filter");

const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");

function main() {
  if (!fs.existsSync(FILES.listings)) {
    console.error("Missing", FILES.listings, "— run pull-tg-rera-listings.js first.");
    process.exit(1);
  }
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  const all = listings.projects || [];

  const projects = [];
  let droppedType = 0;
  let missingDate = 0;

  for (const row of all) {
    if (!row.dateOfRegistration) {
      missingDate += 1;
      continue;
    }
    if (!registeredInYear(row.dateOfRegistration, YEAR)) continue;
    if (!isProjectAllowed(row)) {
      droppedType += 1;
      continue;
    }
    projects.push({
      ...row,
      approvedOn: row.dateOfRegistration,
    });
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
          "Only rows that already have Date of Registration on the search grid. Run enrich-tg-registration.js (next step) for the rest.",
        district: "Hyderabad",
        listingsTotal: all.length,
        missingDateOnListing: missingDate,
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
  console.log(
    "wrote",
    FILES.approved2026,
    "in-scope",
    projects.length,
    "missingDateOnListing",
    missingDate,
    "droppedByType",
    droppedType,
  );
  if (missingDate) {
    console.log("Next: implement enrich-tg-registration.js to open each project and read registration date.");
  }
}

main();