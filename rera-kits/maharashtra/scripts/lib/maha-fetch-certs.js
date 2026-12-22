const fs = require("fs");
const path = require("path");
const { KNOWN_DOC_TYPES, fetchProjectDocument } = require("./maha-documents");
const { projectDir } = require("./maha-paths");

async function fetchCertificatesForViewId(viewId, docDelayMs) {
  const documents = [];
  for (const type of KNOWN_DOC_TYPES) {
    try {
      const doc = await fetchProjectDocument(viewId, type);
      if (!doc.pdf || doc.pdf.length < 500) continue;
      documents.push({ type, pdf: doc.pdf });
    } catch {
      /* skip */
    }
    if (docDelayMs) await new Promise((r) => setTimeout(r, docDelayMs));
  }
  return documents;
}

async function saveCertificatesForProject(row, options = {}) {
  const viewId = String(row.viewId || "");
  if (!viewId) return { viewId, saved: 0, documents: [] };

  const docDelayMs = options.docDelayMs ?? 80;
  const folder = projectDir(row, viewId);
  const extractDir = path.join(folder, "extract");
  const certDir = path.join(folder, "certificates");
  fs.mkdirSync(extractDir, { recursive: true });
  fs.mkdirSync(certDir, { recursive: true });

  const docs = await fetchCertificatesForViewId(viewId, docDelayMs);
  const documents = [];
  for (const d of docs) {
    const fileName = `${d.type}.pdf`;
    const dest = path.join(certDir, fileName);
    fs.writeFileSync(dest, d.pdf);
    documents.push({
      type: d.type,
      file: path.relative(folder, dest).replace(/\\/g, "/"),
      bytes: d.pdf.length,
      source: "maharera-project-document",
    });
  }

  return { viewId, folder, saved: documents.length, documents };
}

function writeProjectDetailsJson(row, folder, documents) {
  const extractDir = path.join(folder, "extract");
  const viewId = String(row.viewId || "");
  const spaManifest = path.join(extractDir, "spa-documents.json");
  let spaDocuments = [];
  if (fs.existsSync(spaManifest)) {
    try {
      spaDocuments = JSON.parse(fs.readFileSync(spaManifest, "utf8")).saved || [];
    } catch {
      spaDocuments = [];
    }
  }

  const details = {
    jurisdiction: "MahaRERA",
    project: row.project,
    promoter: row.promoter,
    rera: row.rera,
    district: row.district || row.districtLabel,
    pincode: row.pincode,
    dateOfRegistration: row.dateOfRegistration,
    dateOfRegistrationDisplay: row.dateOfRegistrationDisplay,
    approvedOn: row.dateOfRegistration,
    listingLastModified: row.listingLastModified || row.lastModified,
    viewUrl: row.viewUrl,
    viewId,
    generalDetails: row.generalDetails || {},
    documents,
    spaDocuments,
    fetchedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(extractDir, "details.json"), JSON.stringify(details, null, 2));
  return details;
}

function writePhase3Manifest(folder, row, certs, spaSaved) {
  const extractDir = path.join(folder, "extract");
  const manifest = {
    viewId: String(row.viewId),
    rera: row.rera,
    project: row.project,
    updatedAt: new Date().toISOString(),
    certificates: certs,
    spaDocuments: spaSaved,
  };
  fs.writeFileSync(path.join(extractDir, "phase3-manifest.json"), JSON.stringify(manifest, null, 2));
}

module.exports = {
  fetchCertificatesForViewId,
  saveCertificatesForProject,
  writeProjectDetailsJson,
  writePhase3Manifest,
};
