function decodeHtml(s) {
  return String(s || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/gi, " ");
}

function normName(s) {
  return decodeHtml(s)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function namesMatch(a, b) {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const short = na.length <= nb.length ? na : nb;
  const long = na.length <= nb.length ? nb : na;
  if (short.length < 8) return false;
  const idx = long.indexOf(short);
  if (idx < 0) return false;
  const before = idx === 0 ? " " : long[idx - 1];
  const after = idx + short.length >= long.length ? " " : long[idx + short.length];
  return before === " " && after === " ";
}

function projectIdBase(id) {
  return String(id || "")
    .split("/")[0]
    .trim();
}

function htmlProjectName(fields) {
  const raw = decodeHtml(fields?.["Project Name"] || "");
  return raw.split(/ Project Status/i)[0].trim();
}

function htmlApprovedDate(fields) {
  return String(fields?.["Approved Date"] || "").trim();
}

function isOfficialReraNumber(value) {
  return /^P\d{11}$/i.test(String(value || "").trim());
}

function blankIfUnknownRera(value) {
  const s = String(value || "").trim();
  if (!s || /^na$/i.test(s) || s === "-") return "";
  return isOfficialReraNumber(s) ? s.toUpperCase() : "";
}

/**
 * Compare listing identity with PrintPreview extract.
 * Listing tgId / projectId / names / approved date are the expected identity.
 */
function compareListingToPreview(listing, preview) {
  const reasons = [];
  const listingName = listing.project || listing.projectName || "";
  const previewName = htmlProjectName(preview.fields) || preview.previewProjectName || "";
  const listingPid = projectIdBase(listing.projectId);
  const previewPid = projectIdBase(preview.projectId);
  const listingDate = listing.approvedOnDisplay || "";
  const previewDate = htmlApprovedDate(preview.fields) || preview.previewApprovedDate || "";

  if (!previewName) reasons.push("preview project name missing");
  else if (listingName && !namesMatch(listingName, previewName)) {
    reasons.push(`project name listing="${listingName}" preview="${previewName}"`);
  }
  if (!previewPid) reasons.push("preview projectId missing");
  else if (listingPid && listingPid !== previewPid) {
    reasons.push(`projectId listing=${listing.projectId} preview=${preview.projectId}`);
  }
  if (listingDate && !previewDate) reasons.push("preview approved date missing");
  else if (listingDate && previewDate && listingDate !== previewDate) {
    reasons.push(`approved date listing=${listingDate} preview=${previewDate}`);
  }
  return {
    ok: reasons.length === 0,
    reasons,
    listingName,
    previewName,
    listingPid,
    previewPid,
  };
}

module.exports = {
  decodeHtml,
  normName,
  namesMatch,
  projectIdBase,
  htmlProjectName,
  htmlApprovedDate,
  isOfficialReraNumber,
  blankIfUnknownRera,
  compareListingToPreview,
};
