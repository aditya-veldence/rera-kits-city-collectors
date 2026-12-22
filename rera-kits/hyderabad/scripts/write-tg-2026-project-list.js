// Merge approved-2026.json with projects-2026-index.json → lists/tg-2026-project-list.json (+ MD, kit copy).
const fs = require("fs");
const path = require("path");
const { FILES, KIT_ROOT, ensureDataDirs } = require("./lib/tg-paths");
const { parseApprovedOn, projectFolderRel, monthFolderName, MONTH_NAMES } = require("./lib/tg-project-folder");

const INDEX = path.join(path.dirname(FILES.listings), "projects-2026-index.json");
const OFFICIAL = path.join(path.dirname(FILES.listings), "tg-2026-official-rera.json");
const OUT_JSON = path.join(path.dirname(FILES.listings), "tg-2026-project-list.json");
const OUT_MD = path.join(path.dirname(FILES.listings), "TG-2026-PROJECT-LIST.md");
const OUT_BY_DATE = path.join(path.dirname(FILES.listings), "TG-2026-BY-APPROVED-DATE.md");
const KIT_JSON = path.join(KIT_ROOT, "lists", "tg-2026-project-list.json");

function byDistrict(projects) {
  const o = {};
  for (const p of projects) {
    const d = p.district || "Unknown";
    o[d] = (o[d] || 0) + 1;
  }
  return o;
}

function byApprovedMonth(projects) {
  const o = {};
  for (const p of projects) {
    const m = p.approvedMonth || "undated";
    o[m] = (o[m] || 0) + 1;
  }
  return o;
}

function monthHeading(approvedMonth) {
  if (approvedMonth === "undated") return "Undated";
  const [, mm] = approvedMonth.split("-");
  const name = MONTH_NAMES[Number(mm)] || mm;
  return `${approvedMonth} (${name})`;
}

