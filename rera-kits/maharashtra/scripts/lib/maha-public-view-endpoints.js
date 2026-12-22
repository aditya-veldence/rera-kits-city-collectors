/**
 * Public-view POST paths on
 * …/api/maha-rera-public-view-project-registration-service/public/projectregistartion/{endpoint}
 *
 * Curated from maharerait publicpage/main.js (excludes *Correction* / *ByUserProfileId* admin flows).
 * Run discover-maha-public-apis.js to refresh the full catalog in lists/maha-public-api-catalog.json.
 */
const PUBLIC_VIEW_DATA_ENDPOINTS = [
  "getProjectGeneralDetailsByProjectId",
  "getProjectAndAssociatedPromoterDetails",
  "getProjectPromoterBankDetails",
  "getProjectSpocDetails",
  "getProjectSroDetails",
  "getProjectLandHeaderDetails",
  "getProjectLandAddressDetails",
  "getProjectLandOwnerDetails",
  "getProjectNAPlotDetails",
  "getProjectNaPlotWithStructure",
  "getProjectNaPlotWithoutStructure",
  "getProjectBuildingDetails",
  "getProjectBuildingWingsDtls",
  "getProjectWingDetails",
  "getProjectBuildingWingFloorDetails",
  "getProjectMeansOfFinance",
  "getProjectFinaceBankDetails",
  "getProjectFinanceInventoryDetails",
  "getProjectSoldUnsoldInventory",
  "getProjectProfessionalDetails",
  "getProjectProfessionalByType",
  "getProjectLitigationDetails",
  "getProjectLandCCDetailsResponse",
  "getProjectMigratedDocs",
  "getProjectMCGMDocuments",
  "getProjectLegaldocumentDetails",
  "getProjectLegalLandAddressDetails",
  "getProjectLegalLandownerInvestorOtherDetails",
  "getProjectLegalGeoTaggingDetailByProjectId",
  "getProjectExtensionDetails",
  "getProjectExtensionInformation",
  "getProjectLatestComplianceDetails",
  "getProjectComplianceScheduleDetails",
  "getProjectComplienceScheduleDetails",
  "getProjectSectionList",
  "getProjectSectionStatus",
  "getProjectSummarySynopsis",
  "getProjectDevelopmentStatus",
  "getProjectCurrentStatus",
  "getProjectPhaseDetails",
  "getProjectActivityParticulars",
  "getProjectFormClauseMasterForClauseMode",
  "getProjectagreement",
  "getProjectAPRList",
  "getProjectAPRListForm5",
  "getProjectApplicationPdf",
  "getComplaintByProjectId",
  "getAppealByProjectId",
  "getAgentByProjectId",
  "getPastExperienceProjectByProjectId",
  "getProjectAddressByProjectId",
  "getProjectProformaLetterDetails",
  "getProjectProformaLetterDetailsPlotted",
  "getProjectNonMappedProfessionals",
  "getProjectNonMappedPromoterPersonnel",
  "getUploadedDocuments",
  "getDocumentTypes",
];

/**
 * Project-registration endpoints the live public page calls (captured from the browser's
 * resource timeline). getMigratedDocuments = withdrawal/QPR forms; fetchProjectEncumbrance… =
 * financial disclosures; both carry document refs that are not in the endpoints above.
 */
const PAGE_OBSERVED_ENDPOINTS = [
  "getStatusForProjectPreview",
  "getProjectAndAssociatedPromoterDetails",
  "getMigratedDocuments",
  "getPromoterSpocDetails",
  "getQPRDocsForAdmin",
  "getBuildingWingUnitSummary",
  "getBuildingFloorSummaryByFloorType",
  "getBuildingWingsActivityDetails",
  "getBuildingWingsCostEstimation",
  "getLegalInvestorDetails",
  "getLegalInvestorProjectSectionStatus",
  "getBlankBuildingWingsParkingDetails",
  "getForm3ProfessionalDetails",
  "fetchProjectEncumbranceDeclarationDetails",
  "getProjectLitigationDetails",
  "getAgentByProjectId",
  "getComplaintDetailsByProjectId",
];

/** Need the promoter's userProfileId (from general details) as well as projectId. */
const USER_PROFILE_ENDPOINTS = [
  "fetchPromoterGeneralDetails",
  "fetchPromoterPersonnelContactAddressDetails",
  "getPromoterAddressDetails",
  "getPastExperienceProjectByProjectIdAndUserProfileId",
];

/** Backward compat for Phase 3b SPA list fetcher. */
const SPA_LIST_ENDPOINTS = [
  "getProjectLandCCDetailsResponse",
  "getProjectMigratedDocs",
  "getProjectMCGMDocuments",
  "getProjectLegaldocumentDetails",
];

module.exports = {
  PUBLIC_VIEW_DATA_ENDPOINTS,
  PAGE_OBSERVED_ENDPOINTS,
  USER_PROFILE_ENDPOINTS,
  SPA_LIST_ENDPOINTS,
};
