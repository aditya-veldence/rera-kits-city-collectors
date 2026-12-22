// projects-2026/README.md + lists/projects-2026-index.json from approved-2026 + on-disk folders
const fs = require("fs");
const path = require("path");
const { FILES, PROJECTS_2026, ensureDataDirs } = require("./lib/tg-paths");
const { parseApprovedOn } = require("./lib/tg-project-folder");

function walkProjectDirs(root, prefix = "", allowedIds = null) {
  const out = [];
  if (!fs.existsSync(root)) return out;
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    if (!fs.statSync(full).isDirectory()) continue;
    if (name.startsWith(".") || name === "README.md") continue;
    const details = path.join(full, "extract", "details.json");
    if (fs.existsSync(details)) {
      const tgId = String(JSON.parse(fs.readFileSync(details, "utf8")).tgId || "");
      if (allowedIds && !allowedIds.has(tgId)) continue;
      out.push({ rel: path.join(prefix, name).replace(/\\/g, "/"), detailsPath: details });
      continue;
    }
    out.push(...walkProjectDirs(full, path.join(prefix, name), allowedIds));
  }
  return out;
}

function archiveScore(row) {
  let score = Number(row.pdfCount) || 0;
  if (/^\d{2}-[a-z]+\/\d{4}-\d{2}-\d{2}\//i.test(row.folder)) score += 40_000;
  else if (/^2026\/\d{2}-[^/]+\/\d{4}-\d{2}-\d{2}\//.test(row.folder)) score += 30_000;
  else if (/^2026\/\d{2}-/.test(row.folder)) score += 20_000;
  else if (row.folder.includes("/")) score += 10_000;
  return score;
}

/** One folder per tgId (drop legacy flat duplicates). */
function dedupeByTgId(rows) {
  const byId = new Map();
  for (const row of rows) {
    const id = String(row.tgId);
    const prev = byId.get(id);
    if (!prev || archiveScore(row) > archiveScore(prev)) byId.set(id, row);
  }
  return [...byId.values()];
}

function main() {
  ensureDataDirs();
  const approved = fs.existsSync(FILES.approved2026)
    ? JSON.parse(fs.readFileSync(FILES.approved2026, "utf8"))
    : { projects: [] };
  const approvedById = new Map((approved.projects || []).map((p) => [String(p.tgId), p]));
  const allowedIds = new Set(approvedById.keys());
  const dirs = walkProjectDirs(PROJECTS_2026, "", allowedIds);
  const rows = [];
  for (const d of dirs) {
    const details = JSON.parse(fs.readFileSync(d.detailsPath, "utf8"));
    const pdfs = fs.existsSync(path.join(path.dirname(d.detailsPath), "downloaded-documents.json"))
      ? JSON.parse(fs.readFileSync(path.join(path.dirname(d.detailsPath), "downloaded-documents.json"), "utf8"))
      : { saved: [] };
    const listing = approvedById.get(String(details.tgId));
    const approvedIso = listing?.approvedOn || "";
    const parts = parseApprovedOn(approvedIso);
    rows.push({
      folder: d.rel,
      tgId: details.tgId,
      project: details.project,
      promoter: details.promoter,
      rera: details.rera,
      approvedOn: approvedIso || details.fields?.["Approved Date"] || "",
      approvedOnDisplay: listing?.approvedOnDisplay || details.fields?.["Approved Date"] || "",
      approvedMonth: parts ? `${parts.year}-${parts.month}` : "",
      district: listing?.searchDistrict || listing?.districtLabel || details.districtLabel || "",
      pdfCount: (pdfs.saved || []).filter((s) => s.path).length,
    });
  }
  const unique = dedupeByTgId(rows);
  unique.sort((a, b) => String(a.approvedOn).localeCompare(String(b.approvedOn)));
  const archivedIds = new Set(unique.map((r) => String(r.tgId)));
  const missingArchive = (approved.projects || [])
    .filter((p) => !archivedIds.has(String(p.tgId)))
    .map((p) => ({
      tgId: p.tgId,
      project: p.project,
      district: p.searchDistrict || p.districtLabel,
      approvedOn: p.approvedOn,
    }));
  const indexJson = path.join(path.dirname(FILES.listings), "projects-2026-index.json");
  fs.writeFileSync(
    indexJson,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        registrationYear: 2026,
        approvedListTotal: approved.total,
        archivedProjects: unique.length,
        duplicateFoldersDropped: rows.length - unique.length,
        missingArchiveCount: missingArchive.length,
        missingArchive,
        projects: unique,
      },
      null,
      2,
    ),
  );
  const lines = [
    "# TG-RERA 2026 project archive",
    "",
    `Layout: **by Approved Date** → \`<MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/\` (all districts; multiple projects per date = sibling folders)`,
    "",
    `Approved list: **${approved.total || 0}** | Archived (unique): **${unique.length}** | Missing archive: **${missingArchive.length}**`,
    "",
  ];
  if (missingArchive.length) {
    lines.push("### Missing archive", "");
    for (const m of missingArchive) {
      lines.push(`- **${m.tgId}** ${m.project} (${m.district || "—"}, ${m.approvedOn || "—"})`);
    }
    lines.push("");
  }
  const byMonth = new Map();
  for (const r of unique) {
    const segs = r.folder.split("/");
    const monthKey = segs[0] === "2026" ? segs[1] || "undated" : segs[0] || "undated";
    if (!byMonth.has(monthKey)) byMonth.set(monthKey, new Map());
    const dateKey = segs[0] === "2026" ? segs[2] || r.approvedOn || "undated" : segs[1] || r.approvedOn || "undated";
    const dates = byMonth.get(monthKey);
    if (!dates.has(dateKey)) dates.set(dateKey, []);
    dates.get(dateKey).push(r);
  }
  for (const monthKey of [...byMonth.keys()].sort()) {
    const dates = byMonth.get(monthKey);
    let monthTotal = 0;
    for (const d of dates.values()) monthTotal += d.length;
    lines.push(`## Month: \`${monthKey}\` (${monthTotal} projects)`, "");
    for (const dateKey of [...dates.keys()].sort()) {
      const group = dates.get(dateKey);
      lines.push(`### Date: \`${dateKey}\` (${group.length})`, "");
      lines.push("| District | Project | Folder | PDFs |");
      lines.push("|---|---|---|---:|");
      for (const r of group) {
        lines.push(
          `| ${r.district || "—"} | ${r.project.replace(/\|/g, "/")} | \`${r.folder}\` | ${r.pdfCount} |`,
        );
      }
      lines.push("");
    }
  }
  lines.push("## Folder layout per project", "");
  lines.push("```text");
  lines.push("<MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/");
  lines.push("  extract/     details.json, project-details.html, documents.md");
  lines.push("  legal/       title, AOS, mortgage, …");
  lines.push("  certificates/  FORM B, commencement, …");
  lines.push("  maps/        layout plans");
  lines.push("  other/       sanctioned plans, encumbrances, …");
  lines.push("```");
  fs.writeFileSync(path.join(PROJECTS_2026, "README.md"), lines.join("\n") + "\n");
  console.log("wrote", indexJson, "and", path.join(PROJECTS_2026, "README.md"));
}

main();