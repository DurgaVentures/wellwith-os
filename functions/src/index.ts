import { initializeApp } from 'firebase-admin/app';
import { syncUserRoleClaims } from './auth/syncUserRole.js';
import { ensureMyRoleClaim } from './auth/ensureMyRoleClaim.js';
import { saveEmployeeSchedule } from './hr/saveEmployeeSchedule.js';
import { recordStaffAttendance } from './hr/recordStaffAttendance.js';
import { manageHrRecords } from './hr/manageHrRecords.js';
import { managePayrollRecords } from './hr/managePayrollRecords.js';
import { manageCustomerStoreAccess, updateCustomerStoreMobile, listCustomerStoreMembers, checkCustomerStoreMobile, createCustomerStorePin, registerCustomerStoreAccount, customerStoreLogin, changeCustomerStorePin, getCustomerStoreData, submitCustomerReorder, manageCustomerReorderQueue, manageSalesRecommendations, getCustomerStoreRecommendation, recordCustomerStoreRecommendationEvent } from './customerStore/access.js';
import { createCustomerCheckoutOrder, verifyCustomerCheckoutPayment, razorpayCustomerWebhook } from './customerStore/razorpay.js';
import { acceptPaidOnlineOrder } from './customerStore/acceptOnlineOrder.js';
import { manageOnlineOrders } from './customerStore/onlineOrders.js';
import { syncCustomerOrderDispatchStatus } from './customerStore/syncDispatchStatus.js';
export {manageCustomerStorePush,notifyCustomerStoreOrder,notifyCustomerStoreSupport} from './customerStore/customerPush.js';
export {manageCustomerStorePushCampaign} from './customerStore/pushCampaign.js';
export {manageCustomerStoreCommunicationPreferences} from './customerStore/communicationPreferences.js';
import { createCustomerSupportTicket, getCustomerSupportTickets, replyCustomerSupportTicket, manageCustomerSupportTickets } from './customerStore/supportTickets.js';
import { whatsappWebhook } from './whatsapp/webhook.js';
import { manageWhatsAppInbox, sendWhatsAppMessage, sendApprovedWhatsAppTemplate, manageWhatsAppTemplates } from './whatsapp/inbox.js';
export {getWhatsAppCrmLeadContext} from './whatsapp/crmLeadContextCallable.js';
export {getWhatsAppInboundMedia} from './whatsapp/inbox.js';
import { manageWhatsAppInvoiceDelivery } from './whatsapp/invoiceConsentCallable.js';
import { captureEligibleInvoice, captureInvoiceAfterPermission } from './whatsapp/invoiceAutoQueue.js';
import { dispatchQueuedWhatsAppInvoice } from './whatsapp/invoiceDeliveryWorker.js';
import { manageWhatsAppSalesDesk } from './whatsapp/salesDeskCallable.js';
import { manageWhatsAppMedia } from './whatsapp/media.js';
import { manageInventoryTransactions } from './inventory/manageInventoryTransactions.js';
import { storeCashCheckout } from './pos/storeCashCheckout.js';

import { checkWhatsAppPaymentConfiguration } from './whatsapp/paymentConfiguration.js';

import { manageMarketingCampaigns } from './marketing/manageMarketingCampaigns.js';

import { manageExpenseCategories } from './expenses/manageExpenseCategories.js';

import { manageAnnouncements } from './hr/manageAnnouncements.js';

import { recordDispatchCommunication } from './fulfilment/recordDispatchCommunication.js';

import { saveCrmDailyTarget } from './crm/saveCrmDailyTarget.js';

import { manageExhibitionPredictor } from './exhibition/manageExhibitionPredictor.js';
import { saveExhibitionDailyTarget } from './exhibition/saveExhibitionDailyTarget.js';

import { recordPostSaleCall } from './crm/recordPostSaleCall.js';
import { activateCurrentExhibition, enableUpcomingExhibition } from './exhibition/enableUpcomingExhibition.js';
import { createExhibitionEvent } from './exhibition/createExhibitionEvent.js';

import { appendCrmLeadRecord } from './crm/appendCrmLeadRecord.js';
import { createProductCategory } from './products/createProductCategory.js';
import { setProductStatus } from './products/setProductStatus.js';

