/** Document folder layout for Mumbai MahaRERA PDFs (brochure, legal, certificates, …). */
const DOC_FOLDERS = [
  "brochure",
  "floor-plans",
  "maps",
  "certificates",
  "legal",
  "escrow",
  "financial",
  "litigation",
  "nocs",
  "promoter",
  "other",
];

function safeFile(name) {
  return String(name || "file.pdf")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function classifyDocument(meta = {}) {
  const hay = `${meta.label || ""} ${meta.fileName || ""} ${meta.endpoint || ""} ${meta.key || ""} ${
    meta.type || ""
  }`.toLowerCase();

  if (/brochure|prospectus|sales deck/.test(hay)) return "brochure";
  if (/floor\s*plan|unit plan|typical floor|layout sheet/.test(hay)) return "floor-plans";
  if (/map|layout plan|site plan|master plan|zoning|dp remark|sanction plan|cdp/.test(hay)) {
    return "maps";
  }
  if (/certificate|form b|form-b|architect|engineer|ca cert|commencement|cc order|occupancy/.test(hay)) {
    return "certificates";
  }
  if (/escrow|bank statement|account statement|separate account/.test(hay)) return "escrow";
  if (/balance sheet|profit|loss|financial|auditor|cash flow|annual report/.test(hay)) {
    return "financial";
  }
  if (/litigation|court|arbitration|dispute|pending case/.test(hay)) return "litigation";
  if (/noc|fire|environment|pollution|airport|aai|water|sewer|electric|bescom|bwssb|kspcb|tree/.test(hay)) {
    return "nocs";
  }
  if (/promoter|pan|moa|aoa|incorporation|director|photo|memorandum/.test(hay)) return "promoter";
  if (/title|agreement|deed|jda|affidavit|allotment|lease|conveyance|legal|ec |7\/12|search report|index ii/.test(hay)) {
    return "legal";
  }
  if (/docproject|maharera-project-document/.test(hay)) return "certificates";
  if (/migrated|mcgm|land cc|na order|conversion/.test(hay)) return "legal";
  return "other";
}

function ensureDocFolders(projectRoot) {
  const fs = require("fs");
  const path = require("path");
  for (const sub of DOC_FOLDERS) {
    fs.mkdirSync(path.join(projectRoot, sub), { recursive: true });
  }
  fs.mkdirSync(path.join(projectRoot, "extract", "api"), { recursive: true });
}

/**
 * Remove byte-identical copies across document folders. Keeps the copy in the most specific
 * folder (DOC_FOLDERS order, "other" last), preferring descriptive names over generic ones.
 */
function dedupeProjectFiles(projectRoot) {
  const fs = require("fs");
  const path = require("path");
  const crypto = require("crypto");
  const genericName = /^(docprojectcert|registrationcertificate|\d+)\.pdf$|^img-\d+/i;
  const byHash = new Map();
  DOC_FOLDERS.forEach((folder, rank) => {
    const dir = path.join(projectRoot, folder);
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (!fs.statSync(file).isFile()) continue;
      const hash = crypto.createHash("md5").update(fs.readFileSync(file)).digest("hex");
      if (!byHash.has(hash)) byHash.set(hash, []);
      byHash.get(hash).push({ file, name, rank, generic: genericName.test(name) });
    }
  });
  let removed = 0;
  for (const copies of byHash.values()) {
    if (copies.length < 2) continue;
    copies.sort((a, b) => a.rank - b.rank || a.generic - b.generic || b.name.length - a.name.length);
    for (const dup of copies.slice(1)) {
      fs.rmSync(dup.file);
      removed += 1;
    }
  }
  return removed;
}

module.exports = { DOC_FOLDERS, safeFile, classifyDocument, ensureDocFolders, dedupeProjectFiles };
