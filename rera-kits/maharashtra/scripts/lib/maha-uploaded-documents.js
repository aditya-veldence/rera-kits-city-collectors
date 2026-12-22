/**
 * Tables with "View" (eye) → getUploadedDocuments + downloadDocumentForPublicView.
 * Section list: lists/maha-upload-sections-catalog.json (from discover-maha-upload-sections.js).
 */
const fs = require("fs");
const path = require("path");
const { apiPost } = require("./maha-browser-session");
const { downloadDmsBlob } = require("./maha-spa-documents");
const { classifyDocument, safeFile } = require("./maha-doc-folders");
const { FILES } = require("./maha-paths");
const { isSkipped, inPass } = require("./maha-skip");

const MDM_BASES = [
  "https://maharerait.maharashtra.gov.in/api/maha-rera-mdm-service/mdm/",
  "https://maharerait.maharashtra.gov.in/api/maha-rera-master-data-management-service/public/",
  "https://maharerait.maharashtra.gov.in/api/maha-rera-mdm-service/public/",
  "https://maharerait.maharashtra.gov.in/api/maha-rera-master-service/public/",
];

/** Promoter Documents (Project_Legal) — from portal switch/case in main.js */
const LEGAL_FALLBACK_TYPE_IDS = [27, 29, 30, 51];

function loadUploadSectionsCatalog() {
  const catalogPath = path.join(path.dirname(FILES.apiCatalog), "maha-upload-sections-catalog.json");
  if (!fs.existsSync(catalogPath)) {
    return [
      { section: "Project_Legal", typeIds: LEGAL_FALLBACK_TYPE_IDS },
      { section: "Project_Finance", typeIds: [71, 72] },
      { section: "Project_Technical", typeIds: [10, 11, 12, 13, 52, 31] },
    ];
  }
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const bySection = new Map();
  for (const name of catalog.documentSectionNames || []) {
    bySection.set(name, new Set());
  }
  for (const call of catalog.getUploadedDocumentsCalls || []) {
    if (!call.section || !call.documentTypeIds) continue;
    const ids = call.documentTypeIds.split(",").map((x) => Number(x.trim())).filter(Boolean);
    if (!bySection.has(call.section)) bySection.set(call.section, new Set());
    ids.forEach((id) => bySection.get(call.section).add(id));
  }
  const legalIds = catalog.legalDocumentTypeIdsFromUi || LEGAL_FALLBACK_TYPE_IDS;
  if (!bySection.has("Project_Legal")) bySection.set("Project_Legal", new Set());
  legalIds.forEach((id) => bySection.get("Project_Legal").add(id));

  return [...bySection.entries()].map(([section, idSet]) => ({
    section,
    typeIds: [...idSet].sort((a, b) => a - b),
  }));
}

function parseUploadedDocuments(json) {
  const list = json?.responseObject ?? json?.data ?? [];
  if (!Array.isArray(list)) return [];
  return list
    .map((row) => ({
      documentTypeId: row.documentTypeId,
      documentTypeName: row.documentTypeName,
      fileName:
        row.documentFileName ||
        row.fileName ||
        row.uploadedFileName ||
        row.projectDocumentFileName,
      documentId:
        row.documentDmsRefNo ||
        row.dmsRefNo ||
        row.documentId ||
        row.ccDocumentDmsRefNo,
      uploadedAt:
        row.uploadedDate ||
        row.documentUploadDate ||
        row.createdDate ||
        row.projectDocumentUploadDate,
      label:
        row.documentTypeName ||
        row.documentTitle ||
        row.documentName ||
        row.documentDetails ||
        "",
      raw: row,
    }))
    .filter((r) => r.documentId && String(r.documentId) !== "null" && String(r.documentId).length > 8);
}

async function fetchDocumentTypeIdsFromMdm(page, section) {
  for (const base of MDM_BASES) {
    const res = await page.evaluate(
      async ({ base, section }) => {
        const headers = { "Content-Type": "application/json", Accept: "application/json" };
        try {
          const token = JSON.parse(sessionStorage.getItem("tokens") || "null")?.accessToken;
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          /* no token */
        }
        try {
          const r = await fetch(`${base}getDocumentType`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ documentSectionName: section }),
          });
          const text = await r.text();
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          return { base, status: r.status, json };
        } catch (err) {
          return { base, error: String(err.message) };
        }
      },
      { base, section },
    );
    const types = res.json?.responseObject;
    if (Array.isArray(types) && types.length) {
      return {
        base: res.base,
        ids: types.map((t) => t.documentTypeId).filter((id) => id != null),
        types,
      };
    }
  }
  return null;
}

const API_GAP_MS = Number(process.env.MAHA_API_GAP_MS || "200");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Portal rate-limits bursts (401 / "DDoS" message); space calls and back off on rejection. */
async function apiPostThrottled(page, endpoint, body) {
  let res;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await sleep(attempt === 0 ? API_GAP_MS : 1500 * attempt);
    res = await apiPost(page, endpoint, body);
    if (res.status !== 401 && res.status !== 429) return res;
  }
  return res;
}

async function fetchUploadedDocumentsBatch(page, projectId, section, documentTypeIds) {
  const body = {
    projectId: Number(projectId),
    documentSectionName: section,
    documentTypeId: documentTypeIds,
  };
  const res = await apiPostThrottled(page, "getUploadedDocuments", body);
  return {
    section,
    documentTypeIds,
    status: res.status,
    json: res.json,
    rows: parseUploadedDocuments(res.json),
  };
}

