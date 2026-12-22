/**
 * Click every View / download control on the public project page (including tabbed
 * person sections) and save each PDF the portal fetches from DMS downloadDocumentForPublicView.
 */
const fs = require("fs");
const path = require("path");
const { classifyDocument, safeFile } = require("./maha-doc-folders");

const CLICK_SELECTOR = [
  "a.download",
  "a.Download",
  "[title='Click to Download']",
  "i.bi-cloud-download",
  "i.bi-eye-fill",
  "i.bi-eye",
  "i[class*='eye']",
  "i[class*='download']",
  "i[class*='file-pdf']",
  "i[class*='file-earmark']",
  "a[title*='Download' i]",
  "a[title*='View' i]",
  "button[title*='Download' i]",
  "button[title*='View' i]",
].join(",");

/** Broad pattern used only to audit for controls the selector above may have missed. */
const AUDIT_PATTERN = /eye|download|pdf|file|view|attach/i;

const CLICK_WAIT_MS = Number(process.env.MAHA_CLICK_WAIT_MS || "2500");

/** Returns the text of any open popup, then closes it. */
async function readAndCloseOverlays(page) {
  const text = await page.evaluate(() => {
    const modals = [...document.querySelectorAll(".modal.show, .modal[style*='display: block'], mat-dialog-container")];
    const t = modals.map((m) => (m.innerText || "").replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n---\n");
    document
      .querySelectorAll(".modal.show .btn-close, .modal.show [data-bs-dismiss='modal'], .modal.show .close")
      .forEach((b) => b.click());
    return t;
  });
  await page.keyboard.press("Escape").catch(() => {});
  return text;
}

/** Open "Click here to view" / "Click to see list" toggles and collapsed accordions. */
async function expandCollapsedSections(page) {
  for (let round = 0; round < 2; round += 1) {
    const clicked = await page.evaluate(() => {
      let n = 0;
      const toggles = [
        ...document.querySelectorAll(".accordion-button.collapsed, [aria-expanded='false'], [data-bs-toggle='collapse'], [data-toggle='collapse']"),
        ...[...document.querySelectorAll("button, a, div, span")].filter(
          (e) => e.children.length === 0 && /^click (here )?to (view|see list)$/i.test((e.innerText || "").trim()),
        ),
      ];
      for (const t of new Set(toggles)) {
        if (t.dataset.mahaExpanded) continue;
        t.dataset.mahaExpanded = "1";
        const clickable = t.closest("button, a, [data-bs-toggle], [data-toggle], .accordion-button") || t;
        clickable.click();
        n += 1;
      }
      return n;
    });
    if (!clicked) break;
    await page.waitForTimeout(1200);
  }
}

/** Tag not-yet-clicked controls in the current DOM and return their labels. */
async function tagPendingControls(page, selector) {
  return page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      const target = el.closest("a.download, a.Download, [title='Click to Download']") || el;
      if (target.dataset.mahaCaptured) continue;
      const href = target.tagName === "A" ? target.getAttribute("href") || "" : "";
      if (href && !href.startsWith("#") && !href.startsWith("javascript") && !href.startsWith("blob:")) continue;
      if (target !== el && el.tagName === "I" && target.dataset.mahaQueued) continue;
      const rect = target.getBoundingClientRect();
      if (!rect.width && !rect.height && !target.offsetParent) continue;
      target.dataset.mahaQueued = "1";
      const id = `maha-${Math.random().toString(36).slice(2, 10)}`;
      target.dataset.mahaId = id;
      const tr = target.closest("tr");
      const card = target.closest(".card, .white-box, section, .accordion-item, .tab-pane");
      const header = card?.querySelector("h4, h5, h6, .card-header, .accordion-button")?.innerText || "";
      out.push({
        id,
        row: (tr ? tr.innerText : target.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160),
        header: header.replace(/\s+/g, " ").trim().slice(0, 80),
      });
    }
    return out;
  }, selector);
}

