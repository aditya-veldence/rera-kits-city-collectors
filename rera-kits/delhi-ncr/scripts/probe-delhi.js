/** Discovery — Delhi RERA public project list URL (unstable from this network). */
const fs = require("fs");
const path = require("path");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");

ensureRegionDirs("delhi");
const { LISTS } = filesForRegion("delhi");
const out = path.join(LISTS, "delhi-probe.json");

const CANDIDATES = [
  "https://rera.delhi.gov.in/",
  "https://www.rera.delhi.gov.in/",
  "https://rera.delhi.gov.in/search_project",
  "https://rera.delhi.gov.in/registered-projects",
  "https://rera.delhi.gov.in/project-list",
];

(async () => {
  const results = [];
  for (const url of CANDIDATES) {
    let row = { url, ok: false };
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(15000),
      });
      row.status = res.status;
      row.finalUrl = res.url;
      const text = await res.text();
      row.bytes = text.length;
      row.ok = res.ok;
      row.hasProjectTable = /registered|project name|RERA/i.test(text);
    } catch (e) {
      row.error = e.message;
    }
    results.push(row);
    console.log(row);
  }
  fs.writeFileSync(
    out,
    JSON.stringify({ probedAt: new Date().toISOString(), results }, null, 2),
  );
  console.log("\nWrote", out);
})();