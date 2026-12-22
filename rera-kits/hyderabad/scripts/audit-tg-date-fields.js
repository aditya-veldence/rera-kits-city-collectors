// Audit date labels on PrintPreview for projects with listing last_modified in 2026
const fs = require("fs");
const path = require("path");
const { FILES } = require("./lib/tg-paths");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

function extractLabelBlocks(html) {
  const fields = {};
  const re =
    /<label[^>]*>([\s\S]*?)<\/label>\s*<\/div>\s*<div[^>]*>\s*([\s\S]*?)<\/div>\s*<div class="clearfix"/gi;
  let m;
  while ((m = re.exec(html))) {
    const key = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    const val = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    if (key && val) fields[key] = val;
  }
  return fields;
}

function dateKeys(fields) {
  return Object.entries(fields).filter(([k, v]) => /date|registration|approved|certificate|rera|modified|completion/i.test(k + v) && /\d{1,2}\/\d{1,2}\/\d{4}/.test(v));
}

async function main() {
  const list = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  const prog = fs.existsSync(path.join(path.dirname(FILES.listings), "tg-enrich-progress.json"))
    ? JSON.parse(fs.readFileSync(path.join(path.dirname(FILES.listings), "tg-enrich-progress.json"), "utf8"))
    : { byTgId: {} };
  const samples = list
    .filter((p) => p._raw?.last_modified_date?.includes("2026"))
    .slice(0, 12);
  const out = [];
  for (const p of samples) {
    const res = await fetch(p.detailUrl, { headers: { "User-Agent": UA } });
    const html = await res.text();
    const fields = extractLabelBlocks(html);
    const enrich = prog.byTgId[String(p.tgId)];
    out.push({
      tgId: p.tgId,
      project: p.project,
      lastModifiedListing: p._raw?.last_modified_date,
      enrichApprovedOn: enrich?.approvedOn,
      enrichField: enrich?.approvalField,
      dateFields: dateKeys(fields),
      allDateLabels: Object.keys(fields).filter((k) => /date|registration|approved|certificate|rera/i.test(k)),
    });
  }
  const auditPath = path.join(path.dirname(FILES.listings), "tg-2026-date-audit.json");
  fs.writeFileSync(auditPath, JSON.stringify({ builtAt: new Date().toISOString(), samples: out }, null, 2));
  console.log("wrote", auditPath);
  for (const row of out.slice(0, 5)) {
    console.log(row.tgId, row.project, "approved", row.enrichApprovedOn, "dates", row.dateFields.map((d) => d[0] + "=" + d[1]).join("; "));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});