async function buildViewDownloadPlan(page, projectId) {
  const catalogSections = loadUploadSectionsCatalog();
  const hasToken = await page.evaluate(() => {
    try {
      return Boolean(JSON.parse(sessionStorage.getItem("tokens") || "null")?.accessToken);
    } catch {
      return false;
    }
  });
  const plan = { projectId, builtAt: new Date().toISOString(), hasToken, sections: [] };

  for (const spec of catalogSections) {
    const mdm = await fetchDocumentTypeIdsFromMdm(page, spec.section);
    const typeIdSet = new Set(spec.typeIds || []);
    if (mdm?.ids?.length) mdm.ids.forEach((id) => typeIdSet.add(id));
    const typeIds = [...typeIdSet].sort((a, b) => a - b);

    const sectionEntry = {
      section: spec.section,
      mdmTypeCount: mdm?.ids?.length || 0,
      mdmBase: mdm?.base || null,
      typeIds,
      attempts: [],
    };

    const rowsByKey = new Map();
    for (const typeId of typeIds) {
      const attempt = await fetchUploadedDocumentsBatch(page, projectId, spec.section, [typeId]);
      sectionEntry.attempts.push({
        documentTypeIds: [typeId],
        status: attempt.status,
        rowCount: attempt.rows.length,
      });
      for (const row of attempt.rows) {
        rowsByKey.set(`${row.documentId}|${row.fileName}`, row);
      }
    }
    sectionEntry.totalRows = rowsByKey.size;
    sectionEntry.rows = [...rowsByKey.values()];
    plan.sections.push(sectionEntry);
  }

  return plan;
}

async function saveUploadedViewDocuments(page, projectRoot, projectId, options = {}) {
  const outDir = path.join(projectRoot, "extract", "uploaded-documents");
  const metaDir = path.join(projectRoot, "extract", "api");
  fs.mkdirSync(outDir, { recursive: true });

  const plan = await buildViewDownloadPlan(page, projectId);
  fs.writeFileSync(path.join(projectRoot, "extract", "view-download-plan.json"), JSON.stringify(plan, null, 2));

  const saved = [];
  const listed = [];
  // documentId -> saved file, kept across runs so a restarted project skips finished downloads.
  const ledgerPath = path.join(outDir, "downloaded.json");
  let ledger = {};
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  } catch {
    ledger = {};
  }

  for (const block of plan.sections) {
    fs.writeFileSync(
      path.join(metaDir, `view-plan-${block.section}.json`),
      JSON.stringify(block, null, 2),
    );
    for (const row of block.rows) {
      listed.push({ ...row, section: block.section });
      if (isSkipped({ documentTypeId: row.documentTypeId })) {
        saved.push({ ...row, section: block.section, status: "skipped" });
        continue;
      }
      if (!inPass({ documentTypeId: row.documentTypeId })) {
        saved.push({ ...row, section: block.section, status: "later pass" });
        continue;
      }
      const folder = classifyDocument({
        label: `${block.section} ${row.label || row.fileName}`,
        fileName: row.fileName,
        source: "getUploadedDocuments",
      });
      const destDir = path.join(projectRoot, folder);
      fs.mkdirSync(destDir, { recursive: true });
      let prior = ledger[row.documentId];
      if (!prior && row.fileName) {
        const onDisk = path.join(destDir, safeFile(row.fileName));
        if (fs.existsSync(onDisk) && fs.statSync(onDisk).size > 0) {
          prior = { file: path.relative(projectRoot, onDisk).replace(/\\/g, "/"), bytes: fs.statSync(onDisk).size };
        }
      }
      if (prior && fs.existsSync(path.join(projectRoot, prior.file))) {
        saved.push({ ...row, section: block.section, folder, file: prior.file, bytes: prior.bytes, status: "saved" });
        continue;
      }
      try {
        const blob = await downloadDmsBlob(
          page,
          row.documentId,
          row.fileName || "document.pdf",
          row.raw,
        );
        if (!blob.ok || !blob.bytes?.length) {
          saved.push({
            ...row,
            section: block.section,
            status: "download failed",
            folder,
            downloadError: blob.text || blob.status,
            dmsBase: blob.base || null,
          });
          continue;
        }
        const buf = Buffer.from(blob.bytes);
        const base = safeFile(row.fileName || `${row.documentTypeId}-${row.documentId.slice(0, 8)}.pdf`);
        let dest = path.join(destDir, base);
        if (fs.existsSync(dest) && fs.statSync(dest).size !== buf.length) {
          dest = path.join(destDir, safeFile(`${row.documentTypeId}-${base}`));
        }
        fs.writeFileSync(dest, buf);
        const file = path.relative(projectRoot, dest).replace(/\\/g, "/");
        ledger[row.documentId] = { file, bytes: buf.length };
        fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
        saved.push({ ...row, section: block.section, folder, file, bytes: buf.length, status: "saved" });
      } catch (err) {
        if (err?.name === "RateLimitAbort") throw err;
        saved.push({ ...row, section: block.section, status: "download failed", folder });
      }
      if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    }
  }

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(
      {
        projectId,
        fetchedAt: new Date().toISOString(),
        planSummary: plan.sections.map((s) => ({
          section: s.section,
          totalRows: s.totalRows,
          saved: saved.filter((x) => x.section === s.section && x.status === "saved").length,
        })),
        listed,
        saved,
      },
      null,
      2,
    ),
  );
  return { listed, saved, plan };
}

module.exports = {
  loadUploadSectionsCatalog,
  buildViewDownloadPlan,
  saveUploadedViewDocuments,
  parseUploadedDocuments,
  MDM_BASES,
};
