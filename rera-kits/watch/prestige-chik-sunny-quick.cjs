/** Quick K-RERA: Sunny Vista + Chikkamagaluru (4 tabs, focused queries). */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects?language=en";
const OUT = path.join(__dirname, "state", "prestige-chik-sunny-vista-audit.json");

const TABS = [
  { key: "applied", label: /Applications Applied For Registration/i },
  { key: "approved", label: /Applications Approved/i },
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
];

const QUERIES = [
  { id: "sunny_vista_all", project: "Sunny Vista", promoter: "", district: "" },
  { id: "sunny_vista_chik", project: "Sunny Vista", promoter: "", district: "Chikkamagaluru" },
  { id: "sunny_chik", project: "Sunny", promoter: "", district: "Chikkamagaluru" },
  { id: "district_chik", project: "", promoter: "", district: "Chikkamagaluru" },
];

async function runSearch(page, tabLabel, q) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.getByRole("link", { name: tabLabel }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 60000 });
  await page.locator("#projectName").fill(q.project || "");
  await page.locator("#firmName").fill(q.promoter || "");
  const dist = page.locator("#projectDist");
  if (q.district) await dist.selectOption({ label: q.district });
  else await dist.selectOption({ label: "--Select District--" }).catch(() => {});
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForTimeout(6000);
  await page.evaluate(() => {
    try {
      window.$("#approvedTable").DataTable().page.len(-1).draw(false);
    } catch (_) {}
  });
  await page.waitForTimeout(2000);
  return page.evaluate(() => {
    const info = document.querySelector("#approvedTable_info")?.innerText || "";
    const rows = [...(document.querySelector("#approvedTable tbody")?.querySelectorAll("tr") || [])]
      .map((tr) => tr.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && !/no data available/i.test(t));
    return { info, rows };
  });
}

function relevant(rows) {
  return rows.filter((r) => /SUNNY|VISTA|INDAVARA|PRESTIGE/i.test(r));
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const report = { auditedAt: new Date().toISOString(), source: URL, hits: [], sunnyVista: [], districtSunny: [] };

  for (const tab of TABS) {
    for (const q of QUERIES) {
      const key = `${tab.key}/${q.id}`;
      process.stdout.write(`${key}… `);
      try {
        const { info, rows } = await runSearch(page, tab.label, q);
        const rel = relevant(rows);
        const sunny = rows.filter((r) => /SUNNY/i.test(r));
        console.log(info || rows.length + " rows", rel.length ? `HIT ${rel.length}` : "");
        for (const row of rel) report.hits.push({ key, row });
        for (const row of sunny) {
          report.sunnyVista.push({ key, row });
          if (q.id === "district_chik") report.districtSunny.push({ key, row });
        }
      } catch (e) {
        console.log("ERR", e.message.split("\n")[0]);
        report.hits.push({ key, error: e.message });
      }
    }
  }
  await browser.close();

  const uniq = (arr) => [...new Map(arr.map((h) => [h.row, h])).values()];
  report.hits = uniq(report.hits.filter((h) => h.row));
  report.sunnyVista = uniq(report.sunnyVista);
  report.conclusion = report.sunnyVista.length
    ? `FOUND — ${report.sunnyVista.length} row(s) with SUNNY in name (see sunnyVista).`
    : report.hits.length
      ? `POSSIBLE — ${report.hits.length} Prestige/Indavara/Vista-related row(s).`
      : "NOT_FOUND — no Sunny Vista / Sunny / Prestige-Indavara hits in searched tabs.";

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log("\n" + report.conclusion);
  if (report.sunnyVista.length) console.log(JSON.stringify(report.sunnyVista, null, 2));
  if (report.hits.length) console.log(JSON.stringify(report.hits, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});