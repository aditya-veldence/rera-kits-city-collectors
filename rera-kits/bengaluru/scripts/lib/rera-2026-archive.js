const fs = require("fs");
const path = require("path");

const YEAR_2026_START = "2026-01-01";
const YEAR_2027_START = "2027-01-01";

function approvedOnIso(row) {
  return String(row.approvedOn || "").slice(0, 10);
}

function isApproved2026(row) {
  const on = approvedOnIso(row);
  if (!on || on < YEAR_2026_START || on >= YEAR_2027_START) return false;
  const status = String(row.status || "APPROVED").toUpperCase();
  return status.includes("APPROVED");
}

function projects2026Dir(root) {
  return path.join(root, "projects-2026");
}

function findProjectFolder(projectsDir, projectId) {
  const id = String(projectId);
  if (!fs.existsSync(projectsDir)) return "";
  return fs.readdirSync(projectsDir).find((name) => name.startsWith(`${id}-`)) || "";
}

function hasLocalArchive(root, projectId) {
  const folder = findProjectFolder(projects2026Dir(root), projectId);
  if (!folder) return false;
  return fs.existsSync(path.join(projects2026Dir(root), folder, "extract", "details.json"));
}

function listArchivedProjectIds(root) {
  const dir = projects2026Dir(root);
  if (!fs.existsSync(dir)) return new Set();
  const ids = new Set();
  for (const name of fs.readdirSync(dir)) {
    const match = /^(\d+)-/.exec(name);
    if (match) ids.add(match[1]);
  }
  return ids;
}

function detectNew2026Projects(root, upcomingProjects) {
  const archived = listArchivedProjectIds(root);
  const missing = [];
  for (const row of upcomingProjects || []) {
    const id = String(row.projectId || "");
    if (!id || !isApproved2026(row)) continue;
    if (archived.has(id) && hasLocalArchive(root, id)) continue;
    missing.push({
      projectId: id,
      approvedOn: approvedOnIso(row),
      society: row.promoter || row.society || "",
      phase: row.project || row.phase || "",
      grade: row.grade || "",
      rera: row.rera || row.reraId || "",
      district: row.district || "",
      taluk: row.taluk || "",
      bucket: "calendar-2026-auto",
    });
  }
  missing.sort(
    (a, b) =>
      a.approvedOn.localeCompare(b.approvedOn) || a.projectId.localeCompare(b.projectId),
  );
  return missing;
}

module.exports = {
  YEAR_2026_START,
  YEAR_2027_START,
  approvedOnIso,
  isApproved2026,
  projects2026Dir,
  findProjectFolder,
  hasLocalArchive,
  listArchivedProjectIds,
  detectNew2026Projects,
};
