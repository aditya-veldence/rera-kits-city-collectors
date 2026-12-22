/** Re-apply Form C enrich fields after a fresh pull wiped them. */
const fs = require("fs");
const path = require("path");
const { filesForRegion } = require("./lib/ncr-paths");

const { FILES } = filesForRegion("up");
const ENRICH = path.join(path.dirname(FILES.listings), "up-registration-enrich.json");

if (!fs.existsSync(ENRICH)) {
  console.log("No enrich file — skip");
  process.exit(0);
}
const enrich = JSON.parse(fs.readFileSync(ENRICH, "utf8")).done || {};
const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
let n = 0;
for (const row of listings.projects || []) {
  const e = enrich[row.rera];
  if (!e || e.error || e.registrationYear == null) continue;
  row.registrationDate = e.registrationDate;
  row.registrationYearEnriched = e.registrationYear;
  if (e.projectTypeFromCert) row.projectTypeEnriched = e.projectTypeFromCert;
  n += 1;
}
listings.mergedEnrichAt = new Date().toISOString();
fs.writeFileSync(FILES.listings, JSON.stringify(listings, null, 2));
console.log(`Merged enrich onto ${n} listing rows`);