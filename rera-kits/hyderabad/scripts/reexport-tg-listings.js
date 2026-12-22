// Write tg-listings.json from tg-pull-progress.json byRera (url-keyed rows).
const fs = require("fs");
const { districtsFromEnv } = require("./lib/tg-districts");
const { projectTypesFromEnv } = require("./lib/tg-pull-scope");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");

const PROGRESS = FILES.pullProgress;

function main() {
  ensureDataDirs();
  if (!fs.existsSync(PROGRESS)) {
    console.error("Missing", PROGRESS);
    process.exit(1);
  }
  const progress = JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
  const progressCount = Object.keys(progress.byRera || {}).length;
  if (fs.existsSync(FILES.listings)) {
    const existing = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
    const existingTotal = existing.total ?? (existing.projects || []).length;
    if (existingTotal > progressCount) {
      console.error(
        `Refusing reexport: tg-listings.json has ${existingTotal} rows but tg-pull-progress.json has ${progressCount}. ` +
          "Re-run listing pull or repair progress before reexport.",
      );
      process.exit(1);
    }
  }
  const projects = Object.values(progress.byRera || {}).sort((a, b) =>
    String(a.searchDistrict || a.districtLabel || "").localeCompare(
      String(b.searchDistrict || b.districtLabel || ""),
    ),
  );
  fs.writeFileSync(
    FILES.listings,
    JSON.stringify(
      {
        pulledAt: new Date().toISOString(),
        scope: progress.scope || "greater-hyderabad",
        districts: districtsFromEnv().map((d) => d.label),
        projectTypeFilter: projectTypesFromEnv(),
        total: projects.length,
        projects,
      },
      null,
      2,
    ),
  );
  console.log("wrote", FILES.listings, "total", projects.length);
}

main();