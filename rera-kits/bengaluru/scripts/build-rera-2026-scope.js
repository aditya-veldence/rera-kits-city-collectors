// Combined fetch scope for projects-2026/ using K-RERA approvedOn (listing column).
// 1) Phase-list A/B/C approved in calendar 2026, strictly before 20 Aug 2026
// 2) Any project approved on/after 20 Aug 2026 (any grade)
const fs = require("fs");
const path = require("path");
const { loadPhaseListTargets } = require("./load-phase-list");

const ROOT = path.join(__dirname, "..");
const UPCOMING = path.join(ROOT, "lists", "upcoming.json");
const OUT = path.join(ROOT, "lists", "rera-2026-targets.json");
const YEAR_2026_START = "2026-01-01";
const CUTOFF_ISO = "2026-08-20";

function approvedOn(row) {
  return String(row.approvedOn || "").slice(0, 10);
}

function main() {
  const upcoming = JSON.parse(fs.readFileSync(UPCOMING, "utf8")).projects || [];
  const byId = new Map();
  for (const row of upcoming) {
    if (row.projectId) byId.set(String(row.projectId), row);
  }

  const legacy = loadPhaseListTargets(upcoming);
  const targets = [];
  const seen = new Set();

  for (const row of legacy) {
    const id = String(row.projectId);
    const on = approvedOn(row);
    if (!on || on < YEAR_2026_START || on >= CUTOFF_ISO) continue;
    seen.add(id);
    targets.push({
      projectId: id,
      society: row.society || "",
      phase: row.phase || row.project || "",
      grade: row.grade || "",
      rera: row.rera || "",
      approvedOn: on,
      bucket: "abc-2026-pre-cutoff",
    });
  }

  let postCutoff = 0;
  for (const row of upcoming) {
    const id = String(row.projectId || "");
    if (!id || seen.has(id)) continue;
    const on = approvedOn(row);
    if (!on || on < CUTOFF_ISO) continue;
    seen.add(id);
    postCutoff += 1;
    const listed = legacy.find((r) => String(r.projectId) === id);
    targets.push({
      projectId: id,
      society: listed?.society || row.promoter || "",
      phase: listed?.phase || row.project || "",
      grade: listed?.grade || row.grade || "",
      rera: row.rera || row.reraId || "",
      approvedOn: on,
      bucket: "approved-post-cutoff",
    });
  }

  const payload = {
    builtAt: new Date().toISOString(),
    finalized: true,
    scopeLogic: "approvedOn from lists/upcoming.json only; no RERA-number date parsing",
    year2026Start: YEAR_2026_START,
    cutoff: CUTOFF_ISO,
    cutoffNote:
      "abc-2026-pre-cutoff: phase-list A/B/C with 2026-01-01 <= approvedOn < 2026-08-20; approved-post-cutoff: any listing row with approvedOn >= 2026-08-20",
    dateSource: "lists/upcoming.json approvedOn (K-RERA viewAllProjects column 10)",
    projectsDir: "projects-2026",
    abc2026PreCutoffCount: targets.filter((t) => t.bucket === "abc-2026-pre-cutoff").length,
    approvedPostCutoffCount: postCutoff,
    totalUnique: targets.length,
    note:
      "Older A/B/C (approved before 2026) stay in projects/ only. This list drives projects-2026/ fetches.",
    targets,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log(
    "A/B/C approved in 2026 before",
    CUTOFF_ISO,
    payload.abc2026PreCutoffCount,
    "+ approved on/after",
    CUTOFF_ISO,
    postCutoff,
    "=",
    targets.length,
    "->",
    OUT
  );
}

main();
