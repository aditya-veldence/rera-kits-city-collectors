function stripTags(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function fieldAfterLabel(block, label) {
  const re = new RegExp(
    `<div class="greyColor">${label}<\\/div>\\s*<p>([^<]*)</p>`,
    "i",
  );
  const m = block.match(re);
  return m ? m[1].trim() : "";
}

function parseSearchHtml(html) {
  const totalMatch = html.match(/data-total="(\d+)"/i);
  const pagesMatch = html.match(/pagesCount[^>]*>\s*(\d+)\s*<\/span>\s*of\s*(\d+)/i);
  const projects = [];
  const parts = html.split('<div class="row shadow p-3 mb-5 bg-body rounded">');
  for (let i = 1; i < parts.length; i++) {
    const block = parts[i].split("</div>\n                  </div>")[0] || parts[i].slice(0, 8000);
    const reraMatch = block.match(/<p class="p-0">#\s*([^<]+)</i);
    const projectMatch = block.match(/<h4 class="title4"><strong>([^<]+)</i);
    const promoterMatch = block.match(/<p class="darkBlue bold[^"]*">([^<]+)</i);
    const viewMatch = block.match(/href="https:\/\/maharerait\.maharashtra\.gov\.in\/public\/project\/view\/(\d+)"/i);
    const certMatch = block.match(/data-qstr-flag="DocProjectCert"\s+data-qstr="(\d+)"/i);
    const rera = reraMatch ? reraMatch[1].trim() : "";
    if (!rera) continue;
    const decode = (s) =>
      String(s || "")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
    projects.push({
      rera,
      project: decode(projectMatch ? projectMatch[1].trim() : ""),
      promoter: decode(promoterMatch ? promoterMatch[1].trim() : ""),
      district: fieldAfterLabel(block, "District"),
      pincode: fieldAfterLabel(block, "Pincode"),
      lastModified: fieldAfterLabel(block, "Last Modified"),
      viewId: viewMatch ? viewMatch[1] : certMatch ? certMatch[1] : "",
      viewUrl: viewMatch ? `https://maharerait.maharashtra.gov.in/public/project/view/${viewMatch[1]}` : "",
    });
  }
  return {
    recordsTotal: totalMatch ? Number(totalMatch[1]) : 0,
    pageIndex: pagesMatch ? Number(pagesMatch[1]) : 0,
    pageCount: pagesMatch ? Number(pagesMatch[2]) : 0,
    projects,
  };
}

function approvedIn2026(lastModified) {
  const d = String(lastModified || "").slice(0, 10);
  return d >= "2026-01-01" && d <= "2026-12-31";
}

/** Primary 2026 filter: Date of Registration (ISO yyyy-mm-dd). */
function registeredInYear(dateOfRegistration, year = 2026) {
  const d = String(dateOfRegistration || "").slice(0, 10);
  return d >= `${year}-01-01` && d <= `${year}-12-31`;
}

module.exports = { parseSearchHtml, approvedIn2026, registeredInYear, stripTags };
