const fs = require("fs");
const path = require("path");

/** Kit folder (scripts, package.json, shipped config). */
const KIT_ROOT = path.join(__dirname, "..", "..");

/**
 * Large outputs: listings, progress, projects-2026, PDFs.
 * Override with TG_DATA_ROOT (e.g. D:\rera-data\hyderabad).
 */
const DATA_ROOT = path.resolve(
  process.env.TG_DATA_ROOT || path.join("D:", "rera-data", "hyderabad"),
);

/** CAPTCHA PNG scratch — defaults next to data, not C:\Users\...\AppData\Temp */
const TMP_DIR = path.resolve(process.env.TG_TMP_DIR || path.join(DATA_ROOT, "tmp"));

const LISTS = path.join(DATA_ROOT, "lists");
const PROJECTS_2026 = path.join(DATA_ROOT, "projects-2026");

const FILES = {
  listings: path.join(LISTS, "tg-listings.json"),
  pullProgress: path.join(LISTS, "tg-pull-progress.json"),
  approved2026: path.join(LISTS, "approved-2026.json"),
  probeSample: path.join(LISTS, "tg-probe-sample.json"),
  alerts: path.join(LISTS, "tg-alerts.log"),
};

const SEARCH_URL = "https://rerait.telangana.gov.in/SearchList/Search";

const SHIPPED = {
  projectFilter: path.join(KIT_ROOT, "lists", "tg-project-filter.json"),
};

function ensureDataDirs() {
  fs.mkdirSync(LISTS, { recursive: true });
  fs.mkdirSync(PROJECTS_2026, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const destFilter = path.join(LISTS, "tg-project-filter.json");
  if (fs.existsSync(SHIPPED.projectFilter) && !fs.existsSync(destFilter)) {
    fs.copyFileSync(SHIPPED.projectFilter, destFilter);
  }
}

function projectDir(listing, projectId) {
  const slug = String(listing.slug || listing.projectSlug || "project").replace(/[^\w-]+/g, "-");
  return path.join(PROJECTS_2026, `${projectId}-${slug}`);
}

module.exports = {
  KIT_ROOT,
  DATA_ROOT,
  TMP_DIR,
  ROOT: DATA_ROOT,
  LISTS,
  PROJECTS_2026,
  FILES,
  SEARCH_URL,
  SHIPPED,
  ensureDataDirs,
  projectDir,
};