function main() {
  ensureDataDirs();
  if (!fs.existsSync(FILES.approved2026)) {
    console.error("Missing", FILES.approved2026);
    process.exit(1);
  }
  const approved = JSON.parse(fs.readFileSync(FILES.approved2026, "utf8"));
  const index = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, "utf8")) : { projects: [] };
  const archiveById = new Map((index.projects || []).map((r) => [String(r.tgId), r]));
  const official = fs.existsSync(OFFICIAL) ? JSON.parse(fs.readFileSync(OFFICIAL, "utf8")) : { projects: [] };
  const officialById = new Map((official.projects || []).map((r) => [String(r.tgId), r]));

  const projects = (approved.projects || []).map((p) => {
    const id = String(p.tgId);
    const arch = archiveById.get(id);
    const off = officialById.get(id) || {};
    const parts = parseApprovedOn(p.approvedOn);
    return {
      tgId: id,
      project: p.project,
      promoter: p.promoter,
      legalProjectName: off.legalProjectName || p.project,
      legalPromoterName: off.legalPromoterName || p.promoter,
      district: p.searchDistrict || p.districtLabel || "",
      approvedOn: p.approvedOn,
      approvedOnDisplay: p.approvedOnDisplay || "",
      approvedMonth: parts ? `${parts.year}-${parts.month}` : "",
      monthFolder: parts ? monthFolderName(parts) : "",
      dateFolder: parts?.iso || "",
      projectId: p.projectId || off.projectId || "",
      officialReraNumber: off.officialReraNumber || "",
      officialRegistrationNo: off.officialRegistrationNo || "",
      officialSourceUrl: off.officialSourceUrl || p.detailUrl || "",
      identityStatus: off.identityStatus || "unknown",
      conflictReasons: off.conflictReasons || [],
      searchProjectType: p.searchProjectType || p.projectType || "",
      archived: Boolean(arch),
      folder: arch?.folder || "",
      targetFolder: projectFolderRel(p),
      pdfCount: arch?.pdfCount ?? 0,
    };
  });

  const archived = projects.filter((p) => p.archived);
  const missing = projects.filter((p) => !p.archived);

  const payload = {
    builtAt: new Date().toISOString(),
    scope: approved.scope || "greater-hyderabad",
    filterField: approved.filterField || "Approved Date (PrintPreview)",
    registrationYear: approved.registrationYear || 2026,
    approvedTotal: approved.total || projects.length,
    archivedCount: archived.length,
    missingArchiveCount: missing.length,
    byDistrict: byDistrict(projects),
    byDistrictArchived: byDistrict(archived),
    byApprovedMonth: byApprovedMonth(projects),
    folderLayout: "projects-2026/<MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/",
    projects,
  };

  fs.writeFileSync(OUT_JSON, JSON.stringify(payload, null, 2));

  const lines = [
    "# TG-RERA Greater Hyderabad — 2026 approved projects",
    "",
    `**Built:** ${payload.builtAt}`,
    `**Approved (portal):** ${payload.approvedTotal} · **Archived on disk:** ${payload.archivedCount} · **Pending archive:** ${payload.missingArchiveCount}`,
    "",
    "| District | Approved | Archived |",
    "|---|---:|---:|",
  ];
  const districts = [...new Set(projects.map((p) => p.district).filter(Boolean))].sort();
  for (const d of districts) {
    const n = projects.filter((p) => p.district === d).length;
    const a = archived.filter((p) => p.district === d).length;
    lines.push(`| ${d} | ${n} | ${a} |`);
  }
  lines.push("", "## All projects", "", "| Approved | District | Project | Archive | PDFs |", "|---|---|---|---|---:|");
  for (const p of projects) {
    const st = p.archived ? `\`${p.folder}\`` : "**missing**";
    lines.push(
      `| ${p.approvedOn || "—"} | ${p.district || "—"} | ${String(p.project).replace(/\|/g, "/")} | ${st} | ${p.pdfCount} |`,
    );
  }
  lines.push(
    "",
    "Regenerate: `node scripts/organize-projects-2026-folders.js` · `node scripts/build-projects-2026-index.js` · `node scripts/write-tg-2026-project-list.js`",
    "",
  );
  fs.writeFileSync(OUT_MD, lines.join("\n"));

  const dateLines = [
    "# TG-RERA 2026 — projects by Approved Date",
    "",
    `Folders: \`projects-2026/<MM-month>/<YYYY-MM-DD>/<tgId>-<slug>/\` — multiple approvals on one date share the date folder as sibling project subfolders.`,
    "",
    `**${payload.approvedTotal}** approved in 2026 · **${payload.archivedCount}** archived · **${payload.missingArchiveCount}** pending download`,
    "",
  ];
  const byMonthFolder = new Map();
  for (const p of projects) {
    const mf = p.monthFolder || "undated";
    if (!byMonthFolder.has(mf)) byMonthFolder.set(mf, []);
    byMonthFolder.get(mf).push(p);
  }
  for (const monthFolder of [...byMonthFolder.keys()].sort()) {
    const group = byMonthFolder.get(monthFolder);
    const ym = group[0]?.approvedMonth || "";
    dateLines.push(`## Month: \`${monthFolder}\`${ym ? ` (${monthHeading(ym)})` : ""}`, "");
    const byDate = new Map();
    for (const p of group) {
      const d = p.approvedOn || p.dateFolder || "undated";
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(p);
    }
    for (const dateKey of [...byDate.keys()].sort()) {
      const onDate = [...byDate.get(dateKey)].sort((a, b) => String(a.tgId).localeCompare(String(b.tgId)));
      dateLines.push(`### Date: \`${dateKey}\` (${onDate.length} project${onDate.length === 1 ? "" : "s"})`, "");
      for (const p of onDate) {
        const sub = p.targetFolder.split("/").pop() || p.tgId;
        const arch = p.archived ? `archived · ${p.pdfCount} PDFs · \`${p.folder || p.targetFolder}\`` : "**missing archive**";
        dateLines.push(`- **${String(p.project).replace(/\|/g, "/")}** — \`${sub}\` · ${p.district || "—"} · ${arch}`);
      }
      dateLines.push("");
    }
  }
  fs.writeFileSync(OUT_BY_DATE, dateLines.join("\n"));

  fs.mkdirSync(path.dirname(KIT_JSON), { recursive: true });
  fs.writeFileSync(
    KIT_JSON,
    JSON.stringify(
      {
        builtAt: payload.builtAt,
        approvedTotal: payload.approvedTotal,
        archivedCount: payload.archivedCount,
        missingArchiveCount: payload.missingArchiveCount,
        byDistrict: payload.byDistrict,
        byDistrictArchived: payload.byDistrictArchived,
        missingArchive: missing.map((p) => ({ tgId: p.tgId, project: p.project, district: p.district })),
        projects: payload.projects,
      },
      null,
      2,
    ),
  );

  console.log("wrote", OUT_JSON, OUT_MD, OUT_BY_DATE, KIT_JSON);
  console.log("archived", archived.length, "missing", missing.length);
}

main();