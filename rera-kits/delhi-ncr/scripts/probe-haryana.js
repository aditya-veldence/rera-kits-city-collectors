const fs = require("fs");
const path = require("path");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");
const { parseHaryanaRegisteredProjectsHtml } = require("./lib/haryana-list-parse");
const {
  registrationYearFromHaryanaCert,
  isHaryanaResidentialHeuristic,
} = require("./lib/ncr-residential");

ensureRegionDirs("haryana");
const { LISTS } = filesForRegion("haryana");
const out = path.join(LISTS, "haryana-probe-sample.json");
const URL = "https://haryanarera.gov.in/admincontrol/registered_projects/2/1000";

(async () => {
  const html = await (await fetch(URL)).text();
  const rows = parseHaryanaRegisteredProjectsHtml(html);
  const y2026 = rows.filter(
    (r) => registrationYearFromHaryanaCert(r.registrationCertificate) === 2026,
  );
  const res2026 = y2026.filter(isHaryanaResidentialHeuristic);
  const payload = {
    probedAt: new Date().toISOString(),
    total: rows.length,
    certYear2026: y2026.length,
    residentialHeuristic2026: res2026.length,
    examples: res2026.slice(0, 5),
  };
  fs.writeFileSync(out, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify(payload, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});