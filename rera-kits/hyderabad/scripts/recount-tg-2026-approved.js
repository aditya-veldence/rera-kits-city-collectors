// Re-count Approved Date 2026 using improved TG label parser (all listings).
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");
const { parseDdMmYyyyToIso } = require("./lib/tg-search-parse");
const { registeredInYear } = require("./lib/tg-search-parse");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const CONCURRENCY = Number(process.env.TG_ENRICH_CONCURRENCY || "8");
const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");

async function fetchHtml(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  if (html.length < 2000 || /unauthorized access/i.test(html)) {
    throw new Error("unauthorized or empty PrintPreview (use enrich cache / Playwright)");
  }
  return html;
}

async function main() {
  ensureDataDirs();
  const list = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  let next = 0;
  const rows = [];
  const counts = { approved2026: 0, statusNew: 0, lastMod2026: 0, emptyApproved: 0 };

  async function worker() {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      const p = list[i];
      if (!p.detailUrl) continue;
      try {
        const html = await fetchHtml(p.detailUrl);
        const parsed = parsePrintPreviewHtml(html, { detailUrl: p.detailUrl });
        const approvedDisplay = parsed.fields["Approved Date"] || "";
        const approvedIso = parseDdMmYyyyToIso(approvedDisplay);
        const status = parsed.fields["Project Status"] || "";
        const lastMod = p._raw?.last_modified_date || "";
        const in2026 = approvedIso && registeredInYear(approvedIso, YEAR);
        if (lastMod.includes("2026")) counts.lastMod2026 += 1;
        if (!approvedIso) counts.emptyApproved += 1;
        if (in2026) counts.approved2026 += 1;
        if (/new project/i.test(status) && in2026) counts.statusNew += 1;
        rows.push({
          tgId: p.tgId,
          project: p.project,
          approvedOn: approvedIso,
          approvedOnDisplay: approvedDisplay,
          projectStatus: status,
          lastModifiedListing: lastMod,
          in2026,
        });
      } catch (err) {
        rows.push({ tgId: p.tgId, project: p.project, error: err.message });
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const inScope = rows.filter((r) => r.in2026);
  const out = path.join(path.dirname(FILES.listings), "tg-2026-recount.json");
  fs.writeFileSync(
    out,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        counts,
        inScopeTotal: inScope.length,
        inScope,
        compareToOldApproved2026: 14,
      },
      null,
      2,
    ),
  );
  if (inScope.length > 0) {
    fs.writeFileSync(
      FILES.approved2026,
      JSON.stringify(
        {
          builtAt: new Date().toISOString(),
          registrationYear: YEAR,
          filterField: "Approved Date (PrintPreview, improved parser)",
          filterNote: "Only Approved Date in calendar year 2026 — not last_modified or completion-at-registration.",
          district: "Hyderabad",
          listingsTotal: list.length,
          total: inScope.length,
          projects: inScope.map((r) => {
            const listing = list.find((p) => String(p.tgId) === String(r.tgId)) || {};
            return { ...listing, approvedOn: r.approvedOn, approvalField: "Approved Date", projectStatus: r.projectStatus };
          }),
        },
        null,
        2,
      ),
    );
  } else {
    process.stdout.write("skip approved-2026.json update (0 inScope); run rebuild-approved-from-enrich.js\n");
  }
  console.log("counts", counts, "inScope", inScope.length, "wrote", out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});