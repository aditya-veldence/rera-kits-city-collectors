/**
 * Phase 1 — UP-RERA listings for Noida (Gautam Buddha nagar) + Ghaziabad.
 * Single GET per district; no CAPTCHA on district-wise list.
 */
const fs = require("fs");
const path = require("path");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");
const { parseUpDistrictHtml } = require("./lib/up-list-parse");

process.env.NCR_REGION = "up";
const { FILES, LISTS } = filesForRegion("up");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";
const DELAY_MS = Number(process.env.NCR_DELAY_MS || "800");

const districtsPath = path.join(__dirname, "..", "lists", "up-districts.json");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchDistrict(portalName, districtKey) {
  const url =
    "https://www.up-rera.in/frm_allprojectdistrictwise.aspx?districtname=" +
    encodeURIComponent(portalName);
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" } });
  if (!res.ok) throw new Error(`${portalName}: HTTP ${res.status}`);
  const html = await res.text();
  return parseUpDistrictHtml(html, districtKey);
}

function mainDistricts(config) {
  const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1]?.trim();
  let list = config.districts || [];
  if (only) list = list.filter((d) => d.key === only || d.portalName === only);
  return list;
}

async function main() {
  ensureRegionDirs("up");
  const config = JSON.parse(fs.readFileSync(districtsPath, "utf8"));
  const districts = mainDistricts(config);
  const byRera = {};
  const progress = { districts: {}, pulledAt: new Date().toISOString() };

  for (const d of districts) {
    console.log(`\nUP-RERA — ${d.portalName} (${d.key})…`);
    const rows = await fetchDistrict(d.portalName, d.key);
    progress.districts[d.key] = { count: rows.length, portalName: d.portalName };
    for (const row of rows) {
      byRera[row.rera] = { ...row, cities: d.cities };
    }
    console.log(`  ${rows.length} projects`);
    await sleep(DELAY_MS);
  }

  const projects = Object.values(byRera).sort((a, b) => String(a.rera).localeCompare(String(b.rera)));
  fs.writeFileSync(
    FILES.listings,
    JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        portal: "up-rera",
        districts: districts.map((d) => d.key),
        count: projects.length,
        projects,
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(FILES.pullProgress, JSON.stringify(progress, null, 2));
  console.log(`\nWrote ${projects.length} projects → ${FILES.listings}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});