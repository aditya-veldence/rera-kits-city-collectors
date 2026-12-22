/** Derive housing segment from HARERA Form A HTML (field-based, not project name). */

function strip(html) {
  return String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseHaryanaProjectType(html) {
  const h = String(html || "");
  const narrative = strip(
    (h.match(/project-details\.html[\s\S]*/i) ? "" : "") ||
      h.match(/Affordable[\s\S]{0,200}/i)?.[0] ||
      "",
  );
  const detailNarrative = strip(h).slice(0, 8000);
  const apartmentArea = h.match(
    /LAND AREA TO BE USED FOR CONSTRUCTION OF APARTMENTS[\s\S]*?<b>([\d.]+)<\/b>/i,
  );
  const plotArea = h.match(/PLOTS TO BE SOLD[\s\S]*?<b>([\d.]+)<\/b>/i);
  const apt = apartmentArea ? Number(apartmentArea[1]) : 0;
  const plots = plotArea ? Number(plotArea[1]) : 0;
  const aptCount = h.match(/Number of apartments[\s\S]*?<b>(\d+)/i);
  const nApt = aptCount ? Number(aptCount[1]) : 0;

  let segment = "unknown";
  if (apt > 0 || nApt > 0) segment = "residential_apartment";
  else if (plots > 0) segment = "residential_plotted";
  else if (/commercial|sco|retail|office|mall|business/i.test(detailNarrative)) segment = "commercial";
  else if (/residential|plotted colony|ddjay|group housing|villa/i.test(detailNarrative)) {
    segment = "residential_other";
  }

  const isResidential =
    segment === "residential_apartment" ||
    segment === "residential_plotted" ||
    segment === "residential_other";

  return {
    segment,
    isResidential,
    apartmentLandAcres: apt,
    plotLandAcres: plots,
    apartmentCount: nApt,
    source: "form-a-html",
  };
}

module.exports = { parseHaryanaProjectType };