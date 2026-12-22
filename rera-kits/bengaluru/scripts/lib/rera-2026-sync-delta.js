const fs = require("fs");
const path = require("path");
const { isApproved2026, approvedOnIso, hasLocalArchive } = require("./rera-2026-archive");

function parseCsvLine(line) {
  const cells = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells;
}

function loadSyncDeltaCsv(root, since = "2026-01-01") {
  const file = path.join(root, "lists", `rera-new-filings-since-${since}.csv`);
  if (!fs.existsSync(file)) return { file, rows: [] };
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return { file, rows: [] };
  const header = parseCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]);
    const row = {};
    header.forEach((key, idx) => {
      row[key] = cells[idx] || "";
    });
    rows.push(row);
  }
  return { file, rows };
}

function deltaToFetchQueue(root, upcomingProjects, deltaRows) {
  const byId = new Map((upcomingProjects || []).map((row) => [String(row.projectId), row]));
  const queue = [];
  const seen = new Set();
  for (const delta of deltaRows) {
    const id = String(delta.projectId || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const listed = byId.get(id) || delta;
    const row = {
      projectId: id,
      approvedOn: approvedOnIso(listed),
      society: listed.promoter || listed.society || delta.promoter || "",
      phase: listed.project || listed.phase || delta.project || "",
      grade: listed.grade || "",
      rera: listed.rera || listed.reraId || delta.rera || "",
      district: listed.district || delta.district || "",
      taluk: listed.taluk || delta.taluk || "",
      bucket: "calendar-2026-auto",
      syncDelta: {
        isNewId: delta.isNewId || "",
        previousApprovedOn: delta.previousApprovedOn || "",
      },
    };
    if (!isApproved2026(row)) continue;
    if (hasLocalArchive(root, id)) continue;
    queue.push(row);
  }
  queue.sort(
    (a, b) =>
      a.approvedOn.localeCompare(b.approvedOn) || a.projectId.localeCompare(b.projectId),
  );
  return queue;
}

module.exports = { loadSyncDeltaCsv, deltaToFetchQueue };
