// Copy 2026 project list + browser page → client-workspace/public (Vercel static deploy).
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");

const LIST = path.join(path.dirname(FILES.listings), "tg-2026-project-list.json");
const OUT_DIR = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "apps",
  "client-workspace",
  "public",
  "clients",
  "nivasa",
  "tg-rera-2026",
);

function htmlPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>TG-RERA Greater Hyderabad · 2026 approvals</title>
  <style>
    :root { --ink:#10221f; --paper:#f4f1ea; --muted:#5d6b67; --line:#d8d3c6; --accent:#7a3b12; --card:#fff; --ok:#1f6f64; }
    * { box-sizing: border-box; }
    body { margin:0; font:14px/1.45 "Segoe UI",system-ui,sans-serif; color:var(--ink); background:var(--paper); }
    main { max-width:1100px; margin:0 auto; padding:24px 20px 48px; }
    h1 { font-size:22px; margin:0 0 6px; }
    .sub { color:var(--muted); margin:0 0 16px; }
    input[type=search] { width:100%; padding:10px 12px; border:1px solid var(--line); font:inherit; margin-bottom:12px; }
    details { background:var(--card); border:1px solid var(--line); margin:0 0 8px; }
    summary { padding:10px 12px; cursor:pointer; font-weight:600; }
    table { width:100%; border-collapse:collapse; }
    th,td { text-align:left; padding:7px 10px; border-top:1px solid var(--line); font-size:13px; }
    th { color:var(--muted); font-size:11px; text-transform:uppercase; }
    .miss { color:#9a3b32; font-weight:600; }
    .ok { color:var(--ok); }
    footer { margin-top:20px; font-size:12px; color:var(--muted); }
  </style>
</head>
<body>
  <main>
    <p class="sub">TG-RERA · Greater Hyderabad · Approved Date in 2026</p>
    <h1>2026 project list</h1>
    <p class="sub" id="meta">Loading…</p>
    <input type="search" id="q" placeholder="Search project, promoter, district, tgId…" autocomplete="off">
    <div id="months"></div>
    <footer>Data: <code>tg-2026-project-list.json</code> · Folders <code>&lt;MM-month&gt;/&lt;YYYY-MM-DD&gt;/&lt;id&gt;-slug/</code> on archive drive.</footer>
  </main>
  <script>
    const MONTH = ["","january","february","march","april","may","june","july","august","september","october","november","december"];
    async function load() {
      const res = await fetch("tg-2026-project-list.json?t=" + Date.now());
      const data = await res.json();
      document.getElementById("meta").textContent =
        data.approvedTotal + " approved · " + data.archivedCount + " archived · " + data.missingArchiveCount + " pending · built " + (data.builtAt || "").slice(0,10);
      const by = new Map();
      for (const p of data.projects || []) {
        const m = p.approvedMonth || "undated";
        if (!by.has(m)) by.set(m, []);
        by.get(m).push(p);
      }
      const root = document.getElementById("months");
      const q = document.getElementById("q");
      function render() {
        const term = (q.value || "").toLowerCase().trim();
        root.innerHTML = "";
        for (const month of [...by.keys()].sort()) {
          let rows = by.get(month);
          if (term) {
            rows = rows.filter(p => JSON.stringify(p).toLowerCase().includes(term));
            if (!rows.length) continue;
          }
          const mm = month.split("-")[1] || "";
          const label = month === "undated" ? "Undated" : month + " (" + (MONTH[+mm] || mm) + ")";
          const det = document.createElement("details");
          det.open = month.startsWith("2026-");
          det.innerHTML = "<summary>" + label + " · " + rows.length + " projects</summary>";
          const tbl = document.createElement("table");
          tbl.innerHTML = "<thead><tr><th>Approved</th><th>Project</th><th>District</th><th>Archive</th></tr></thead>";
          const tb = document.createElement("tbody");
          for (const p of [...rows].sort((a,b) => String(a.approvedOn).localeCompare(String(b.approvedOn)))) {
            const tr = document.createElement("tr");
            const arch = p.archived
              ? '<span class="ok">' + p.pdfCount + " PDFs</span> <code>" + p.folder + "</code>"
              : '<span class="miss">missing</span>';
            tr.innerHTML = "<td>" + (p.approvedOnDisplay || p.approvedOn || "—") + "</td><td><b>" + esc(p.project) + "</b><br><span class=\"sub\">" + esc(p.promoter) + " · tg " + p.tgId + "</span></td><td>" + esc(p.district) + "</td><td>" + arch + "</td>";
            tb.appendChild(tr);
          }
          tbl.appendChild(tb);
          det.appendChild(tbl);
          root.appendChild(det);
        }
      }
      function esc(s) { const d=document.createElement("div"); d.textContent=s||""; return d.innerHTML; }
      q.addEventListener("input", render);
      render();
    }
    load().catch(e => { document.getElementById("meta").textContent = "Failed to load list: " + e.message; });
  </script>
</body>
</html>`;
}

function main() {
  ensureDataDirs();
  if (!fs.existsSync(LIST)) {
    console.error("Missing", LIST, "— run write-tg-2026-project-list.js first");
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.copyFileSync(LIST, path.join(OUT_DIR, "tg-2026-project-list.json"));
  fs.writeFileSync(path.join(OUT_DIR, "index.html"), htmlPage());
  console.log("published →", OUT_DIR);
  console.log("Vercel URL (client-workspace): /clients/nivasa/tg-rera-2026/");
}

main();