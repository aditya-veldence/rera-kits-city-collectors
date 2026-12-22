/**
 * Live K-RERA hunt: Prestige Sunny Vista / Indavara / Chikkamagaluru.
 * Writes rera-kits/watch/state/prestige-chik-find-now.json
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects?language=en";
const OUT = path.join(__dirname, "state", "prestige-chik-find-now.json");

const TABS = [
  { key: "applied", label: /Applications Applied For Registration/i },
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
  { key: "approved", label: /Applications Approved/i },
];

const QUERIES = [
  { id: "chik_district", project: "", promoter: "", district: "Chikkamagaluru" },
  { id: "sunny_vista", project: "Sunny Vista", promoter: "", district: "" },
  { id: "sunny", project: "Sunny", promoter: "", district: "Chikkamagaluru" },
  { id: "indavara", project: "Indavara", promoter: "", district: "" },
  { id: "indavara_chik", project: "Indavara", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_chik", project: "Prestige", promoter: "", district: "Chikkamagaluru" },
  { id: "prestige_estates_chik", project: "", promoter: "Prestige Estates", district: "Chikkamagaluru" },
  { id: "prestige_estates_state", project: "", promoter: "Prestige Estates", district: "" },
  { id: "ig_road", project: "Indira Gandhi", promoter: "", district: "Chikkamagaluru" },
  { id: "coffee", project: "Coffee", promoter: "", district: "Chikkamagaluru" },
];

function interesting(text) {
  return /prestige|indavara|sunny\s*vista|sunnyvista|chikkamagalur|chikmagalur|ig road|indira gandhi/i.test(
    text,
  );
}

async function search(page, tab, q) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByRole("link", { name: tab.label }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
  await page.locator("#projectName").fill(q.project || "");
  await page.locator("#firmName").fill(q.promoter || "");
  if (q.district) {
    await page.locator("#projectDist").selectOption({ label: q.district });
  } else {
    await page.locator("#projectDist").selectOption({ index: 0 }).catch(() => {});
  }
  await page.waitForTimeout(300);
  await page.locator('input[name="btn1"][value="Search"]').click({ noWaitAfter: true });
  await page.waitForTimeout(4500);

  if (/projectViewDetails/i.test(page.url())) {
    const body = await page.locator("body").innerText().catch(() => "");
    return {
      redirected: true,
      info: "single project detail",
      count: 1,
      rows: [body.slice(0, 500)],
      hits: interesting(body) ? [body.slice(0, 800)] : [],
    };
  }

  await page.waitForSelector("#approvedTable", { timeout: 60000 }).catch(() => null);
  const info = await page.locator("#approvedTable_info").innerText().catch(() => "");
  const empty = /no matching|no data|0 entries/i.test(info) || !info;

  if (!empty) {
    for (let i = 0; i < 40; i++) {
      const ok = await page.evaluate(() => {
        try {
          const dt = $("#approvedTable").DataTable();
          if (dt.page.len() !== -1) {
            dt.page.len(-1).draw(false);
            return false;
          }
          return dt.rows().count() >= dt.settings()[0].fnRecordsTotal();
        } catch {
          return true;
        }
      });
      if (ok) break;
      await page.waitForTimeout(700);
    }
  }

  const rows = await page
    .locator("#approvedTable tbody tr")
    .allInnerTexts()
    .catch(() => []);
  const cleaned = rows.map((r) => r.replace(/\s+/g, " ").trim()).filter((r) => r && !/no data|no matching/i.test(r));
  const hits = cleaned.filter(interesting);
  return { redirected: false, info, count: cleaned.length, rows: cleaned.slice(0, 8), hits };
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.on("dialog", (d) => d.accept().catch(() => {}));
  const results = [];
  try {
    for (const tab of TABS) {
      for (const q of QUERIES) {
        // Statewide Prestige Estates is huge; only run on applied+approved.
        if (q.id === "prestige_estates_state" && tab.key !== "applied" && tab.key !== "approved") continue;
        const key = `${tab.key}/${q.id}`;
        process.stdout.write(key + " … ");
        try {
          const r = await search(page, tab, q);
          results.push({ key, tab: tab.key, query: q, ...r });
          console.log(r.count, r.hits.length ? "HITS " + r.hits.length : "", r.info || "");
        } catch (e) {
          results.push({ key, tab: tab.key, query: q, error: e.message });
          console.log("FAIL", e.message);
        }
      }
    }
  } finally {
    await browser.close();
  }

  const allHits = [];
  for (const r of results) {
    for (const h of r.hits || []) allHits.push({ key: r.key, row: h });
  }
  const chikApplied = results.find((r) => r.key === "applied/chik_district");
  const payload = {
    checkedAt: new Date().toISOString(),
    source: URL,
    chikkamagaluruAppliedCount: chikApplied?.count ?? null,
    chikkamagaluruAppliedInfo: chikApplied?.info || "",
    hitCount: allHits.length,
    hits: allHits,
    results: results.map((r) => ({
      key: r.key,
      count: r.count,
      info: r.info,
      error: r.error,
      hits: r.hits,
      sample: r.rows,
    })),
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify({ out: OUT, hitCount: allHits.length, chikApplied: payload.chikkamagaluruAppliedCount }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
