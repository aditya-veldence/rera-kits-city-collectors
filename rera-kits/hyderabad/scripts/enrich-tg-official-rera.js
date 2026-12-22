// Look up official TG-RERA certificate numbers for approved-2026 projects.
// Unknowns stay blank. Conflicts are flagged and left without a guessed number.
const fs = require("fs");
const path = require("path");
const { FILES, PROJECTS_2026, ensureDataDirs } = require("./lib/tg-paths");
const { lookupOfficialRera } = require("./lib/tg-official-rera");
const { compareListingToPreview, htmlProjectName, blankIfUnknownRera } = require("./lib/tg-identity");

const LISTS = path.dirname(FILES.listings);
const OUT = path.join(LISTS, "tg-2026-official-rera.json");
const DELAY_MS = Number(process.env.TG_OFFICIAL_DELAY_MS || 350);
const RETRY_FAILED = process.argv.includes("--retry-failed");
const ONLY = (process.argv.find((a) => a.startsWith("--only="))?.split("=")[1] || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function walkDetails(root, acc = []) {
  if (!fs.existsSync(root)) return acc;
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    if (!fs.statSync(full).isDirectory()) continue;
    const details = path.join(full, "extract", "details.json");
    if (fs.existsSync(details)) acc.push(details);
    else walkDetails(full, acc);
  }
  return acc;
}

function loadPreviewById() {
  const map = new Map();
  for (const detailsPath of walkDetails(PROJECTS_2026)) {
    try {
      const d = JSON.parse(fs.readFileSync(detailsPath, "utf8"));
      map.set(String(d.tgId), { details: d, detailsPath });
    } catch {
      /* ignore */
    }
  }
  return map;
}

async function main() {
  ensureDataDirs();
  const approved = JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || [];
  const previewById = loadPreviewById();
  const prior = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { projects: [] };
  const byId = new Map((prior.projects || []).map((p) => [String(p.tgId), p]));
  let targets = ONLY.length ? approved.filter((p) => ONLY.includes(String(p.tgId))) : approved;
  if (RETRY_FAILED) {
    targets = approved.filter((p) => {
      const prev = byId.get(String(p.tgId));
      if (!prev) return true;
      return !prev.officialReraNumber;
    });
  }

  for (const listing of targets) {
    const id = String(listing.tgId);
    let row;
    try {
      row = await lookupOfficialRera(listing);
    } catch (err) {
      row = {
        tgId: id,
        projectId: listing.projectId || "",
        officialReraNumber: "",
        officialRegistrationNo: "",
        legalProjectName: listing.project || "",
        legalPromoterName: listing.promoter || "",
        approvedOn: listing.approvedOn || "",
        officialSourceUrl: "",
        identityStatus: "unknown",
        conflictReasons: [`lookup error: ${err.message}`],
        lookedUpAt: new Date().toISOString(),
      };
    }

    const preview = previewById.get(id);
    if (preview) {
      const cmp = compareListingToPreview(listing, {
        ...preview.details,
        legalProjectName: htmlProjectName(preview.details.fields),
      });
      row.printPreviewProjectName = cmp.previewName;
      row.printPreviewProjectId = preview.details.projectId || "";
      row.printPreviewApprovedDate = preview.details.fields?.["Approved Date"] || "";
      row.archiveIdentityStatus = cmp.ok ? "matched" : "conflict";
      if (!cmp.ok) {
        row.identityStatus = "conflict";
        row.conflictReasons = [...(row.conflictReasons || []), ...cmp.reasons.map((r) => `printPreview ${r}`)];
      }
      const details = preview.details;
      details.rera = blankIfUnknownRera(row.officialReraNumber);
      details.officialReraNumber = row.officialReraNumber || "";
      details.officialRegistrationNo = row.officialRegistrationNo || "";
      details.legalProjectName = row.legalProjectName || listing.project;
      details.legalPromoterName = row.legalPromoterName || listing.promoter;
      details.officialSourceUrl = row.officialSourceUrl || "";
      details.identityStatus = row.identityStatus;
      details.archiveIdentityStatus = row.archiveIdentityStatus;
      details.conflictReasons = row.conflictReasons || [];
      fs.writeFileSync(preview.detailsPath, JSON.stringify(details, null, 2));
    }

    byId.set(id, row);
    process.stdout.write(
      `${row.identityStatus.padEnd(9)} ${id} ${row.officialReraNumber || "(blank)"} ${listing.project}\n`,
    );
    await sleep(DELAY_MS);
  }

  const projects = approved.map((p) => byId.get(String(p.tgId))).filter(Boolean);
  const summary = {
    builtAt: new Date().toISOString(),
    source: "https://rera.telangana.gov.in/Search/usp_GetSearchData",
    total: projects.length,
    verified: projects.filter((p) => p.officialReraNumber).length,
    unknown: projects.filter((p) => !p.officialReraNumber && p.identityStatus !== "conflict").length,
    conflict: projects.filter((p) => p.identityStatus === "conflict").length,
    projects,
  };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log("wrote", OUT, summary.verified, "verified", summary.unknown, "unknown", summary.conflict, "conflict");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
