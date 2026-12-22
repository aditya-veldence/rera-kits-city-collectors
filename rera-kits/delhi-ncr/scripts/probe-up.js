const fs = require("fs");
const path = require("path");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");
const { parseUpDistrictHtml } = require("./lib/up-list-parse");
const { registrationYearFromUpRera, isUpResidential } = require("./lib/ncr-residential");

ensureRegionDirs("up");
const { LISTS } = filesForRegion("up");
const out = path.join(LISTS, "up-probe-sample.json");

const districts = [
  { key: "ghaziabad", portalName: "Ghaziabad" },
  { key: "noida", portalName: "Gautam Buddha nagar" },
];

(async () => {
  const sample = {};
  for (const d of districts) {
    const url =
      "https://www.up-rera.in/frm_allprojectdistrictwise.aspx?districtname=" +
      encodeURIComponent(d.portalName);
    const html = await (await fetch(url)).text();
    const rows = parseUpDistrictHtml(html, d.key);
    const y2026 = rows.filter(
      (r) => registrationYearFromUpRera(r.rera) === 2026 && isUpResidential(r),
    );
    sample[d.key] = {
      total: rows.length,
      residential2026: y2026.length,
      examples: y2026.slice(0, 5),
    };
  }
  fs.writeFileSync(out, JSON.stringify({ probedAt: new Date().toISOString(), sample }, null, 2));
  console.log("Wrote", out);
  console.log(JSON.stringify(sample, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});