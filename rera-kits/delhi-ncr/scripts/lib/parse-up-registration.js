/** Parse UP-RERA View_Registration_Details.aspx HTML for uploads + fields. */

function strip(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseUpDocuments(html) {
  const docs = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(html))) {
    const tr = m[1];
    const href = tr.match(/href="([^"]*project_upload[^"]*)"/i);
    if (!href) continue;
    let url = href[1].replace(/&amp;/g, "&");
    if (url.endsWith("/") || url.endsWith("project_upload/")) continue;
    if (url.startsWith("/")) url = `https://www.up-rera.in${url}`;
    if (!url.startsWith("http")) continue;
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => strip(x[1]));
    const label = tds[1] || tds.find((t) => t && t.length > 3) || `document-${docs.length + 1}`;
    docs.push({ label, downloadUrl: url });
  }
  return docs;
}

function parseUpProjectMeta(html) {
  const getSpan = (idPart) => {
    const re = new RegExp(`id="[^"]*${idPart}[^"]*"[^>]*>([\\s\\S]*?)</span>`, "i");
    const m = html.match(re);
    return m ? strip(m[1]) : "";
  };
  return {
    registrationNo: getSpan("lblRegistrationNo") || getSpan("RegistrationNo"),
    projectName: getSpan("lblProjectName") || getSpan("ProjectName"),
    promoter: getSpan("lblPromoter") || getSpan("Promoter"),
    district: getSpan("lblDistrict") || getSpan("District"),
    projectType: getSpan("lblProjectType") || getSpan("ProjectType"),
  };
}

module.exports = { parseUpDocuments, parseUpProjectMeta };