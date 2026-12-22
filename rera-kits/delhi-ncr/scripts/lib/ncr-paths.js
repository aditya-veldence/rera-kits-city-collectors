const fs = require("fs");
const path = require("path");

const KIT_ROOT = path.join(__dirname, "..", "..");

/** D:\rera-data\delhi-ncr — override with NCR_DATA_ROOT */
const DATA_ROOT = path.resolve(process.env.NCR_DATA_ROOT || path.join("D:", "rera-data", "delhi-ncr"));

const TMP_DIR = path.resolve(process.env.NCR_TMP_DIR || path.join("D:", "rera-data", "tmp"));

/** up | haryana | delhi */
const REGION = (process.env.NCR_REGION || "up").toLowerCase();
const REGION_ROOT = path.join(DATA_ROOT, REGION);

const LISTS = path.join(REGION_ROOT, "lists");
const PROJECTS_2026 = path.join(REGION_ROOT, "projects-2026");

const REGION_FILES = {
  up: {
    listings: "up-listings.json",
    approved2026: "approved-2026.json",
    pullProgress: "up-pull-progress.json",
    fetchProgress: "up-fetch-progress.json",
  },
  haryana: {
    listings: "haryana-listings.json",
    approved2026: "approved-2026.json",
    pullProgress: "haryana-pull-progress.json",
    fetchProgress: "haryana-fetch-progress.json",
  },
  delhi: {
    listings: "delhi-listings.json",
    approved2026: "approved-2026.json",
    pullProgress: "delhi-pull-progress.json",
    fetchProgress: "delhi-fetch-progress.json",
  },
};

function filesForRegion(region = REGION) {
  const names = REGION_FILES[region] || REGION_FILES.up;
  const root = path.join(DATA_ROOT, region);
  const lists = path.join(root, "lists");
  const out = {};
  for (const [k, v] of Object.entries(names)) {
    out[k] = path.join(lists, v);
  }
  return { REGION_ROOT: root, LISTS: lists, PROJECTS_2026: path.join(root, "projects-2026"), FILES: out };
}

const { FILES } = filesForRegion(REGION);

function ensureRegionDirs(region = REGION) {
  const { LISTS: listDir, PROJECTS_2026: projDir } = filesForRegion(region);
  fs.mkdirSync(listDir, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });
}

function projectSlug(name, id) {
  const s = String(name || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${id}-${s || "project"}`;
}

function resolveApprovedList(region = REGION) {
  const { LISTS, FILES } = filesForRegion(region);
  const custom = process.env.NCR_TARGET_LIST;
  if (custom) {
    const p = path.isAbsolute(custom)
      ? custom
      : path.join(LISTS, custom);
    if (fs.existsSync(p)) return p;
  }
  return FILES.approved2026;
}

function projectDir(listing, projectId, region) {
  const reg = (region || listing?.region || process.env.NCR_REGION || REGION).toLowerCase();
  const { PROJECTS_2026: projRoot } = filesForRegion(reg);
  const id = String(projectId || listing?.projectId || listing?.reraId || listing?.rera || "0")
    .replace(/[^\w/-]+/g, "")
    .slice(0, 40);
  const slug = projectSlug(listing?.project || listing?.name, id.replace(/\//g, "-"));
  const seg = listing?.districtKey ? path.join(projRoot, listing.districtKey) : projRoot;
  return path.join(seg, slug);
}

module.exports = {
  KIT_ROOT,
  DATA_ROOT,
  TMP_DIR,
  REGION,
  REGION_ROOT,
  LISTS,
  PROJECTS_2026,
  FILES,
  filesForRegion,
  ensureRegionDirs,
  projectSlug,
  projectDir,
  resolveApprovedList,
};