function strip(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function headingName(html) {
  return strip(html).replace(/\s+/g, " ");
}

function registrationHtml(html) {
  const idx = String(html || "").search(/Quarter Q\d/i);
  return idx > 0 ? html.slice(0, idx) : html;
}

function labeledFields(html) {
  const fields = {};
  const re =
    /text-right">\s*([^<]+)<span class="space_LR">:<\/span>[\s\S]{0,800}?<p>([\s\S]{0,4000}?)<\/p>/gi;
  let match;
  while ((match = re.exec(html))) {
    const key = strip(match[1]).replace(/\s+/g, " ").replace(/:$/, "");
    const value = strip(match[2]);
    if (key && value && value !== ":") fields[key] = value;
  }
  return fields;
}

function fieldsBySection(html) {
  const sections = {};
  const re = /<h1[^>]*>([\s\S]*?)<\/h1>([\s\S]*?)(?=<h1[\s>]|$)/gi;
  let match;
  while ((match = re.exec(html))) {
    const name = headingName(match[1]) || "Untitled";
    const fields = labeledFields(match[2]);
    if (!Object.keys(fields).length) continue;
    if (!sections[name]) sections[name] = fields;
  }
  return sections;
}

function inventoryTypes(html) {
  const rows = [];
  const seen = new Set();
  const re =
    /Type of Inventory[\s\S]{0,400}?<p>([\s\S]{0,200}?)<\/p>[\s\S]{0,400}?No of Inventory[\s\S]{0,400}?<p>([\s\S]{0,80}?)<\/p>[\s\S]{0,800}?Carpet Area \(Sq Mtr\)[\s\S]{0,400}?<p>([\s\S]{0,80}?)<\/p>[\s\S]{0,800}?balcony\/verandah[\s\S]{0,400}?<p>([\s\S]{0,80}?)<\/p>/gi;
  let match;
  while ((match = re.exec(html))) {
    const type = strip(match[1]);
    if (!type || type === "TOTAL") continue;
    const key = type.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      type,
      units: Number(strip(match[2]).replace(/,/g, "")) || 0,
      carpetSqm: Number(String(strip(match[3])).replace(/[^\d.]/g, "")) || 0,
      balconySqm: Number(String(strip(match[4])).replace(/[^\d.]/g, "")) || 0,
      terraceSqm: 0,
    });
  }
  if (rows.length) return rows;
  const block = html.match(/Type of Inventory[\s\S]{0,4000}?TOTAL[\s\S]{0,400}/i);
  if (!block) return [];
  const rowRe =
    /<tr>\s*<td>(\d+)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>/gi;
  while ((match = rowRe.exec(block[0]))) {
    const type = strip(match[2]);
    if (!type || type === "TOTAL") continue;
    rows.push({
      type,
      units: Number(strip(match[3]).replace(/,/g, "")) || 0,
      carpetSqm: Number(strip(match[4]).replace(/,/g, "")) || 0,
      balconySqm: Number(strip(match[5]).replace(/,/g, "")) || 0,
      terraceSqm: Number(strip(match[6]).replace(/,/g, "")) || 0,
    });
  }
  return rows;
}

function towers(html) {
  const found = [];
  const seen = new Set();
  const re =
    /Tower Details[\s\S]{0,200}?<b>([\s\S]{0,120}?)<\/b>[\s\S]{0,800}?Tower Name<\/td>\s*<td colspan="\d+">([\s\S]{0,200}?)<\/td>\s*<td colspan="\d+">Type<\/td>\s*<td colspan="\d+">([\s\S]{0,200}?)<\/td>[\s\S]{0,500}?No\. of Floors<\/td>\s*<td colspan="\d+">([\s\S]{0,80}?)<\/td>\s*<td colspan="\d+">Total No\. of Units<\/td>\s*<td colspan="\d+">([\s\S]{0,80}?)<\/td>[\s\S]{0,500}?No\. of Basement<\/td>\s*<td colspan="\d+">([\s\S]{0,80}?)<\/td>\s*<td colspan="\d+">Total No\. of Parking<\/td>\s*<td colspan="\d+">([\s\S]{0,80}?)<\/td>/gi;
  let match;
  while ((match = re.exec(html))) {
    const name = strip(match[2]) || strip(match[1]);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    found.push({
      name,
      type: strip(match[3]),
      floors: Number(strip(match[4])) || 0,
      units: Number(strip(match[5])) || 0,
      basements: Number(strip(match[6])) || 0,
      parking: Number(strip(match[7])) || 0,
    });
  }
  if (found.length) return found;
  const legacy =
    /<td colspan="2">Tower Name<\/td>\s*<td colspan="3">([\s\S]{0,200}?)<\/td>\s*<td colspan="2">Type<\/td>\s*<td colspan="2">([\s\S]{0,200}?)<\/td>[\s\S]{0,500}?<td colspan="2">No\. of Floors<\/td>\s*<td colspan="3">([\s\S]{0,80}?)<\/td>\s*<td colspan="2">Total No\. of Units<\/td>\s*<td colspan="2">([\s\S]{0,80}?)<\/td>[\s\S]{0,500}?<td colspan="2">No\. of Basement<\/td>\s*<td colspan="3">([\s\S]{0,80}?)<\/td>\s*<td colspan="2">Total No\. of Parking<\/td>\s*<td colspan="2">([\s\S]{0,80}?)<\/td>/gi;
  while ((match = legacy.exec(html))) {
    found.push({
      name: strip(match[1]),
      type: strip(match[2]),
      floors: Number(strip(match[3])) || 0,
      units: Number(strip(match[4])) || 0,
      basements: Number(strip(match[5])) || 0,
      parking: Number(strip(match[6])) || 0,
    });
  }
  return found;
}

