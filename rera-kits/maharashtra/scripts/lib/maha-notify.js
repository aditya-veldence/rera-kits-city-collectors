/**
 * Windows toast + beep so the user hears about CAPTCHAs, stalls and errors without asking.
 * Also appends to lists/maha-alerts.log for the status window.
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

/** Shared by all regions so one watcher sees every alert. */
const ALERT_LOG = path.join(__dirname, "..", "..", "lists", "maha-alerts.log");
const APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

const psQuote = (s) => `'${String(s).replace(/'/g, "''").replace(/[\r\n]+/g, " ").slice(0, 240)}'`;

function notify(rawTitle, message, { beep = true } = {}) {
  const region = require("./maha-paths").REGION;
  const title = rawTitle.toLowerCase().startsWith(region) ? rawTitle : `${region[0].toUpperCase()}${region.slice(1)}: ${rawTitle}`;
  const line = `${new Date().toLocaleString("en-IN")}  ${title}: ${message}`;
  try {
    fs.appendFileSync(ALERT_LOG, `${line}\n`);
  } catch {
    /* logging is best-effort */
  }
  process.stdout.write(`\n*** ${title}: ${message}\n`);
  const script = [
    "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null",
    "$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
    "$t=$x.GetElementsByTagName('text')",
    `$t.Item(0).AppendChild($x.CreateTextNode(${psQuote(`MahaRERA: ${title}`)}))|Out-Null`,
    `$t.Item(1).AppendChild($x.CreateTextNode(${psQuote(message)}))|Out-Null`,
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(${psQuote(APP_ID)}).Show([Windows.UI.Notifications.ToastNotification]::new($x))`,
    beep ? "[console]::beep(660,300);[console]::beep(990,300)" : "",
  ].join(";");
  try {
    spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
  } catch {
    process.stdout.write("\x07");
  }
}

module.exports = { notify, ALERT_LOG };
