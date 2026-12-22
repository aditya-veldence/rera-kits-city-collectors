/** Parse UP-RERA district-wise HTML table (frm_allprojectdistrictwise.aspx). */

function stripHtml(cell) {
  return String(cell || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseUpDistrictHtml(html, districtKey) {
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  let sn = 0;
  while ((m = trRe.exec(html))) {
    const tr = m[1];
    if (!/UPRERAPRJ/i.test(tr)) continue;
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => stripHtml(x[1]));
    if (tds.length < 6) continue;
    sn += 1;
    const rera = tds[1];
    const reraCore = rera.replace(/^UPRERAPRJ/i, "").replace(/\/\d{2}\/\d{4}$/, "");
    rows.push({
      sn,
      rera,
      reraId: reraCore.split("/")[0] || reraCore,
      project: tds[2],
      promoter: tds[3].replace(/^Promoter\s*/i, ""),
      district: tds[4],
      districtKey,
      projectType: tds[5],
      portal: "up-rera",
      detailMethod: "aspnet-postback",
    });
  }
  return rows;
}

module.exports = { parseUpDistrictHtml };