function tableRows(block, minCells) {
  const rows = [];
  const re = /<tr>([\s\S]*?)<\/tr>/gi;
  let match;
  while ((match = re.exec(block))) {
    const cells = [...match[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
      strip(m[1])
    );
    if (cells.length >= minCells) rows.push(cells);
  }
  return rows;
}

function surveyTokenFromCell(text) {
  const t = strip(text);
  const labeled = t.match(/\bsurvey\s*no\.?\s*(\d{1,4}(?:\/\d+[A-Za-z]{0,4}(?:\([A-Za-z]+\))?|\([A-Za-z]+\))?)/i);
  if (labeled) return labeled[1];
  const bare = t.match(/^(\d{1,4}(?:\/\d+[A-Za-z]{0,4}(?:\([A-Za-z]+\))?|\([A-Za-z]+\))?)$/);
  return bare ? bare[1] : "";
}

function landOwners(html) {
  const block = html.match(/Project Land Owner[\s\S]{0,12000}?<\/table>/i);
  if (!block) return [];
  return tableRows(block[0], 4)
    .filter((cells) => /^\d+$/.test(cells[0]))
    .map((cells) => {
      const hasSurveyCol = cells.length >= 5 && /survey\s*no/i.test(cells[3] || "");
      const surveyNumber = hasSurveyCol ? surveyTokenFromCell(cells[3]) : surveyTokenFromCell(cells[3] || "");
      const presentAddress = hasSurveyCol ? cells[4] || "" : cells[3] || "";
      const communicationAddress = hasSurveyCol ? cells[5] || "" : cells[4] || "";
      return {
        sl: Number(cells[0]),
        name: cells[1],
        share: cells[2],
        surveyNumber,
        presentAddress,
        communicationAddress,
        /** @deprecated use surveyNumber / presentAddress */
        address: surveyNumber || presentAddress,
      };
    });
}

/** Land Details tab — one row per revenue survey (authoritative for mapping). */
function landSurveyDetails(html) {
  const page = registrationHtml(html);
  const open = page.match(/Land Survey[\s\S]{0,40}?Details([\s\S]*?)(?:Land Litigation[\s\S]{0,20}Details|id="menu2")/i);
  if (!open) return [];
  const block = open[1];
  const chunks = block.split(/For Survey Number/i).slice(1);
  const out = [];
  const seen = new Set();

  for (const chunk of chunks) {
    let surveyNumber = surveyTokenFromCell(chunk.slice(0, 160));
    let landType = "";
    let tenure = "";
    let extent = "";
    let khataNumber = "";
    const rows = tableRows(chunk, 1);

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row[0] === "Survey Number" && row[1] === "Type of Land") {
        const data = rows[i + 1];
        if (data && data.length >= 5) {
          surveyNumber = surveyTokenFromCell(data[0]) || surveyNumber;
          landType = data[1] || "";
          tenure = data[2] || "";
          extent = data[4] || "";
        }
      }
      if (/^Khatha Number$/i.test(row[0])) {
        const data = rows[i + 1];
        if (data && data[0]) khataNumber = strip(data[0]);
      }
    }

    if (!surveyNumber || seen.has(surveyNumber)) continue;
    seen.add(surveyNumber);
    out.push({ surveyNumber, landType, tenure, extent, khataNumber });
  }
  return out;
}

