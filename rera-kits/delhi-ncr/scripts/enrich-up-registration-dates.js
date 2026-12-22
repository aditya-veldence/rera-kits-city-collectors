/**
 * Phase D — UP rows without /MM/YYYY on listing: open Form C (View cert) and extract registration year.
 * Merges into lists/up-listings.json + lists/up-registration-enrich.json (resumable).
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { ensureRegionDirs, filesForRegion } = require("./lib/ncr-paths");
const { portalNameForKey } = require("./lib/up-districts");
const { registrationYearFromUpRera } = require("./lib/ncr-residential");
const { parseUpCertificateText } = require("./lib/parse-up-certificate");

process.env.NCR_REGION = "up";
const { FILES } = filesForRegion("up");
const ENRICH_FILE = path.join(path.dirname(FILES.listings), "up-registration-enrich.json");
const PILOT = Number(process.argv.find((a) => a.startsWith("--pilot="))?.split("=")[1] || "0");
const DELAY_MS = Number(process.env.NCR_DELAY_MS || "550");
const HEADLESS = process.env.NCR_HEADLESS !== "0";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadEnrich() {
  if (!fs.existsSync(ENRICH_FILE)) return { done: {}, discovered2026: [] };
  return JSON.parse(fs.readFileSync(ENRICH_FILE, "utf8"));
}

function saveEnrich(data) {
  fs.writeFileSync(ENRICH_FILE, JSON.stringify(data, null, 2));
}

async function openCertificate(page, rera, portalName) {
  const listUrl =
    "https://www.up-rera.in/frm_allprojectdistrictwise.aspx?districtname=" +
    encodeURIComponent(portalName);
  await page.goto(listUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
  const row = page.locator("tr").filter({
    has: page.locator("span", { hasText: rera }),
  });
  await row.getByRole("link", { name: "View", exact: true }).first().click();
  await page.waitForURL(/frm_registration_Affidavit|Affidavit/i, { timeout: 90000 }).catch(() => null);
  await sleep(1500);
  return page.locator("body").innerText();
}

async function main() {
  ensureRegionDirs("up");
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  let queue = listings.projects.filter((p) => !registrationYearFromUpRera(p.rera));
  if (PILOT > 0) queue = queue.slice(0, PILOT);
  const enrich = loadEnrich();
  const browser = await chromium.launch({ channel: "chrome", headless: HEADLESS });
  const page = await browser.newPage();

  let done = 0;
  let found2026 = 0;
  try {
    for (const row of queue) {
      if (enrich.done[row.rera]?.registrationYear != null) continue;
      const portal = portalNameForKey(row.districtKey) || row.district;
      try {
        const text = await openCertificate(page, row.rera, portal);
        const meta = parseUpCertificateText(text);
        enrich.done[row.rera] = {
          ...meta,
          enrichedAt: new Date().toISOString(),
          districtKey: row.districtKey,
          project: row.project,
        };
        const listingRow = listings.projects.find((p) => p.rera === row.rera);
        if (listingRow) {
          listingRow.registrationDate = meta.registrationDate;
          listingRow.registrationYearEnriched = meta.registrationYear;
          listingRow.projectTypeEnriched = meta.projectTypeFromCert || listingRow.projectType;
        }
        if (meta.registrationYear === 2026) {
          found2026 += 1;
          enrich.discovered2026.push({
            rera: row.rera,
            project: row.project,
            registrationDate: meta.registrationDate,
          });
        }
        done += 1;
        if (done % 10 === 0) console.log(`enriched ${done}/${queue.length}, 2026 found: ${found2026}`);
      } catch (e) {
        enrich.done[row.rera] = { error: e.message, at: new Date().toISOString() };
      }
      saveEnrich(enrich);
      await sleep(DELAY_MS);
    }
  } finally {
    await browser.close();
  }

  listings.enrichedAt = new Date().toISOString();
  listings.enrichNote = "registrationYearEnriched from Form C where RERA has no /MM/YYYY suffix";
  fs.writeFileSync(FILES.listings, JSON.stringify(listings, null, 2));
  console.log(`\nEnriched ${done} no-suffix projects. Additional 2026: ${found2026}`);
  console.log(`→ ${ENRICH_FILE}`);
  console.log(`→ ${FILES.listings}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});