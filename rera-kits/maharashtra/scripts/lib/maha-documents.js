const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const DOC_BASE = "https://www.maharera.maharashtra.gov.in/project-document";

/** Known flags returned by MahaRERA search modal (expand as we discover more). */
const KNOWN_DOC_TYPES = [
  "DocProjectCert",
  "DocProjectExtCert",
  "DocProjectFormB",
  "DocProjectBrochure",
  "DocProjectPlan",
  "DocProjectAgreement",
];

function extractBase64Pdf(html) {
  const m = String(html || "").match(/base64,([A-Za-z0-9+/=\r\n]+)/);
  if (!m) return null;
  return Buffer.from(m[1].replace(/\s/g, ""), "base64");
}

function pdfTextHints(buf) {
  const raw = buf.toString("latin1");
  const dates = [...raw.matchAll(/\b(\d{2}[/-]\d{2}[/-]\d{4})\b/g)].map((x) => x[1]);
  const iso = [...raw.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((x) => x[1]);
  const reg = raw.match(/Registration[^0-9]{0,40}(\d{2}[/-]\d{2}[/-]\d{4})/i);
  return {
    sampleDates: [...new Set([...dates, ...iso])].slice(0, 20),
    registrationDateHint: reg ? reg[1] : "",
  };
}

async function fetchProjectDocument(viewId, type) {
  const url = `${DOC_BASE}?id=${encodeURIComponent(viewId)}&type=${encodeURIComponent(type)}`;
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" } });
  if (!res.ok) throw new Error(`${type} HTTP ${res.status}`);
  const html = await res.text();
  const pdf = extractBase64Pdf(html);
  return { type, htmlLength: html.length, pdf, title: html.match(/modal-title[^>]*>([^<]+)/i)?.[1]?.trim() || "" };
}

module.exports = { KNOWN_DOC_TYPES, fetchProjectDocument, extractBase64Pdf, pdfTextHints };
