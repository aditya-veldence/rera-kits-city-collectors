// Full replace pull: Bengaluru Urban + Rural, all approved listing rows. No skip, no reg backfill.
process.env.K_RERA_FULL = "1";
const { spawnSync } = require("child_process");
const path = require("path");

const script = path.join(__dirname, "pull-k-rera-upcoming.js");
const args = [script, "--force"];
if (process.argv.includes("--headless")) {
  process.env.K_RERA_HEADLESS = "1";
}

console.log("Full K-RERA pull (Urban + Rural, replaces district JSON on success). Keep Chrome open until done.");
const r = spawnSync(process.execPath, args, {
  cwd: path.join(__dirname, ".."),
  stdio: "inherit",
  env: { ...process.env, K_RERA_FULL: "1" },
});
process.exit(r.status ?? 1);
