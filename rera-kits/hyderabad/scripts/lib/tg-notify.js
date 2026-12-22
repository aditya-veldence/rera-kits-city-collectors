const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { FILES } = require("./tg-paths");

const APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";
const psQuote = (s) => `'${String(s).replace(/'/g, "''").replace(/[\r\n]+/g, " ").slice(0, 240)}'`;

function notify(title, message, { beep = true } = {}) {
  const line = `${new Date().toLocaleString("en-IN")}  Hyderabad: ${title}: ${message}`;
  try {
    fs.mkdirSync(path.dirname(FILES.alerts), { recursive: true });
    fs.appendFileSync(FILES.alerts, `${line}\n`);
  } catch {
    /* best-effort */
  }
  process.stdout.write(`\n*** Hyderabad: ${title}: ${message}\n`);
  const script = [
    "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null",
    "$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
    "$t=$x.GetElementsByTagName('text')",
    `$t.Item(0).AppendChild($x.CreateTextNode(${psQuote(`TG-RERA: ${title}`)}))|Out-Null`,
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

module.exports = { notify };