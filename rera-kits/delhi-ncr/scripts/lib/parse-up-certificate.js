/** Parse UP-RERA Form C / registration certificate page text. */

const MONTH = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function parseDateToken(raw) {
  const s = String(raw || "").trim();
  const dmY = s.match(/(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
  if (dmY) return { y: Number(dmY[3]), m: Number(dmY[2]), d: Number(dmY[1]), raw: s };
  const dmy = s.match(/(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
  if (dmy) {
    const m = MONTH[dmy[2].slice(0, 3).toLowerCase()];
    if (m) return { y: Number(dmy[3]), m, d: Number(dmy[1]), raw: s };
  }
  return null;
}

function parseUpCertificateText(text) {
  const t = String(text || "");
  const dates = [];
  const re = /\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}/g;
  let m;
  while ((m = re.exec(t))) {
    const p = parseDateToken(m[0]);
    if (p) dates.push(p);
  }
  const regBlock = t.match(/REGISTRATION CERTIFICATE[\s\S]{0,2500}/i);
  const block = regBlock ? regBlock[0] : t;
  const blockDates = [];
  while ((m = re.exec(block))) {
    const p = parseDateToken(m[0]);
    if (p) blockDates.push(p);
  }
  const commence = t.match(/commencing from\s+(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i);
  const renewed = t.match(
    /(?:renewed|re-registered|re registered|fresh registration)[^\n]{0,80}(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i,
  );
  let issue = commence ? parseDateToken(commence[1]) : renewed ? parseDateToken(renewed[1]) : null;
  if (!issue) {
    const datedLine = t.match(/(?:registration|registered|certificate)[^\n]{0,120}dated[^\n]*/i);
    issue = datedLine ? parseDateToken(datedLine[0].replace(/.*dated\s*/i, "")) : null;
  }
  if (!issue) {
    const filtered = dates.filter(
      (d) => d.y >= 2017 && !(d.m === 7 && d.d === 7 && d.y === 2026) && !(d.m === 5 && d.d === 1 && d.y === 2016),
    );
    issue = filtered[filtered.length - 1];
  }
  const projectType =
    (t.match(/Project Type\s*[:\-]\s*([^\n]+)/i) || [])[1]?.trim() ||
    (t.match(/Nature of Project\s*[:\-]\s*([^\n]+)/i) || [])[1]?.trim() ||
    "";
  return {
    registrationDate: issue ? issue.raw : null,
    registrationYear: issue ? issue.y : null,
    projectTypeFromCert: projectType,
    allDates: dates.map((d) => d.raw),
  };
}

module.exports = { parseUpCertificateText, parseDateToken };