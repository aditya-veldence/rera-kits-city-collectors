// Shared extractor for K-RERA approved-project DataTables.
// Used by fetch-project-list.js (browser) and documented for CDP replay.
function extractApprovedTable(districtLabel) {
  function text(html) {
    const d = document.createElement("div");
    d.innerHTML = String(html || "");
    return (d.innerText || "").replace(/\s+/g, " ").trim();
  }
  function iso(s) {
    const m = String(s || "").match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (!m) return "";
    return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  function latest(row) {
    const dates = [row[11], row[12], String(row[13] || "").slice(-10), row[14], row[15]]
      .map(iso)
      .filter(Boolean)
      .sort();
    return dates[dates.length - 1] || "";
  }
  function idOf(html) {
    const m = String(html || "").match(/id="(\d+)"/);
    return m ? m[1] : "";
  }
  if (!window.jQuery || !$("#approvedTable").length) {
    return { error: "approvedTable not found", district: districtLabel };
  }
  const dt = $("#approvedTable").DataTable();
  const all = dt
    .rows()
    .data()
    .toArray()
    .map((r) => {
      const status = text(r[6]).split("\n")[0].trim();
      return {
        ack: text(r[1]),
        rera: text(r[2]),
        projectId: idOf(r[3]),
        promoter: text(r[4]),
        project: text(r[5]),
        status,
        district: text(r[7]) || districtLabel,
        taluk: text(r[8]),
        type: text(r[9]),
        approvedOn: iso(r[10]),
        completion: latest(r),
        certificate: (String(r[16] || "").match(/href="([^"]+)"/) || [])[1] || "",
      };
    });
  const approved = all.filter((p) => /^APPROVED/i.test(p.status));
  const statuses = {};
  all.forEach((p) => {
    statuses[p.status] = (statuses[p.status] || 0) + 1;
  });
  return {
    district: districtLabel,
    total: all.length,
    approved: approved.length,
    statuses,
    all: approved,
  };
}

if (typeof module !== "undefined") {
  module.exports = { extractApprovedTableSource: extractApprovedTable.toString() };
}
