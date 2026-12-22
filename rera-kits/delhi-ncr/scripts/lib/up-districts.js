const fs = require("fs");
const path = require("path");

const config = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "..", "lists", "up-districts.json"), "utf8"),
);

function portalNameForKey(districtKey) {
  const row = (config.districts || []).find((d) => d.key === districtKey);
  return row?.portalName || districtKey;
}

module.exports = { config, portalNameForKey };