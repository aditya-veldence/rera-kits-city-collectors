function normHeader(h) {
  return String(h || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function pickField(row, keys) {
  for (const k of keys) {
    if (row[k]) return String(row[k]).trim();
  }
  return "";
}

function parseDdMmYyyyToIso(s) {
  const m = String(s || "").match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (!m) return "";
  const [, d, mo, y] = m;
  return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function registeredInYear(isoOrDisplay, year) {
  const y = Number(year);
  if (!y) return false;
  const s = String(isoOrDisplay || "");
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return Number(s.slice(0, 4)) === y;
  const iso = parseDdMmYyyyToIso(s);
  if (iso) return Number(iso.slice(0, 4)) === y;
  return false;
}

/** Extract rows from live #gridview (Playwright page.evaluate). */
async function extractGridRows(page) {
  return page.evaluate(() => {
    const grid = document.querySelector("#gridview");
    if (!grid) return { rows: [], noRecords: false, rawHeaders: [] };
    const noRecords = /no\s*records\s*found/i.test(grid.innerText || "");
    const table = grid.querySelector("table") || document.querySelector("#gridview table");
    if (!table) return { rows: [], noRecords, rawHeaders: [] };

    const headerCells = [...(table.querySelectorAll("thead tr th, tr:first-child th, tr:first-child td") || [])];
    let headerRow = table.querySelector("thead tr");
    if (!headerRow) {
      const trs = table.querySelectorAll("tr");
      headerRow = trs[0];
    }
    const headers = [...(headerRow?.querySelectorAll("th, td") || [])].map((c) =>
      (c.textContent || "").trim().toLowerCase(),
    );

    const dataRows = [];
    const trs = table.querySelectorAll("tr");
    for (let i = 0; i < trs.length; i += 1) {
      const cells = [...trs[i].querySelectorAll("td")];
      if (cells.length < 3) continue;
      const firstText = (cells[0].textContent || "").trim();
      if (/^sr\.?\s*no/i.test(firstText)) continue;
      const entry = {};
      cells.forEach((cell, idx) => {
        const key = headers[idx] || `col_${idx}`;
        const cleanKey = key.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || `col_${idx}`;
        entry[cleanKey] = (cell.textContent || "").trim();
        const link = cell.querySelector("a[href]");
        if (link) {
          entry[`${cleanKey}_url`] = link.href;
          const onclick = link.getAttribute("onclick") || "";
          if (onclick) entry[`${cleanKey}_onclick`] = onclick;
        }
      });
      if (Object.keys(entry).length) dataRows.push(entry);
    }
    return { rows: dataRows, noRecords, rawHeaders: headers };
  });
}

function normalizeListingRow(raw, { districtLabel }) {
  const rera =
    pickField(raw, [
      "telangana_rera_project_registration_number",
      "project_agent_registration_number",
      "rera_registration_no",
      "registration_number",
      "certificate_no",
      "col_0",
    ]) || pickField(raw, Object.keys(raw).filter((k) => /rera|reg|cert|ack/i.test(k)));

  const projectName = pickField(raw, ["project_name", "name_of_the_project", "project", "col_1"]);
  const promoter = pickField(raw, ["promoter_name", "name_of_the_promoter", "promoter", "col_2"]);
  const regDisplay = pickField(raw, [
    "date_of_registration",
    "registration_date",
    "certificate_issued_on",
    "col_3",
  ]);
  const detailUrl = pickField(raw, [
    "view_details_url",
    "project_name_url",
    "name_of_the_project_url",
    "project_url",
  ]) || pickField(raw, Object.keys(raw).filter((k) => k.endsWith("_url")));

  const id =
    pickField(raw, ["id", "project_id", "sr_no"]) ||
    (raw.name_of_the_project_onclick && raw.name_of_the_project_onclick.match(/(\d+)/)?.[1]) ||
    (detailUrl ? detailUrl.slice(-24) : "") ||
    rera;

  const dateOfRegistration = parseDdMmYyyyToIso(regDisplay) || "";

  return {
    tgId: String(id || rera || ""),
    rera: String(rera || ""),
    project: projectName,
    promoter,
    districtLabel,
    state: "TELANGANA",
    dateOfRegistration,
    dateOfRegistrationDisplay: regDisplay,
    projectType: pickField(raw, ["project_type", "type"]),
    status: pickField(raw, ["status", "project_status"]) || "Registered",
    source: "TG-RERA SearchList",
    detailUrl,
    _raw: raw,
  };
}

module.exports = {
  normHeader,
  parseDdMmYyyyToIso,
  registeredInYear,
  extractGridRows,
  normalizeListingRow,
};