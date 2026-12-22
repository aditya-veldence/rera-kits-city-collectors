// Rebuild lists/approved-2026.json from tg-enrich-progress.json (trusted when portal blocks bare fetch).
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");
const { registeredInYear } = require("./lib/tg-search-parse");
const { isProjectAllowed } = require("./lib/tg-project-filter");
const { listingKey } = require("./lib/tg-listing-key");

const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");
const PROGRESS = path.join(path.dirname(FILES.listings), "tg-enrich-progress.json");

function enrichRowForListing(listing, progress) {
  const byKey = progress.byKey || {};
  const byTgId = progress.byTgId || {};
  return byKey[listingKey(listing)] || byTgId[String(listing.tgId)];
}

function main() {
  ensureDataDirs();
  if (!fs.existsSync(PROGRESS)) {
    console.error("Missing", PROGRESS);
    process.exit(1);
  }
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  const progress = JSON.parse(fs.readFileSync(PROGRESS, "utf8"));

  const inScope = [];
  let emptyApproved = 0;
  for (const listing of listings) {
    const row = enrichRowForListing(listing, progress);
    if (!row?.approvedOn) {
      if (row && !row.error) emptyApproved += 1;
      continue;
    }
    if (!registeredInYear(row.approvedOn, YEAR)) continue;
    const merged = { ...listing, ...row, dateOfRegistration: row.approvedOn };
    if (!isProjectAllowed(merged)) continue;
    inScope.push(merged);
  }
  inScope.sort((a, b) => String(a.approvedOn).localeCompare(String(b.approvedOn)));

  fs.writeFileSync(
    FILES.approved2026,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        registrationYear: YEAR,
        filterField: "Approved Date (PrintPreview)",
        filterNote:
          "From tg-enrich-progress: Approved Date on PrintPreview in calendar year 2026. Not listing last_modified.",
        scope: "greater-hyderabad-2026",
        districtsIncluded: "From listings (Hyderabad metro belt when expanded)",
        listingsTotal: listings.length,
        emptyApprovedOnEnrich: emptyApproved,
        total: inScope.length,
        projects: inScope,
      },
      null,
      2,
    ),
  );
  console.log("wrote", FILES.approved2026, "total", inScope.length, "emptyApproved", emptyApproved);
}

main();