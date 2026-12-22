/** Extract uploaded documents from HARERA Form A preview HTML. */

function parseUploadedDocuments(html) {
  const docs = [];
  const section = html.includes("upload_documents") ? html.split("upload_documents")[1] : html;
  const rowRe =
    /<tr>\s*<td>(\d+)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(section))) {
    const label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!label || label.length < 8) continue;
    const block = m[4];
    const href = block.match(/href="([^"]+)"/i);
    if (!href) continue;
    const url = href[1].replace(/&amp;/g, "&");
    if (!/view_uploaded_Document|view_certificate|viewOrderPdf/i.test(url)) continue;
    docs.push({
      sr: Number(m[1]),
      label,
      uploaded: m[3].replace(/<[^>]+>/g, "").trim(),
      downloadUrl: url.startsWith("http") ? url : `https://haryanarera.gov.in${url}`,
    });
  }
  return docs;
}

module.exports = { parseUploadedDocuments };