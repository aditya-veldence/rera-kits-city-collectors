const fs = require("fs");
const path = require("path");
const { FILES, SHIPPED } = require("./tg-paths");

function filterPath() {
  const inData = path.join(path.dirname(FILES.listings), "tg-project-filter.json");
  if (require("fs").existsSync(inData)) return inData;
  return SHIPPED.projectFilter;
}

function loadFilter() {
  const FILTER_PATH = filterPath();
  if (!fs.existsSync(FILTER_PATH)) return { excludeTypes: [] };
  return JSON.parse(fs.readFileSync(FILTER_PATH, "utf8"));
}

function projectTypeName(row) {
  return String(row.projectType || row._raw?.project_type || row._raw?.type || "").trim();
}

function isProjectAllowed(row) {
  const exclude = loadFilter().excludeTypes || [];
  const t = projectTypeName(row);
  if (!t) return true;
  return !exclude.some((x) => t.toLowerCase() === String(x).toLowerCase());
}

module.exports = { isProjectAllowed, projectTypeName, loadFilter };