import { recordCrmDuplicateReview } from './crm/recordCrmDuplicateReview.js';
export {getPreviousPurchasePrices} from './customers/getPreviousPurchasePrices.js';
export {managePreviousPurchases} from './customers/managePreviousPurchases.js';
import { saveCustomerMaster } from './customers/saveCustomerMaster.js';
import { materializeTelecallerPosFollowUp } from './pos/telecallerPosCrm.js';
import { manageStaffCounterExpenses } from './expenses/manageStaffCounterExpenses.js';
import { saveExpenseEntry } from './expenses/saveExpenseEntry.js';
import { reviewExpense } from './expenses/reviewExpense.js';
import { openCashierShift } from './pos/openCashierShift.js';
import { getCashierClosingSummary } from './pos/cashierClosingSummary.js';
import { closeCashierShift } from './pos/closeCashierShift.js';
import { manageCashierShiftIntervention } from './pos/manageCashierShiftIntervention.js';
import { recordCashierPettyCash } from './pos/recordCashierPettyCash.js';
import { voidDuplicateCounterExpenses } from './expenses/voidDuplicateCounterExpenses.js';
import { saveInvoiceCompanyDetails } from './settings/saveInvoiceCompanyDetails.js';
import { saveBusinessInvoiceSettings } from './administration/saveBusinessInvoiceSettings.js';
import { saveHeldPosBill } from './pos/saveHeldPosBill.js';
import { renameProductCategory } from './products/renameProductCategory.js';
import { deleteUnusedProductCategory } from './products/deleteUnusedProductCategory.js';
import { saveInvoiceCustomerName } from './sales/saveInvoiceCustomerName.js';
import { recordPurchaseInvoiceWithStock } from './purchases/recordPurchaseInvoiceWithStock.js';
import { recordManualPurchaseInvoice } from './purchases/recordManualPurchaseInvoice.js';
import { editPurchaseInvoiceMetadata } from './purchases/editPurchaseInvoiceMetadata.js';
import { recordPurchaseGoodsReceipt } from './purchases/recordPurchaseGoodsReceipt.js';
import { saveProductMaster } from './products/saveProductMaster.js';
import { recordJournalEntry } from './books/recordJournalEntry.js';
import { initializeCashHandoverBaseline } from './books/initializeCashHandoverBaseline.js';
import { saveDefaultCrmAssignment } from './crm/saveDefaultCrmAssignment.js';
import { saveCrmLeadMetadata } from './crm/saveCrmLeadMetadata.js';
import { assignUnassignedCrmLead } from './crm/assignUnassignedCrmLead.js';
import { reassignSingleCrmLead } from './crm/reassignSingleCrmLead.js';
import { saveExpenseMetadata } from './expenses/saveExpenseMetadata.js';
import { issueManualStock } from './inventory/issueManualStock.js';
import { createPurchaseReturn } from './returns/createPurchaseReturn.js';
import { manageWarehouseLocations } from './administration/manageWarehouseLocations.js';
import { savePurchaseOrder } from './purchases/savePurchaseOrder.js';
import { issuePurchaseOrder } from './purchases/issuePurchaseOrder.js';
import { recordPurchaseOrderDelivery } from './purchases/recordPurchaseOrderDelivery.js';
import { convertPurchaseOrderInvoice } from './purchases/convertPurchaseOrderInvoice.js';
import { recordCustomerReceipt } from './customers/recordCustomerReceipt.js';
import { lookupFinancialWriteReceipt } from './books/lookupFinancialWriteReceipt.js';
import { recordSupplierInvoice } from './purchases/recordSupplierInvoice.js';
import { recordSupplierPayment } from './purchases/recordSupplierPayment.js';
import { saveSupplierRecord } from './suppliers/saveSupplierRecord.js';
import { manageStaffProfiles } from './administration/manageStaffProfiles.js';
import { prepareCrmExhibitionFollowUp } from './crm/prepareCrmExhibitionFollowUp.js';
import { correctCrmLeadRecords } from './crm/correctCrmLeadRecords.js';
import { recordCrmLeadCall } from './crm/recordCrmLeadCall.js';

import { saveInventoryCount } from './inventory/saveInventoryCount.js';

import { recordOpeningStock } from './inventory/recordOpeningStock.js';
import { approveInventoryCount } from './inventory/approveInventoryCount.js';

