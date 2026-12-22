const fs = require("fs");
const path = require("path");
const { FILES } = require("./lib/tg-paths");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

async function main() {
  const list = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  const url = list.projects[0]?.detailUrl;
  if (!url) throw new Error("no detailUrl");
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  const html = await res.text();
  const links = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]);
  const abs = links.map((h) => {
    if (h.startsWith("http")) return h;
    if (h.startsWith("/")) return new URL(h, "https://rerait.telangana.gov.in").href;
    return new URL(h, url).href;
  });
  const pdfish = abs.filter((l) => /\.pdf|ShowCertificate|showFile|Download|DocumentViewer|iframe/i.test(l));
  const out = path.join(path.dirname(FILES.listings), "tg-detail-probe.json");
  const sampleHtml = path.join(path.dirname(FILES.listings), "tg-detail-probe.html");
  fs.writeFileSync(sampleHtml, html);
  const docAnchors = [...html.matchAll(/<a[^>]+showFileDoc[^>]+>/gi)].map((m) => m[0]).slice(0, 20);
  fs.writeFileSync(
    out,
    JSON.stringify(
      {
        url,
        htmlBytes: html.length,
        linkCount: abs.length,
        pdfish: pdfish.slice(0, 80),
        docAnchors,
        registrationSnippet: (html.match(/Registration[\s\S]{0,200}/i) || [""])[0].slice(0, 200),
        onclickSamples: [...html.matchAll(/onclick=["']([^"']{0,200})/gi)].map((m) => m[1]).slice(0, 15),
      },
      null,
      2,
    ),
  );
  console.log("wrote", out, "pdfish", pdfish.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});