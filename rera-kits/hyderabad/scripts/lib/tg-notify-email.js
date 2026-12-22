const fs = require("fs");
const path = require("path");

function loadEnvFiles() {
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

function recipients() {
  const raw = process.env.TG_SYNC_EMAIL_TO || process.env.TG_SYNC_EMAIL || "";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function smtpConfig() {
  const host = process.env.SMTP_HOST || process.env.TG_SYNC_SMTP_HOST;
  const user = process.env.SMTP_USER || process.env.TG_SYNC_SMTP_USER;
  const pass = process.env.SMTP_PASS || process.env.TG_SYNC_SMTP_PASS;
  const port = Number(process.env.SMTP_PORT || process.env.TG_SYNC_SMTP_PORT || (host?.includes("gmail") ? 587 : 587));
  const secure = process.env.SMTP_SECURE === "1" || port === 465;
  const from = process.env.TG_SYNC_EMAIL_FROM || user;
  if (!host || !user || !pass || !from) return null;
  return { host, port, secure, auth: { user, pass }, from };
}

function appendGroupedProjects(lines, heading, projects) {
  lines.push(heading);
  if (!(projects || []).length) {
    lines.push("  (none)");
    lines.push("");
    return;
  }
  const byMonth = new Map();
  for (const p of projects) {
    const m = p.monthFolder || "undated";
    if (!byMonth.has(m)) byMonth.set(m, new Map());
    const dates = byMonth.get(m);
    const d = p.dateFolder || p.approvedOn || "undated";
    if (!dates.has(d)) dates.set(d, []);
    dates.get(d).push(p);
  }
  for (const month of [...byMonth.keys()].sort()) {
    lines.push(`  ${month}`);
    for (const date of [...byMonth.get(month).keys()].sort()) {
      const onDate = byMonth.get(month).get(date);
      lines.push(`    ${date}`);
      for (const p of onDate) {
        const sub = p.targetFolder ? p.targetFolder.split("/").pop() : p.tgId;
        lines.push(`      • ${p.project} (\`${sub}\`)`);
      }
    }
  }
  lines.push("");
}

function formatReport(report) {
  const lines = [];
  lines.push(`TG-RERA 2026 daily sync`);
  lines.push(`Finished: ${report.finishedAt || new Date().toISOString()}`);
  lines.push(`Overall: ${report.success ? "SUCCESS" : "FAILED"}`);
  if (report.baselineRun) lines.push("(First scheduled run — project counts compared from next run onward.)");
  if (report.failedStep) lines.push(`Failed step: ${report.failedStep}`);
  if (report.errorMessage) lines.push(`Error: ${report.errorMessage}`);
  lines.push("");
  appendGroupedProjects(
    lines,
    `New projects in approved list (since last run): ${report.newApprovedCount ?? 0}`,
    report.newApproved,
  );
  appendGroupedProjects(
    lines,
    `Newly archived on disk this run: ${report.newArchivedCount ?? 0}`,
    report.newArchived,
  );
  if (report.blobSkipped) {
    lines.push("Blob upload: skipped");
  } else {
    lines.push(`Blob upload: ${report.blobSuccess ? "SUCCESS" : "FAILED"}`);
    lines.push(
      `  Uploaded ${report.blobUploaded ?? 0} · skipped ${report.blobSkippedFiles ?? 0} · failed ${report.blobFailed ?? 0}`,
    );
    if (report.blobListUrl) lines.push(`  List: ${report.blobListUrl}`);
  }
  lines.push("");
  lines.push(`Totals — approved: ${report.approvedTotal ?? "—"} · archived: ${report.archivedTotal ?? "—"}`);
  if (report.logFile) lines.push(`Log: ${report.logFile}`);
  return lines.join("\n");
}

async function sendViaResend(to, subject, text) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  const from = process.env.RESEND_FROM || "TG-RERA Updates <onboarding@resend.dev>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Resend ${res.status}: ${err.slice(0, 200)}`);
  }
  return { provider: "resend" };
}

async function sendSyncReport(report) {
  loadEnvFiles();
  const to = recipients();
  const subject = report.success
    ? `TG-RERA 2026 sync OK — ${report.newApprovedCount ?? 0} new in list, ${report.newArchivedCount ?? 0} archived`
    : `TG-RERA 2026 sync FAILED — ${report.failedStep || "error"}`;
  let text = formatReport(report);
  if (report.reportUrl) {
    text += `\n\nFull report (also on Blob): ${report.reportUrl}`;
  }

  const { publishSyncReport } = require("./tg-publish-sync-report");
  try {
    const pub = await publishSyncReport(text);
    if (pub.url) report.reportUrl = pub.url;
  } catch (err) {
    report.reportPublishError = err.message;
  }

  if (process.env.TG_SYNC_EMAIL_DISABLE === "1") {
    return { sent: false, reason: "TG_SYNC_EMAIL_DISABLE=1", reportUrl: report.reportUrl };
  }
  if (!to.length) {
    return { sent: false, reason: "No TG_SYNC_EMAIL_TO", reportUrl: report.reportUrl };
  }

  try {
    const resend = await sendViaResend(to, subject, text);
    if (resend) return { sent: true, to, provider: "resend", reportUrl: report.reportUrl };
  } catch (err) {
    return { sent: false, reason: err.message, reportUrl: report.reportUrl };
  }

  const smtp = smtpConfig();
  if (!smtp) {
    return {
      sent: false,
      reason:
        "Email not configured (optional RESEND_API_KEY or SMTP_*). Report is on Blob — see reportUrl.",
      reportUrl: report.reportUrl,
    };
  }

  let nodemailer;
  try {
    nodemailer = require("nodemailer");
  } catch {
    return { sent: false, reason: "Run npm install in rera-kits/hyderabad (nodemailer)", reportUrl: report.reportUrl };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.auth,
  });

  await transporter.sendMail({
    from: smtp.from,
    to: to.join(", "),
    subject,
    text,
  });
  return { sent: true, to, provider: "smtp", reportUrl: report.reportUrl };
}

module.exports = { sendSyncReport, formatReport, recipients, smtpConfig };