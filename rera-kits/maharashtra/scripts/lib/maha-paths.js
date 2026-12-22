const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
/** MAHA_REGION=pune keeps Pune lists and project folders under ROOT/pune; Mumbai stays at ROOT. */
const REGION = (process.env.MAHA_REGION || "mumbai").toLowerCase();
const REGION_ROOT = REGION === "mumbai" ? ROOT : path.join(ROOT, REGION);
const LISTS = path.join(REGION_ROOT, "lists");
const PROJECTS = path.join(REGION_ROOT, "projects");
/** Projects with Date of Registration in 2026 are archived separately. */
const PROJECTS_2026 = path.join(REGION_ROOT, "projects-2026");

const FILES = {
  listings: path.join(LISTS, "maha-listings.json"),
  pullProgress: path.join(LISTS, "maha-pull-progress.json"),
  enrichProgress: path.join(LISTS, "maha-enrich-progress.json"),
  approved2026: path.join(LISTS, "approved-2026.json"),
  fetchProgress: path.join(LISTS, "maha-fetch-progress.json"),
  detailsFetchProgress: path.join(LISTS, "maha-details-fetch-progress.json"),
  detailsIndex: path.join(LISTS, "maha-details-index.jsonl"),
  apiCatalog: path.join(LISTS, "maha-public-api-catalog.json"),
};

function projectSlug(name, viewId) {
  const s = String(name || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${viewId}-${s || "project"}`;
}

let approved2026Ids = null;
function isRegistered2026(listing, id) {
  const reg = String(listing?.dateOfRegistration || "");
  if (reg.startsWith("2026")) return true;
  if (reg) return false;
  if (!approved2026Ids) {
    approved2026Ids = new Set();
    if (fs.existsSync(FILES.approved2026)) {
      const list = JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || [];
      list.forEach((p) => approved2026Ids.add(String(p.viewId)));
    }
  }
  return approved2026Ids.has(id);
}

function projectDir(listing, viewId) {
  const id = String(viewId || listing?.viewId || "");
  const base = isRegistered2026(listing, id) ? PROJECTS_2026 : PROJECTS;
  return path.join(base, projectSlug(listing?.project, id));
}

module.exports = { ROOT, REGION, REGION_ROOT, LISTS, PROJECTS, PROJECTS_2026, FILES, projectSlug, projectDir };
