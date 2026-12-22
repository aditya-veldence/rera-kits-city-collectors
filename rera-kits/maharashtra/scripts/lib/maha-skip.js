/**
 * Which documents to download.
 * - lists/maha-skip-documents.json: kinds the user chose never to download (shared by regions).
 * - lists/maha-download-passes.json + --pass=N: download in passes, most important kinds first.
 *   Without --pass every non-skipped kind is downloaded.
 */
const fs = require("fs");
const path = require("path");
const { ROOT } = require("./maha-paths");

const SKIP_FILE = path.join(ROOT, "lists", "maha-skip-documents.json");
const PASSES_FILE = path.join(ROOT, "lists", "maha-download-passes.json");

function loadSkip() {
  try {
    const raw = JSON.parse(fs.readFileSync(SKIP_FILE, "utf8"));
    return {
      typeIds: new Set(Object.keys(raw.skipUploadedTypeIds || {}).map(Number)),
      apiKinds: new Set(Object.keys(raw.skipApiKinds || {})),
    };
  } catch {
    return { typeIds: new Set(), apiKinds: new Set() };
  }
}

const skip = loadSkip();

const PASS = process.argv.find((a) => a.startsWith("--pass="))?.split("=")[1] || "";

function loadPass() {
  if (!PASS) return null;
  const all = JSON.parse(fs.readFileSync(PASSES_FILE, "utf8"));
  const p = all.passes?.[PASS];
  if (!p) throw new Error(`--pass=${PASS} is not defined in ${PASSES_FILE}`);
  return {
    name: p.name,
    all: Boolean(p.all),
    projectDocuments: Boolean(p.projectDocuments),
    typeIds: new Set((p.uploadedTypeIds || []).map(Number)),
    apiKinds: new Set(p.apiKinds || []),
  };
}

const pass = loadPass();

/** "fetchX[0].partners[2].photoDmsRefNo" -> "fetchX.partners.photo" */
function apiKind(label) {
  return String(label || "")
    .replace(/\[\d+\]/g, "")
    .replace(/DmsRefNo$/i, "")
    .replace(/^(responseObject|data)\./, "");
}

/** True when a document (uploaded row or API-data reference) is in a skipped kind. */
function isSkipped({ documentTypeId, label } = {}) {
  if (documentTypeId != null && skip.typeIds.has(Number(documentTypeId))) return true;
  return Boolean(label) && skip.apiKinds.has(apiKind(label));
}

/** True when the current pass downloads this document (always true without --pass). */
function inPass({ documentTypeId, label } = {}) {
  if (!pass || pass.all) return true;
  if (documentTypeId != null && pass.typeIds.has(Number(documentTypeId))) return true;
  return Boolean(label) && pass.apiKinds.has(apiKind(label));
}

/** maharera.maharashtra.gov.in certificates (separate server, not download-limited). */
function passIncludesProjectDocuments() {
  return !pass || pass.all || pass.projectDocuments;
}

module.exports = { isSkipped, inPass, passIncludesProjectDocuments, apiKind, PASS, passName: pass?.name || "" };
