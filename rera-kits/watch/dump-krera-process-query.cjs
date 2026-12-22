/**
 * Dump K-RERA Under Process + Under Query full tables and scan for Prestige Chik aliases.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects?language=en";
const OUT = path.join(__dirname, "state", "prestige-chik-process-query.json");

const TABS = [
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
  { key: "applied", label: /Applications Applied For Registration/i },
];

const NEEDLE =
  /prestige|indavara|sunny\s*vista|sunnyvista|chikkamagalur|chikmagalur|indira gandhi|ig road/i;

async function dumpTab(page, tab) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("link", { name: tab.label }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
  // Broad search so the portal returns a list, not a single detail page.
  await page.locator("#projectName").fill("");
  await page.locator("#firmName").fill("LIMITED");
  await page.locator('input[name="btn1"][value="Search"]').click({ noWaitAfter: true });
  await page.waitForTimeout(4000);
  if (/projectViewDetails/i.test(page.url())) {
    await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 180000 });
    await page.getByRole("link", { name: tab.label }).click();
    await page.locator("#firmName").fill("PVT");
    await page.locator('input[name="btn1"][value="Search"]').click({ noWaitAfter: true });
    await page.waitForTimeout(4000);
  }
  if (/projectViewDetails/i.test(page.url())) {
    throw new Error(tab.key + " redirected to project detail");
  }
  await page.waitForSelector("#approvedTable", { timeout: 120000 });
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
    await page.waitForTimeout(800);
  }
  const info = await page.locator("#approvedTable_info").innerText().catch(() => "");
  const rows = (await page.locator("#approvedTable tbody tr").allInnerTexts()).map((r) =>
    r.replace(/\s+/g, " ").trim(),
  );
  return { info, count: rows.length, rows, hits: rows.filter((r) => NEEDLE.test(r)) };
}

async function namedSearch(page, tab, project, promoter, district) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("link", { name: tab.label }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
  await page.locator("#projectName").fill(project || "");
  await page.locator("#firmName").fill(promoter || "");
  if (district) await page.locator("#projectDist").selectOption({ label: district });
  await page.locator('input[name="btn1"][value="Search"]').click({ noWaitAfter: true });
  await page.waitForTimeout(4500);
  const url = page.url();
  if (/projectViewDetails/i.test(url)) {
    const text = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 1200);
    return { redirected: true, url, text, hits: NEEDLE.test(text) ? [text] : [] };
  }
  const info = await page.locator("#approvedTable_info").innerText().catch(() => "");
  const rows = (await page.locator("#approvedTable tbody tr").allInnerTexts().catch(() => [])).map((r) =>
    r.replace(/\s+/g, " ").trim(),
  );
  return { redirected: false, info, count: rows.length, rows: rows.slice(0, 20), hits: rows.filter((r) => NEEDLE.test(r)) };
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.on("dialog", (d) => d.accept().catch(() => {}));
  const out = { checkedAt: new Date().toISOString(), dumps: {}, searches: {} };
  try {
    for (const tab of TABS.filter((t) => t.key !== "applied")) {
      console.log("dump", tab.key);
      try {
        out.dumps[tab.key] = await dumpTab(page, tab);
        console.log(" ", out.dumps[tab.key].count, "hits", out.dumps[tab.key].hits.length, out.dumps[tab.key].info);
      } catch (e) {
        out.dumps[tab.key] = { error: e.message };
        console.log(" FAIL", e.message);
      }
    }

    const applied = TABS.find((t) => t.key === "applied");
    const queries = [
      ["sunny_vista", "Sunny Vista", "", ""],
      ["indavara", "Indavara", "", ""],
      ["prestige_chik", "Prestige", "", "Chikkamagaluru"],
      ["prestige_estates_chik", "", "Prestige Estates", "Chikkamagaluru"],
      ["chik_limited", "", "LIMITED", "Chikkamagaluru"],
    ];
    for (const [id, project, promoter, district] of queries) {
      console.log("search applied", id);
      try {
        out.searches[id] = await namedSearch(page, applied, project, promoter, district);
        const s = out.searches[id];
        console.log(" ", s.redirected ? "redirect" : s.count, "hits", (s.hits || []).length, s.info || "");
      } catch (e) {
        out.searches[id] = { error: e.message };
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