function complaints(html) {
  const out = [];
  const blocks = html.matchAll(/id="complaintList"[\s\S]*?<\/table>/gi);
  for (const block of blocks) {
    for (const cells of tableRows(block[0], 8)) {
      if (!/CMP\/|CMP-/i.test(cells[1] || "") && !/^\d+$/.test(strip(cells[0]))) continue;
      if (/^S\.?NO/i.test(cells[0])) continue;
      out.push({
        sl: strip(cells[0]),
        number: cells[1],
        by: cells[2],
        date: cells[3],
        subject: cells[4],
        project: cells[5],
        promoter: cells[6],
        status: cells[7],
        orderBy: cells[8] || "",
      });
    }
  }
  const seen = new Set();
  return out.filter((row) => {
    const key = row.number || row.sl + row.subject;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function nocs(html) {
  const found = [];
  const seen = new Set();
  const six = html.match(/NOC[\s\S]{0,80}Details[\s\S]{0,25000}?<\/table>/i);
  if (six) {
    for (const cells of tableRows(six[0], 3)) {
      if (!cells[1] || /^sl/i.test(cells[0]) || cells[1].length > 160) continue;
      const key = cells[1].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({
        sl: cells[0],
        name: cells[1],
        applicable: cells[2] || "",
        status: cells[3] || "",
        date: cells[4] || "",
      });
    }
  }
  const other = html.match(/<h1>\s*Other Documents[\s\S]{0,30000}?<\/table>/i);
  if (other) {
    for (const cells of tableRows(other[0], 2)) {
      if (!cells[0] || /document name|uploaded date/i.test(cells[0]) || cells[0].length > 180) continue;
      const key = cells[0].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({
        sl: "",
        name: cells[0],
        applicable: "",
        status: "",
        date: cells[1] || "",
      });
    }
  }
  return found;
}

function professionals(html, titleRe, extraKeys) {
  const found = [];
  const re = new RegExp(
    "<h1[^>]*>\\s*" + titleRe.source + "[\\s\\S]*?<\\/h1>([\\s\\S]*?)(?=<h1[\\s>]|$)",
    "gi"
  );
  let match;
  while ((match = re.exec(html))) {
    const fields = labeledFields(match[1]);
    if (!fields.Name && !fields["Year Of Establishment"]) continue;
    const item = {
      name: fields.Name || "",
      address: fields.Address || "",
      pin: fields["Pin Code"] || fields["PIN Code"] || "",
      district: fields.District || "",
      state: fields.State || fields["State/UT"] || "",
    };
    for (const key of extraKeys || []) {
      if (fields[key]) item[key] = fields[key];
    }
    found.push(item);
  }
  return found;
}

function litigation(html) {
  const answers = [];
  const re = /Any litigations on the project[\s\S]{0,600}?<p>([\s\S]{0,200}?)<\/p>/gi;
  let match;
  while ((match = re.exec(html))) {
    const any = strip(match[1]);
    if (any) answers.push(any);
  }
  const latest = answers[answers.length - 1] || answers[0] || "";
  return {
    any: latest,
    hasLitigation: /^yes$/i.test(latest),
    everReported: answers.some((value) => /^yes$/i.test(value)),
    answers,
  };
}

function escrow(fields, sectioned) {
  const bank = sectioned["Project Bank ( Escrow Account ) Details"] || {};
  return {
    bankName: bank["Bank Name"] || fields["Bank Name"] || "",
    branch: bank.Branch || fields.Branch || "",
    ifsc: bank.ifscCode || fields.ifscCode || "",
    account70: bank["Account No.(70% Account)"] || fields["Account No.(70% Account)"] || "",
    state: bank.State || "",
    district: bank.District || "",
  };
}

function quarters(html) {
  const found = [];
  const seen = new Set();
  const re = /Quarter (Q[1-4])\s*\(\s*([^)]+)\)[\s\S]{0,120}?Submitted on ([0-9-]+)/gi;
  let match;
  while ((match = re.exec(html))) {
    const row = {
      quarter: strip(match[1]),
      year: strip(match[2]),
      submittedOn: strip(match[3]),
    };
    const key = row.quarter + row.year + row.submittedOn;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(row);
  }
  return found;
}

function isPlaceholderName(file) {
  const name = String(file || "").trim().toLowerCase();
  if (!name) return true;
  if (/^(na|n\/a|nil|not available)(\b|[\s._-])/i.test(name)) return true;
  if (/\bna\.(pdf|jpe?g|png|gif)$/i.test(name)) return true;
  if (/\d+\s*-\s*na\.(pdf|jpe?g|png)$/i.test(name)) return true;
  return false;
}

function documentFolder(label, file) {
  const blob = `${label} ${file}`;
  if (/brochure/i.test(blob)) return "brochure";
  if (/floor plan|sectional drawing|section plan/i.test(blob)) return "floor-plans";
  if (/layout plan|master plan|site plan|building plan|plotting plan|area development|sanction plan|cdp|zoning/i.test(blob)) {
    return "maps";
  }
  if (/pending litigation|litigation detail|court order|case no/i.test(blob)) return "litigation";
  if (/escrow|70%\s*account|bank account|passbook|account statement/i.test(blob)) return "escrow";
  if (/partnership deed|certificate of incorporation|company registration|memorandum of association|articles of association|gst certificate|org (chart|st[ru]cture)|authorization letter/i.test(blob)) {
    return "promoter";
  }
  if (/\b(eng|engineer|architect|ca)\b.?s?.{0,40}(certificate|work|pending|utiliz)/i.test(blob)) return "certificates";
  if (
    /balance sheet|profit and loss|p\s*&\s*l\b|income tax|auditor|cash flow|director.?s report|form-?4\b/i.test(
      blob
    )
  ) {
    return "financial";
  }
  if (
    /noc|bescom|bwssb|kwssb|kspcb|seiaa|fire force|airport|aai\b|bsnl|lift authorit|bmrcl|urban land ceiling/i.test(
      blob
    )
  ) {
    return "nocs";
  }
  if (
    /pan\b|aadhaar|aadhar|photograph|photo uploaded|incorporation|moa\b|aoa\b|org chart|authorization letter|cin\b/i.test(
      blob
    )
  ) {
    return "promoter";
  }
  if (
    /commencement|occupancy|form-?[12356]\b|architect certificate|engineer certificate|structural|ca certificate|form b|declaration \(form/i.test(
      blob
    )
  ) {
    return "certificates";
  }
  if (
    /agreement|allotment|sale deed|title deed|affidavit|khatha|katha|mutation|encumbrance|relinquishment|conversion|collaboration|joint development|jda\b|proforma|search report|land document/i.test(
      blob
    )
  ) {
    return "legal";
  }
  return "other";
}

function documents(html) {
  const docs = [];
  const seen = new Set();
  const re =
    /([\s\S]{0,500})<a[^>]*href=["'](\/download_jc\?DOC_ID=([^"']+))["'][^>]*>([\s\S]{0,400}?)<\/a>/gi;
  let match;
  while ((match = re.exec(html))) {
    const rawId = String(match[3] || "").trim();
    if (!rawId || rawId === "&nbsp;") continue;
    const href = match[2].replace(/&amp;/g, "&");
    if (seen.has(href)) continue;
    seen.add(href);
    const inner = match[4];
    const title = (inner.match(/title=["']([^"']+)["']/i) || [])[1] || "";
    const file = strip(inner) || strip(title);
    if (!file) continue;
    const before = match[1];
    const labelFromField = (before.match(/text-right">\s*([^<]+)<span class="space_LR">:<\/span>/i) ||
      [])[1];
    const tdLabel = [...before.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => strip(m[1]));
    const label =
      strip(labelFromField) ||
      tdLabel.filter((t) => t && !/^\d+$/.test(t) && t.length < 160).slice(-1)[0] ||
      file;
    const placeholder = isPlaceholderName(file) || isPlaceholderName(label);
    docs.push({
      label,
      file: file || "document.pdf",
      href: "https://rera.karnataka.gov.in" + href,
      docId: rawId,
      folder: documentFolder(label, file),
      placeholder,
    });
  }
  return docs;
}

function num(value) {
  const raw = String(value || "").replace(/,/g, "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function first(fields, keys) {
  for (const key of keys) {
    if (fields[key]) return fields[key];
  }
  return "";
}

function parseReraHtml(html, meta) {
  const page = String(html || "");
  const registered = registrationHtml(page);
  const fields = labeledFields(registered);
  const sectioned = fieldsBySection(registered);
  const types = inventoryTypes(registered);
  const towerList = towers(registered);
  const docs = documents(page);
  const landSqm =
    num(fields["Total Area Of Land (Sq Mtr) (A1+A2)"]) || num(fields["Total Area Of Land (Sq Mtr)"]);
  const openSqm = num(fields["Total Open Area (Sq Mtr) (A1)"]) || num(fields["Total Open Area (Sq Mtr)"]);
  const inventory =
    types.length > 0
      ? types
      : num(fields["No of Inventory"]) || num(fields["Type of Inventory"])
        ? [
            {
              type: meta.listType || "Inventory",
              units: num(fields["No of Inventory"]) || num(fields["Type of Inventory"]) || 0,
              carpetSqm: 0,
              balconySqm: 0,
              terraceSqm: 0,
            },
          ]
        : [];
  const promoter = sectioned["Promoter Details"] || {};
  const projectFields = sectioned["Project Details"] || {};
  return {
    ...meta,
    fetchScope: "phase-list-full",
    address: first(fields, ["Project Address", "Address"]),
    pin: first(fields, ["Pin Code", "PIN Code"]),
    latitude: first(fields, ["Latitude", "North Latitude"]),
    longitude: first(fields, ["Longitude", "North Longitude"]),
    landSqm,
    openSqm,
    landAcres: landSqm ? Math.round((landSqm / 4046.856422) * 100) / 100 : null,
    openPercent: landSqm && openSqm ? Math.round((openSqm / landSqm) * 1000) / 10 : null,
    builtUpSqm: num(fields["Total Built-up Area of all the Floors (Sq Mtr)"]),
    carpetSqm: num(fields["Total Carpet Area of all the Floors (Sq Mtr)"]),
    far: fields["FAR Sanctioned"] || "",
    towersFiled: num(fields["Number of Towers"]) || towerList.length || 0,
    startDate: first(fields, ["Project Start Date", "Start Date"]),
    proposedCompletion: first(fields, ["Proposed Completion Date", "Proposed Project Completion Date"]),
    description: fields["Project Description"] || "",
    currentStatus: projectFields["Current Status"] || fields["Current Status"] || "",
    projectType: projectFields["Project Type"] || fields["Project Type"] || meta.listType || "",
    costs: {
      landInr: fields["Cost of Land (INR)"] || "",
      constructionInr: fields["Estimated Cost of Construction (INR)"] || "",
      totalInr: fields["Total Project Cost (INR)"] || "",
    },
    escrow: escrow(fields, sectioned),
    litigation: litigation(page),
    promoter: {
      name: promoter.Name || meta.promoter || "",
      pan: promoter["PAN Number"] || "",
      cin: promoter["Company Registration No."] || "",
      address: promoter.Address || "",
      district: promoter.District || "",
      state: promoter["State/UT"] || promoter.State || "",
      pin: promoter["PIN Code"] || promoter["Pin Code"] || "",
    },
    landOwners: landOwners(registered),
    landSurveys: landSurveyDetails(page),
    professionals: {
      architects: professionals(registered, /Project\s*<span>\s*Architects/i, [
        "Year Of Establishment",
        "Number of Project Completed",
        "Reg. Of COA No.",
      ]),
      engineers: professionals(registered, /Structural Engineers/i, [
        "Year Of Establishment",
        "Number Of Project Completed",
        "Local Authority Licence Number",
      ]),
      contractors: professionals(registered, /Project Contractors/i, [
        "Year Of Establishment",
        "Number of Project Completed",
      ]),
      agents: professionals(registered, /Project\s*<span>\s*Agents/i, []),
    },
    nocs: nocs(page),
    complaints: complaints(page),
    quarters: quarters(page),
    inventory,
    towers: towerList,
    sections: sectioned,
    documents: docs,
    documentCounts: docs.reduce((acc, doc) => {
      acc[doc.folder] = (acc[doc.folder] || 0) + (doc.placeholder ? 0 : 1);
      acc.placeholders = (acc.placeholders || 0) + (doc.placeholder ? 1 : 0);
      acc.listed = (acc.listed || 0) + 1;
      return acc;
    }, {}),
    certificateUrl: meta.rera
      ? "https://rera.karnataka.gov.in/certificate?CER_NO=" + encodeURIComponent(meta.rera)
      : "",
  };
}

function parseLandFieldsFromHtml(html) {
  const registered = registrationHtml(html);
  return {
    landOwners: landOwners(registered),
    landSurveys: landSurveyDetails(html),
  };
}

module.exports = {
  parseReraHtml,
  parseLandFieldsFromHtml,
  strip,
  documents,
  isPlaceholderName,
  documentFolder,
  registrationHtml,
};
