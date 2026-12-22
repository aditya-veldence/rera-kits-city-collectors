const { chromium } = require("playwright");
const URL = "https://rera.karnataka.gov.in/viewAllProjects?language=en";
const TABS = [
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
];
const ATTEMPTS = [
  { project: "", firm: "LIMITED" },
  { project: "", firm: "PVT" },
  { project: "LAYOUT", firm: "" },
  { project: "", firm: "" },
];

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.on("dialog", (d) => d.accept().catch(() => {}));
  for (const tab of TABS) {
    let done = false;
    for (const a of ATTEMPTS) {
      await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 180000 });
      await page.getByRole("link", { name: tab.label }).click();
      await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
      await page.locator("#projectName").fill(a.project);
      await page.locator("#firmName").fill(a.firm);
      await page.locator("#projectDist").selectOption({ label: "Chikkamagaluru" });
      await page.locator('input[name="btn1"][value="Search"]').click({ noWaitAfter: true });
      await page.waitForTimeout(4000);
      const info = await page.locator("#approvedTable_info").innerText().catch(() => "");
      const rows = await page.locator("#approvedTable tbody tr").allInnerTexts().catch(() => []);
      console.log(tab.key, JSON.stringify(a), page.url(), info, "rows", rows.length);
      if (rows.length && !/no data|no matching/i.test(rows.join(" "))) {
        console.log(rows.map((r) => r.replace(/\s+/g, " ").trim()).join("\n"));
        done = true;
        break;
      }
      if (/0 entries|no matching|no data/i.test(info)) {
        console.log(tab.key, "EMPTY");
        done = true;
        break;
      }
    }
    if (!done) console.log(tab.key, "NO_TABLE");
  }
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
