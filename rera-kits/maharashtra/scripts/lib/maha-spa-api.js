const { PUBLIC_API_BASE } = require("./maha-public-api");

/** Public project view uses batch-job DMS (see publicpage/main.js environment.apiUrlDMS). */
const DMS_API_BASE =
  process.env.MAHA_DMS_API_BASE ||
  "https://maharerait.maharashtra.gov.in/api/maha-rera-dms-service/batch-job/";

const DMS_API_BASES = [DMS_API_BASE];

const { SPA_LIST_ENDPOINTS } = require("./maha-public-view-endpoints");

module.exports = { PUBLIC_API_BASE, DMS_API_BASE, DMS_API_BASES, SPA_LIST_ENDPOINTS };