initializeApp();

import { manageWhatsAppWorkflowDrafts } from './whatsapp/workflowDrafts.js';
import { manageWhatsAppCrmLeadWorkflow, captureWhatsAppCrmLead } from './whatsapp/crmLeadWorkflow.js';
export { saveCrmLeadMetadata, reassignSingleCrmLead, assignUnassignedCrmLead, issueManualStock, saveExpenseMetadata, saveDefaultCrmAssignment, initializeCashHandoverBaseline, saveCustomerMaster, materializeTelecallerPosFollowUp, saveExpenseEntry, manageStaffCounterExpenses, reviewExpense, openCashierShift, closeCashierShift, manageCashierShiftIntervention, getCashierClosingSummary, recordCashierPettyCash, voidDuplicateCounterExpenses, saveInvoiceCompanyDetails, saveBusinessInvoiceSettings, saveHeldPosBill, renameProductCategory, deleteUnusedProductCategory, saveInvoiceCustomerName, recordManualPurchaseInvoice, recordPurchaseInvoiceWithStock, editPurchaseInvoiceMetadata, recordPurchaseGoodsReceipt, saveProductMaster, recordJournalEntry, createPurchaseReturn, manageWarehouseLocations, savePurchaseOrder, issuePurchaseOrder, recordPurchaseOrderDelivery, convertPurchaseOrderInvoice, recordCustomerReceipt, lookupFinancialWriteReceipt, recordSupplierInvoice, recordSupplierPayment, saveSupplierRecord, manageStaffProfiles, manageWhatsAppCrmLeadWorkflow, captureWhatsAppCrmLead, manageWhatsAppWorkflowDrafts, recordOpeningStock, approveInventoryCount, saveInventoryCount, recordCrmDuplicateReview, correctCrmLeadRecords, prepareCrmExhibitionFollowUp, recordCrmLeadCall, appendCrmLeadRecord, createProductCategory, setProductStatus, recordPostSaleCall, createExhibitionEvent, enableUpcomingExhibition, activateCurrentExhibition, manageExhibitionPredictor, saveExhibitionDailyTarget, saveCrmDailyTarget, recordDispatchCommunication, manageAnnouncements, manageExpenseCategories, manageMarketingCampaigns, checkWhatsAppPaymentConfiguration, syncUserRoleClaims, ensureMyRoleClaim, saveEmployeeSchedule, recordStaffAttendance, manageHrRecords, managePayrollRecords, manageCustomerStoreAccess, updateCustomerStoreMobile, listCustomerStoreMembers, checkCustomerStoreMobile, createCustomerStorePin, registerCustomerStoreAccount, customerStoreLogin, changeCustomerStorePin, getCustomerStoreData, submitCustomerReorder, manageCustomerReorderQueue, createCustomerCheckoutOrder, verifyCustomerCheckoutPayment, razorpayCustomerWebhook, acceptPaidOnlineOrder, manageOnlineOrders, syncCustomerOrderDispatchStatus, createCustomerSupportTicket, getCustomerSupportTickets, replyCustomerSupportTicket, manageCustomerSupportTickets, manageSalesRecommendations, getCustomerStoreRecommendation, recordCustomerStoreRecommendationEvent, whatsappWebhook, manageWhatsAppInbox, manageWhatsAppSalesDesk, manageWhatsAppInvoiceDelivery, captureEligibleInvoice, captureInvoiceAfterPermission, dispatchQueuedWhatsAppInvoice, sendWhatsAppMessage, sendApprovedWhatsAppTemplate, manageWhatsAppTemplates, manageWhatsAppMedia, manageInventoryTransactions, storeCashCheckout };
export { correctInvoice, returnCorrectedInvoice } from './sales/correctInvoice.js';
export { manageInvoicePeriod } from './sales/manageInvoicePeriod.js';
export { cancelUnpaidInvoice } from './sales/cancelUnpaidInvoice.js';
export { replaceStoreInvoiceWithExhibition } from './sales/replaceStoreInvoiceWithExhibition.js';

export { reviewExhibitionStockCorrection } from "./sales/reviewExhibitionStockCorrection.js";

export {manageStaffOrderPush,notifyStaffPaidOnlineOrder} from './customerStore/staffOrderPush.js';

export {manageQrCodes,resolveQrCode} from "./qr/manageQrCodes.js";

