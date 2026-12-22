const path = require("path");

const MONTH_NAMES = [
  "",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function slug(project, id) {
  const name = String(project || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${id}-${name || "project"}`;
}

function parseApprovedOn(approvedOn) {
  const s = String(approvedOn || "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return { year: m[1], month: m[2], day: m[3], iso: `${m[1]}-${m[2]}-${m[3]}` };
  }
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) {
    return { year: m[3], month: m[2], day: m[1], iso: `${m[3]}-${m[2]}-${m[1]}` };
  }
  return null;
}

function monthFolderName(parts) {
  const mm = parts.month;
  const monthLabel = MONTH_NAMES[Number(mm)] || mm;
  return `${mm}-${monthLabel}`;
}

/** Relative path under projects-2026/: <MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/ (siblings share the date folder). */
function projectFolderRel(project) {
  const id = String(project.tgId || project.rera || "0");
  const base = slug(project.project, id);
  const parts = parseApprovedOn(project.approvedOn || project.dateOfRegistration);
  if (!parts) return path.join("undated", base).replace(/\\/g, "/");
  return `${monthFolderName(parts)}/${parts.iso}/${base}`.replace(/\\/g, "/");
}

function projectFolderAbs(projectsRoot, project) {
  return path.join(projectsRoot, ...projectFolderRel(project).split("/"));
}

const MONTH_DIR_RE = /^\d{2}-(january|february|march|april|may|june|july|august|september|october|november|december)$/i;

function isMonthFolderName(name) {
  return MONTH_DIR_RE.test(String(name || ""));
}

module.exports = {
  slug,
  parseApprovedOn,
  monthFolderName,
  isMonthFolderName,
  projectFolderRel,
  projectFolderAbs,
  MONTH_NAMES,
};