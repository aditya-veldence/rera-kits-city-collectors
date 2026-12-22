/** Stable key for a listing row in tg-enrich-progress byKey. */
function listingKey(row) {
  if (row?.detailUrl) return `url:${row.detailUrl}`;
  return `id:${row.tgId}:${row.project}`;
}

module.exports = { listingKey };