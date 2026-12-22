/**
 * Retry dump of K-RERA Under Process + Under Query using broadened searches.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects?language=en";
const OUT = path.join(__dirname, "state", "prestige-chik-process-query.json");
const NEEDLE = /prestige|indavara|sunny\s*vista|chikkamagalur|chikmagalur/i;

const TABS = [
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
];

const ATTEMPTS = [
  { project: "", firm: "LIMITED" },
  { project: "", firm: "PVT" },
  { project: "LAYOUT", firm: "" },
  { project: "", firm: "PROJECT" },
  { project: "PHASE", firm: "" },
  { project: "", firm: "DEVELOPERS" },
];

async function dumpTab(page, tab) {
  for (const a of ATTEMPTS) {
    await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 180000 });
    await page.getByRole("link", { name: tab.label }).click();
    await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
    await page.locator("#projectName").fill(a.project);
    await page.locator("#firmName").fill(a.firm);
    await page.locator('input[name="btn1"][value="Search"]').click({ noWaitAfter: true });
    await page.waitForTimeout(4000);
    if (/projectViewDetails/i.test(page.url()) && !(await page.locator("#approvedTable").count())) {
      continue;
    }
    const hasTable = await page.locator("#approvedTable").count();
    if (!hasTable) continue;
    for (let i = 0; i < 80; i++) {
      const ok = await page.evaluate(() => {
        try {
          const dt = $("#approvedTable").DataTable();
          if (dt.page.len() !== -1) {
            dt.page.len(-1).draw(false);
            return false;
          }
          return dt.rows().count() >= dt.settings()[0].fnRecordsTotal();
        } catch {
          return false;
        }
      });
      if (ok) break;
      await page.waitForTimeout(700);
    }
    const info = await page.locator("#approvedTable_info").innerText().catch(() => "");
    const rows = (await page.locator("#approvedTable tbody tr").allInnerTexts()).map((r) =>
      r.replace(/\s+/g, " ").trim(),
    );
    if (rows.length) {
      return { attempt: a, info, count: rows.length, hits: rows.filter((r) => NEEDLE.test(r)), rows };
    }
  }
  throw new Error(tab.key + " could not load a result table");
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.on("dialog", (d) => d.accept().catch(() => {}));
  const out = { checkedAt: new Date().toISOString(), dumps: {} };
  try {
    for (const tab of TABS) {
      console.log("dump", tab.key);
      try {
        const d = await dumpTab(page, tab);
        out.dumps[tab.key] = { attempt: d.attempt, info: d.info, count: d.count, hits: d.hits };
        console.log(" ", d.count, "hits", d.hits.length, d.info);
        if (d.hits.length) console.log(d.hits.slice(0, 10).join("\n"));
      } catch (e) {
        out.dumps[tab.key] = { error: e.message };
        console.log(" FAIL", e.message);
      }
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log("wrote", OUT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
