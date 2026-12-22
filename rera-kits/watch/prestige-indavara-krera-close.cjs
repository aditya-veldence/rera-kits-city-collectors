/**
 * Focused closing audit — Prestige Indavara on live K-RERA (27 Nov 2026).
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects";
const OUT = path.join(__dirname, "state", "prestige-indavara-krera-audit.json");

const TABS = [
  { key: "applied", label: /Applications Applied For Registration/i },
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
  { key: "approved", label: /Applications Approved/i },
];

const SPV = /PRESTIGE (ESTATES|FALCON|HABITAT|SOUTHCITY|PROJECTS|OFFICE|CONSTRUCTION|HOSPITALITY|REALTY|AAA|NOTTINGHILL|WHITEFIELD|KAMMANAHALLI|PRIMROSE)|APEX REALTY/i;

async function search(page, tabLabel, fields) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByRole("link", { name: tabLabel }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 120000 });
  await page.locator("#projectName").fill(fields.project || "");
  await page.locator("#firmName").fill(fields.promoter || "");
  const dist = page.locator("#projectDist");
  if (fields.district) await dist.selectOption({ label: fields.district });
  else await dist.selectOption({ label: "--Select District--" }).catch(() => dist.selectOption({ index: 0 }));
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForTimeout(8000);
  await page.evaluate(() => {
    try {
      window.$("#approvedTable").DataTable().page.len(-1).draw(false);
    } catch (_) {}
  });
  await page.waitForTimeout(2500);
  return page.evaluate(() => {
    const info = document.querySelector("#approvedTable_info")?.innerText || "";
    const rows = [...(document.querySelector("#approvedTable tbody")?.querySelectorAll("tr") || [])]
      .map((tr) => tr.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && !/no data available/i.test(t));
    return { info, rows };
  });
}

function analyse(rows) {
  const hits = [];
  for (const row of rows) {
    const u = row.toUpperCase();
    if (/INDAVARA/i.test(row) || (SPV.test(row) && /CHIKKAMAGALUR|CHIKMAGALUR/i.test(row)) || (/\bPRESTIGE\b/i.test(row) && /CHIKKAMAGALUR|CHIKMAGALUR/i.test(row))) {
      hits.push(row);
    }
  }
  return hits;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const report = {
    auditedAt: new Date().toISOString(),
    source: URL,
    searches: {},
    allHits: [],
    conclusion: null,
  };

  const matrix = [
    { id: "chik_full", project: "", promoter: "", district: "Chikkamagaluru" },
    { id: "indavara_state", project: "Indavara", promoter: "", district: "" },
    { id: "prestige_promoter_chik", project: "", promoter: "Prestige", district: "Chikkamagaluru" },
    { id: "prestige_project_chik", project: "Prestige", promoter: "", district: "Chikkamagaluru" },
    { id: "prestige_indavara_chik", project: "Prestige Indavara", promoter: "", district: "Chikkamagaluru" },
    { id: "estates_promoter_chik", project: "", promoter: "Prestige Estates", district: "Chikkamagaluru" },
  ];

  for (const tab of TABS) {
    for (const m of matrix) {
      const key = `${tab.key}/${m.id}`;
      try {
        const { info, rows } = await search(page, tab.label, m);
        const hits = analyse(rows);
        report.searches[key] = { info, count: rows.length, hits };
        report.allHits.push(...hits.map((row) => ({ tab: tab.key, pass: m.id, row })));
      } catch (e) {
        report.searches[key] = { error: String(e.message || e).split("\n")[0] };
      }
    }
  }

  await browser.close();

  const uniq = new Map();
  for (const h of report.allHits) uniq.set(h.row, h);
  report.allHits = [...uniq.values()];

  const hasPrestigeIndavara = report.allHits.some((h) => /INDAVARA/i.test(h.row) && /PRESTIGE|ESTATES PROJECTS/i.test(h.row));
  const hasLikelySpv = report.allHits.some((h) => SPV.test(h.row));

  report.conclusion =
    report.allHits.length === 0
      ? "NOT_REGISTERED — No Prestige Indavara (or Prestige-group SPV in Chikkamagaluru) on K-RERA in Applied, Under Process, Under Query, or Approved as of audit time."
      : hasPrestigeIndavara || hasLikelySpv
        ? "REVIEW — Near-match rows found; verify manually."
        : "NOT_PRESTIGE_INDAVARA — Other Indavara/Prestige-adjacent hits only; not this project.";

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(report.conclusion);
  console.log("hits:", report.allHits.length);
  if (report.allHits.length) console.log(JSON.stringify(report.allHits, null, 2));
  console.log("written", OUT);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});