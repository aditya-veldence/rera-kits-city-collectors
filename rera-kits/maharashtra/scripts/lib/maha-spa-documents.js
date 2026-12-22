const fs = require("fs");
const path = require("path");
const session = require("./maha-browser-session");
const { apiPost } = session;
const { DMS_API_BASES, SPA_LIST_ENDPOINTS } = require("./maha-spa-api");
const rateGuard = require("./maha-rate-guard");

function safeFileName(name, fallback) {
  const s = String(name || fallback || "document.pdf")
    .replace(/[<>:"/\\|?*]/g, "_")
    .trim();
  return s.endsWith(".pdf") || s.includes(".") ? s : `${s}.pdf`;
}

/** Collect { documentId, fileName, label } from nested API JSON (ccDocumentDmsRefNo, etc.). */
function collectDmsDownloads(root, out = [], pathPrefix = "") {
  if (root == null) return out;
  if (Array.isArray(root)) {
    root.forEach((item, i) => collectDmsDownloads(item, out, `${pathPrefix}[${i}]`));
    return out;
  }
  if (typeof root !== "object") return out;

  for (const [key, val] of Object.entries(root)) {
    if (/dmsrefno$/i.test(key) && val) {
      const documentId = String(val).trim();
      if (!documentId || documentId === "null" || documentId.length < 8) continue;
      if (!/^[0-9a-f-]{8,};?/i.test(documentId) && !documentId.includes("-")) continue;
      const fileNameKey = key.replace(/DmsRefNo$/i, "FileName");
      const altFileNameKey = key.replace(/RefNo$/i, "FileName");
      const fileName =
        root[fileNameKey] ||
        root[altFileNameKey] ||
        `${key.replace(/DmsRefNo$/i, "")}.pdf`;
      const personName = [root.firstName ?? root.firstname, root.middleName, root.lastName]
        .filter((p) => p && String(p).trim() && String(p) !== "null")
        .map((p) => String(p).trim())
        .join(" ");
      out.push({
        documentId,
        fileName: safeFileName(fileName, `${pathPrefix || key}.pdf`),
        label: pathPrefix ? `${pathPrefix}.${key}` : key,
        personName,
        documentTypeId: root.documentTypeId ?? null,
      });
    } else if (typeof val === "object") {
      collectDmsDownloads(val, out, pathPrefix ? `${pathPrefix}.${key}` : key);
    }
  }
  return out;
}

function dedupeDownloads(items) {
  const seen = new Set();
  return items.filter((item) => {
    const k = `${item.documentId}|${item.fileName}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function buildDmsDownloadBodies(documentId, fileName, rawRow) {
  const raw = rawRow && typeof rawRow === "object" ? rawRow : {};
  const docId = String(documentId || raw.documentDmsRefNo || raw.documentId || "").trim();
  const name = fileName || raw.documentFileName || raw.fileName || "document.pdf";
  if (!docId) return [];

  // The portal itself posts { fileName, documentId }; the rest are fallbacks.
  const minimal = { fileName: name, documentId: docId };
  const portalRow = { ...raw, documentId: docId, fileName: name };
  const bodies = [minimal, portalRow];
  const seen = new Set();
  return bodies.filter((b) => {
    const k = JSON.stringify(b);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function looksLikePdf(bytes) {
  if (!bytes?.length || bytes.length < 200) return false;
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  return head === "%PDF";
}

async function downloadDmsBlob(page, documentId, fileName, rawRow) {
  const bodies = buildDmsDownloadBodies(documentId, fileName, rawRow);
  if (!bodies.length) {
    return { ok: false, status: 0, text: "missing documentId" };
  }

  for (;;) {
    const release = await rateGuard.dmsAcquire();
    let result;
    try {
      result = await rateGuard.withTimeout(fetchDmsOnce(page, bodies, session.getSessionToken()), 240_000, `DMS ${fileName}`);
    } finally {
      release();
    }
    rateGuard.touch();
    if (result.status === 401 && session.isLoggedOut(page)) {
      session.markSessionLost(`DMS ${fileName}`);
      return { ...result, rateLimited: false };
    }
    if (result.rateLimited) {
      rateGuard.dmsBlocked(result.status, result.text, `DMS ${fileName}`);
      continue;
    }
    if (result.ok) rateGuard.dmsOk();
    if (result.ok && result.base64) {
      result.bytes = Buffer.from(result.base64, "base64");
      delete result.base64;
    }
    return result;
  }
}

/** One pass over the body variants; stops at the first block instead of retrying in place. */
async function fetchDmsOnce(page, bodies, fallbackToken) {
  return page.evaluate(
    async ({ bases, bodies, fallbackToken }) => {
      const attempts = [];
      for (const base of bases) for (const body of bodies) attempts.push({ base, body });
      let last = { ok: false, status: 0, text: "no attempt" };
      let tokenValid = false;
      for (const { base, body } of attempts) {
        const headers = { "Content-Type": "application/json", Accept: "*/*" };
        try {
          const token = JSON.parse(sessionStorage.getItem("tokens") || "null")?.accessToken || fallbackToken;
          if (token) {
            headers.Authorization = `Bearer ${token}`;
            const exp = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp;
            tokenValid = exp * 1000 > Date.now();
          }
        } catch {
          /* no token */
        }
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 180_000);
        try {
          const res = await fetch(`${base}downloadDocumentForPublicView`, {
            method: "POST",
            headers,
            credentials: "include",
            body: JSON.stringify(body),
            signal: ctrl.signal,
          });
          const ct = res.headers.get("content-type") || "";
          const blob = await res.blob();
          const u8 = new Uint8Array(await blob.slice(0, 200).arrayBuffer());
          const magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
          if (res.ok && blob.size >= 200 && (magic === "%PDF" || ct.includes("pdf") || ct.includes("octet-stream"))) {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
            return {
              ok: true,
              status: res.status,
              contentType: ct,
              base,
              base64: String(dataUrl).slice(String(dataUrl).indexOf(",") + 1),
            };
          }
          const text = new TextDecoder().decode(u8.slice(0, 200));
          const rateLimited =
            res.status === 429 || (res.status === 401 && tokenValid) || /DDoS|short time/i.test(text);
          last = { ok: false, status: res.status, text: text || "empty response", base, rateLimited };
          if (rateLimited) return last;
        } catch (err) {
          last = { ok: false, status: 0, text: String(err.message), base };
        } finally {
          clearTimeout(timer);
        }
      }
      return last;
    },
    { bases: DMS_API_BASES, bodies, fallbackToken },
  );
}

async function fetchSpaListApis(page, projectId) {
  const payloads = [];
  for (const endpoint of SPA_LIST_ENDPOINTS) {
    try {
      const res = await apiPost(page, endpoint, { projectId: Number(projectId) });
      if (res.status === 200 && res.json) {
        payloads.push({ endpoint, json: res.json });
      }
    } catch {
      /* skip */
    }
  }
  return payloads;
}

function downloadsFromGeneralDetails(generalDetails) {
  if (!generalDetails || typeof generalDetails !== "object") return [];
  return collectDmsDownloads(generalDetails);
}

async function saveSpaDocumentsForProject(page, listing, options = {}) {
  const viewId = String(listing.viewId || options.viewId || "");
  if (!viewId) throw new Error("missing viewId");

  const projectRoot = options.projectDir;
  const spaDir = path.join(projectRoot, "spa-documents");
  const extractDir = path.join(projectRoot, "extract");
  fs.mkdirSync(spaDir, { recursive: true });
  fs.mkdirSync(extractDir, { recursive: true });

  const apiPayloads = await fetchSpaListApis(page, viewId);
  let downloads = [];
  for (const { endpoint, json } of apiPayloads) {
    const root = json.responseObject ?? json.data ?? json;
    collectDmsDownloads(root, downloads, endpoint);
  }
  if (options.generalDetails) {
    downloads = downloads.concat(downloadsFromGeneralDetails(options.generalDetails));
  }
  downloads = dedupeDownloads(downloads);

  const saved = [];
  for (const doc of downloads) {
    if (!doc.documentId) continue;
    try {
      const blob = await downloadDmsBlob(page, doc.documentId, doc.fileName);
      if (!blob.ok || !blob.bytes?.length) continue;
      const buf = Buffer.from(blob.bytes);
      if (buf.length < 200) continue;
      const dest = path.join(spaDir, safeFileName(doc.fileName, `${doc.label}.pdf`));
      fs.writeFileSync(dest, buf);
      saved.push({
        label: doc.label,
        documentId: doc.documentId,
        file: path.relative(projectRoot, dest).replace(/\\/g, "/"),
        bytes: buf.length,
        contentType: blob.contentType,
      });
    } catch {
      /* skip */
    }
  }

  const manifestPath = path.join(extractDir, "spa-documents.json");
  const manifest = {
    viewId,
    rera: listing.rera,
    project: listing.project,
    fetchedAt: new Date().toISOString(),
    sources: apiPayloads.map((p) => p.endpoint),
    saved,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return manifest;
}

module.exports = {
  collectDmsDownloads,
  dedupeDownloads,
  buildDmsDownloadBodies,
  looksLikePdf,
  downloadDmsBlob,
  saveSpaDocumentsForProject,
};
