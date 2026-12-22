const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const LIST = path.join(ROOT, "lists", "RERA-PHASE-LIST.md");
const FALLBACK = "C:\\Users\\HP-348G7\\Downloads\\RERA-PHASE-LIST.md";

function gradeRank(grade) {
  const key = String(grade || "").trim().toUpperCase();
  const order = { A: 0, "A+": 0, "A-": 1, B: 2, "B+": 2, "B-": 3, C: 4, "C+": 4, "C-": 5 };
  return Object.prototype.hasOwnProperty.call(order, key) ? order[key] : 9;
}

function gradeMatches(grade, wanted) {
  const want = String(wanted == null ? process.env.GRADE || "" : wanted).trim();
  if (!want) return true;
  if (want.toUpperCase() === "A") return gradeRank(grade) === 0;
  return String(grade || "").trim().toUpperCase() === want.toUpperCase();
}

function bestGrade(grades) {
  return [...(grades || [])].sort(
    (a, b) => gradeRank(a) - gradeRank(b) || String(a).localeCompare(String(b))
  )[0] || "";
}

function parsePhaseListMarkdown(text) {
  const rows = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 8) continue;
    const num = cells[1];
    if (!/^\d+$/.test(num)) continue;
    const archiveState = cells[cells.length - 2] || "";
    const archiveId = cells[cells.length - 3] || "";
    const rera = cells[cells.length - 4] || "";
    const phase = cells[cells.length - 5] || "";
    const grade = cells[cells.length - 6] || "";
    const society = cells.slice(2, cells.length - 6).join(" | ").trim();
    rows.push({
      n: Number(num),
      society,
      grade,
      phase,
      rera,
      archiveId: /^\d+$/.test(archiveId) ? archiveId : "",
      archiveState,
    });
  }
  return rows;
}

function loadPhaseListRows() {
  const file = fs.existsSync(LIST) ? LIST : FALLBACK;
  return parsePhaseListMarkdown(fs.readFileSync(file, "utf8"));
}

function loadPhaseListTargets(upcomingProjects) {
  const byId = new Map();
  for (const project of upcomingProjects || []) {
    if (project.projectId) byId.set(String(project.projectId), project);
  }
  const targets = [];
  for (const row of loadPhaseListRows()) {
    if (!row.archiveId) continue;
    const listed = byId.get(row.archiveId) || {};
    targets.push({
      projectId: row.archiveId,
      project: listed.project || row.phase || row.society,
      promoter: listed.promoter || "",
      rera: listed.rera || row.rera,
      ack: listed.ack || "",
      district: listed.district || "",
      taluk: listed.taluk || "",
      type: listed.type || "",
      approvedOn: listed.approvedOn || "",
      completion: listed.completion || "",
      society: row.society,
      grade: row.grade,
      phase: row.phase,
      archiveState: row.archiveState,
    });
  }
  return targets;
}

module.exports = {
  LIST,
  loadPhaseListRows,
  loadPhaseListTargets,
  parsePhaseListMarkdown,
  gradeRank,
  gradeMatches,
  bestGrade,
};
