/** Shared project-type filter (lists/maha-project-filter.json). */
const fs = require("fs");
const path = require("path");
const { ROOT } = require("./maha-paths");

const FILTER_FILE = path.join(ROOT, "lists", "maha-project-filter.json");

function loadFilter() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILTER_FILE, "utf8"));
    return {
      dropTypes: new Set((raw.dropTypes || []).map(String)),
    };
  } catch {
    return { dropTypes: new Set() };
  }
}

const filter = loadFilter();

function projectTypeName(row) {
  return String(row?.generalDetails?.projectTypeName || row?.projectTypeName || "").trim();
}

/** False for Commercial / Plotted (and any other type listed in dropTypes). */
function isProjectAllowed(row) {
  const t = projectTypeName(row);
  if (!t) return true; // no type yet (not enriched): keep until we know
  return !filter.dropTypes.has(t);
}

function filterProjects(rows) {
  return (rows || []).filter(isProjectAllowed);
}

module.exports = { isProjectAllowed, filterProjects, projectTypeName, FILTER_FILE };
