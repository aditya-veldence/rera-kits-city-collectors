const { launchPortalBrowser, prepareSearchForm, submitSearchWithCaptcha, maximizeWindow } = require("./tg-browser-session");
const { goNextPageInvestigated, waitForGridReady } = require("./tg-page-investigate");
const {
  fetchPrintPreviewHtml: fetchFromGrid,
  findViewUrlOnGrid,
  openGridRowPopup,
  openViaDetailTab,
} = require("./tg-grid-detail-fetch");
const { absoluteDetailUrl } = require("./tg-print-preview-open");
const { extractGridRows } = require("./tg-search-parse");
const { parsePrintPreviewHtml } = require("./parse-tg-print-preview");
const { compareListingToPreview, htmlProjectName, isOfficialReraNumber } = require("./tg-identity");
const { previewUrlFromCertificate } = require("./tg-official-rera");

let fetchSession = null;

function sessionKey(listing) {
  const district = listing.searchDistrict || listing.districtLabel || "Hyderabad";
  const ptype =
    [listing.searchProjectType, listing.projectType].find((t) => t && String(t).trim()) || "Residential";
  return `${district}\0${ptype}`;
}

function asListing(listingOrUrl) {
  if (typeof listingOrUrl === "string") {
    return { detailUrl: listingOrUrl, searchDistrict: "Hyderabad", searchProjectType: "Residential", listingPage: 1 };
  }
  return listingOrUrl;
}

async function skipToPage(page, target, from) {
  let onPage = Math.max(1, from);
  while (onPage < target) {
    const nav = await goNextPageInvestigated(page, onPage);
    if (!nav.ok) return onPage;
    onPage += 1;
  }
  return onPage;
}

function previewMatchesListing(listing, html) {
  if (!html) return false;
  if (!listing?.project && !listing?.projectId) return false;
  const parsed = parsePrintPreviewHtml(html, { detailUrl: listing.detailUrl });
  return compareListingToPreview(listing, parsed).ok;
}

async function restartFetchGrid(listing) {
  if (fetchSession?.browser) await fetchSession.browser.close().catch(() => {});
  fetchSession = null;
  return ensureFetchGrid(listing);
}

async function ensureFetchGrid(listingOrUrl) {
  const listing = asListing(listingOrUrl);
  const key = sessionKey(listing);

  if (fetchSession?.context && fetchSession.key === key && !fetchSession.gridPage.isClosed()) {
    return fetchSession;
  }

  if (fetchSession?.browser) await fetchSession.browser.close().catch(() => {});

  const { browser, context } = await launchPortalBrowser();
  const gridPage = await context.newPage();
  await maximizeWindow(gridPage);
  const district = listing.searchDistrict || listing.districtLabel || "Hyderabad";
  const projectType =
    [listing.searchProjectType, listing.projectType].find((t) => t && String(t).trim()) || "Residential";
  await prepareSearchForm(gridPage, { districtLabel: district, projectType });
  await submitSearchWithCaptcha(gridPage);
  await waitForGridReady(gridPage, { pageNum: 1, maxMs: 90_000 });

  fetchSession = { browser, context, gridPage, key, onPage: 1, warmedGoto: false };
  return fetchSession;
}

/** @param {object|string} listingOrUrl approved-2026 row or detail URL */
async function fetchViaOfficialCertificate(listing) {
  const officialNo = listing.officialReraNumber || listing.rera;
  if (!isOfficialReraNumber(officialNo)) return null;
  const { browser, context } = await launchPortalBrowser();
  try {
    const previewUrl = await previewUrlFromCertificate(context, officialNo);
    if (!previewUrl) return null;
    const refererPage = await context.newPage();
    await refererPage.goto(`https://rerait.telangana.gov.in/searchlist/search?CertficateNo=${officialNo}`, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    const html = await openViaDetailTab(context, refererPage, previewUrl);
    await refererPage.close().catch(() => null);
    if (!html || !previewMatchesListing(listing, html)) return null;
    const cookies = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    return { html, cookies, detailUrl: previewUrl };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function fetchPrintPreviewHtml(listingOrUrl) {
  const listing = asListing(listingOrUrl);
  const official = await fetchViaOfficialCertificate(listing);
  if (official) return official;

  let session = await ensureFetchGrid(listing);
  const wantPage = Number(listing.listingPage || 1);
  if (wantPage < session.onPage) {
    session = await restartFetchGrid(listing);
  }
  if (session.onPage !== wantPage) {
    session.onPage = await skipToPage(session.gridPage, wantPage, session.onPage);
  }

  let html = await openGridRowPopup(session.context, session.gridPage, listing);
  if (html && !previewMatchesListing(listing, html)) html = null;

  if (!html) {
    const grid = await extractGridRows(session.gridPage);
    const viewUrl = findViewUrlOnGrid(grid, listing) || listing.detailUrl;
    if (viewUrl) {
      html = await fetchFromGrid(session.context, session.gridPage, viewUrl);
      if (html && !previewMatchesListing(listing, html)) html = null;
    }
  }

  if (!html && listing.detailUrl) {
    html = await openViaDetailTab(session.context, session.gridPage, absoluteDetailUrl(listing.detailUrl));
    if (html && !previewMatchesListing(listing, html)) html = null;
  }

  if (!html) {
    session = await restartFetchGrid(listing);
    if (session.onPage !== wantPage) {
      session.onPage = await skipToPage(session.gridPage, wantPage, session.onPage);
    }
    html = await openGridRowPopup(session.context, session.gridPage, listing);
    if (html && !previewMatchesListing(listing, html)) html = null;
  }

  if (!html) throw new Error("PrintPreview unauthorized, empty, or identity mismatch");

  const cookies = (await session.gridPage.context().cookies())
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  return { html, cookies, detailUrl: absoluteDetailUrl(listing.detailUrl) };
}

async function closeBrowserSession() {
  if (fetchSession?.browser) await fetchSession.browser.close().catch(() => {});
  fetchSession = null;
}

module.exports = { fetchPrintPreviewHtml, closeBrowserSession };