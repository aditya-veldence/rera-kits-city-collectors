/**
 * Live K-RERA check for Prestige Indavara (Chikkamagaluru). No local repo RERA DB.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects";
const ROOT = path.join(__dirname);
const STATE_PATH = path.join(ROOT, "state", "prestige-indavara-krera.json");

const TABS = [
  { key: "applied", label: /Applications Applied For Registration/i },
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
  { key: "approved", label: /Applications Approved/i },
];

function isHit(rowText) {
  return /prestige/i.test(rowText) && /indavara|prestige indavara/i.test(rowText);
}

async function searchTab(page, tab) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByRole("link", { name: tab.label }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
  await page.locator("#projectName").fill("Prestige Indavara");
  await page.locator("#firmName").fill("");
  await page.locator("#projectDist").selectOption({ label: "Chikkamagaluru" });
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForTimeout(6000);

  let rows = await page.evaluate(() => {
    const tbody = document.querySelector("#approvedTable tbody");
    if (!tbody) return [];
    return [...tbody.querySelectorAll("tr")]
      .map((tr) => tr.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && !/no data available/i.test(t));
  });

  const hits = rows.filter(isHit);
  if (hits.length) return hits.map((row) => ({ tab: tab.key, row }));

  await page.locator("#projectName").fill("Indavara");
  await page.locator("#firmName").fill("Prestige Estates");
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForTimeout(6000);

  rows = await page.evaluate(() => {
    const tbody = document.querySelector("#approvedTable tbody");
    if (!tbody) return [];
    return [...tbody.querySelectorAll("tr")]
      .map((tr) => tr.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && !/no data available/i.test(t));
  });

  return rows.filter(isHit).map((row) => ({ tab: tab.key, row }));
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const hits = [];
  const tabErrors = [];

  for (const tab of TABS) {
    try {
      hits.push(...(await searchTab(page, tab)));
    } catch (err) {
      const msg = String(err.message || err).split("\n")[0];
      tabErrors.push({ tab: tab.key, error: msg });
      console.warn(`Tab ${tab.key} failed:`, msg);
    }
  }
  await browser.close();

  if (tabErrors.length === TABS.length) {
    console.error("K-RERA watch: all tabs failed (network or portal). No status change.");
    process.exit(1);
  }

  const prev = fs.existsSync(STATE_PATH)
    ? JSON.parse(fs.readFileSync(STATE_PATH, "utf8"))
    : null;
  const now = new Date().toISOString();
  const found = hits.length > 0;
  const newlyFound = found && !prev?.found;

  const state = {
    watch: "Prestige Indavara · Chikkamagaluru · live K-RERA only",
    source: URL,
    lastCheckedAt: now,
    found,
    newlyFound,
    hitCount: hits.length,
    hits,
    tabErrors,
    previousFound: prev?.found ?? false,
  };

  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));

  const storeDir = path.join(
    process.env.USERPROFILE || "",
    "AppData",
    "Local",
    "Cursor",
    "AgentStores",
    "cursor_agent_stores",
    "u317496842",
    "files",
  );
  if (fs.existsSync(path.dirname(storeDir))) {
    fs.mkdirSync(storeDir, { recursive: true });
    const summary = [
      "# Prestige Indavara — K-RERA watch",
      "",
      `Last checked: ${now}`,
      `Status: ${found ? "**FOUND on K-RERA**" : "Not on portal yet"}`,
      "",
      found
        ? hits.map((h) => `- [${h.tab}] ${h.row}`).join("\n")
        : "No match in Applied / Under process / Under query / Approved.",
      "",
      "Re-run: `npm run watch:prestige-indavara` from `rera-kits/bengaluru`.",
    ].join("\n");
    fs.writeFileSync(path.join(storeDir, "prestige-indavara-krera-watch.md"), summary);
  }

  if (found) {
    console.log("K-RERA: PRESTIGE INDAVARA FOUND");
    console.log(JSON.stringify(hits, null, 2));
    process.exit(newlyFound ? 2 : 0);
  }
  console.log("K-RERA: Prestige Indavara not listed yet (" + now + ")");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});