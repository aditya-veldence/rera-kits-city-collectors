// Read Approved Date from each PrintPreview page → lists/approved-2026.json (Hyderabad residential).
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");
const { parseDdMmYyyyToIso, registeredInYear } = require("./lib/tg-search-parse");
const { isProjectAllowed } = require("./lib/tg-project-filter");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");
const CONCURRENCY = Math.max(1, Number(process.env.TG_ENRICH_CONCURRENCY || "4"));
const DELAY_MS = Number(process.env.TG_ENRICH_DELAY_MS || "200");
const PROGRESS = path.join(path.dirname(FILES.listings), "tg-enrich-progress.json");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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
  if (!fs.existsSync(PROGRESS)) return { byTgId: {} };
  return JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
}

function saveProgress(p) {
  fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
  fs.writeFileSync(PROGRESS, JSON.stringify(p, null, 2));
}

async function enrichOne(listing) {
  if (!listing.detailUrl) throw new Error("no detailUrl");
  const res = await fetch(listing.detailUrl, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const parsed = parsePrintPreviewHtml(html, { detailUrl: listing.detailUrl });
  const pick = pickApproval(parsed.fields);
  const iso = parseDdMmYyyyToIso(pick.raw);
  return {
    tgId: listing.tgId,
    rera: parsed.rera || listing.rera,
    project: listing.project,
    promoter: listing.promoter,
    detailUrl: listing.detailUrl,
    approvalField: pick.field,
    approvedOnDisplay: pick.raw,
    approvedOn: iso,
    projectType: parsed.fields["Project Type"] || listing.projectType,
    projectId: parsed.projectId,
    enrichedAt: new Date().toISOString(),
  };
}

async function main() {
  ensureDataDirs();
  if (!fs.existsSync(FILES.listings)) {
    console.error("Missing", FILES.listings);
    process.exit(1);
  }
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  const progress = loadProgress();
  const byTgId = progress.byTgId || {};

  let next = 0;
  const todo = listings.filter((p) => !byTgId[String(p.tgId)]?.approvedOn);
  process.stdout.write(`Enrich ${todo.length} / ${listings.length} for ${YEAR} scope\n`);

  async function worker() {
    while (true) {
      const idx = next++;
      if (idx >= todo.length) return;
      const listing = todo[idx];
      const key = String(listing.tgId);
      try {
        await sleep(DELAY_MS);
        const row = await enrichOne(listing);
        byTgId[key] = row;
        progress.byTgId = byTgId;
        if (idx % 20 === 0) saveProgress(progress);
      } catch (err) {
        byTgId[key] = { tgId: listing.tgId, error: err.message, enrichedAt: new Date().toISOString() };
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  saveProgress(progress);

  const enriched = Object.values(byTgId).filter((r) => r.approvedOn && !r.error);
  const inScope = [];
  let droppedType = 0;
  for (const row of enriched) {
    if (!registeredInYear(row.approvedOn, YEAR)) continue;
    const listing = listings.find((p) => String(p.tgId) === String(row.tgId)) || {};
    const merged = { ...listing, ...row, dateOfRegistration: row.approvedOn };
    if (!isProjectAllowed(merged)) {
      droppedType += 1;
      continue;
    }
    inScope.push(merged);
  }
  inScope.sort((a, b) => String(a.approvedOn).localeCompare(String(b.approvedOn)));

  fs.writeFileSync(
    FILES.approved2026,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        registrationYear: YEAR,
        filterField: "Approved Date (PrintPreview)",
        filterNote:
          "Uses portal Approved Date / registration fields from PrintPreview — not listing last_modified or RERA number.",
        district: "Hyderabad",
        listingsTotal: listings.length,
        enrichedTotal: enriched.length,
        droppedByType: droppedType,
        total: inScope.length,
        projects: inScope,
      },
      null,
      2,
    ),
  );
  console.log("wrote", FILES.approved2026, "in-scope", inScope.length, "enriched", enriched.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});