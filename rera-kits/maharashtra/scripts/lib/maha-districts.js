/** MahaRERA districts per region (state MAHARASHTRA = 27). Region comes from MAHA_REGION. */
const { REGION } = require("./maha-paths");

const STATE_ID = "27";

const REGION_DISTRICTS = {
  mumbai: [
    { label: "Mumbai City", id: "519" },
    { label: "Mumbai Suburban", id: "518" },
  ],
  pune: [{ label: "Pune", id: "521" }],
};

const DISTRICTS = REGION_DISTRICTS[REGION];
if (!DISTRICTS) throw new Error(`Unknown MAHA_REGION "${REGION}"`);

module.exports = { STATE_ID, DISTRICTS };
