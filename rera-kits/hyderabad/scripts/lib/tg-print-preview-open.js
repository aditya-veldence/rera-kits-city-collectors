const { launchPortalBrowser, prepareSearchForm, submitSearchWithCaptcha, maximizeWindow } = require("./tg-browser-session");
const { goNextPageInvestigated } = require("./tg-page-investigate");

let session = null;

function absoluteDetailUrl(detailUrl) {
  if (!detailUrl) return "";
  if (/^https?:\/\//i.test(detailUrl)) return detailUrl;
  return new URL(detailUrl, "https://rerait.telangana.gov.in").href;
}

function extractQueryToken(detailUrl) {
  const m = String(detailUrl).match(/[?&]q=([^&]+)/);
  return m ? decodeURIComponent(m[1]).slice(0, 32) : "";
}

function htmlOk(html) {
  return (
    html &&
    html.length > 8000 &&
    !/unauthorized access/i.test(html) &&
    (html.includes("Approved Date") || html.includes("ProjectID") || html.includes("Project Name"))
  );
}

function sessionKey(listing) {
  const district = listing?.searchDistrict || listing?.districtLabel || "Hyderabad";
  const type = listing?.searchProjectType || listing?.projectType || "Residential";
  return `${district}\0${type}`;
}

async function ensureListingSearch(listing) {
  const key = sessionKey(listing);
  if (session?.page && !session.page.isClosed() && session.key === key) return session;

  if (session?.browser) await session.browser.close().catch(() => {});
  const { browser, page } = await launchPortalBrowser();
  await maximizeWindow(page);
  await prepareSearchForm(page, {
    districtLabel: listing.searchDistrict || listing.districtLabel || "Hyderabad",
    projectType: listing.searchProjectType || "Residential",
  });
  await submitSearchWithCaptcha(page, {});
  session = { browser, page, key, gridPage: 1 };
  return session;
}

async function skipGridToPage(page, target) {
  if (target <= 1) return 1;
  let pageNum = 1;
  while (pageNum < target) {
    const nav = await goNextPageInvestigated(page, pageNum);
    if (!nav.ok) return pageNum;
    pageNum += 1;
  }
  return pageNum;
}

async function clickViewOnGrid(page, listing, maxPages = 160) {
  let pageNum = session?.gridPage || 1;
  const wantPage = Number(listing.listingPage || 0);
  if (wantPage > 1 && pageNum < wantPage) {
    pageNum = await skipGridToPage(page, wantPage);
    session.gridPage = pageNum;
  }

  for (let i = 0; i < maxPages; i += 1) {
    const href = await page.evaluate((detailUrl) => {
      const q = detailUrl.split("q=")[1]?.split("&")[0] || "";
      const anchors = [...document.querySelectorAll("#gridview a[href*='PrintPreview']")];
      const hit = anchors.find((a) => {
        const h = a.getAttribute("href") || "";
        return h.includes(q) || h.includes(q.slice(0, 20));
      });
      return hit?.getAttribute("href") || null;
    }, listing.detailUrl);
    if (href) {
      await page.evaluate((h) => {
        const a = [...document.querySelectorAll("#gridview a[href*='PrintPreview']")].find(
          (el) => (el.getAttribute("href") || "") === h,
        );
        a?.click();
      }, href);
      await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 120_000 }).catch(() => null);
      await page.waitForTimeout(800);
      const html = await page.content();
      await page.goBack({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(async () => {
        await ensureListingSearch(listing);
      });
      session.gridPage = pageNum;
      return html;
    }
    const nav = await goNextPageInvestigated(page, pageNum);
    if (!nav.ok) break;
    pageNum += 1;
    session.gridPage = pageNum;
  }
  return null;
}

/** @param {object|string} listingOrUrl listing row or detailUrl */
async function openPrintPreview(listingOrUrl, meta = {}) {
  const listing =
    typeof listingOrUrl === "string"
      ? { detailUrl: listingOrUrl, ...meta }
      : listingOrUrl;
  const { page } = await ensureListingSearch(listing);
  let html = await clickViewOnGrid(page, listing);
  if (!htmlOk(html)) {
    const full = absoluteDetailUrl(listing.detailUrl);
    await page.goto(full, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await page.waitForTimeout(600);
    html = await page.content();
  }
  if (!htmlOk(html)) throw new Error("PrintPreview unauthorized or empty");
  const cookies = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  return { html, cookies, detailUrl: absoluteDetailUrl(listing.detailUrl) };
}

async function closePrintPreviewSession() {
  if (session?.browser) await session.browser.close().catch(() => {});
  session = null;
}

module.exports = {
  openPrintPreview,
  closePrintPreviewSession,
  absoluteDetailUrl,
  htmlOk,
};