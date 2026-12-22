// Greater Hyderabad listings → Approved Date via PrintPreview (Playwright) → approved-2026.json
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");
const { parseDdMmYyyyToIso, registeredInYear } = require("./lib/tg-search-parse");
const { isProjectAllowed } = require("./lib/tg-project-filter");
const { openPrintPreview, closePrintPreviewSession } = require("./lib/tg-print-preview-open");

const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");
const PROGRESS = path.join(path.dirname(FILES.listings), "tg-enrich-progress.json");
const DELAY_MS = Number(process.env.TG_ENRICH_DELAY_MS || "120");

function listingKey(row) {
  return row.detailUrl ? `url:${row.detailUrl}` : `id:${row.tgId}:${row.project}`;
}

function pickApproval(fields) {
  const approved = fields["Approved Date"];
  if (approved) return { raw: approved, field: "Approved Date" };
  for (const k of ["Date of Registration", "Registration Date", "TelanganaRERA Registration Date"]) {
    const v = fields[k];
    if (v) return { raw: v, field: k };
  }
  return { raw: "", field: "" };
}

function loadProgress() {
  if (!fs.existsSync(PROGRESS)) return { byKey: {} };
  const p = JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
  if (p.byKey) return p;
  const byKey = {};
  for (const [k, v] of Object.entries(p.byTgId || {})) {
    const url = v.detailUrl;
    if (url) byKey[`url:${url}`] = v;
    else byKey[`id:${k}`] = v;
  }
  return { byKey };
}

function saveProgress(p) {
  fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
  fs.writeFileSync(PROGRESS, JSON.stringify(p, null, 2));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function enrichOne(listing) {
  const { html } = await openPrintPreview(listing);
  const parsed = parsePrintPreviewHtml(html, { detailUrl: listing.detailUrl });
  const pick = pickApproval(parsed.fields);
  const iso = parseDdMmYyyyToIso(pick.raw);
  return {
    tgId: listing.tgId,
    rera: parsed.rera || listing.rera,
    project: listing.project,
    promoter: listing.promoter,
    districtLabel: listing.searchDistrict || listing.districtLabel,
    searchProjectType: listing.searchProjectType,
    detailUrl: listing.detailUrl,
    approvalField: pick.field,
    approvedOnDisplay: pick.raw,
    approvedOn: iso,
    projectType: parsed.fields["Project Type"] || listing.projectType,
    projectStatus: parsed.fields["Project Status"] || "",
    projectId: parsed.projectId,
    enrichedAt: new Date().toISOString(),
  };
}

async function main() {
  ensureDataDirs();
  let listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  const prefilter = process.env.TG_ENRICH_PREFILTER || "all";
  if (prefilter === "lastmod2026") {
    listings = listings.filter((p) => p._raw?.last_modified_date?.includes("2026"));
    process.stdout.write(`Prefilter last_modified 2026: ${listings.length} rows\n`);
  }
  const progress = loadProgress();
  const byKey = progress.byKey || {};
  const todo = listings.filter((p) => p.detailUrl && !byKey[listingKey(p)]?.approvedOn && !byKey[listingKey(p)]?.error);
  const stale = listings.filter((p) => p.detailUrl && byKey[listingKey(p)]?.approvedOn && !byKey[listingKey(p)]?.projectStatus);
  const queue = [...todo, ...stale];
  process.stdout.write(`Enrich (Playwright) ${queue.length} / ${listings.length} listings for ${YEAR}\n`);

  let i = 0;
  for (const listing of queue) {
    const key = listingKey(listing);
    try {
      await sleep(DELAY_MS);
      const row = await enrichOne(listing);
      byKey[key] = row;
      progress.byKey = byKey;
      if (i % 10 === 0) saveProgress(progress);
      if (row.approvedOn && registeredInYear(row.approvedOn, YEAR)) {
        process.stdout.write(`  2026 ${listing.tgId} ${row.approvedOnDisplay} ${listing.project?.slice(0, 40)}\n`);
      }
    } catch (err) {
      byKey[key] = { tgId: listing.tgId, project: listing.project, detailUrl: listing.detailUrl, error: err.message };
      process.stdout.write(`  err ${listing.tgId} ${err.message.slice(0, 60)}\n`);
    }
    i += 1;
  }
  saveProgress(progress);
  await closePrintPreviewSession();

  const inScope = [];
  let droppedType = 0;
  for (const listing of listings) {
    const row = byKey[listingKey(listing)];
    if (!row?.approvedOn || row.error) continue;
    if (!registeredInYear(row.approvedOn, YEAR)) continue;
    if (!isProjectAllowed({ ...listing, ...row })) {
      droppedType += 1;
      continue;
    }
    inScope.push({ ...listing, ...row, dateOfRegistration: row.approvedOn });
  }
  inScope.sort((a, b) => String(a.approvedOn).localeCompare(String(b.approvedOn)));

  fs.writeFileSync(
    FILES.approved2026,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        registrationYear: YEAR,
        scope: "greater-hyderabad",
        filterField: "Approved Date (PrintPreview, Playwright)",
        listingsTotal: listings.length,
        droppedByType: droppedType,
        total: inScope.length,
        projects: inScope,
      },
      null,
      2,
    ),
  );
  console.log("wrote", FILES.approved2026, "in-scope", inScope.length);
}

main().catch(async (e) => {
  await closePrintPreviewSession().catch(() => {});
  console.error(e);
  process.exit(1);
});