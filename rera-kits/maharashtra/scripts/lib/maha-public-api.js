const PUBLIC_API_BASE =
  "https://maharerait.maharashtra.gov.in/api/maha-rera-public-view-project-registration-service/public/projectregistartion";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function ddMmYyyyToIso(d) {
  const m = String(d || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return String(d || "").slice(0, 10);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function isoInYear(iso, year) {
  const y = Number(year);
  const d = String(iso || "").slice(0, 10);
  return d >= `${y}-01-01` && d <= `${y}-12-31`;
}

async function postJson(path, body, headers = {}, attempt = 0) {
  const maxAttempts = 3;
  try {
    const res = await fetch(`${PUBLIC_API_BASE}/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": UA,
        Referer: "https://maharerait.maharashtra.gov.in/public/project/view/",
        ...headers,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 500), status: res.status };
    }
    return { status: res.status, json };
  } catch (err) {
    if (attempt + 1 < maxAttempts) {
      await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
      return postJson(path, body, headers, attempt + 1);
    }
    throw err;
  }
}

/** Requires public-view session after CAPTCHA unless portal allows anonymous. */
async function getProjectGeneralDetails(projectId, extra = {}) {
  const payloads = [
    { projectId: Number(projectId) },
    { projectId: String(projectId) },
    { projectID: Number(projectId) },
    { ...extra, projectId: Number(projectId) },
  ];
  let last;
  for (const body of payloads) {
    last = await postJson("getProjectGeneralDetailsByProjectId", body);
    if (last.status === 200 && last.json && !last.json.raw) return last;
  }
  return last;
}

function pickRegistrationDate(generalJson) {
  const root = generalJson?.responseObject || generalJson?.data || generalJson?.result || generalJson;
  if (!root || typeof root !== "object") return { iso: "", raw: "", source: "api" };
  const candidates = [
    root.reraRegistrationDate,
    root.registrationDate,
    root.projectRegistrationDate,
    root.dateOfRegistration,
    root.registrationDateStr,
    root.registrationDt,
  ].filter(Boolean);
  const raw = candidates[0] || "";
  const iso = raw.includes("/") ? ddMmYyyyToIso(raw) : String(raw).slice(0, 10);
  return { iso, raw: String(raw), source: "getProjectGeneralDetailsByProjectId" };
}

async function postJsonWithCookie(path, body, cookieHeader) {
  return postJson(path, body, cookieHeader ? { Cookie: cookieHeader } : {});
}

module.exports = {
  PUBLIC_API_BASE,
  ddMmYyyyToIso,
  isoInYear,
  getProjectGeneralDetails,
  pickRegistrationDate,
  postJsonWithCookie,
};
