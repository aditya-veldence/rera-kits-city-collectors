const { absoluteDetailUrl, htmlOk } = require("./tg-print-preview-open");
const { extractGridRows } = require("./tg-search-parse");

function qToken(detailUrl) {
  const m = String(detailUrl).match(/[?&]q=([^&]+)/);
  return m ? m[1] : "";
}

function findViewUrlOnGrid(grid, listing) {
  const wantId = String(listing.tgId || "");
  const token = qToken(listing.detailUrl);
  const wantName = String(listing.project || listing.project_name || "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  for (const r of grid.rows || []) {
    const sr = String(r.sr_no || r.id || "").replace(/^0+/, "") || "0";
    const wid = wantId.replace(/^0+/, "") || "0";
    const rowName = String(r.project_name || r.project || "")
      .toUpperCase()
      .replace(/\s+/g, " ")
      .trim();
    if (wantId && (String(r.sr_no) === wantId || sr === wid)) {
      return r.view_details_url || r.project_name_url || null;
    }
    if (wantName && rowName && rowName === wantName) {
      return r.view_details_url || r.project_name_url || null;
    }
    const u = String(r.view_details_url || r.project_name_url || "");
    if (!u) continue;
    if (token && u.includes(token)) return u;
    if (listing.detailUrl && (u === listing.detailUrl || listing.detailUrl.includes(u))) return u;
  }
  return null;
}

async function openGridRowPopup(context, gridPage, listing) {
  try {
    const [popup] = await Promise.all([
      context.waitForEvent("page", { timeout: 25_000 }),
      gridPage.evaluate(({ tgId, project }) => {
        const wantId = String(tgId || "").replace(/^0+/, "");
        const wantName = String(project || "")
          .toUpperCase()
          .replace(/\s+/g, " ")
          .trim();
        const rows = [...document.querySelectorAll("#gridview table tr")];
        for (const tr of rows) {
          const cells = [...tr.querySelectorAll("td")].map((td) => (td.innerText || "").trim());
          if (!cells.length) continue;
          const sr = String(cells[0] || "").replace(/^0+/, "");
          const rowText = cells.join(" ").toUpperCase().replace(/\s+/g, " ");
          const idHit = wantId && sr === wantId;
          const nameHit = wantName && cells.some((c) => c.toUpperCase().replace(/\s+/g, " ").trim() === wantName);
          if (!idHit && !nameHit) continue;
          const a = tr.querySelector("a[href*='PrintPreview']");
          if (!a) continue;
          a.setAttribute("target", "_blank");
          a.click();
          return true;
        }
        return false;
      }, { tgId: listing.tgId, project: listing.project }),
    ]);
    if (!popup) return null;
    await popup.waitForLoadState("domcontentloaded", { timeout: 90_000 }).catch(() => null);
    await popup.waitForTimeout(450);
    const html = await popup.content();
    await popup.close().catch(() => null);
    return htmlOk(html) ? html : null;
  } catch {
    return null;
  }
}

function hrefTail(href) {
  const s = String(href);
  return s.length > 80 ? s.slice(-80) : s;
}

async function openViaGridPopup(context, gridPage, absUrl) {
  const tail = hrefTail(absUrl);
  try {
    const [popup] = await Promise.all([
      context.waitForEvent("page", { timeout: 25_000 }),
      gridPage.evaluate((t) => {
        const links = [...document.querySelectorAll("#gridview a[href*='PrintPreview']")];
        const a = links.find((el) => {
          const h = el.href || el.getAttribute("href") || "";
          return h.includes(t) || h.endsWith(t.slice(-40));
        });
        if (!a) return false;
        a.setAttribute("target", "_blank");
        a.click();
        return true;
      }, tail),
    ]);
    if (!popup) return null;
    await popup.waitForLoadState("domcontentloaded", { timeout: 90_000 }).catch(() => null);
    await popup.waitForTimeout(450);
    const html = await popup.content();
    await popup.close().catch(() => null);
    return htmlOk(html) ? html : null;
  } catch {
    return null;
  }
}

async function openViaDetailTab(context, gridPage, absUrl) {
  const detailPage = await context.newPage();
  try {
    await detailPage.goto(absUrl, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
      referer: gridPage.url(),
    });
    await detailPage.waitForTimeout(500);
    const html = await detailPage.content();
    return htmlOk(html) ? html : null;
  } finally {
    await detailPage.close().catch(() => null);
  }
}

/**
 * Load PrintPreview HTML; grid search tab is never navigated away (stays on results).
 */
async function fetchPrintPreviewHtml(context, gridPage, viewUrlOrListing, opts = {}) {
  const viewUrl =
    typeof viewUrlOrListing === "string"
      ? viewUrlOrListing
      : findViewUrlOnGrid(await extractGridRows(gridPage), viewUrlOrListing) || viewUrlOrListing?.detailUrl;
  if (!viewUrl) return null;

  const abs = absoluteDetailUrl(viewUrl);
  if (!opts.skipPopup) {
    const popupHtml = await openViaGridPopup(context, gridPage, abs);
    if (popupHtml) return popupHtml;
  }
  return openViaDetailTab(context, gridPage, abs);
}

module.exports = {
  findViewUrlOnGrid,
  fetchPrintPreviewHtml,
  qToken,
  openViaGridPopup,
  openGridRowPopup,
  openViaDetailTab,
};