const fs = require("fs");
const { FILES } = require("./lib/tg-paths");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

async function main() {
  const list = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  const url = list.projects[0].detailUrl;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  const setCookie = res.headers.getSetCookie?.() || [];
  const cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  const html = await res.text();
  const parsed = parsePrintPreviewHtml(html, { detailUrl: url });
  const doc = parsed.documents[0];
  if (!doc) throw new Error("no documents parsed");
  const u = new URL(doc.downloadUrl, "https://rerait.telangana.gov.in");
  console.log("try", u.href);
  const dl = await fetch(u.href, { headers: { "User-Agent": UA, Cookie: cookie, Referer: url } });
  const buf = Buffer.from(await dl.arrayBuffer());
  const out = require("path").join(require("path").dirname(FILES.listings), "probe-one-doc.pdf");
  fs.writeFileSync(out, buf);
  console.log("status", dl.status, "bytes", buf.length, "type", dl.headers.get("content-type"), "out", out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});