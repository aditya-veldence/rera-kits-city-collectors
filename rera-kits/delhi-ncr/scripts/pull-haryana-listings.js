/**
 * Phase 1 — HARERA Gurugram registered projects (district id 2, page size 1000).
 */
const fs = require("fs");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");
const { parseHaryanaRegisteredProjectsHtml } = require("./lib/haryana-list-parse");

process.env.NCR_REGION = "haryana";
const { FILES } = filesForRegion("haryana");

const LIST_URL = "https://haryanarera.gov.in/admincontrol/registered_projects/2/1000";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36";

async function main() {
  ensureRegionDirs("haryana");
  console.log("HARERA Gurugram — pulling registered projects list…");
  const res = await fetch(LIST_URL, { headers: { "User-Agent": UA, Accept: "text/html" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const projects = parseHaryanaRegisteredProjectsHtml(html);
  const payload = {
    updatedAt: new Date().toISOString(),
    portal: "harera-gurugram",
    sourceUrl: LIST_URL,
    count: projects.length,
    projects,
  };
  fs.writeFileSync(FILES.listings, JSON.stringify(payload, null, 2));
  fs.writeFileSync(
    FILES.pullProgress,
    JSON.stringify({ pulledAt: payload.updatedAt, count: projects.length }, null, 2),
  );
  console.log(`Wrote ${projects.length} projects → ${FILES.listings}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});