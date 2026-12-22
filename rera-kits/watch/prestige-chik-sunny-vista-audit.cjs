/**
 * Live K-RERA: Prestige Chikmagalur / Sunny Vista / Indavara aliases.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects";
const OUT = path.join(__dirname, "state", "prestige-chik-sunny-vista-audit.json");

const TABS = [
  { key: "applied", label: /Applications Applied For Registration/i },
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
  { key: "approved", label: /Applications Approved/i },
];

const PROJECT_SEARCHES = [
  { id: "sunny_vista", project: "Sunny Vista", promoter: "", district: "" },
  { id: "sunny_vista_chik", project: "Sunny Vista", promoter: "", district: "Chikkamagaluru" },
  { id: "sunny", project: "Sunny", promoter: "", district: "Chikkamagaluru" },
  { id: "vista", project: "Vista", promoter: "", district: "Chikkamagaluru" },
  { id: "indavara_chik", project: "Indavara", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_indavara", project: "Prestige Indavara", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_chik", project: "Prestige", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_promoter_chik", project: "", promoter: "Prestige", district: "Chikkamagaluru" },
  { id: "district_chik", project: "", promoter: "", district: "Chikkamagaluru" },
];

const RELEVANT =
  /SUNNY|VISTA|INDAVARA|PRESTIGE|ESTATES PROJECTS|FALCON|HABITAT|PROJECTS PRIVATE|DEVELOPERS PRIVATE|PLOTTED/i;

function pickHits(rows) {
  return rows.filter((row) => RELEVANT.test(row));
}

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

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const report = {
    auditedAt: new Date().toISOString(),
    source: URL,
    searches: {},
    allHits: [],
    sunnyVistaHits: [],
    conclusion: null,
  };

  for (const tab of TABS) {
    for (const q of PROJECT_SEARCHES) {
      const key = `${tab.key}/${q.id}`;
      try {
        const { info, rows } = await search(page, tab.label, q);
        const hits = pickHits(rows);
        const sunny = rows.filter((r) => /SUNNY/i.test(r) && /VISTA/i.test(r));
        report.searches[key] = { info, count: rows.length, hits, sunnyVistaRows: sunny };
        for (const row of hits) {
          report.allHits.push({ tab: tab.key, pass: q.id, row });
        }
        for (const row of sunny) {
          report.sunnyVistaHits.push({ tab: tab.key, pass: q.id, row });
        }
      } catch (e) {
        report.searches[key] = { error: String(e.message || e).split("\n")[0] };
      }
    }
  }

  await browser.close();

  const uniq = new Map();
  for (const h of report.allHits) uniq.set(`${h.tab}|${h.row}`, h);
  report.allHits = [...uniq.values()];
  const sunnyUniq = new Map();
  for (const h of report.sunnyVistaHits) sunnyUniq.set(`${h.tab}|${h.row}`, h);
  report.sunnyVistaHits = [...sunnyUniq.values()];

  if (report.sunnyVistaHits.length) {
    report.conclusion = "FOUND_SUNNY_VISTA — see sunnyVistaHits (verify promoter linkage to Prestige).";
  } else if (report.allHits.some((h) => /INDAVARA/i.test(h.row))) {
    report.conclusion = "FOUND_INDAVARA — Indavara name on portal; check if Prestige SPV.";
  } else if (report.allHits.some((h) => /PRESTIGE/i.test(h.row) && /CHIKKAMAGALUR|CHIKMAGALUR/i.test(h.row))) {
    report.conclusion = "FOUND_PRESTIGE_CHIK — Prestige row in Chikkamagaluru district.";
  } else if (report.allHits.length) {
    report.conclusion = "PARTIAL_HITS — related names only; no clear Sunny Vista / Prestige Chik match.";
  } else {
    report.conclusion = "NOT_FOUND — no Sunny Vista, Indavara, or Prestige in Chikkamagaluru on any tab searched.";
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(report.conclusion);
  if (report.sunnyVistaHits.length) console.log("Sunny Vista:", JSON.stringify(report.sunnyVistaHits, null, 2));
  if (report.allHits.length) console.log("All hits:", JSON.stringify(report.allHits.slice(0, 20), null, 2));
  console.log("written", OUT);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});