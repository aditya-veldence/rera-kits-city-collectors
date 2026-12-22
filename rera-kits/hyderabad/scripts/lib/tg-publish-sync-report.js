// Publish plain-text sync report to Vercel Blob (uses RERA_DOCS_READ_WRITE_TOKEN — no extra setup).
const fs = require("fs");
const path = require("path");
const { put } = require("@vercel/blob");
const { FILES } = require("./tg-paths");

const PREFIX = process.env.TG_BLOB_PREFIX || "clients/nivasa/tg-rera-2026";
const REPORT_NAME = "latest-sync-report.txt";
const TOKEN_VARS = ["RERA_DOCS_READ_WRITE_TOKEN", "TG_BLOB_READ_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN"];

function loadEnv() {
  const roots = [
    path.join(__dirname, "..", ".."),
    path.resolve(__dirname, "..", "..", "..", "..", "apps", "client-workspace"),
  ];
  for (const root of roots) {
    const envFile = path.join(root, ".env.local");
    if (!fs.existsSync(envFile)) continue;
    for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const eq = trimmed.indexOf("=");
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

function blobToken() {
  loadEnv();
  for (const name of TOKEN_VARS) {
    if (process.env[name]) return process.env[name];
  }
  return "";
}

async function publishSyncReport(text) {
  const token = blobToken();
  const lists = path.dirname(FILES.listings);
  const localPath = path.join(lists, "logs", "latest-sync-report.txt");
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, text, "utf8");

  if (!token) {
    return { published: false, localPath, reason: "No Blob token" };
  }

  const pathname = `${PREFIX}/${REPORT_NAME}`;
  const blob = await put(pathname, text, {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "text/plain; charset=utf-8",
    token,
  });
  return { published: true, url: blob.url, localPath };
}

module.exports = { publishSyncReport };