export {advanceExistingInvoiceSequence} from './pos/advanceExistingInvoiceSequence.js';

export {dispatchWhatsAppPaymentLink} from './whatsapp/paymentLinkRuntime.js';

export {manageWhatsAppPulpCampaignOffer} from './whatsapp/paymentLinkCampaignOffer.js';

export {manageWhatsAppCtwaOrdering} from './whatsapp/ctwaConfiguration.js';
export {dispatchQueuedCtwaReply} from './whatsapp/ctwaReplyWorker.js';

export {manageWhatsAppOwnerPaymentLinkVerification} from "./whatsapp/paymentLinkOwnerLiveVerification.js";

export {manageWhatsAppOwnerPaymentPilot,dispatchOwnerPaymentPilotReply} from './whatsapp/ownerPaymentPilot.js';

export {manageWhatsAppPaymentLinkReadiness} from './whatsapp/paymentLinkReadinessWriter.js';

export {manageWhatsAppPaymentLinkActivation} from './whatsapp/paymentLinkActivation.js';

export {manageWhatsAppBroadcastCentre} from './whatsapp/exhibitionBroadcastCallable.js';
export {manageCustomerLists} from './customerLists/manageCustomerLists.js';
export {reviewExhibitionDatedRoster} from './whatsapp/exhibitionDatedRosterAudit.js';

export {manageWhatsAppGraphConfigurations} from './whatsapp/workflowGraphConfiguration.js';
export {manageWhatsAppPrivateGraphPilot,dispatchQueuedPrivateGraphReply} from './whatsapp/privateGraphPilot.js';
export {manageWhatsAppLinearWorkflow} from './whatsapp/linearWorkflowRuntime.js';
export {dispatchQueuedLinearKeywordReply} from './whatsapp/linearKeywordReplyWorker.js';
export {manageWhatsAppLinearOwnerPilot} from './whatsapp/linearOwnerPilotActivation.js';

export {manageWhatsAppOrderServiceMapping} from './whatsapp/orderServiceMapping.js';
export {manageCustomerStoreOrderServiceEnrollment} from './whatsapp/orderServiceEnrollment.js';
export {manageWhatsAppOrderServiceActivation} from './whatsapp/orderServiceActivation.js';
export {notifyWhatsAppOrderService} from './whatsapp/orderServiceDelivery.js';

export {readMetaAdsInsights} from './marketing/readMetaAdsInsights.js';

export {manageWhatsAppConversationAutomation} from './whatsapp/conversationAutomationControl.js';

// Stage 3 CRM queue, private staff reminders and future delivered-order reminders.
export {readCrmCallingQueuePage} from './crm/readCrmCallingQueue.js';
export {manageCrmAutomation} from './crm/manageCrmAutomation.js';
export {flagCrmOverdueFollowUps,reassignStaleCrmLeads,manageMyCrmAlerts} from './crm/crmTelecallingWorkers.js';
export {scheduleCrmReorderFromDelivery,syncCrmReorderLeadAssignment,manageCrmReorderFollowUps} from './crm/crmReorderFollowUps.js';

export {manageAutomationWorkflowDrafts} from './whatsapp/automationWorkflowDrafts.js';

export {readCrmReporting,setCrmLeadDisposition} from './crm/crmReportingCallable.js';
export {projectCrmCallerActivity,projectCrmCallerSale} from './crm/crmCallerStatsProjection.js';

export {managePartnersWorkspace} from './partners/managePartnersWorkspace.js';


export {manageExhibitionStaff} from './exhibition/manageExhibitionStaff.js';

export {manageExhibitionPosAttempt} from './pos/manageExhibitionPosAttempt.js';

export {manageExhibitionClosure} from './exhibition/manageExhibitionClosure.js';

export { publishBusinessIntelligenceProjection } from './bi/publishBusinessIntelligenceProjection.js';
export {readStaffFeatureAccess,manageStaffFeaturePolicies} from './administration/featureAccessPolicy.js';
export {readGeneralSalesRegister} from './sales/readGeneralSalesRegister.js';
export {readOwnAttendanceHistory} from './hr/readOwnAttendanceHistory.js';

export {resolveCrmWhatsAppHandoff} from "./whatsapp/crmWhatsAppHandoff.js";
