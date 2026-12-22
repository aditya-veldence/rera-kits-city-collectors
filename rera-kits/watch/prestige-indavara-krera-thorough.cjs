/**
 * Thorough live K-RERA sweep — Prestige Indavara / Chikkamagaluru (Dec 2026).
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects";
const OUT = path.join(__dirname, "state", "prestige-indavara-krera-audit.json");

const TABS = [
  { key: "applied", label: "Applications Applied For Registration" },
  { key: "under_process", label: "Applications under Process" },
  { key: "under_query", label: "Applications under Query" },
  { key: "approved", label: "Applications Approved" },
];

const PASSES = [
  { id: "district_chik", project: "", promoter: "", district: "Chikkamagaluru" },
  { id: "indavara_state", project: "Indavara", promoter: "", district: "" },
  { id: "prestige_indavara_chik", project: "Prestige Indavara", promoter: "", district: "Chikkamagaluru" },
  { id: "indavara_chik", project: "Indavara", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_project_chik", project: "Prestige", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_promoter_chik", project: "", promoter: "Prestige", district: "Chikkamagaluru" },
  { id: "estates_promoter_chik", project: "", promoter: "Prestige Estates", district: "Chikkamagaluru" },
  { id: "projects_pvt_chik", project: "", promoter: "Prestige Projects", district: "Chikkamagaluru" },
];

const SPV =
  /PRESTIGE (ESTATES|FALCON|HABITAT|SOUTHCITY|PROJECTS|OFFICE|HOSPITALITY|REALTY)|ESTATES PROJECTS LIMITED|PROJECTS PRIVATE LIMITED/i;

function analyse(rows) {
  const hits = [];
  for (const row of rows) {
    const u = row.toUpperCase();
    if (/INDAVARA/.test(u)) hits.push({ kind: "indavara", row });
    if (SPV.test(row) && /CHIKKAMAGALUR|CHIKMAGALUR/.test(u)) hits.push({ kind: "spv_chik", row });
    if (/\bPRESTIGE\b/.test(u) && /CHIKKAMAGALUR|CHIKMAGALUR/.test(u)) hits.push({ kind: "prestige_chik", row });
  }
  const uniq = new Map();
  for (const h of hits) uniq.set(h.row, h);
  return [...uniq.values()];
}

async function waitForm(page) {
  await page.locator("#projectName").waitFor({ state: "attached", timeout: 120000 });
  await page.waitForTimeout(2000);
}

async function searchOnce(page, pass) {
  const pn = page.locator("#projectName");
  const pr = page.locator("#firmName");
  await pn.fill(pass.project || "");
  await pr.fill(pass.promoter || "");
  const dist = page.locator("#projectDist");
  if (pass.district) await dist.selectOption({ label: pass.district }).catch(() => {});
  else await dist.selectOption({ index: 0 }).catch(() => {});
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForTimeout(9000);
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
    tabErrors: [],
    conclusion: null,
  };

  for (const tab of TABS) {
    try {
      await page.goto(URL, { waitUntil: "networkidle", timeout: 180000 });
      await page.getByRole("link", { name: new RegExp(tab.label, "i") }).first().click();
      await waitForm(page);
      for (const pass of PASSES) {
        const key = `${tab.key}/${pass.id}`;
        try {
          const { info, rows } = await searchOnce(page, pass);
          const hits = analyse(rows);
          report.searches[key] = { info, count: rows.length, hits };
          report.allHits.push(...hits.map((h) => ({ ...h, tab: tab.key, pass: pass.id })));
        } catch (e) {
          report.searches[key] = { error: String(e.message || e).split("\n")[0] };
        }
      }
    } catch (e) {
      report.tabErrors.push({ tab: tab.key, error: String(e.message || e).split("\n")[0] });
    }
  }

  await browser.close();

  const uniq = new Map();
  for (const h of report.allHits) uniq.set(h.row, h);
  report.allHits = [...uniq.values()];

  const confident =
    report.tabErrors.length < TABS.length &&
    Object.values(report.searches).some((s) => s.count != null && !s.error);

  report.conclusion =
    report.allHits.length > 0
      ? "POSSIBLE_MATCH — review allHits"
      : confident
        ? "NOT_ON_K_RERA — no Prestige/Indavara/SPV match in any successful search pass"
        : "INCONCLUSIVE — portal errors; see tabErrors and searches";

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(report.conclusion);
  console.log("hits:", report.allHits.length, "tabErrors:", report.tabErrors.length);
  if (report.allHits.length) console.log(JSON.stringify(report.allHits, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});