/** Any row of 2+ sibling text buttons outside tables/popups is treated as a tab bar. */
async function listTabButtons(page) {
  return page.evaluate(() => {
    const skip = /^(submit|search|close|cancel|ok|yes|no|reset|back|print|click (here )?to (view|see list))$/i;
    const parents = new Set();
    for (const b of document.querySelectorAll("button, [role='tab'], .nav-link")) {
      if (b.closest("table, .modal, form")) continue;
      parents.add(b.parentElement);
    }
    const labels = [];
    for (const p of parents) {
      const btns = [...p.children].filter((c) => c.matches("button, [role='tab'], .nav-link"));
      const texts = btns.map((b) => (b.innerText || "").trim().replace(/\s+/g, " ")).filter((t) => t && t.length < 60 && !skip.test(t));
      if (texts.length >= 2) labels.push(...texts);
    }
    return [...new Set(labels)];
  });
}

async function clickTab(page, label) {
  await page.evaluate((text) => {
    const btn = [...document.querySelectorAll("button, [role='tab'], .nav-link")].find(
      (b) => (b.innerText || "").trim().replace(/\s+/g, " ") === text,
    );
    if (btn) btn.click();
  }, label);
  await page.waitForTimeout(800);
}

/** Section headings + any icon/link that looks like a document control but was never clicked. */
async function auditPage(page, auditSource) {
  return page.evaluate((src) => {
    const re = new RegExp(src, "i");
    const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, .card-header, .accordion-button")]
      .map((h) => (h.innerText || "").trim().replace(/\s+/g, " ").slice(0, 80))
      .filter(Boolean);
    const unvisited = [...document.querySelectorAll("i, a, button, img, span")]
      .filter((e) => !e.dataset.mahaCaptured && !e.closest("[data-maha-captured]") && !e.querySelector("[data-maha-captured]"))
      .filter((e) => re.test(`${e.className?.baseVal ?? e.className} ${e.getAttribute("title") || ""} ${e.getAttribute("aria-label") || ""}`))
      .filter((e) => e.offsetParent)
      .map((e) => {
        const tr = e.closest("tr");
        return `${e.tagName}.${String(e.className?.baseVal ?? e.className).slice(0, 50)} | ${(tr ? tr.innerText : e.innerText || "").replace(/\s+/g, " ").trim().slice(0, 100)}`;
      });
    return { headings: [...new Set(headings)], unvisited: [...new Set(unvisited)].slice(0, 100) };
  }, auditSource);
}

