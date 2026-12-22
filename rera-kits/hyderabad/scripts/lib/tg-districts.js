/** TG-RERA #District option labels (must match the portal exactly). */

const GREATER_HYDERABAD = [
  { label: "Hyderabad", key: "hyderabad" },
  { label: "Ranga Reddy", key: "ranga-reddy" },
  { label: "Medchal-Malkajgiri", key: "medchal-malkajgiri" },
];

/** Default districts when TG_DISTRICTS is unset. Add "Sangareddy" via env if needed. */
function districtsFromEnv() {
  const raw = process.env.TG_DISTRICTS || "";
  if (raw.trim()) {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((label) => ({
        label,
        key: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      }));
  }
  return GREATER_HYDERABAD;
}

module.exports = {
  GREATER_HYDERABAD,
  HYDERABAD_ONLY: [GREATER_HYDERABAD[0]],
  DISTRICTS: districtsFromEnv(),
  districtsFromEnv,
};