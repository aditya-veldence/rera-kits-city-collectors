/** Parse HARERA Gurugram registered project table (admincontrol/registered_projects/2/1000). */

function stripTags(s) {
  return String(s || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseHaryanaRegisteredProjectsHtml(html) {
  const rows = [];
  const trRe = /<tr>\s*<td>(\d+)<\/td>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(html))) {
    const block = m[0];
    if (!/GGM\/\d+\//.test(block) && !/RERA-GRG-/i.test(block)) continue;
    const certMatch = block.match(/<td>(GGM\/[^<]+)<\/td>/i);
    const cert = certMatch ? stripTags(certMatch[1]) : "";
    const idMatch = block.match(/searchprojectDetail\/(\d+)/i);
    const projectId = idMatch ? idMatch[1] : "";
    const reraIdMatch = block.match(/>(RERA-GRG-\d+-\d{4})</i);
    const reraProjectId = reraIdMatch ? reraIdMatch[1] : "";
    const tds = [...block.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => stripTags(x[1]));
    if (tds.length < 8) continue;
    const serial = Number(tds[0]) || Number(m[1]);
    const project = tds[3] || "";
    const promoter = tds[4] || "";
    const location = tds[5] || "";
    const district = tds[6] || "GURUGRAM";
    const validUpto = tds[9] || "";
    const detailUrl = projectId
      ? `https://haryanarera.gov.in/view_project/searchprojectDetail/${projectId}`
      : "";
    const formAUrl = projectId
      ? `https://haryanarera.gov.in/view_project/project_preview_open/${projectId}`
      : "";
    rows.push({
      serial,
      registrationCertificate: cert,
      reraProjectId,
      projectId,
      project,
      promoter,
      location,
      district,
      validUpto,
      detailUrl,
      formAUrl,
      portal: "harera-gurugram",
    });
  }
  return rows;
}

module.exports = { parseHaryanaRegisteredProjectsHtml };