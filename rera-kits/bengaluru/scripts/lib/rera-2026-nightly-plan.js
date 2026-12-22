const fs = require("fs");
const path = require("path");
const { hasLocalArchive, isApproved2026, approvedOnIso } = require("./rera-2026-archive");
const { loadSyncDeltaCsv, deltaToFetchQueue } = require("./rera-2026-sync-delta");

function loadTargets(root) {
  const file = path.join(root, "lists", "rera-2026-targets.json");
  if (!fs.existsSync(file)) return [];
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return raw.targets || [];
}

function targetToRow(target, upcomingById) {
  const id = String(target.projectId);
  const listed = upcomingById.get(id) || {};
  return {
    projectId: id,
    approvedOn: approvedOnIso(listed) || target.approvedOn || "",
    society: target.society || listed.promoter || "",
    phase: target.phase || listed.project || "",
    grade: target.grade || listed.grade || "",
    rera: target.rera || listed.rera || "",
    district: target.district || listed.district || "",
    taluk: target.taluk || listed.taluk || "",
    bucket: target.bucket || "",
  };
}

function dedupeRows(rows) {
  const byId = new Map();
  for (const row of rows) {
    byId.set(String(row.projectId), { ...byId.get(String(row.projectId)), ...row });
  }
  return [...byId.values()].sort(
    (a, b) =>
      String(a.approvedOn || "").localeCompare(String(b.approvedOn || "")) ||
      String(a.projectId).localeCompare(String(b.projectId)),
  );
}

/**
 * New: 2026 approvals not yet archived, from sync delta + scope targets missing locally.
 * Refresh: scope targets already archived (re-scrape for new PDFs / field updates).
 */
function buildNightlyPlan(root, upcomingProjects) {
  const upcomingById = new Map((upcomingProjects || []).map((r) => [String(r.projectId), r]));
  const targets = loadTargets(root);

  const fromDelta = deltaToFetchQueue(root, upcomingProjects, loadSyncDeltaCsv(root).rows);

  const scopeMissing = [];
  for (const target of targets) {
    const id = String(target.projectId);
    const listed = upcomingById.get(id);
    if (listed && !isApproved2026(listed)) continue;
    if (!hasLocalArchive(root, id)) {
      scopeMissing.push({ ...targetToRow(target, upcomingById), reason: "scope-target-not-archived" });
    }
  }

  const newProjects = dedupeRows([
    ...fromDelta.map((r) => ({ ...r, reason: r.syncDelta ? "sync-delta" : "sync-delta" })),
    ...scopeMissing,
  ]);

  const refreshProjects = [];
  for (const target of targets) {
    const id = String(target.projectId);
    if (!hasLocalArchive(root, id)) continue;
    refreshProjects.push({
      ...targetToRow(target, upcomingById),
      reason: "nightly-refresh",
    });
  }

  const newIds = new Set(newProjects.map((r) => r.projectId));
  const refreshOnly = refreshProjects.filter((r) => !newIds.has(r.projectId));

  return {
    builtAt: new Date().toISOString(),
    newProjects,
    refreshProjects: refreshOnly,
    counts: {
      new: newProjects.length,
      refresh: refreshOnly.length,
      scopeTargets: targets.length,
    },
  };
}

module.exports = { buildNightlyPlan, loadTargets, targetToRow };
