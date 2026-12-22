/** Capture MahaRERA public-view UI sections and label/value pairs from the page. */

async function scrapeMahaPublicPage(page) {
  return page.evaluate(() => {
    const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();

    const sectionTitles = [];
    const selectors = [
      "mat-expansion-panel-header",
      ".mat-expansion-panel-header",
      "mat-panel-title",
      ".mat-panel-title",
      '[role="tab"]',
      "h1",
      "h2",
      "h3",
      "h4",
      ".card-header",
      ".section-title",
    ];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        const t = norm(el.innerText);
        if (t && t.length < 200) sectionTitles.push({ selector: sel, title: t });
      });
    }

    const tables = [];
    document.querySelectorAll("table").forEach((table, i) => {
      const headers = [...table.querySelectorAll("th")].map((th) => norm(th.innerText)).filter(Boolean);
      const rowCount = table.querySelectorAll("tr").length;
      if (headers.length || rowCount > 1) {
        tables.push({ index: i, headers: headers.slice(0, 30), rowCount });
      }
    });

    const labels = [];
    const body = document.body?.innerText || "";
    for (const line of body.split("\n")) {
      const m = line.match(/^([A-Za-z0-9][^:]{2,80}):\s*(.+)$/);
      if (m) labels.push({ label: norm(m[1]), value: norm(m[2]).slice(0, 500) });
    }

    const uniqTitles = [];
    const seen = new Set();
    for (const item of sectionTitles) {
      const k = item.title.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      uniqTitles.push(item);
    }

    return {
      scrapedAt: new Date().toISOString(),
      documentTitle: document.title,
      bodyTextLength: body.length,
      sectionTitles: uniqTitles.slice(0, 120),
      tables: tables.slice(0, 40),
      labelValuePairs: labels.slice(0, 400),
    };
  });
}

module.exports = { scrapeMahaPublicPage };