async function captureClickDocuments(page, projectRoot, options = {}) {
  const outManifest = path.join(projectRoot, "extract", "click-capture-manifest.json");
  const skipDocumentIds = options.skipDocumentIds || new Set();
  const saved = [];
  const seenDocIds = new Set();
  const pendingByDoc = new Map();
  const popups = [];
  let lastContext = { row: "", header: "", tab: "" };

  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => {
    window.open = () => null;
  });

  const onResponse = async (response) => {
    if (!response.url().includes("downloadDocumentForPublicView")) return;
    let reqBody = {};
    try {
      reqBody = JSON.parse(response.request().postData() || "{}");
    } catch {
      /* ignore */
    }
    const documentId = String(reqBody.documentId || "");
    if (!documentId || seenDocIds.has(documentId)) return;
    seenDocIds.add(documentId);
    const ctx = { ...lastContext };
    const job = (async () => {
      if (skipDocumentIds.has(documentId)) {
        saved.push({ documentId, fileName: reqBody.fileName, ...ctx, status: "already saved" });
        return;
      }
      try {
        if (response.status() !== 200) {
          saved.push({ documentId, fileName: reqBody.fileName, ...ctx, status: `http ${response.status()}` });
          return;
        }
        const buf = await response.body();
        if (!buf || buf.length < 200) {
          saved.push({ documentId, fileName: reqBody.fileName, ...ctx, status: "empty" });
          return;
        }
        const originalName = reqBody.fileName || `${documentId.slice(0, 8)}.pdf`;
        const isImage = /\.(jpe?g|png|gif|bmp|webp)$/i.test(originalName);
        // Person photos (partners, directors, signatories): name them after the person.
        const person = ctx.row.replace(/^\d+\s+/, "").slice(0, 60).trim();
        const role = ctx.tab && !ctx.tab.startsWith("main") ? ctx.tab : "Promoter";
        const fileName = isImage && person ? `${role} - ${person} - ${originalName}` : originalName;
        const folder = isImage
          ? "promoter"
          : classifyDocument({ label: `${ctx.tab} ${ctx.header} ${ctx.row}`, fileName, source: "click-capture" });
        const destDir = path.join(projectRoot, folder);
        fs.mkdirSync(destDir, { recursive: true });
        let dest = path.join(destDir, safeFile(fileName));
        if (fs.existsSync(dest) && fs.statSync(dest).size !== buf.length) {
          dest = path.join(destDir, safeFile(`${documentId.slice(0, 8)}-${fileName}`));
        }
        fs.writeFileSync(dest, buf);
        saved.push({
          documentId,
          fileName,
          ...ctx,
          folder,
          file: path.relative(projectRoot, dest).replace(/\\/g, "/"),
          bytes: buf.length,
          status: "saved",
        });
      } catch (err) {
        saved.push({ documentId, fileName: reqBody.fileName, ...ctx, status: `error ${err.message}` });
      }
    })();
    pendingByDoc.set(documentId, job);
  };
  page.on("response", onResponse);

  const clickAll = async (tab) => {
    for (let round = 0; round < 3; round += 1) {
      const controls = await tagPendingControls(page, CLICK_SELECTOR);
      if (!controls.length) break;
      for (const c of controls) {
        lastContext = { row: c.row, header: c.header, tab };
        const before = seenDocIds.size;
        await page.evaluate((id) => {
          const el = document.querySelector(`[data-maha-id='${id}']`);
          if (!el) return;
          el.dataset.mahaCaptured = "1";
          el.scrollIntoView({ block: "center" });
          el.click();
        }, c.id);
        const deadline = Date.now() + CLICK_WAIT_MS;
        while (Date.now() < deadline && seenDocIds.size === before) {
          const modalOpen = await page.evaluate(() => Boolean(document.querySelector(".modal.show")));
          if (modalOpen) {
            await page.waitForTimeout(700);
            break;
          }
          await page.waitForTimeout(150);
        }
        const popupText = await readAndCloseOverlays(page);
        if (popupText) popups.push({ tab, header: c.header, row: c.row, text: popupText });
      }
    }
  };

  // Visible sections first, then expand toggles (a toggle on an already-open section would close it).
  await clickAll("main");
  await expandCollapsedSections(page);
  await clickAll("main (expanded)");
  const headings = new Set();
  const unvisited = new Set();
  const collectAudit = async (where) => {
    const a = await auditPage(page, AUDIT_PATTERN.source);
    a.headings.forEach((h) => headings.add(h));
    a.unvisited.forEach((u) => unvisited.add(`${where} | ${u}`));
  };
  await collectAudit("main");

  const tabs = await listTabButtons(page);
  for (const tab of tabs) {
    await clickTab(page, tab);
    await expandCollapsedSections(page);
    await clickAll(tab);
    await collectAudit(tab);
  }

  await Promise.all(pendingByDoc.values());
  page.off("response", onResponse);

  fs.writeFileSync(
    outManifest,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        tabs,
        count: saved.length,
        saved,
        sectionsSeen: [...headings],
        unvisitedControls: [...unvisited],
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(projectRoot, "extract", "view-popups.json"),
    JSON.stringify({ capturedAt: new Date().toISOString(), count: popups.length, popups }, null, 2),
  );
  return { saved, tabs, popups, sectionsSeen: [...headings], unvisitedControls: [...unvisited] };
}

module.exports = { captureClickDocuments };
