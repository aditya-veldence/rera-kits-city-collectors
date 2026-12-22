function strip(html) {
  return String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fieldValue(html, name) {
  const re = new RegExp(`<input[^>]+name=["']${name}["'][^>]+value=["']([^"']*)["']`, "i");
  const m = html.match(re);
  if (m) return m[1];
  const re2 = new RegExp(`<input[^>]+value=["']([^"']*)["'][^>]+name=["']${name}["']`, "i");
  const m2 = html.match(re2);
  return m2 ? m2[1] : "";
}

function labeledFields(html) {
  const fields = {};
  const blockRe =
    /<label[^>]*>([\s\S]*?)<\/label>\s*<\/div>\s*<div[^>]*class="[^"]*col-md[^"]*"[^>]*>\s*([\s\S]*?)<\/div>\s*<div class="clearfix"/gi;
  let m;
  while ((m = blockRe.exec(html))) {
    const key = strip(m[1]).replace(/:$/, "").replace(/\s+/g, " ").trim().slice(0, 160);
    const val = strip(m[2]).slice(0, 2000);
    if (key && val && val.length < 800) fields[key] = val;
  }
  const re =
    /<label[^>]*>([\s\S]*?)<\/label>[\s\S]{0,400}?<(?:p|span|div)[^>]*>([\s\S]*?)<\/(?:p|span|div)>/gi;
  while ((m = re.exec(html))) {
    const key = strip(m[1]).replace(/:$/, "").slice(0, 160);
    const val = strip(m[2]).slice(0, 2000);
    if (key && val && val.length < 500 && !fields[key]) fields[key] = val;
  }
  return fields;
}

function parseDocuments(html, projectId, action) {
  const documents = [];
  const division = String(projectId).includes("/") ? String(projectId).split("/")[1] : "1";
  const basePath = action === "PrintPreview" ? "/PrintPreview/GetUserDocumentFileContent" : "/Preview/GetUserDocumentFileContent";

  const btnRe = /<button[^>]+id=["']btnShow1_([^_]+)_(\d+)["'][^>]*data-index=["'](\d+)["'][^>]*>/gi;
  let m;
  while ((m = btnRe.exec(html))) {
    const section = m[1];
    const fileId = m[2];
    const index = m[3];
    const nameRe = new RegExp(
      `Name=["']DocName_${index}["'][^>]+value=["']([^"']+)["']|id=["']DocName_${index}["'][^>]+value=["']([^"']+)["']`,
      "i",
    );
    const nm = html.match(nameRe);
    const label = nm ? decodeURIComponent(nm[1] || nm[2] || "").trim() : `document-${fileId}`;
    const qs = new URLSearchParams({
      ID: fileId,
      Division: division,
      RoleID: "1",
      CurrentUserID: "0",
      CerUserID: "20518",
      CerRoleID: "1",
      ProjectId: projectId,
    });
    const downloadUrl = new URL(`${basePath}?${qs.toString()}`, "https://rerait.telangana.gov.in").href;
    documents.push({
      section,
      index: Number(index),
      fileId,
      label,
      downloadUrl,
    });
  }
  const seen = new Set();
  return documents.filter((d) => {
    const k = `${d.fileId}:${d.index}:${d.label}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function parsePrintPreviewHtml(html, meta = {}) {
  const projectId = fieldValue(html, "ProjectID");
  const action = fieldValue(html, "Action") || "PrintPreview";
  const documents = parseDocuments(html, projectId, action);
  const fields = labeledFields(html);
  const reraRaw =
    fields["TelanganaRERA Project Registration Number"] ||
    fields["Project Registration No"] ||
    fields["Project Registration No."] ||
    "";
  const rera = /^P\d{11}$/i.test(String(reraRaw).trim()) ? String(reraRaw).trim().toUpperCase() : "";
  const legalProjectName = String(fields["Project Name"] || "")
    .split(/ Project Status/i)[0]
    .trim();

  return {
    projectId,
    action,
    rera,
    legalProjectName,
    approvedOnDisplay: fields["Approved Date"] || "",
    fields,
    documents,
    detailUrl: meta.detailUrl || "",
    htmlBytes: html.length,
    documentCount: documents.length,
  };
}

module.exports = { parsePrintPreviewHtml, strip, fieldValue, labeledFields, parseDocuments };