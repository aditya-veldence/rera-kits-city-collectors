const fs = require("fs");
const path = require("path");
const { FILES } = require("./tg-paths");
const { parseApprovedOn, monthFolderName, projectFolderRel } = require("./tg-project-folder");

const STATE_PATH = path.join(path.dirname(FILES.listings), "tg-daily-sync-state.json");

function loadState() {
  if (!fs.existsSync(STATE_PATH)) {
    return { lastRunAt: null, approvedTgIds: [], archivedTgIds: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch {
    return { lastRunAt: null, approvedTgIds: [], archivedTgIds: [] };
  }
}

function saveState(partial) {
  const prev = loadState();
  const next = { ...prev, ...partial, savedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(next, null, 2));
  return next;
}

function readApprovedProjects() {
  if (!fs.existsSync(FILES.approved2026)) return [];
  return JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || [];
}

function readArchivedIds() {
  const idx = path.join(path.dirname(FILES.listings), "projects-2026-index.json");
  if (!fs.existsSync(idx)) return [];
  const rows = JSON.parse(fs.readFileSync(idx, "utf8")).projects || [];
  return rows.map((r) => String(r.tgId));
}

function projectLines(projects) {
  return projects.map((p) => {
    const parts = parseApprovedOn(p.approvedOn || p.approvedOnDisplay || p.dateOfRegistration);
    return {
      tgId: String(p.tgId),
      project: p.project || "(unnamed)",
      approvedOn: p.approvedOn || p.approvedOnDisplay || "",
      district: p.searchDistrict || p.districtLabel || "",
      monthFolder: parts ? monthFolderName(parts) : "undated",
      dateFolder: parts?.iso || "",
      targetFolder: projectFolderRel(p),
    };
  });
}

function diffNewIds(currentIds, priorIds) {
  const prior = new Set((priorIds || []).map(String));
  return currentIds.filter((id) => !prior.has(String(id)));
}

function projectsByIds(allProjects, ids) {
  const map = new Map(allProjects.map((p) => [String(p.tgId), p]));
  return ids.map((id) => map.get(String(id)) || { tgId: id, project: `(tgId ${id})` });
}

module.exports = {
  STATE_PATH,
  loadState,
  saveState,
  readApprovedProjects,
  readArchivedIds,
  projectLines,
  diffNewIds,
  projectsByIds,
};