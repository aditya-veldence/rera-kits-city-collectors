// Re-fetch PrintPreview for enrich rows with empty Approved Date (Playwright session).
const fs = require("fs");
const path = require("path");
const { FILES, SEARCH_URL, ensureDataDirs } = require("./lib/tg-paths");
const { launchPortalBrowser, prepareSearchForm, submitSearchWithCaptcha } = require("./lib/tg-browser-session");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");
const { parseDdMmYyyyToIso, registeredInYear } = require("./lib/tg-search-parse");

const PROGRESS = path.join(path.dirname(FILES.listings), "tg-enrich-progress.json");
const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");

function pickApproval(fields) {
  const approved = fields["Approved Date"];
  if (approved) return { raw: approved, field: "Approved Date" };
  return { raw: "", field: "" };
}

function loadProgress() {
  return JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
}

function saveProgress(p) {
  fs.writeFileSync(PROGRESS, JSON.stringify(p, null, 2));
}

async function main() {
  ensureDataDirs();
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  const progress = loadProgress();
  const byTgId = progress.byTgId || {};
  const gaps = listings.filter((p) => {
    const r = byTgId[String(p.tgId)];
    return r && !r.approvedOn && !r.error && p.detailUrl;
  });
  if (!gaps.length) {
    console.log("no gaps");
    return;
  }
  process.stdout.write(`Gap-fill ${gaps.length} projects (CAPTCHA on search once)\n`);

  const { browser, page } = await launchPortalBrowser();
  try {
    await prepareSearchForm(page, { districtLabel: "Hyderabad", projectType: "Residential" });
    await submitSearchWithCaptcha(page, {});
    let found2026 = 0;
    for (const listing of gaps) {
      await page.goto(listing.detailUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.waitForTimeout(800);
      const html = await page.content();
      const parsed = parsePrintPreviewHtml(html, { detailUrl: listing.detailUrl });
      const pick = pickApproval(parsed.fields);
      const iso = parseDdMmYyyyToIso(pick.raw);
      const row = {
        tgId: listing.tgId,
        rera: parsed.rera || listing.rera,
        project: listing.project,
        promoter: listing.promoter,
        detailUrl: listing.detailUrl,
        approvalField: pick.field,
        approvedOnDisplay: pick.raw,
        approvedOn: iso,
        projectStatus: parsed.fields["Project Status"] || "",
        projectType: parsed.fields["Project Type"] || listing.projectType,
        projectId: parsed.projectId,
        enrichedAt: new Date().toISOString(),
        gapFill: true,
      };
      byTgId[String(listing.tgId)] = row;
      if (registeredInYear(iso, YEAR)) found2026 += 1;
      process.stdout.write(`${listing.tgId} ${pick.raw || "(empty)"} ${row.projectStatus}\n`);
    }
    progress.byTgId = byTgId;
    saveProgress(progress);
    console.log("done gaps", gaps.length, "new2026", found2026);
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});