<script lang="ts">
  import { takeChatSearch, takeCrmChatHandoff, type CrmChatHandoff } from './callingDesk';
  import { onMount, tick } from 'svelte';
  import { unavailableMessage, displayReceivedMessage, receivedAttachment, sentTemplateDocument, preferredCustomerName } from './messageDisplay';
  import WhatsAppInboundAttachment from './WhatsAppInboundAttachment.svelte';
  import WhatsAppMessageLinks from './WhatsAppMessageLinks.svelte';
  import WhatsAppMediaLibrary from './WhatsAppMediaLibrary.svelte';
  import SavedTemplateImagePicker from './SavedTemplateImagePicker.svelte';
  import WhatsAppCrmContext from './WhatsAppCrmContext.svelte';
  import WhatsAppConversationAutomation from './WhatsAppConversationAutomation.svelte';
  import WhatsAppSalesDesk from './WhatsAppSalesDesk.svelte';
  import { watchTemplateSignal } from './templateSignal';
  import { httpsCallable } from 'firebase/functions';
  import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
  import { app, auth, db, functions } from '../../services/firebase/client';
  import { getMessaging, getToken, deleteToken, isSupported } from 'firebase/messaging';

  type Conversation = { id: string; waId: string; customerName: string; lastMessagePreview: string; lastMessageAt: string; lastInboundAt?: string; lastMessageDirection?: string; unreadCount: number; assignedToName: string; assignedToUid?: string; archived?: boolean; status?: string; tags?: string[] };
  type InternalNote = { id: string; text: string; authorUid: string; authorName: string; createdAt: string; editedAt?: string };
  type StaffMember = { uid: string; name: string; role: string };
  type CustomerOrderRow = {id:string;kind:'sale'|'app_order'|'reorder';invoiceNo:string;channel:string;total:number;status:string;paymentStatus:string;createdAt:string};
  type CustomerContext = { history?: CustomerOrderRow[]; identityStatus: 'verified'|'unmatched'|'review'; customer: {id:string;name:string;mobile:string}|null; orders: {id:string;invoiceNo:string;total:number;status:string;paymentStatus:string;createdAt:string}[]; ledger: {outstanding:number;customerCredit:number} };
  type Message = { id: string; direction: string; type: string; content: Record<string, unknown>; status: string; messageAt: string; senderName: string };
  let conversations: Conversation[] = $state([]);
  type NameCache={waId:string;name:string;expires:number};
  let registeredNames=$state<Record<string,NameCache>>({});
  let nameLookupRunning=false;
  let nameLookupRetryAt=0;
  function verifiedName(item:Conversation):string{
    if(!currentUid||auth?.currentUser?.uid!==currentUid)return '';
    const entry=registeredNames[item.id];
    return entry?.waId===item.waId&&entry.expires>now?entry.name:'';
  }
  function conversationName(item:Conversation):string{
    const verified=selected?.id===item.id&&selected.waId===item.waId&&customerContext?.identityStatus==='verified' ? customerContext.customer?.name : verifiedName(item);
    return preferredCustomerName(item.customerName,item.waId,verified);
  }
  async function resolveNumericNames(){
    if(!functions||!mounted||!online||document.hidden||nameLookupRunning||Date.now()<nameLookupRetryAt||!currentUid||auth?.currentUser?.uid!==currentUid)return;
    const uid=currentUid;
    const candidates=conversations.filter(c=>!c.customerName.trim()||/^\+?[\d\s-]+$/.test(c.customerName.trim())).filter(c=>!registeredNames[c.id]||registeredNames[c.id].waId!==c.waId||registeredNames[c.id].expires<=Date.now()).slice(0,12);
    if(!candidates.length)return;
    nameLookupRunning=true;nameLookupRetryAt=Date.now()+10000;
    try{
      const result=await httpsCallable(functions,'manageWhatsAppInbox',{timeout:15000})({action:'resolveCustomerNames',conversations:candidates.map(c=>({id:c.id,waId:c.waId}))});
      if(!mounted||auth?.currentUser?.uid!==uid||currentUid!==uid)return;
      const entries=(result.data as {names?:{id:string;waId:string;identityStatus:string;name:string}[]}).names??[];
      for(const entry of entries){
        if(!candidates.some(c=>c.id===entry.id&&c.waId===entry.waId))continue;
        registeredNames[entry.id]={waId:entry.waId,name:entry.identityStatus==='verified'?String(entry.name??'').trim():'',expires:Date.now()+15*60000};
      }
    }catch{ nameLookupRetryAt=Date.now()+60000; }
    finally{nameLookupRunning=false;}
  }
  let messages: Message[] = $state([]);
  const latestNativeFormId=$derived(messages.filter(m=>m.direction==='inbound'&&m.type==='interactive'&&typeof m.content?.flowResponseDigest==='string').at(-1)?.id??'');
  let selected: Conversation | null = $state(null);
  let draft = $state('');
  let loading = $state(false);
  let refreshingMessages = false;
  let inboxRevision = 0;
  let inboxRequest = 0;
  let inboxRequests = 0;
  let mounted = false;
  let online = $state(true);
  let inboxLive = $state(false);
  let threadLive = $state(false);
  let inboxSynced = $state(false);
  let threadSynced = $state(false);
  let inboxRetryAt = 0;
  let threadRetryAt = 0;
  const SYNC_INTERVAL = 10_000;
  const LISTENER_RETRY_INTERVAL = 60_000;
  let inboxFailure = $state('');
  let threadFailure = $state('');
  const syncLabel = $derived(!online ? 'Offline' :
    inboxLive && (!selected || threadLive) ? 'Live · instant' :
    inboxFailure || (selected && threadFailure) ? 'Sync retrying' :
    (inboxLive || inboxSynced) && (!selected || threadLive || threadSynced) ? 'Auto-sync · 10s' : 'Connecting…');
  let messageList: HTMLDivElement | undefined = $state();
  let contextNarrow = $state(true);
  let contextOpen = $state(false), contextLoading = $state(false), contextError = $state('');
  type ContextTab='lead'|'orders'|'payments'|'automation';
  let contextTab=$state<ContextTab>('lead'),profileOpen=$state(false),profileDirty=$state(false),crmRefreshVersion=$state(0);
  const contextTabs:Array<{id:ContextTab;label:string}>=[{id:'lead',label:'Lead fields'},{id:'orders',label:'Orders'},{id:'payments',label:'Payments'},{id:'automation',label:'Automations'}];
  function resetContextWorkspace(){contextTab='lead';profileOpen=false;profileDirty=false;crmRefreshVersion=0;}
  let contextTrigger: HTMLButtonElement | undefined = $state(), contextBack: HTMLButtonElement | undefined = $state();
  let contextScrollTop = 0, contextRequest = 0;
  async function openContext(){
    if(!selected||contextOpen)return;
    trackMessageScroll(); contextScrollTop=messageList?.scrollTop??0;
    contextOpen=true; await tick(); contextBack?.focus();
  }
  async function closeContext(){
    if(!contextOpen)return;
    const id=selected?.id; contextOpen=false; await tick();
    if(selected?.id!==id||!messageList)return;
    if(followingLatest) await jumpToLatest(); else messageList.scrollTop=contextScrollTop;
    if(window.matchMedia('(max-width:1050px)').matches)contextTrigger?.focus();
  }
  let followingLatest = $state(true);
  let threadLoading = $state(false);
  let messageRevision = 0;
  let conversationGeneration = 0;

  function trackMessageScroll() {
    if (messageList && !contextOpen) followingLatest = messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight <= 64;
  }
  async function jumpToLatest() {
    followingLatest = true;
    await tick();
    if (followingLatest && messageList && !contextOpen) messageList.scrollTop = messageList.scrollHeight;
  }
  function applyMessages(conversationId: string, generation: number, next: Message[]) {
    if (selected?.id !== conversationId || generation !== conversationGeneration) return;
    messages = [...next].sort((a, b) => timestampMillis(a.messageAt) - timestampMillis(b.messageAt));
    threadLoading = false;
    if (followingLatest) void jumpToLatest();
  }
  function closeConversation() {
    if(crmHandoffSendBusy)return;
    clearNotice();
    if(crmHandoffActive)clearCrmHandoff();
    templateManagerOpen=false;resetTemplateDraft();
    conversationGeneration++;
    unsubscribeThread?.(); unsubscribeThread = null;
    closeSalesDesk(); resetContextWorkspace(); contextOpen=false; contextRequest++; contextLoading=false; contextError=''; noteDraft='';
    selected = null; messages = []; notes = []; customerContext = null;
    threadLive = false; threadSynced = false; threadFailure = ''; threadRetryAt = 0;
    threadLoading = false; followingLatest = true;
  }
  let unsubscribeInbox: (() => void) | null = null;
  let unsubscribeThread: (() => void) | null = null;
  let sending = $state(false);
  let error = $state('');
  let notice = $state('');
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  function clearNotice() {
    if (noticeTimer !== undefined) clearTimeout(noticeTimer);
    noticeTimer = undefined;
    notice = '';
  }
  function showNotice(message: string) {
    clearNotice();
    notice = message;
    noticeTimer = setTimeout(clearNotice, 2400);
  }
  let pushEnabled = $state(false);
  let pushBusy = $state(false);
  let pushTestBusy = $state(false);
  let pushMessage = $state('');
  let notes = $state<InternalNote[]>([]);
  let noteDraft = $state('');
  let staffMembers = $state<StaffMember[]>([]);
  let currentUid = $state('');
  let currentRole = $state('');
  let salesDeskOpen=$state(false), salesDeskDialog:HTMLDialogElement|undefined=$state();
  async function openSalesDesk(){
    if(!canOpenSalesDesk||!selected||!online||profileDirty)return;
    salesDeskOpen=true;await tick();salesDeskDialog?.showModal();
  }
  function closeSalesDesk(){salesDeskDialog?.close();salesDeskOpen=false;}
  async function salesDeskCall(action:string,input:Record<string,unknown>){
    if(!functions||!selected||!canOpenSalesDesk||!online||auth?.currentUser?.uid!==currentUid||input.conversationId!==selected.id)throw Error('Open the current conversation again.');
    if(action==='readOnlyProfile'){const result=await httpsCallable(functions,'getWhatsAppCrmLeadContext')({action:'leadFieldsReadOnly',conversationId:selected.id});return (result.data as {profile?:unknown})?.profile;}
    const response=await httpsCallable(functions,'manageWhatsAppSalesDesk')({action,input});return response.data;
  }
  let selectedTags = $state<string[]>([]);
  let customerContext = $state<CustomerContext | null>(null);
  let contextHistorySearch=$state(''),contextHistoryLimit=$state(12);
  function orderChannel(channel:string){return ({store:'Store',online:'Online',exhibition:'Exhibition',b2b:'B2B',whatsapp:'WhatsApp',reorder:'Reorder'} as Record<string,string>)[channel]??(channel||'Other');}
  function orderDate(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'Date not recorded';}
  function displayStatus(value:string){return value.replaceAll('_',' ')||'Not recorded';}
  const historyRows=$derived(customerContext?.history??(customerContext?.orders??[]).map(o=>({...o,kind:'app_order' as const,channel:'online'})));
  const matchingHistory=$derived(historyRows.filter(o=>!contextHistorySearch.trim()||[o.invoiceNo,o.id,orderChannel(o.channel),o.status,o.paymentStatus].join(' ').toLowerCase().includes(contextHistorySearch.trim().toLowerCase())));
  type WaTemplate = { id:string; name:string; status:string; category:string; language:string; body:string; rejectedReason:string; headerFormat?:string; bodyVariableCount?:number; crmHandoffEligible?:boolean; crmHandoffDigest?:string|null };
  let templateManagerOpen = $state(false);
  let selectedTemplate = $state<WaTemplate|null>(null);
  let templateFile = $state<File|null>(null);
  let savedTemplateImage=$state<{mediaId:string;digest:string;name:string;mimeType:string}|null>(null);
  let savedImageReset=$state(0),templateImageInput:HTMLInputElement|null=$state(null);
  let templateValues = $state<string[]>([]);
  let attachmentInvoices = $state<{id:string;invoiceNo:string;issuedAt:string;state:string;channel?:string;status?:string;paymentStatus?:string}[]>([]);
  let attachmentSearch=$state('');
  const matchingInvoices=$derived(attachmentInvoices.filter(i=>!attachmentSearch.trim()||[i.invoiceNo,orderChannel(i.channel??''),i.paymentStatus??'',i.status??''].join(' ').toLowerCase().includes(attachmentSearch.trim().toLowerCase())));
  const invoiceAvailableCount=$derived(attachmentInvoices.filter(i=>i.state==='available').length);
  let attachmentInvoiceId = $state('');
  let invoiceReview = $state<{eligible:boolean;reviewVersion?:string;invoiceNo?:string;message?:string;stockPending?:boolean;reason?:string;permissionCapture?:{canRecord:boolean;revision?:number;reason?:string}}|null>(null);
  let chatConsentMethod=$state(''),chatConsentAttested=$state(false),chatConsentBusy=$state(false);
  let chatConsentRequestId='';
  let invoiceReviewLoading = $state(false);
  let invoiceReviewRevision=0;
  let attachmentLoading = $state(false);
  let templateDraftRevision=0;
  const invoiceTemplate = 'wellwith_invoice_document';
  const acceptedMedia:Record<string,{accept:string;label:string;max:number}>={
    IMAGE:{accept:'image/jpeg,image/png',label:'Photo · JPG/PNG · up to 5 MB',max:5*1024*1024},
    VIDEO:{accept:'video/mp4,video/3gpp',label:'Video · MP4/3GP · up to 16 MB',max:16*1024*1024},
    DOCUMENT:{accept:'application/pdf',label:'PDF document · up to 10 MB',max:10*1024*1024}
  };
  function resetTemplateDraft(){
    templateDraftRevision++;selectedTemplate=null;templateFile=null;savedTemplateImage=null;savedImageReset++;templateValues=[];attachmentInvoices=[];attachmentSearch='';attachmentInvoiceId='';attachmentLoading=false;invoiceReview=null;invoiceReviewLoading=false;invoiceReviewRevision++;chatConsentMethod='';chatConsentAttested=false;chatConsentBusy=false;chatConsentRequestId='';
  }
  function closeTemplatePicker(){if(sending||chatConsentBusy)return;templateManagerOpen=false;resetTemplateDraft();}
  async function prepareTemplate(item:WaTemplate){
    if(sending||!selected||!functions||!online||templateError||templateSendUncertain)return;
    if(!item.headerFormat && !item.bodyVariableCount && item.name!==invoiceTemplate){await useWhatsAppTemplate(item);return;}
    resetTemplateDraft();templateSendError='';selectedTemplate=item;
    if(item.name===invoiceTemplate){
      attachmentLoading=true;
      const revision=templateDraftRevision,conversation=selected;
      try{
        const result=await httpsCallable(functions,'sendApprovedWhatsAppTemplate')({action:'listInvoiceAttachments',to:conversation.waId,conversationId:conversation.id,name:item.name,language:item.language,templateId:item.id});
        if(revision===templateDraftRevision&&selected?.id===conversation.id)attachmentInvoices=(result.data as {invoices?:typeof attachmentInvoices}).invoices??[];
      }catch(e){if(revision===templateDraftRevision)templateSendError=readableError(e,'Unable to load invoices.');}
      finally{if(revision===templateDraftRevision)attachmentLoading=false;}
    }else if((item.bodyVariableCount??0)>=0){
      templateValues=Array.from({length:item.bodyVariableCount??0},()=> '');
    }
  }
  async function reviewInvoiceSelection(event:Event){
    const saleId=(event.currentTarget as HTMLSelectElement).value;
    await checkInvoiceAttachment(saleId);
  }
  async function checkInvoiceAttachment(saleId:string){
    attachmentInvoiceId=saleId;invoiceReview=null;templateSendError='';
    chatConsentMethod='';chatConsentAttested=false;chatConsentRequestId='';
    const reviewRevision=++invoiceReviewRevision,draftRevision=templateDraftRevision,conversation=selected,item=selectedTemplate;
    invoiceReviewLoading=false;
    if(!saleId||!conversation||!item||!functions)return;
    invoiceReviewLoading=true;
    try{
      const result=await httpsCallable(functions,'sendApprovedWhatsAppTemplate')({action:'previewInvoiceAttachment',to:conversation.waId,conversationId:conversation.id,name:item.name,language:item.language,templateId:item.id,saleId});
      if(reviewRevision===invoiceReviewRevision&&draftRevision===templateDraftRevision&&selected?.id===conversation.id)invoiceReview=result.data as typeof invoiceReview;
    }catch(e){if(reviewRevision===invoiceReviewRevision&&draftRevision===templateDraftRevision)templateSendError=readableError(e,'Unable to check invoice eligibility.');}
    finally{if(reviewRevision===invoiceReviewRevision&&draftRevision===templateDraftRevision)invoiceReviewLoading=false;}
  }
  async function recordChatInvoiceConsent(){
    const conversation=selected,item=selectedTemplate,saleId=attachmentInvoiceId,review=invoiceReview,uid=currentUid,draftRevision=templateDraftRevision;
    if(!functions||!conversation||!item||!saleId||chatConsentBusy||!chatConsentAttested||!['in_person','phone_call'].includes(chatConsentMethod)||
       !review?.permissionCapture?.canRecord||!Number.isSafeInteger(review.permissionCapture.revision)||auth?.currentUser?.uid!==uid)return;
    const method=chatConsentMethod,priorRevision=review.permissionCapture.revision;
    if(!chatConsentRequestId)chatConsentRequestId=crypto.randomUUID();
    const requestId=chatConsentRequestId;
    chatConsentBusy=true;templateSendError='';
    try{
      const r=await httpsCallable(functions,'sendApprovedWhatsAppTemplate')({action:'recordInvoiceChatPermission',to:conversation.waId,conversationId:conversation.id,name:item.name,language:item.language,templateId:item.id,saleId,requestId,priorRevision,attested:true,method});
      if((r.data as {recorded?:boolean}).recorded!==true)throw Error('Permission recording was not confirmed.');
      if(draftRevision===templateDraftRevision&&selected?.id===conversation.id&&auth?.currentUser?.uid===uid)await checkInvoiceAttachment(saleId);
    }catch(e){
      if(draftRevision===templateDraftRevision&&selected?.id===conversation.id){
        const detail=readableError(e,'Permission recording was not confirmed.');
        // A lost response may have committed permission; check on the server.
        await checkInvoiceAttachment(saleId);
        if(!invoiceReview?.eligible)templateSendError=detail;
      }
    }finally{if(draftRevision===templateDraftRevision)chatConsentBusy=false;}
  }
  async function confirmAssignedTelecaller(){
    const conversation=selected,saleId=attachmentInvoiceId;
    if(!conversation?.assignedToUid||!functions||!['owner','super_admin','manager'].includes(currentRole)||chatConsentBusy)return;
    chatConsentBusy=true;templateSendError='';
    try{
      await httpsCallable(functions,'manageWhatsAppInbox')({action:'assign',conversationId:conversation.id,assigneeUid:conversation.assignedToUid});
      if(selected?.id===conversation.id&&attachmentInvoiceId===saleId)await checkInvoiceAttachment(saleId);
      showNotice('Assigned telecaller authorization confirmed.');
    }catch(e){templateSendError=readableError(e,'Unable to confirm the assigned telecaller.');}
    finally{chatConsentBusy=false;}
  }
  function selectTemplateFile(event:Event){
    const input=event.currentTarget as HTMLInputElement, file=input.files?.[0],rule=acceptedMedia[selectedTemplate?.headerFormat??''];
    templateFile=null;savedTemplateImage=null;savedImageReset++;templateSendError='';
    if(!file)return;
    if(!rule||file.size<=0||file.size>rule.max||!rule.accept.split(',').includes(file.type)){templateSendError='Select a supported file of the required type and size.';input.value='';return;}
    templateFile=file;
  }
  function selectSavedTemplateImage(value:{mediaId:string;digest:string;name:string;mimeType:string}|null){
    if(sending||selectedTemplate?.headerFormat!=='IMAGE')return;
    templateFile=null;if(templateImageInput)templateImageInput.value='';savedTemplateImage=value;templateSendError='';
  }
  async function readTemplateFile(file:File){
    const encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Unable to read the selected file.'));reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.readAsDataURL(file);});
    return {name:file.name,mimeType:file.type,base64:encoded};
  }
  const templateReady=$derived(!!selectedTemplate&&(selectedTemplate.name===invoiceTemplate
    ? !!attachmentInvoiceId&&!attachmentLoading&&!invoiceReviewLoading&&invoiceReview?.eligible===true&&!!invoiceReview.reviewVersion
    : (selectedTemplate.bodyVariableCount??0)>=0&&templateValues.every(v=>v.trim())&&(!selectedTemplate.headerFormat||selectedTemplate.headerFormat==='TEXT'||!!templateFile&&!!acceptedMedia[selectedTemplate.headerFormat]||selectedTemplate.headerFormat==='IMAGE'&&!!savedTemplateImage)));
  let templateLoading = $state(false);
  let templateLoaded = $state(false);
  let templateError = $state('');
  let templateSendError = $state('');
  let templateSendUncertain = $state(false);
  let templateLastSyncedAt = 0;
  let templateEventLive = $state(false);
  let signalDirty = false;
  let stopTemplateSignal: (()=>void) | null = null;
  const TEMPLATE_REFRESH_MS = 30_000;
  const templateSyncLabel = $derived(!online ? 'Offline' : templateError ? 'Retrying' : templateEventLive && templateLoaded ? 'Live · 30s backup' : templateLoaded ? 'Sync · 30s' : 'Connecting');
  let templateSaving = $state(false);
  let templates = $state<WaTemplate[]>([]);
  const approvedTemplates = $derived(templates.filter(item => item.status === 'APPROVED'));
  let templateName = $state('');
  let templateCategory = $state('UTILITY');
  let templateLanguage = $state('en');
  let templateBody = $state('');
  let quickReplies = $state([{trigger:'/delivery',text:'Delivery within Karnataka generally takes 5–7 working days. Bengaluru and Mysuru orders usually arrive within 2 days.'},{trigger:'/tracking',text:'Please share your order number. We will check the latest dispatch and tracking status for you.'},{trigger:'/timings',text:'Our store timings are 8:00 AM to 10:00 PM. Sunday is a weekly holiday.'}]);
  const matchingReplies = $derived(draft.startsWith('/') ? quickReplies.filter(reply => reply.trigger.startsWith(draft.split(' ')[0].toLowerCase())) : []);
  let now = $state(Date.now());
  let showArchived = $state(false);
  let conversationFilter = $state('all');
  const VAPID_PUBLIC_KEY = 'BIAfFO_B8vRSqN310rzMW9Kmle5QU_PkiCINY_obfmNrqb0MWQBdKYHOvaqhK7SabpvGf6xVFmHGeXRpSlsswHU';
  // Only the verified CRM Call Now handoff invokes the bounded exact resolver.
  // The ordinary inbox search remains unchanged for other callers.
  const crmHandoff:CrmChatHandoff|null = takeCrmChatHandoff(auth?.currentUser?.uid);
  const callbackNumber = crmHandoff?.number ?? takeChatSearch(auth?.currentUser?.uid);
  let searchTerm = $state(callbackNumber);
  type CrmHandoffResolution={state:'existing'|'no_chat'|'identity_review';conversation?:Conversation;templateAllowed:boolean;chatAllowed:boolean;reason?:string};
  let crmHandoffState=$state<'checking'|'existing'|'no_chat'|'identity_review'|'unavailable'|'closed'>(crmHandoff?'checking':'closed');
  let crmHandoffConversation=$state<Conversation|null>(null);
  let crmHandoffAllowed=$state(false),crmHandoffChatAllowed=$state(false),crmHandoffReason=$state(''),crmHandoffReasonCode=$state('');
  let crmHandoffEpoch=0,crmHandoffResolving=$state(false);
  let crmHandoffTemplateId=$state(''),crmHandoffRequestId='',crmHandoffRejected=$state(''),crmHandoffUncertain=$state(false),crmHandoffSent=$state(false);
  let crmHandoffSendBusy=$state(false);
  const crmHandoffActive=$derived(!!crmHandoff&&crmHandoffState!=='closed');
  function sameCrmThread(item:Conversation|null,verified:Conversation|null){return !!item&&!!verified&&item.id===verified.id&&item.waId===verified.waId;}
  const crmHandoffCurrentThread=$derived(crmHandoffActive&&sameCrmThread(selected,crmHandoffConversation));
  const canOpenSalesDesk=$derived(!!currentUid&&['owner','super_admin','manager','telecaller'].includes(currentRole)&&!crmHandoffActive);
  $effect(()=>{if(selected&&canOpenSalesDesk&&online&&(!contextNarrow||contextOpen)&&contextTab==='lead')profileOpen=true;});
  const crmHandoffOptedOut=$derived(crmHandoffCurrentThread&&crmHandoffReasonCode==='opted_out');
  const crmHandoffOpenComposer=$derived.by(()=>{void now;return crmHandoffCurrentThread&&crmHandoffChatAllowed&&!crmHandoffOptedOut&&windowRemaining(selected)>0;});
  const crmHandoffNewThread=$derived(crmHandoffActive&&crmHandoffState==='no_chat'&&crmHandoffAllowed&&!selected);
  const crmHandoffTemplates=$derived(approvedTemplates.filter(item=>item.crmHandoffEligible===true&&item.status==='APPROVED'&&typeof item.crmHandoffDigest==='string'&&/^[a-f0-9]{64}$/.test(item.crmHandoffDigest)));
  const crmHandoffTemplate=$derived(crmHandoffTemplates.find(item=>item.id===crmHandoffTemplateId)??null);
  // Older/archived exact matches are included only for this handoff, not added to the recent feed.
  function visibleCrmConversations(recent:Conversation[],active:boolean,verified:Conversation|null):Conversation[]{return active?(verified?[recent.find(item=>sameCrmThread(item,verified))??verified]:[]):recent;}
  const displayConversations=$derived(visibleCrmConversations(conversations,crmHandoffActive,crmHandoffConversation));
  function clearCrmHandoff(){
    crmHandoffEpoch++;crmHandoffState='closed';crmHandoffConversation=null;crmHandoffAllowed=false;crmHandoffChatAllowed=false;crmHandoffReason='';crmHandoffReasonCode='';crmHandoffResolving=false;crmHandoffTemplateId='';crmHandoffRequestId='';crmHandoffRejected='';crmHandoffUncertain=false;crmHandoffSent=false;
    searchTerm='';showArchived=false;
  }
  function backToCrm(){
    if(crmHandoffSendBusy)return;
    clearCrmHandoff();
    window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'crm'}}));
  }
  function clearCrmResolvedThread(){
    if(!selected)return;
    conversationGeneration++;unsubscribeThread?.();unsubscribeThread=null;templateManagerOpen=false;resetTemplateDraft();closeSalesDesk();resetContextWorkspace();contextOpen=false;contextRequest++;contextLoading=false;contextError='';noteDraft='';
    selected=null;messages=[];notes=[];customerContext=null;threadLoading=false;threadLive=false;threadSynced=false;threadFailure='';threadRetryAt=0;followingLatest=true;draft='';
  }
  function applyInboxSelection(item:Conversation|undefined){
    if(!item)return;
    if(crmHandoffActive&&!sameCrmThread(item,crmHandoffConversation)){clearCrmResolvedThread();crmHandoffConversation=null;crmHandoffAllowed=false;crmHandoffChatAllowed=false;crmHandoffState='identity_review';crmHandoffReason='CRM WhatsApp identity changed. Recheck this contact.';return;}
    selected=item;
  }
  function crmHandoffUnavailable(state:string,reason?:string){
    if(reason==='opted_out')return 'This customer opted out of WhatsApp. The verified chat is read-only from this handoff.';
    if(reason==='provider_hold'||/pending|uncertain|submission/i.test(reason??''))return 'An earlier submission may be unconfirmed or delivery is blocked. Check the conversation; do not resend.';
    if(state==='identity_review')return 'Customer WhatsApp identity needs review. No message can be sent.';
    if(state==='no_chat')return 'No verified conversation or reusable WhatsApp permission is available. No message can be sent.';
    return 'Reusable WhatsApp permission or delivery eligibility could not be verified. No template can be sent.';
  }
  async function resolveCrmHandoff(){
    if(!crmHandoff||crmHandoffState==='closed'||crmHandoffResolving||crmHandoffSendBusy)return;
    const actor=currentUid,epoch=++crmHandoffEpoch;
    if(!functions||!actor||auth?.currentUser?.uid!==actor||!online){crmHandoffState='unavailable';crmHandoffAllowed=false;crmHandoffChatAllowed=false;crmHandoffReason='Connect to verify this customer’s WhatsApp contact. No message was sent.';return;}
    const current=()=>mounted&&crmHandoffEpoch===epoch&&currentUid===actor&&auth?.currentUser?.uid===actor;
    crmHandoffResolving=true;
    if(!crmHandoffSent){clearCrmResolvedThread();crmHandoffConversation=null;crmHandoffState='checking';crmHandoffAllowed=false;crmHandoffChatAllowed=false;crmHandoffReason='';crmHandoffReasonCode='';}
    try{
      const r=await httpsCallable(functions,'resolveCrmWhatsAppHandoff',{timeout:15000})({leadId:crmHandoff.leadId,expectedPrimaryMobile:crmHandoff.expectedPrimaryMobile,expectedAssignedToUid:crmHandoff.expectedAssignedToUid});
      if(!current())return;
      const result=r.data as CrmHandoffResolution;
      if(!result||!['existing','no_chat','identity_review'].includes(result.state)||typeof result.templateAllowed!=='boolean'||typeof result.chatAllowed!=='boolean')throw Error('Unverified handoff response.');
      crmHandoffReasonCode=typeof result.reason==='string'?result.reason:'';
      if(result.state==='existing'){
        const item=result.conversation;
        if(!item||! /^[a-f0-9]{64}$/.test(item.id)||item.waId!==crmHandoff.number||typeof item.archived!=='boolean')throw Error('Unverified conversation.');
        crmHandoffConversation=item;crmHandoffState='existing';crmHandoffAllowed=result.templateAllowed;crmHandoffChatAllowed=result.chatAllowed;
        crmHandoffReason=result.templateAllowed?'':crmHandoffUnavailable(result.state,result.reason);
        conversationFilter='all';showArchived=item.archived;searchTerm=callbackNumber;
        await openConversation(item,true);
      }else{
        crmHandoffConversation=null;crmHandoffState=result.state;crmHandoffChatAllowed=false;crmHandoffAllowed=result.state==='no_chat'&&result.templateAllowed===true;
        crmHandoffReason=crmHandoffAllowed?'No existing chat. Choose an approved template to start the conversation.':crmHandoffUnavailable(result.state,result.reason);
        clearCrmResolvedThread();
      }
    }catch{
      if(current()){
        clearCrmResolvedThread();crmHandoffConversation=null;crmHandoffState='unavailable';crmHandoffAllowed=false;crmHandoffChatAllowed=false;
        crmHandoffReason=crmHandoffSent?'WhatsApp accepted the template, but the conversation could not yet be verified. Check the inbox; do not resend.':'Could not verify this CRM WhatsApp contact. No message was sent.';
      }
    }finally{if(current())crmHandoffResolving=false;}
  }
  // Keep the existing 24-hour sender for verified customer-service chats, but
  // recheck the exact CRM identity and server chat capability immediately before
  // a CRM-origin normal send. Never use the ordinary sender on a held handoff.
  async function verifyCrmOpenComposer(conversation:Conversation,actor:string){
    if(!crmHandoffActive)return true;
    if(!crmHandoff||!crmHandoffCurrentThread)return false;
    const epoch=crmHandoffEpoch,current=()=>mounted&&crmHandoffEpoch===epoch&&auth?.currentUser?.uid===actor&&currentUid===actor&&selected?.id===conversation.id;
    if(!functions||!online||!crmHandoffOpenComposer||windowRemaining(conversation)<=0)return false;
    try{
      const r=await httpsCallable(functions,'resolveCrmWhatsAppHandoff',{timeout:15000})({leadId:crmHandoff.leadId,expectedPrimaryMobile:crmHandoff.expectedPrimaryMobile,expectedAssignedToUid:crmHandoff.expectedAssignedToUid});
      if(!current())return false;
      const result=r.data as CrmHandoffResolution;
      const same=result?.state==='existing'&&result.conversation?.id===conversation.id&&result.conversation?.waId===conversation.waId;
      crmHandoffAllowed=!!same&&result.templateAllowed===true;
      crmHandoffChatAllowed=!!same&&result.chatAllowed===true;
      crmHandoffReasonCode=typeof result?.reason==='string'?result.reason:'';
      if(!same){clearCrmResolvedThread();crmHandoffConversation=null;crmHandoffState='identity_review';crmHandoffReason='CRM WhatsApp identity changed. No message was sent.';return false;}
      if(!crmHandoffChatAllowed){crmHandoffReason=crmHandoffAllowed?'The chat window is no longer verified. Choose an approved template.':crmHandoffUnavailable(result?.state??'identity_review',result?.reason);return false;}
      return windowRemaining(conversation)>0;
    }catch{
      if(current()){crmHandoffAllowed=false;crmHandoffChatAllowed=false;crmHandoffReason='Could not recheck the CRM WhatsApp contact. No message was sent.';}
      return false;
    }
  }
  function chooseCrmHandoffTemplate(event:Event){
    if(crmHandoffSendBusy||crmHandoffUncertain||crmHandoffSent)return;
    crmHandoffTemplateId=(event.currentTarget as HTMLSelectElement).value;crmHandoffRequestId='';crmHandoffRejected='';
  }
  async function sendCrmHandoffTemplate(){
    const item=crmHandoffTemplate,actor=currentUid,epoch=crmHandoffEpoch;
    if(!crmHandoff||!crmHandoffActive||!crmHandoffAllowed||!functions||!item||!templateLoaded||crmHandoffResolving||crmHandoffSendBusy||crmHandoffSent||crmHandoffUncertain||sending||!online||templateError||auth?.currentUser?.uid!==actor)return;
    if(!crmHandoffCurrentThread&&!crmHandoffNewThread)return;
    if(crmHandoffOpenComposer)return;
    if(!crmHandoffRequestId)crmHandoffRequestId=crypto.randomUUID();
    const current=()=>mounted&&crmHandoffEpoch===epoch&&auth?.currentUser?.uid===actor&&currentUid===actor;
    crmHandoffSendBusy=true;sending=true;crmHandoffRejected='';clearNotice();
    let confirmed=false;
    try{
      const response=await httpsCallable(functions,'sendApprovedWhatsAppTemplate',{timeout:90000})({
        action:'crmHandoff',leadId:crmHandoff.leadId,expectedPrimaryMobile:crmHandoff.expectedPrimaryMobile,expectedAssignedToUid:crmHandoff.expectedAssignedToUid,
        templateId:item.id,name:item.name,language:item.language,expectedTemplateDigest:item.crmHandoffDigest,requestId:crmHandoffRequestId
      });
      if(!current())return;
      const result=response.data as {sent?:boolean;wamid?:string;logged?:boolean;conversationId?:string;warning?:string;replayed?:boolean};
      if(result.sent!==true||!result.wamid)throw Error('WhatsApp submission was not confirmed.');
      crmHandoffSent=true;confirmed=true;
      crmHandoffRejected=result.logged===false?'WhatsApp accepted the template but the inbox record is unconfirmed. Do not resend.':'';
      if(result.logged!==false)showNotice(result.replayed?'Template submission already confirmed. No duplicate was sent.':'Template submitted to WhatsApp.');
      if(crmHandoffCurrentThread)await refreshSelectedMessages();
      void loadInbox();
    }catch(e){
      if(current()){
        const code=String((e as {code?:string})?.code??'');
        crmHandoffUncertain=!/invalid-argument|permission-denied|unauthenticated|failed-precondition|not-found/.test(code);
        crmHandoffRejected=crmHandoffUncertain?'Sending outcome not confirmed. Do not resend until the conversation is checked.':readableError(e,'This template could not be sent. Recheck customer permission and the approved template.');
        if(!crmHandoffUncertain)crmHandoffAllowed=false;
      }
    }finally{if(current()){crmHandoffSendBusy=false;sending=false;}}
    if(confirmed&&current()&&!selected)void resolveCrmHandoff();
  }
  const filteredConversations = $derived(displayConversations.filter(item => {
    const q = searchTerm.trim().toLowerCase();
    const matches = callbackNumber && q === callbackNumber ? item.waId === callbackNumber : !q || [conversationName(item),item.customerName, item.waId, item.lastMessagePreview].some(value => String(value ?? '').toLowerCase().includes(q));
    const mine = item.assignedToUid === currentUid;
    const inboundAt = item.lastInboundAt ? new Date(item.lastInboundAt).getTime() : 0;
    const expiring = inboundAt > 0 && inboundAt > now - 24 * 60 * 60 * 1000 && inboundAt < now - 20 * 60 * 60 * 1000;
    const filterMatch = conversationFilter === 'all' || (conversationFilter === 'unread' && item.unreadCount > 0) || (conversationFilter === 'mine' && mine) || (conversationFilter === 'unassigned' && !item.assignedToUid) || (conversationFilter === 'expiring' && expiring);
    return matches && filterMatch && (showArchived || !item.archived);
  }));
  function readableError(e: unknown, fallback: string) {
    const message = e instanceof Error ? e.message : fallback;
    return /viewer cannot access the provided paid message account/i.test(message)
      ? 'Meta is denying this app access to the Paid Message Account. This is a Meta business/payment permission issue, separate from the recipient number. Check the business portfolio and payment-account permissions when billing is linked.'
      : message;
  }

  async function loadPushStatus() {
    if (!functions) return;
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'pushStatus' });
      pushEnabled = Boolean((result.data as any).enabled);
    } catch (e) {
      console.warn('WhatsApp notification status unavailable:', e);
    }
  }

  async function togglePushNotifications() {
    if (!functions || !app || pushBusy) return;
    pushBusy = true; pushMessage = ''; error = '';
    try {
      if (pushEnabled) {
        await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'unregisterPushToken' });
        if ('Notification' in window && Notification.permission === 'granted' && await isSupported()) {
          try { await deleteToken(getMessaging(app!)); } catch { /* Server-side token removal already disables delivery. */ }
        }
        pushEnabled = false;
        pushMessage = 'WhatsApp notifications disabled on all your registered devices.';
        return;
      }
      if (!('Notification' in window)) throw new Error('This browser does not support push notifications.');
      if (!window.isSecureContext) throw new Error('Notifications require a secure HTTPS connection.');
      if (!(await isSupported())) throw new Error('Push notifications are not supported by this browser. On iPhone, install WELLWITH OS to the Home Screen and open the installed app.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted. Enable notifications in your browser or device settings.');
      const registration = await navigator.serviceWorker.ready;
      const token = await getToken(getMessaging(app!), { vapidKey: VAPID_PUBLIC_KEY, serviceWorkerRegistration: registration });
      if (!token) throw new Error('The browser did not provide a push token. Please try again.');
      await httpsCallable(functions, 'manageWhatsAppInbox')({
        action: 'registerPushToken', token, userAgent: navigator.userAgent
      });
      pushEnabled = true;
      pushMessage = 'WhatsApp notifications enabled on this device.';
    } catch (e) {
      pushMessage = readableError(e, 'Unable to enable notifications.');
    } finally {
      pushBusy = false;
    }
  }

  async function sendTestNotification() {
    if (!functions || pushTestBusy) return;
    pushTestBusy = true; pushMessage = ''; error = '';
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'testPush' });
      const data = result.data as { attempted?: number; successCount?: number; failureCount?: number; errors?: string[] };
      if (!data.successCount) {
        throw new Error(`Firebase rejected the test notification. Attempted: ${data.attempted ?? 0}; failures: ${data.failureCount ?? 0}; ${(data.errors ?? []).join(', ') || 'No FCM error code returned'}`);
      }
      pushMessage = `Firebase accepted the test notification for ${data.successCount} device(s). Check this device's notification tray.`;
      if (data.failureCount) pushMessage += ` ${data.failureCount} device(s) failed: ${(data.errors ?? []).join(', ')}.`;
    } catch (e) {
      error = readableError(e, 'Push test failed.');
    } finally {
      pushTestBusy = false;
    }
  }
  function firestoreIso(value: any): string {
    if (!value) return '';
    const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  }
  let page: HTMLElement;

  // iOS can pan the visual viewport while the layout viewport stays full height.
  onMount(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    function fitViewport() {
      if (!viewport || viewport.scale !== 1) return;
      page.style.setProperty('--visible-height', viewport.height + 'px');
      page.style.setProperty('--visible-top', viewport.offsetTop + 'px');
    }
    fitViewport();
    viewport.addEventListener('resize', fitViewport);
    viewport.addEventListener('scroll', fitViewport);
    return () => {
      viewport.removeEventListener('resize', fitViewport);
      viewport.removeEventListener('scroll', fitViewport);
    };
  });

  function startRealtimeInbox() {
    if (!db || unsubscribeInbox) return;
    const inboxQuery = query(collection(db, 'whatsappConversations'), orderBy('updatedAt', 'desc'), limit(75));
    unsubscribeInbox = onSnapshot(inboxQuery, { includeMetadataChanges: true }, snapshot => {
      if (!mounted) return;
      inboxLive = !snapshot.metadata.fromCache;
      if (snapshot.metadata.fromCache) return;
      inboxFailure = ''; inboxSynced = true; inboxRevision++;
      conversations = snapshot.docs.map(item => {
        const data = item.data();
        return {
          id: item.id, waId: String(data.waId ?? ''), customerName: String(data.customerName ?? ''),
          lastMessagePreview: String(data.lastMessagePreview ?? ''), lastMessageAt: firestoreIso(data.lastMessageAt),
          lastInboundAt: firestoreIso(data.lastInboundAt), lastMessageDirection: String(data.lastMessageDirection ?? ''),
          unreadCount: Number(data.unreadCount ?? 0), assignedToName: String(data.assignedToName ?? ''),
          assignedToUid: String(data.assignedToUid ?? ''), archived: data.archived === true,
          status: String(data.status ?? 'open'), tags: Array.isArray(data.tags) ? data.tags : []
        } as Conversation;
      });
      if (selected) {
        const latest = conversations.find(item => item.id === selected?.id);
        applyInboxSelection(latest);
      }
      loading = false; void resolveNumericNames();
    }, e => {
      console.error('WhatsApp real-time inbox listener failed:', e);
      if (!mounted) return;
      unsubscribeInbox = null;
      inboxLive = false;
      inboxRetryAt = Date.now() + LISTENER_RETRY_INTERVAL;
      // A denied listener does not imply that the staff-authorized callable is unavailable.
      void syncNow();
    });
  }
  function watchConversationMessages(conversationId: string) {
    threadLive = false;
    unsubscribeThread?.();
    unsubscribeThread = null;
    if (!db) return;
    const generation = conversationGeneration;
    // Select the newest window, then present it chronologically like a normal chat.
    const messagesQuery = query(collection(db, 'whatsappConversations', conversationId, 'messages'), orderBy('messageAt', 'desc'), limit(100));
    unsubscribeThread = onSnapshot(messagesQuery, { includeMetadataChanges: true }, snapshot => {
      if (selected?.id !== conversationId || generation !== conversationGeneration) return;
      threadLive = !snapshot.metadata.fromCache;
      if (snapshot.metadata.fromCache) return;
      threadFailure = ''; threadSynced = true; messageRevision++;
      const next = snapshot.docs.map(item => {
        const data = item.data();
        return {
          id: item.id, direction: String(data.direction ?? ''), type: String(data.type ?? ''),
          content: data.content ?? {}, status: String(data.status ?? ''),
          messageAt: firestoreIso(data.messageAt), senderName: String(data.senderName ?? '')
        } as Message;
      });
      applyMessages(conversationId, generation, next);
    }, e => {
      console.error('WhatsApp real-time message listener failed:', e);
      if (!mounted || selected?.id !== conversationId || generation !== conversationGeneration) return;
      unsubscribeThread = null;
      threadLive = false;
      threadRetryAt = Date.now() + LISTENER_RETRY_INTERVAL;
      void syncNow();
    });
  }
  async function loadInbox(background = false) {
    if (!functions) { inboxFailure = 'Unable to sync inbox.'; if (!background) error = 'Firebase Functions is not configured.'; return; }
    if (background && (inboxRequests || inboxLive)) return;
    const request = ++inboxRequest;
    const revision = inboxRevision;
    inboxRequests++;
    if (!background) { loading = true; error = ''; }
    try {
      const call = httpsCallable(functions, 'manageWhatsAppInbox', { timeout: 15_000 });
      const result = await call({ action: 'list', limit: 75 });
      if (!mounted || request !== inboxRequest || revision !== inboxRevision) return;
      conversations = ((result.data as any).conversations ?? []) as Conversation[];
      inboxSynced = true; inboxFailure = ''; void resolveNumericNames();
      if (selected) {
        const latest = conversations.find(item => item.id === selected?.id);
        applyInboxSelection(latest);
      }
    } catch (e) {
      if (mounted && request === inboxRequest && revision === inboxRevision && !inboxLive) {
        inboxFailure = 'Inbox sync failed; automatically retrying.';
        console.warn('WhatsApp inbox refresh failed:', e);
      }
    } finally {
      inboxRequests--;
      if (!background && request === inboxRequest) loading = false;
    }
  }
  // Use the existing authorized read-only callable only where a server snapshot
  // is unavailable. No background polling while hidden/offline, no overlap.
  async function syncNow() {
    if (!mounted || document.hidden || !online) return;
    const time = Date.now(); void resolveNumericNames();
    if (!unsubscribeInbox && time >= inboxRetryAt) startRealtimeInbox();
    if (selected && !unsubscribeThread && time >= threadRetryAt) watchConversationMessages(selected.id);
    await Promise.all([
      !inboxLive ? loadInbox(true) : Promise.resolve(),
      selected && !threadLive && !threadLoading ? refreshSelectedMessages() : Promise.resolve()
    ]);
  }
  async function loadStaff() {
    if (!functions) return;
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'listStaff' });
      staffMembers = ((result.data as any).staff ?? []) as StaffMember[];
    } catch (e) { console.warn('WhatsApp staff list unavailable:', e); }
  }
  async function loadCustomerContext(conversationId: string, waId: string) {
    if (!functions || selected?.id!==conversationId || selected?.waId!==waId) return;
    const request=++contextRequest; contextLoading=true; contextError=''; customerContext=null; contextHistorySearch=''; contextHistoryLimit=12;
    const current=()=>selected?.id===conversationId && selected?.waId===waId && request===contextRequest;
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'getCustomerContext', conversationId, waId });
      if (current()) {
        const context=result.data as CustomerContext;
        if (!['verified','unmatched','review'].includes(context.identityStatus)) {
          contextError='Customer identity could not be verified. Retry customer details.';
        } else {customerContext=context;registeredNames[conversationId]={waId,name:context.identityStatus==='verified'?String(context.customer?.name??'').trim():'',expires:Date.now()+15*60000};}
      }
    } catch {
      if (current()) { customerContext=null; contextError='Could not load customer details.'; }
    } finally {
      if (current()) contextLoading=false;
    }
  }
  function insertQuickReply(text: string) { draft = text; }
  async function loadWhatsAppTemplates() {
    if (!functions || templateLoading) return;
    signalDirty = false;
    templateLoading = true;
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppTemplates', { timeout: 20_000 })({ action: 'list' });
      if (!mounted) return;
      templates = ((result.data as any).templates ?? []) as WaTemplate[];
      templateLoaded = true; templateError = ''; templateLastSyncedAt = Date.now();
    } catch (e) {
      if (!mounted) return;
      const code = String((e as {code?:string})?.code ?? '');
      if (/permission-denied|unauthenticated/.test(code)) { templates = []; templateLoaded = false; }
      templateError = readableError(e, 'Unable to load WhatsApp templates.');
    } finally {
      templateLoading = false;
      if (signalDirty && mounted) queueMicrotask(refreshTemplatesIfOpen);
    }
  }
  function startTemplateSignal() {
    if (!db || stopTemplateSignal) return;
    stopTemplateSignal = watchTemplateSignal(db, () => {
      signalDirty = true; refreshTemplatesIfOpen();
    }, live => { templateEventLive = live; }, () => { stopTemplateSignal = null; });
  }
  function refreshTemplatesIfOpen() {
    if (mounted && (templateManagerOpen || signalDirty) && !document.hidden && online && !sending) { startTemplateSignal(); void loadWhatsAppTemplates(); }
  }
  function sendTemplate() {
    if (!selected) return;
    if(crmHandoffActive){showNotice(crmHandoffOpenComposer?'Send a customer-service text in this verified chat.':'Check the verified CRM template panel below.');return;}
    resetTemplateDraft();templateManagerOpen = true;
    templateSendError = ''; templateSendUncertain = false;
    // Warmed on inbox entry. A fresh cached list is immediately usable; stale
    // data refreshes quietly rather than blanking the existing template cards.
    if (online && (!templateLoaded || templateError || Date.now() - templateLastSyncedAt >= TEMPLATE_REFRESH_MS)) void loadWhatsAppTemplates();
  }
  async function createWhatsAppTemplate() {
    if (!functions || templateSaving) return;
    templateSaving = true; error = ''; clearNotice();
    try {
      await httpsCallable(functions, 'manageWhatsAppTemplates')({ action: 'create', name: templateName, category: templateCategory, language: templateLanguage, body: templateBody });
      templateName = ''; templateBody = '';
      showNotice('Template submitted to Meta for approval.');
      await loadWhatsAppTemplates();
    } catch (e) { error = readableError(e, 'Template could not be submitted.'); }
    finally { templateSaving = false; }
  }
  async function useWhatsAppTemplate(item: WaTemplate, prepared=false) {
    if(crmHandoffActive){closeTemplatePicker();showNotice(crmHandoffOpenComposer?'Send a customer-service text in this verified chat.':'Check the verified CRM template panel below.');return;}
    if (!functions || !selected || sending || templateSendUncertain || !online || templateError || item.status !== 'APPROVED' || !approvedTemplates.some(current => current.id === item.id && current.name === item.name && current.language === item.language)) return;
    const conversation = selected,uid=currentUid,revision=templateDraftRevision;
    if(prepared&&(!templateReady||selectedTemplate?.id!==item.id))return;
    sending = true; error = ''; clearNotice(); templateSendError = '';
    try {
      if(!await verifyCrmOpenComposer(conversation,uid)){templateManagerOpen=false;resetTemplateDraft();return;}
      const payload:Record<string,unknown>={to:conversation.waId,name:item.name,language:item.language};
      if(prepared&&item.name===invoiceTemplate){
        Object.assign(payload,{action:'queueInvoiceAttachment',conversationId:conversation.id,templateId:item.id,saleId:attachmentInvoiceId,reviewVersion:invoiceReview?.reviewVersion});
      }else if(prepared){
        payload.bodyValues=[...templateValues];
        if(savedTemplateImage){payload.templateId=item.id;payload.savedImage={mediaId:savedTemplateImage.mediaId,digest:savedTemplateImage.digest};}
        else if(templateFile)payload.attachment=await readTemplateFile(templateFile);
      }
      if(selected?.id!==conversation.id||currentUid!==uid||auth?.currentUser?.uid!==uid||revision!==templateDraftRevision)return;
      const result = await httpsCallable(functions, 'sendApprovedWhatsAppTemplate',{timeout:90_000})(payload);
      if(prepared&&item.name===invoiceTemplate){
        const receipt=result.data as {queued?:boolean;alreadyRecorded?:boolean};
        if(!receipt.queued&&!receipt.alreadyRecorded)throw Error('Invoice queue outcome not confirmed.');
        if(selected?.id===conversation.id){
          templateManagerOpen=false;resetTemplateDraft();
          showNotice(receipt.queued?'Invoice PDF queued for delivery.':'Invoice delivery already recorded. No duplicate was sent.');
        }
        return;
      }
      const receipt = result.data as { sent?:boolean; wamid?:string; logged?:boolean; warning?:string };
      if (!receipt?.sent || !receipt.wamid) throw new Error('WhatsApp did not confirm the submission.');
      if (selected?.id === conversation.id) {
        templateManagerOpen = false;resetTemplateDraft();
        await openConversation(conversation);
        if (selected?.id === conversation.id) {
          if (receipt.warning) error = receipt.warning;
          else showNotice('Template submitted to WhatsApp.');
        }
      }
    } catch (e) {
      const code = String((e as {code?:string})?.code ?? '');
      const detail = readableError(e, 'Template could not be sent.');
      templateSendUncertain = !/invalid-argument|permission-denied|unauthenticated|failed-precondition|not-found/.test(code);
      if(prepared&&item.name===invoiceTemplate&&!templateSendUncertain){invoiceReview=null;attachmentInvoiceId='';}
      templateSendError = templateSendUncertain
        ? 'Sending outcome not confirmed. Close this picker and check the conversation before trying again. (' + detail + ')'
        : detail;
    }
    finally { sending = false; }
  }
  async function loadNotes(conversationId: string) {
    if (!functions) return;
    try {
      const result = await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'listInternalNotes', conversationId });
      if (selected?.id === conversationId) notes = ((result.data as any).notes ?? []) as InternalNote[];
    } catch (e) { error = readableError(e, 'Unable to load internal notes.'); }
  }
  async function saveNote() {
    if (!functions || !selected || !noteDraft.trim()) return;
    const conversationId=selected.id, text=noteDraft.trim();
    try {
      await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'saveInternalNote', conversationId, text });
      if(selected?.id===conversationId){if(noteDraft.trim()===text)noteDraft=''; await loadNotes(conversationId);}
    } catch (e) { if(selected?.id===conversationId)error = readableError(e, 'Unable to save internal note.'); }
  }
  async function assignConversation(uid: string) {
    if (!functions || !selected) return;
    try {
      await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'assign', conversationId: selected.id, assigneeUid: uid });
      await loadInbox();
    } catch (e) { error = readableError(e, 'Unable to assign conversation.'); }
  }
  async function saveTags() {
    if (!functions || !selected) return;
    try { await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'updateTags', conversationId: selected.id, tags: selectedTags }); await loadInbox(); }
    catch (e) { error = readableError(e, 'Unable to update tags.'); }
  }
  async function setConversationStatus(status: string) {
    if (!functions || !selected) return;
    try {
      await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'updateStatus', conversationId: selected.id, status });
      await loadInbox();
    } catch (e) { error = readableError(e, 'Unable to update status.'); }
  }
  async function toggleArchive(item: Conversation) {
    if (!functions) return;
    try {
      await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'archive', conversationId: item.id, archived: !item.archived });
      await loadInbox();
      if (selected?.id === item.id && !item.archived) closeConversation();
    } catch (e) { error = readableError(e, 'Unable to archive conversation.'); }
  }
  function timestampMillis(value: unknown): number {
    if (value == null || value === '') return 0;
    if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
    if (typeof value === 'string') {
      const numeric = Number(value);
      if (value.trim() !== '' && Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (typeof value === 'object') {
      const stamp = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
      try { if (typeof stamp.toMillis === 'function') { const ms = stamp.toMillis(); if (Number.isFinite(ms)) return ms; } } catch { /* Fall through to seconds. */ }
      const seconds = typeof stamp.seconds === 'number' ? stamp.seconds : stamp._seconds;
      if (typeof seconds === 'number' && Number.isFinite(seconds)) return seconds * 1000;
    }
    return 0;
  }
  function windowRemaining(item: Conversation | null) {
    if (!item) return 0;
    const storedInbound = timestampMillis(item.lastInboundAt);
    const threadInbound = selected?.id === item.id
      ? messages.filter(message => message.direction === 'inbound').reduce((latest, message) => Math.max(latest, timestampMillis(message.messageAt)), 0)
      : 0;
    const lastMessageInbound = item.lastMessageDirection === 'inbound' ? timestampMillis(item.lastMessageAt) : 0;
    // Use the newest inbound timestamp from every available source, never the first message.
    const stamp = Math.max(storedInbound, threadInbound, lastMessageInbound);
    return stamp > 0 ? Math.max(0, stamp + 24 * 60 * 60 * 1000 - Date.now()) : 0;
  }
  function relativeTime(value: string) {
    const stamp = new Date(value).getTime();
    if (!stamp) return '';
    const minutes = Math.max(0, Math.floor((now - stamp) / 60000));
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return minutes + 'm ago';
    if (minutes < 1440) return Math.floor(minutes / 60) + 'h ago';
    if (minutes < 2880) return 'Yesterday';
    return new Date(stamp).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
  }
  async function openConversation(item: Conversation, fromCrmHandoff=false) {
    if (!functions || crmHandoffSendBusy) return;
    if(!fromCrmHandoff&&crmHandoffActive&&item.id!==crmHandoffConversation?.id){clearCrmHandoff();}
    const changed = selected?.id !== item.id;
    const generation = ++conversationGeneration;
    selected = item; clearNotice(); error = ''; notes = []; selectedTags = item.tags ?? [];
    threadSynced = false; threadFailure = ''; threadRetryAt = 0;
    if (changed) { templateManagerOpen=false;resetTemplateDraft();closeSalesDesk(); resetContextWorkspace(); contextOpen=false; contextRequest++; contextError=''; noteDraft=''; messages = []; customerContext = null; draft = ''; }
    followingLatest = true; threadLoading = !messages.length;
    const requestedRevision = messageRevision;
    watchConversationMessages(item.id); void loadNotes(item.id); void loadCustomerContext(item.id,item.waId);
    try {
      const call = httpsCallable(functions, 'manageWhatsAppInbox');
      const result = await call({ action: 'messages', conversationId: item.id, limit: 100 });
      if (selected?.id !== item.id || generation !== conversationGeneration) return;
      // An authoritative newer snapshot must not be replaced by a slower request.
      if (requestedRevision === messageRevision || !messages.length) applyMessages(item.id, generation, ((result.data as any).messages ?? []) as Message[]);
      threadSynced = true; threadFailure = '';
      await httpsCallable(functions, 'manageWhatsAppInbox')({ action: 'markRead', conversationId: item.id });
      conversations = conversations.map(c => c.id === item.id ? { ...c, unreadCount: 0 } : c);
    } catch (e) { if (selected?.id === item.id && generation === conversationGeneration) { if (!threadSynced && !threadLive) threadFailure = 'Message sync failed; automatically retrying.'; error = readableError(e, 'Unable to load conversation.'); } }
    finally { if (selected?.id === item.id && generation === conversationGeneration) threadLoading = false; }
  }
  async function refreshSelectedMessages() {
    const conversationId = selected?.id;
    if (!functions || !conversationId || refreshingMessages) return;
    refreshingMessages = true;
    const generation = conversationGeneration;
    const requestedRevision = messageRevision;
    try {
      const call = httpsCallable(functions, 'manageWhatsAppInbox', { timeout: 15_000 });
      const result = await call({ action: 'messages', conversationId, limit: 100 });
      if (mounted && selected?.id === conversationId && generation === conversationGeneration) {
        if (requestedRevision === messageRevision || !messages.length) applyMessages(conversationId, generation, ((result.data as any).messages ?? []) as Message[]);
        threadSynced = true; threadFailure = '';
      }
    } catch (e) {
      // Keep the current thread visible; the next polling cycle will retry.
      if (mounted && selected?.id === conversationId && generation === conversationGeneration && requestedRevision === messageRevision && !threadLive) threadFailure = 'Message sync failed; automatically retrying.';
      console.warn('WhatsApp message refresh failed:', e);
    } finally {
      refreshingMessages = false;
    }
  }
  async function sendMessage() {
    if (!selected || !draft.trim() || !functions || crmHandoffActive&&(!crmHandoffCurrentThread||!crmHandoffOpenComposer||windowRemaining(selected)<=0)) return;
    const conversation = selected,actor=currentUid;
    const outgoing = draft.trim();
    sending = true; error = ''; clearNotice();
    try {
      if(!await verifyCrmOpenComposer(conversation,actor)||selected?.id!==conversation.id||auth?.currentUser?.uid!==actor)return;
      await httpsCallable(functions, 'sendWhatsAppMessage')({ to: conversation.waId, text: outgoing,...(crmHandoffCurrentThread&&crmHandoff?{crmHandoff:{leadId:crmHandoff.leadId,expectedPrimaryMobile:crmHandoff.expectedPrimaryMobile,expectedAssignedToUid:crmHandoff.expectedAssignedToUid}}:{}) });
      if (selected?.id === conversation.id) {
        if (draft.trim() === outgoing) draft = '';
        await openConversation(conversation);
        if (selected?.id === conversation.id) showNotice('Message submitted to WhatsApp.');
      }
      await loadInbox();
    } catch (e) { error = readableError(e, 'Message could not be sent.'); }
    finally { sending = false; }
  }
  // New template sends have an immutable text snapshot. Older records only
  // carried name/language; a current catalog body is a labeled preview, not
  // evidence of the original delivered text.
  function legacyTemplatePreview(message: Message): string {
    if (message.type !== 'template' || typeof message.content.text === 'string' && message.content.text.trim()) return '';
    const name = String(message.content.name ?? '');
    const language = String(message.content.language ?? '');
    if (!name || !language) return '';
    return templates.find(item => item.name === name && item.language === language)?.body?.trim() ?? '';
  }
  function sentTemplateButtons(message: Message): string[] {
    if (message.type !== 'template') return [];
    const snapshot = message.content.templateSnapshot as {buttonLabels?:unknown} | undefined;
    return Array.isArray(snapshot?.buttonLabels) ? snapshot.buttonLabels.filter((label):label is string => typeof label === 'string') : [];
  }
  function sentInteractiveButtons(message:Message):string[]{
    if(message.direction!=='outbound'||message.type!=='interactive')return [];
    const raw=message.content.interactiveButtons;
    if(!Array.isArray(raw)||raw.length<1||raw.length>3)return [];
    const ids=new Set<string>(),labels:string[]=[];
    for(const item of raw){
      if(!item||typeof item.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(item.id)||ids.has(item.id)||typeof item.title!=='string'||!item.title.trim()||item.title.length>20)return [];
      ids.add(item.id);labels.push(item.title);
    }
    return labels;
  }
  function messageDisplayText(message: Message): string {
    if (message.type === 'template') {
      if (typeof message.content.text === 'string' && message.content.text.trim()) return message.content.text + (message.content.attachmentType&&message.content.documentName?'\n[Attached '+String(message.content.documentName)+']':'');
      const preview = legacyTemplatePreview(message);
      const name = String(message.content.name ?? '').trim();
      return preview || (name ? 'Template: ' + name : 'WhatsApp template');
    }
    return displayReceivedMessage(message);
  }
  function time(value: string) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  }
  onMount(() => {
    mounted = true; online = navigator.onLine;
    const contextViewport=window.matchMedia('(max-width:1050px)');
    const contextResize=()=>{contextNarrow=contextViewport.matches;if(!contextViewport.matches&&contextOpen)void closeContext();};
    contextResize();
    contextViewport.addEventListener('change',contextResize);
    function reconnect() {
      online = navigator.onLine;
      if (online && !document.hidden) { void syncNow(); refreshTemplatesIfOpen(); }
    }
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', reconnect);
    document.addEventListener('visibilitychange', reconnect);
    const syncTimer = window.setInterval(() => void syncNow(), SYNC_INTERVAL);
    const templateTimer = window.setInterval(refreshTemplatesIfOpen, TEMPLATE_REFRESH_MS);
    // Prefetch once per mounted inbox, never persist template content to disk.
    if (online) { startTemplateSignal(); void loadWhatsAppTemplates(); }
    currentUid = auth?.currentUser?.uid ?? '';
    void auth?.currentUser?.getIdTokenResult().then(token => { currentRole = String(token.claims.role ?? ''); }).catch(() => {});
    const clock = window.setInterval(() => { now = Date.now(); }, 30000);
    void loadStaff();
    startRealtimeInbox();
    void loadPushStatus();
    const targetConversation = new URL(window.location.href).searchParams.get('whatsappConversation');
    if(crmHandoff)void resolveCrmHandoff();
    void loadInbox().then(() => {
      if (targetConversation) {
        const target = !crmHandoff?conversations.find(item => item.id === targetConversation):undefined;
        if (target) void openConversation(target);
        const url = new URL(window.location.href);
        url.searchParams.delete('whatsappConversation');
        window.history.replaceState({}, '', url.toString());
      }
    });
    return () => {
      contextViewport.removeEventListener('change',contextResize);
      mounted = false; crmHandoffEpoch++; clearNotice(); stopTemplateSignal?.(); stopTemplateSignal = null; conversationGeneration++; inboxRequest++;
      unsubscribeInbox?.(); unsubscribeThread?.(); unsubscribeInbox = null; unsubscribeThread = null;
      window.clearInterval(clock); window.clearInterval(syncTimer); window.clearInterval(templateTimer);
      window.removeEventListener('online', reconnect); window.removeEventListener('offline', reconnect);
      document.removeEventListener('visibilitychange', reconnect);
    };
  });
</script>

<svelte:head><title>WELLWITH OS · WhatsApp Inbox</title></svelte:head>
{#snippet syncBadge()}
  <span class="sync-indicator" class:live={syncLabel === 'Live · instant'} class:retrying={!online || !!inboxFailure || (!!selected && !!threadFailure)} role="status" aria-label={syncLabel} title={syncLabel}>
    <span class="sync-dot" aria-hidden="true"></span>
    <span class="sync-full" aria-hidden="true">{syncLabel}</span>
    <span class="sync-short" aria-hidden="true">{syncLabel === 'Live · instant' ? 'Live' : syncLabel === 'Auto-sync · 10s' ? '10s' : syncLabel === 'Sync retrying' ? 'Retry' : syncLabel === 'Offline' ? 'Offline' : '…'}</span>
  </span>
{/snippet}
{#snippet crmHandoffPicker()}
  <section class="crm-wa-picker" aria-label="CRM approved template">
    <div class="crm-wa-picker-head"><div><strong>{crmHandoffOptedOut?'Customer opted out':crmHandoffCurrentThread?(windowRemaining(selected)>0?'WhatsApp chat needs verification':'24h window closed'):'Start WhatsApp conversation'}</strong><small>+{crmHandoff?.number} · choose and review before sending</small></div><button type="button" class="crm-wa-secondary" onclick={backToCrm} disabled={crmHandoffSendBusy}>← CRM</button></div>
    {#if crmHandoffSent}
      <p role="status" class="crm-wa-confirmed">Template submitted to WhatsApp. No automatic resend.</p>
      {#if crmHandoffRejected}<small role="alert">{crmHandoffRejected}</small>{/if}
    {:else if crmHandoffUncertain}
      <p role="alert" class="crm-wa-error">{crmHandoffRejected}</p>
    {:else if !crmHandoffAllowed}
      <p role="status" class="crm-wa-error">{crmHandoffRejected||crmHandoffReason||'Template sending is not available for this contact.'}</p>
      <button type="button" class="crm-wa-secondary" onclick={()=>void resolveCrmHandoff()} disabled={crmHandoffResolving||!online}>Recheck contact</button>
    {:else}
      {#if crmHandoffReason}<small>{crmHandoffReason}</small>{/if}
      {#if templateError}<p role="alert" class="crm-wa-error">Approved templates could not be verified.</p>{/if}
      {#if templateLoading&&!templateLoaded}<p role="status">Loading approved templates…</p>
      {:else if !crmHandoffTemplates.length}<p role="status">No eligible approved templates are available for this follow-up.</p>
      {:else}
        <label>Approved template<select aria-label="Approved CRM template" value={crmHandoffTemplateId} onchange={chooseCrmHandoffTemplate} disabled={crmHandoffSendBusy||!online||!!templateError}><option value="">Choose template</option>{#each crmHandoffTemplates as item (item.id)}<option value={item.id}>{item.name} · {item.language}</option>{/each}</select></label>
        {#if crmHandoffTemplate}
          <article class="crm-wa-preview" aria-label="Selected template preview"><small>{crmHandoffTemplate.name} · {crmHandoffTemplate.language}</small><p>{crmHandoffTemplate.body}</p></article>
          <button type="button" class="crm-wa-send" onclick={()=>void sendCrmHandoffTemplate()} disabled={crmHandoffSendBusy||crmHandoffResolving||!online||!!templateError||sending}>{crmHandoffSendBusy?'Sending…':'Send template'}</button>
        {/if}
      {/if}
      <button type="button" class="crm-wa-secondary" onclick={()=>void loadWhatsAppTemplates()} disabled={templateLoading||crmHandoffSendBusy||!online}>Refresh approved templates</button>
      {#if crmHandoffCurrentThread&&!crmHandoffChatAllowed&&windowRemaining(selected)>0}<button type="button" class="crm-wa-secondary" onclick={()=>void resolveCrmHandoff()} disabled={crmHandoffResolving||crmHandoffSendBusy||!online}>Recheck chat window</button>{/if}
    {/if}
  </section>
{/snippet}
<section class="wa-page"  bind:this={page} class:reading={!!selected||crmHandoffNewThread}>
  <header class="wa-header">
    <div class="wa-title-row">
      <button type="button" class="wa-back" onclick={() => window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'whatsapp'}}))} aria-label="Back to WhatsApp" title="Back to WhatsApp">←</button>
      <div><p class="eyebrow">CUSTOMER COMMUNICATION</p><h1>WhatsApp Inbox</h1><p class="sub">Shared Cloud API conversations for authorised WELLWITH staff.</p></div>
    </div>
    <div class="header-meta">
      {#if !selected}{@render syncBadge()}{/if}
      <span class="mobile-count" aria-label="Matching and total conversations">{filteredConversations.length} / {displayConversations.length}</span>
    </div>
  </header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}
  {#if notice}<div class="wa-send-toast" role="status"><span aria-hidden="true">✓</span>{notice}<button type="button" aria-label="Dismiss confirmation" onclick={clearNotice}>×</button></div>{/if}
    {#if crmHandoffActive&&!crmHandoffCurrentThread&&!crmHandoffNewThread}
    <section class="crm-wa-handoff-notice" aria-label="CRM WhatsApp lookup">
      <p role="status">{crmHandoffResolving?'Verifying the exact CRM WhatsApp contact…':crmHandoffSent?'Template submitted to WhatsApp. Check the inbox; do not resend.':crmHandoffRejected||crmHandoffReason||'WhatsApp contact could not be verified.'}</p>
      <div><button type="button" class="crm-wa-secondary" onclick={backToCrm} disabled={crmHandoffSendBusy}>← Back to CRM</button>{#if !crmHandoffResolving&&!crmHandoffSent}<button type="button" class="crm-wa-secondary" disabled={!online} onclick={()=>void resolveCrmHandoff()}>Retry</button>{/if}</div>
    </section>
  {/if}
  <div class="workspace" class:mobile-thread-open={!!selected||crmHandoffNewThread} class:context-open={contextOpen}>
    <aside class="conversation-list">
      <div class="list-title"><strong>Conversations</strong><span>{filteredConversations.length} / {displayConversations.length}</span></div>
      <div class="list-tools">
        <input class="conversation-search" type="search" bind:value={searchTerm} placeholder="Search name or number…" aria-label="Search conversations" />
        <div class="filter-tabs">{#each [{id:'all',label:'All'},{id:'unread',label:'Unread'},{id:'mine',label:'Mine'},{id:'unassigned',label:'Unassigned'},{id:'expiring',label:'Expiring Soon'}] as filter}<button aria-pressed={conversationFilter === filter.id} class:active={conversationFilter === filter.id} onclick={() => conversationFilter = filter.id}>{filter.label}</button>{/each}<button aria-pressed={showArchived} class:active={showArchived} onclick={() => showArchived = !showArchived}>Archived</button></div>
      </div>
      {#if loading && !displayConversations.length}<p class="empty">Loading conversations…</p>
      {:else if !displayConversations.length}<p class="empty">{crmHandoffActive?'No verified conversation for this CRM handoff. Go back to CRM to select another lead.':'No WhatsApp conversations yet. Incoming messages will appear here.'}</p>
      {:else}
        {#if !filteredConversations.length}<p class="empty">{callbackNumber && searchTerm.trim() === callbackNumber ? 'No exact match in recent chats with these filters. Check Archived or clear search.' : 'No conversations match this search or filter.'}</p>{:else}
        {#each filteredConversations as item (item.id)}
          <div class="conversation-row" class:row-chosen={selected?.id===item.id}>
            <button class:chosen={selected?.id === item.id} class="conversation" aria-current={selected?.id===item.id?'true':undefined} onclick={() => openConversation(item)}>
              <span class="avatar" aria-hidden="true">{(conversationName(item)||'?').slice(0,1).toUpperCase()}</span>
              <span class="conversation-copy">
                <strong>{conversationName(item)}</strong>
                <small class="stamp">{relativeTime(item.lastMessageAt)}</small>
                <small class="preview">{item.lastMessagePreview || 'No messages'}</small>
                {#if item.unreadCount}<span class="unread">{item.unreadCount}</span>{/if}
              </span>
            </button>
            <button type="button" class="row-archive" onclick={() => toggleArchive(item)}
              aria-label={`${item.archived ? 'Unarchive' : 'Archive'} conversation with ${conversationName(item)}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M3 4h18v4H3zM5 8v12h14V8"/>
                <path d={item.archived ? 'M12 17v-6m-3 3 3-3 3 3' : 'M9 12h6'}/>
              </svg>
            </button>
          </div>
        {/each}
        {/if}
      {/if}
    </aside>
    <main class="thread">
      {#if crmHandoffNewThread}
        <div class="crm-wa-new-thread">{@render crmHandoffPicker()}</div>
      {:else if !selected}
        <div class="empty-thread"><span>✉</span><strong>Select a conversation</strong><p>Choose a customer on the left to view the message history.</p></div>
      {:else}
        <div class="thread-head" class:has-sales-desk={canOpenSalesDesk}><button class="mobile-back" type="button" onclick={closeConversation} disabled={crmHandoffSendBusy} aria-label="Back to conversations" title="Back to conversations">←</button><div class="thread-identity"><div class="thread-contact"><strong>{conversationName(selected)}</strong>{#if conversationName(selected)!==selected.waId}<small>+{selected.waId}</small>{/if}</div>{@render syncBadge()}</div>{#if canOpenSalesDesk}<button type="button" class="context-trigger sales-desk-trigger" disabled={!online||profileDirty} onclick={()=>void openSalesDesk()} aria-label="Open Sales Desk" title="Open Sales Desk">＋</button>{/if}<button type="button" class="context-trigger" bind:this={contextTrigger} onclick={()=>void openContext()} aria-label="Customer details" title="Customer details" aria-expanded={contextOpen} aria-controls="wa-customer-context"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="8" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/></svg></button><div class="thread-controls"><select class="assignment-select" disabled={currentRole==='cashier'} aria-label="Assign conversation" title={selected.assignedToName||'Unassigned'} value={selected.assignedToUid ?? ''} onchange={(event) => void assignConversation(event.currentTarget.value)}><option value="">Unassigned</option>{#each staffMembers as member}<option value={member.uid}>{member.name}</option>{/each}</select><select class="conversation-status-select" aria-label="Conversation status" value={selected.status??'open'} onchange={(event)=>void setConversationStatus(event.currentTarget.value)}><option value="open">Open</option><option value="pending">Pending</option><option value="resolved">Closed</option></select><span class="window-pill" class:window-expired={windowRemaining(selected) === 0} title="24-hour customer service window">{windowRemaining(selected) ? Math.floor(windowRemaining(selected)/3600000)+'h '+Math.floor(windowRemaining(selected)%3600000/60000)+'m left' : 'Window closed'}</span></div></div>
        <div class="message-viewport">
        <div class="messages" bind:this={messageList} onscroll={trackMessageScroll}>
          {#each messages as message, index (message.id)}
            {#if index === 0 || new Date(message.messageAt).toDateString() !== new Date(messages[index - 1].messageAt).toDateString()}<div class="date-divider"><span>{new Date(message.messageAt).toDateString() === new Date().toDateString() ? 'Today' : new Date(message.messageAt).toDateString() === new Date(Date.now()-86400000).toDateString() ? 'Yesterday' : new Date(message.messageAt).toLocaleDateString(undefined,{day:'2-digit',month:'short',year:'numeric'})}</span></div>{/if}
            <div class="bubble-row" class:outbound={message.direction === 'outbound'} class:grouped={index > 0 && messages[index-1].direction === message.direction && new Date(message.messageAt).toDateString() === new Date(messages[index-1].messageAt).toDateString()}>
              <article class="bubble" class:wa-unavailable={unavailableMessage(message)}>{#if receivedAttachment(message)}{#key selected.id+':'+message.id}<WhatsAppInboundAttachment conversationId={selected.id} {message}/>{/key}{:else}<p><WhatsAppMessageLinks text={messageDisplayText(message)}/></p>{#if sentTemplateDocument(message)}{#key selected.id+':'+message.id}<WhatsAppInboundAttachment conversationId={selected.id} {message}/>{/key}{/if}{/if}{#if unavailableMessage(message)}<span class="wa-unavailable-detail">{message.type === 'unsupported' ? 'WhatsApp marked this message type unsupported.' : 'Readable content is not available for this event.'} Ask the sender to resend as regular text.</span>{/if}{#each sentTemplateButtons(message) as label}<span class="sent-template-button">{label}</span>{/each}{#each sentInteractiveButtons(message) as label}<span class="sent-template-button interactive-history-button">{label}</span>{/each}{#if message.direction==='outbound'&&message.type==='interactive'&&!sentInteractiveButtons(message).length}<span class="template-history-label">Button details unavailable</span>{/if}{#if legacyTemplatePreview(message)}<span class="template-history-label">Current template preview · original text not stored</span>{/if}<small>{new Date(message.messageAt).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}{#if message.direction === 'outbound'} · {message.status === 'read' ? '✓✓' : message.status === 'delivered' ? '✓✓' : message.status === 'failed' ? '⚠ Retry' : '✓'}{/if}</small></article>
            </div>
          {/each}
          {#if threadLoading && !messages.length}<p class="empty" role="status">Loading recent messages…</p>{:else if !messages.length}<p class="empty">No messages in this conversation.</p>{/if}
        </div>
        {#if !followingLatest}<button type="button" class="latest-message" onclick={jumpToLatest} aria-label="Jump to latest message">↓ Latest</button>{/if}
        </div>
        
        {#if crmHandoffCurrentThread&&!crmHandoffOpenComposer}
          {@render crmHandoffPicker()}
        {:else}
        <form class="composer" onsubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
          {#if windowRemaining(selected)>0&&!crmHandoffActive}<WhatsAppMediaLibrary recipient={selected.waId} disabled={false} onSent={() => { void refreshSelectedMessages(); void loadInbox(); }} />{/if}
          {#if windowRemaining(selected) > 0&&!crmHandoffActive}<button type="button" class="icon-action template-secondary" onclick={sendTemplate} disabled={sending} title="Send approved template" aria-label="Send approved template">▤</button>{/if}
          {#if windowRemaining(selected) > 0}<div class="draft-wrap"><input aria-label="Message; type slash for quick replies" bind:value={draft} maxlength="4096" placeholder="Message…" />{#if matchingReplies.length}<div class="quick-replies">{#each matchingReplies as reply}<button type="button" onclick={() => insertQuickReply(reply.text)}><strong>{reply.trigger}</strong><small>{reply.text}</small></button>{/each}</div>{/if}</div><button class="icon-action send-action" type="submit" disabled={sending || !draft.trim()} title="Send message" aria-label="Send message">➤</button>{:else}<div class="closed-window-info"><strong>24h window closed</strong><small>Use an approved template</small></div><button type="button" class="icon-action template-action closed-template" onclick={sendTemplate} disabled={sending} title="Send approved template" aria-label="Send approved template">▤ <span>Send template</span></button>{/if}
        </form>
        {/if}
      {/if}
    </main>
    {#if salesDeskOpen&&selected&&canOpenSalesDesk}<dialog class="wa-sales-desk-dialog" bind:this={salesDeskDialog} aria-label="WhatsApp Sales Desk" oncancel={event=>event.preventDefault()}>{#key selected.id}<WhatsAppSalesDesk conversationId={selected.id} actorUid={currentUid} call={salesDeskCall} back={closeSalesDesk}/>{/key}</dialog>{/if}
    {#if templateManagerOpen}
      <div class="template-overlay" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) closeTemplatePicker(); }}>
        <section class="template-manager" role="dialog" aria-modal="true" aria-label="WhatsApp template manager">
          <header class="template-manager-head"><div><h2>WhatsApp templates</h2><p>Approved templates available to send to this customer.</p></div><button type="button" class="template-close" onclick={closeTemplatePicker} disabled={sending||chatConsentBusy} aria-label="Close">×</button></header>
          <div class="template-list-head"><h3>Approved templates</h3><div class="template-sync-actions"><span class="template-sync-status" role="status" title="Meta template events refresh the list when connected; 30-second automatic checks remain as backup">{templateSyncLabel}</span><button type="button" onclick={() => void loadWhatsAppTemplates()} disabled={templateLoading || !online} aria-label="Refresh approved templates" title="Refresh now">↻</button></div></div>
          <div class="template-list">
            {#if templateSendError}<p class="template-send-error" role="alert">{templateSendError}</p>{/if}
            {#if templateError}<p class="template-rejection" role="status">{templateError} Retrying automatically while open.</p>{/if}
            {#if templateLoading && !templateLoaded}<p>Loading templates…</p>
            {:else if selectedTemplate}
              <article class="template-attachment">
                <button type="button" class="template-change" onclick={()=>{resetTemplateDraft();templateSendError='';}} disabled={sending||chatConsentBusy}>← Choose another template</button>
                <strong>{selectedTemplate.name}</strong><small>To: {selected?conversationName(selected):''} · +{selected?.waId}</small>
                <p>{selectedTemplate.name===invoiceTemplate&&invoiceReview?.invoiceNo?selectedTemplate.body.replace('{{1}}',invoiceReview.invoiceNo):selectedTemplate.body}</p>
                {#if selectedTemplate.name===invoiceTemplate}
                  <label for="invoice-attachment">Attach invoice PDF</label>
                  {#if attachmentLoading}<p>Loading customer invoices…</p>
                  {:else if !attachmentInvoices.length}<p>No numbered invoices found for this verified customer.</p>
                  {:else}
                    <small>{attachmentInvoices.length} invoices · {invoiceAvailableCount} available to check</small>
                    <input type="search" aria-label="Search invoices" placeholder="Search invoice number or channel" bind:value={attachmentSearch} disabled={sending||chatConsentBusy} oninput={()=>{if(attachmentInvoiceId)void checkInvoiceAttachment('');}}/>
                    <select id="invoice-attachment" value={attachmentInvoiceId} onchange={reviewInvoiceSelection} disabled={sending||chatConsentBusy}>
                      <option value="">Select invoice</option>
                      {#each matchingInvoices as invoice (invoice.id)}<option value={invoice.id} disabled={invoice.state!=='available'}>{invoice.invoiceNo} · {orderChannel(invoice.channel??'')} · {orderDate(invoice.issuedAt)} · {invoice.state==='available'?'Check eligibility':invoice.state==='history-only'?'History only':displayStatus(invoice.state)}</option>{/each}
                    </select>
                    {#if !matchingInvoices.length}<small>No invoices match this search.</small>{/if}
                    {#if attachmentInvoices.some(i=>i.state==='history-only')}<small>Older and other ineligible invoices are shown for reference. Only verified eligible invoices can be attached and sent.</small>{/if}
                  {/if}
                  {#if invoiceReviewLoading}<small role="status">Checking invoice and permission…</small>
                  {:else if invoiceReview?.eligible}<small role="status" style="color:#276333;font-weight:700">✓ PDF ready: {invoiceReview.invoiceNo}</small>{#if invoiceReview.stockPending}<small>Stock fulfilment is pending. Sharing the paid invoice does not change stock.</small>{/if}
                  {:else if invoiceReview?.message}<p class="template-send-error" role="alert">{invoiceReview.message}</p>{/if}
                  {#if invoiceReview?.permissionCapture?.canRecord}
                    <div class="invoice-consent-card">
                      <strong>Record customer permission</strong>
                      <small>Ask the customer whether WELLWITH may send invoice PDFs on this WhatsApp number for 90 days. No marketing; they can opt out using STOP.</small>
                      <label for="invoice-consent-method">How did the customer agree?</label>
                      <select id="invoice-consent-method" bind:value={chatConsentMethod} disabled={chatConsentBusy} onchange={()=>{chatConsentRequestId='';}}><option value="">Choose method</option><option value="in_person">In person</option><option value="phone_call">Phone call</option></select>
                      <label class="invoice-consent-check"><input type="checkbox" bind:checked={chatConsentAttested} disabled={chatConsentBusy} />The customer explicitly said yes.</label>
                      <button type="button" class="invoice-consent-record" disabled={!chatConsentMethod||!chatConsentAttested||chatConsentBusy||sending||!online} onclick={()=>void recordChatInvoiceConsent()}>{chatConsentBusy?'Recording…':'Record permission'}</button>
                      <small>Recording permission does not send this invoice. Review and send it separately.</small>
                      {#if ['owner','super_admin','manager'].includes(currentRole)&&selected?.assignedToUid&&staffMembers.some(m=>m.uid===selected?.assignedToUid&&m.role==='telecaller')}
                        <button type="button" class="template-change" disabled={chatConsentBusy||sending||!online} onclick={()=>void confirmAssignedTelecaller()}>Confirm assigned telecaller</button>
                      {/if}
                    </div>
                  {:else if invoiceReview?.permissionCapture?.reason==='access'}
                    <small>Ask an owner or manager to record actual customer permission, or have them confirm your assignment to this conversation.</small>
                  {/if}
                  <small>The selected bill is checked before sending. Permission, STOP and duplicate protection apply.</small>
                {:else}
                  {#if acceptedMedia[selectedTemplate.headerFormat??'']}
                    <label for="template-media-file">Attach {selectedTemplate.headerFormat?.toLowerCase()}</label>
                    <input id="template-media-file" type="file" bind:this={templateImageInput} accept={acceptedMedia[selectedTemplate.headerFormat??''].accept} onchange={selectTemplateFile} disabled={sending} />
                    <small>{acceptedMedia[selectedTemplate.headerFormat??''].label}</small>
                    {#if templateFile}<small>Selected: {templateFile.name}</small>{/if}
                    {#if selectedTemplate.headerFormat==='IMAGE'}<SavedTemplateImagePicker selection={savedTemplateImage} resetToken={savedImageReset} disabled={sending} onChange={selectSavedTemplateImage}/>{/if}
                  {:else if selectedTemplate.headerFormat && selectedTemplate.headerFormat!=='TEXT'}<p>This header format is not supported.</p>{/if}
                  {#if (selectedTemplate.bodyVariableCount??0)<0}<p>This variable format is not supported.</p>{/if}
                  {#each templateValues as _,i}<label for={'template-variable-'+i}>Variable {i+1}</label><input id={'template-variable-'+i} bind:value={templateValues[i]} maxlength="250" disabled={sending} placeholder={'Enter value '+(i+1)} />{/each}
                {/if}
                <button type="button" class="template-confirm" disabled={!templateReady||sending||chatConsentBusy||templateSendUncertain||!online||!!templateError} onclick={()=>selectedTemplate&&void useWhatsAppTemplate(selectedTemplate,true)}>{sending?'Sending…':selectedTemplate.name===invoiceTemplate?'Attach & send invoice':'Send template'}</button>
              </article>
            {:else if !approvedTemplates.length}<p>No approved templates available.</p>
            {:else}{#each approvedTemplates as item (item.id || item.name)}
              <article class="template-card"><div><strong>{item.name}</strong><small>{item.category} · {item.language}</small><p>{item.body}</p></div>
                <div class="template-card-actions"><span class:approved={item.status === 'APPROVED'} class:rejected={item.status === 'REJECTED'}>{item.status}</span><button type="button" onclick={() => void prepareTemplate(item)} disabled={item.status !== 'APPROVED' || sending || templateSendUncertain || !online || !!templateError}>{item.name===invoiceTemplate?'Attach invoice':item.headerFormat&&item.headerFormat!=='TEXT'?'Attach & use':'Use'}</button></div></article>
            {/each}{/if}
          </div>
        </section>
      </div>
    {/if}
    {#if selected}<aside class="context-pane" id="wa-customer-context" aria-label="Customer details"><header class="context-header"><button type="button" class="context-back" bind:this={contextBack} onclick={()=>void closeContext()} aria-label="Back to chat">←</button><div><strong>Customer context</strong><small>WhatsApp: {selected.customerName || selected.waId}</small></div></header><nav class="context-subnav" aria-label="Customer context sections">{#each contextTabs as tab}<button type="button" aria-pressed={contextTab===tab.id} onclick={()=>contextTab=tab.id}>{tab.label}</button>{/each}</nav>
<section class="context-card" hidden={contextTab!=='lead'}>{#if canOpenSalesDesk}{#if profileOpen}{#key selected.id+':'+selected.waId+':'+currentUid+':'+currentRole+':'+(selected.assignedToUid??'')}<WhatsAppSalesDesk mode="profile" refreshHint={latestNativeFormId} conversationId={selected.id} actorUid={currentUid} suggestedName={selected.customerName||''} {online} call={salesDeskCall} back={()=>{profileOpen=false;profileDirty=false;}} onDirtyChange={(value)=>profileDirty=value} onSaved={()=>{crmRefreshVersion++;if(selected)void loadCustomerContext(selected.id,selected.waId)}}/>{/key}{:else}<small>{online?'Loading lead fields…':'Connect to the internet to load lead fields.'}</small>{/if}{:else}<small>Lead editing is unavailable for this role.</small>{/if}{#key selected.id+':'+selected.waId+':'+(selected.assignedToUid??'')+':'+currentUid+':'+crmRefreshVersion}<WhatsAppCrmContext conversationId={selected.id} actorUid={currentUid} visible={(!contextNarrow||contextOpen)&&contextTab==='lead'} {online}/>{/key}</section>
<section class="context-card" hidden={contextTab!=='orders'}><strong>Orders & ledger</strong>{#if canOpenSalesDesk}<button type="button" class="sales-desk-context" disabled={!online||profileDirty} onclick={()=>void openSalesDesk()}>＋ Create order</button>{#if profileDirty}<small>Save lead field changes first.</small>{/if}{/if}{#if contextLoading}<small role="status">Loading customer details…</small>{:else if contextError}<small role="alert">{contextError}</small><button type="button" onclick={()=>void loadCustomerContext(selected!.id,selected!.waId)}>Retry customer details</button>{:else if customerContext?.identityStatus==='review'}<small class="context-identity-hint" role="status">Customer identity needs review. Orders and ledger are hidden until the CRM match is verified.</small>{:else if customerContext?.identityStatus==='verified'&&customerContext.customer}<small>CRM customer · mobile verified</small><b>{customerContext.customer.name}</b><small>{historyRows.length} {customerContext.history?'orders & bills':'recent App Orders'} · newest first</small>{#if historyRows.length}<input aria-label="Search customer order history" placeholder="Search invoice, order or channel" bind:value={contextHistorySearch} oninput={()=>contextHistoryLimit=12}/>{#each matchingHistory.slice(0,contextHistoryLimit) as order (order.kind+':'+order.id)}<div class="context-order"><b>{order.invoiceNo || order.id.slice(0,8)}</b><small>{orderChannel(order.channel)} · {order.kind==='sale'?'Invoice':order.kind==='reorder'?'Request':'App order'} · {orderDate(order.createdAt)}</small><small>₹{order.total.toLocaleString('en-IN')} · {displayStatus(order.status)}{#if order.paymentStatus} · {displayStatus(order.paymentStatus)}{/if}</small></div>{/each}{#if !matchingHistory.length}<small>No orders match this search.</small>{/if}{#if matchingHistory.length>contextHistoryLimit}<button type="button" onclick={()=>contextHistoryLimit+=12}>Show more ({matchingHistory.length-contextHistoryLimit} remaining)</button>{/if}{:else}<small>No customer orders found.</small>{/if}<small>Outstanding: ₹{customerContext.ledger.outstanding.toLocaleString('en-IN')}<br/>Customer credit: ₹{customerContext.ledger.customerCredit.toLocaleString('en-IN')}</small>{:else}<small>No matching customer record found.</small>{/if}<button type="button" onclick={() => window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'appOrders'}}))}>Open App Orders ↗</button><button type="button" onclick={() => window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'customerLedger'}}))}>Customer Ledger ↗</button><small>Open App Orders for dispatch. Tracking messages and reorder from past items are not connected here.</small></section>
<section class="context-card" hidden={contextTab!=='payments'}><strong>Payment records</strong>{#if contextLoading}<small>Loading customer details…</small>{:else if customerContext?.identityStatus==='verified'&&customerContext.customer}{#each historyRows.filter(o=>o.paymentStatus).slice(0,12) as order (order.kind+':'+order.id)}<div class="context-order"><b>{order.invoiceNo||order.id.slice(0,8)}</b><small>Order total ₹{order.total.toLocaleString('en-IN')} · {displayStatus(order.paymentStatus)}</small></div>{:else}<small>No payment status recorded in available orders.</small>{/each}{:else}<small>Verify customer identity to see payment records.</small>{/if}<small>Live Razorpay transactions, payment links, reminders and receipts are not connected to this conversation panel.</small><button type="button" onclick={()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'appOrders'}}))}>Open App Orders ↗</button></section>
<section class="context-card" hidden={contextTab!=='automation'}><strong>Conversation automations</strong>{#if contextTab==='automation'&&(!contextNarrow||contextOpen)}{#key selected.id+':'+currentUid+':'+(selected.assignedToUid??'')}<WhatsAppConversationAutomation conversationId={selected.id} actorUid={currentUid} {online} chooseTemplate={sendTemplate}/>{/key}{/if}</section>
<section><strong>Tags</strong><div class="context-tags">{#each ['Reorder Due','VIP','Support'] as tag}<label class="tag-option"><input type="checkbox" checked={selectedTags.includes(tag)} onchange={(event) => { selectedTags = event.currentTarget.checked ? [...selectedTags, tag] : selectedTags.filter(value => value !== tag); void saveTags(); }}/><span>{tag}</span></label>{/each}</div></section><section class="team-notes"><header><strong>Internal team notes</strong><small>Visible to authorized WhatsApp staff · private from customers</small></header><div class="note-list">{#each notes as note (note.id)}<article class="internal-note"><p>{note.text}</p><small>{note.authorName} · {relativeTime(note.createdAt)}{note.editedAt ? ' · edited' : ''}</small></article>{/each}</div><form class="note-composer" onsubmit={(event) => { event.preventDefault(); void saveNote(); }}><input bind:value={noteDraft} maxlength="4000" placeholder="Leave handoff context for the team…"/><button type="submit" class="icon-action" disabled={!noteDraft.trim()} title="Add note" aria-label="Add note">＋</button></form></section></aside>{/if}
  </div>

</section>

<style>
  /* Compact, explicit CRM handoff. No synthetic chat is opened before verification. */
  .crm-wa-handoff-notice,.crm-wa-picker{display:grid;gap:7px;min-width:0;background:#f5f9f5;border:1px solid #d7e4da;color:#294a36;border-radius:10px;padding:9px;font-size:12px}
  .crm-wa-handoff-notice{margin:0 0 7px;flex:0 0 auto}
  .crm-wa-handoff-notice p,.crm-wa-picker p{margin:0;line-height:1.4;overflow-wrap:anywhere}
  .crm-wa-handoff-notice>div,.crm-wa-picker-head{display:flex;gap:5px;align-items:center;justify-content:space-between;flex-wrap:wrap}
  .crm-wa-picker{flex:0 0 auto;max-height:min(46dvh,400px);overflow:auto;margin:5px 6px 7px}
  .crm-wa-new-thread{display:grid;align-content:start;overflow:auto;min-height:0;flex:1 1 auto;padding:8px}
  .crm-wa-new-thread .crm-wa-picker{max-height:none}
  .crm-wa-picker-head>div{display:grid;gap:2px;min-width:0}
  .crm-wa-picker small{font-size:11px;color:#607468;line-height:1.3;overflow-wrap:anywhere}
  .crm-wa-picker label{display:grid;gap:4px;font-weight:750;font-size:12px}
  .crm-wa-picker select{width:100%;min-width:0;min-height:44px;border:1px solid #d7e4da;border-radius:8px;background:#fff;color:#294a36;padding:7px 8px;font:inherit;font-size:14px}
  .crm-wa-preview{background:#fff;border:1px solid #dce7de;padding:8px;border-radius:8px;display:grid;gap:4px;min-width:0}
  .crm-wa-preview p{white-space:pre-wrap;overflow-wrap:anywhere}
  .crm-wa-secondary,.crm-wa-send{min-height:44px;min-width:44px;padding:6px 10px;border:1px solid #d7e4da;border-radius:8px;background:#fff;color:#315d45;font:inherit;font-weight:750;cursor:pointer}
  .crm-wa-send{background:#315d45;color:white;border-color:#315d45}
  .crm-wa-secondary:disabled,.crm-wa-send:disabled{opacity:.55;cursor:default}
  .crm-wa-error{color:#9b3024}.crm-wa-confirmed{color:#315d45;font-weight:750}
  @media(max-width:760px){.crm-wa-picker{padding:6px;margin:4px;max-height:46dvh}.crm-wa-picker select{font-size:16px}.crm-wa-new-thread{padding:3px}.crm-wa-handoff-notice{padding:6px}.crm-wa-handoff-notice>div{justify-content:flex-start}}
  .sales-desk-trigger{font-size:20px;font-weight:650}.context-pane .sales-desk-context{min-height:38px;background:#315c3b;color:white;font-weight:700;text-align:center}.wa-sales-desk-dialog{border:0;border-radius:16px;padding:0;background:#f3f6f1;width:min(100%,500px);max-width:100%;max-height:90dvh;overflow:auto;overscroll-behavior:contain}.wa-sales-desk-dialog::backdrop{background:rgba(22,39,28,.48)}@media(max-width:600px){.wa-sales-desk-dialog{width:100%;height:100dvh;max-height:100dvh;max-width:100%;margin:0;border-radius:0}}
  .icon-action{width:38px;height:38px;min-width:38px;display:inline-grid;place-items:center;border:1px solid #d9e5d8;border-radius:9px;background:#f7faf5;color:#315238;padding:0;font-size:17px;font-weight:700;cursor:pointer}.icon-action:hover{background:#eaf2e7;border-color:#b9cdb3}.icon-action:disabled{opacity:.5;cursor:default}.send-action{background:#344b35;color:#fff;border-color:#344b35}.send-action:hover{background:#263b28}.wa-page{padding:clamp(16px,3vw,30px);color:var(--text,#17211b);min-height:100%;box-sizing:border-box;}.wa-header{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:20px}.wa-title-row{display:flex;align-items:center;gap:10px;min-width:0}.wa-back{width:30px;height:30px;flex:0 0 30px;display:grid;place-items:center;border:1px solid #d9e5d8;border-radius:8px;background:#f7faf5;color:#315238;font-size:17px;line-height:1;padding:0;cursor:pointer}.wa-back:hover{background:#eaf2e7;border-color:#b9cdb3}.header-actions{display:flex;align-items:center;gap:8px;flex:0 0 auto}.notification-toggle{border:1px solid #d9e5d8;border-radius:9px;background:#f4f8f2;color:#315238;padding:10px 12px;font-weight:650;font-size:12px;cursor:pointer}.notification-toggle:disabled{opacity:.6;cursor:wait}.dev-menu{position:relative;font-size:12px}.dev-menu summary{cursor:pointer;border:1px solid #d9e5d8;border-radius:9px;padding:10px 12px}.dev-menu .refresh{position:absolute;right:0;top:100%;z-index:20;white-space:nowrap}.row-archive{font-size:14px;color:#7b8678;padding:4px}.window-expired{color:#b42318!important;font-weight:700}.team-notes{flex:0 0 auto;max-height:180px;overflow:auto;border-top:1px solid #e7e4d6;background:#fff9df;padding:9px 13px}.team-notes header{display:flex;justify-content:space-between;gap:8px;font-size:12px}.team-notes header small,.internal-note small{font-size:10px;color:#80744f}.note-list{display:grid;gap:5px;margin:7px 0}.internal-note{background:#fffdf2;border:1px solid #eee4b8;border-radius:7px;padding:6px 8px}.internal-note p{margin:0 0 3px;font-size:12px;white-space:pre-wrap}.note-composer{display:flex;gap:6px}.note-composer input{min-width:0;flex:1;border:1px solid #e7dfbd;border-radius:7px;padding:7px;font:inherit;font-size:12px}.note-composer button{border:0;border-radius:7px;background:#6c633d;color:white;padding:7px 10px;font-size:11px}.template-action{background:#315d38!important}.eyebrow{font-size:11px;letter-spacing:.12em;color:#687b65;font-weight:700;margin:0 0 6px}.wa-header h1{font-size:26px;margin:0}.sub{color:#718071;margin:6px 0 0;font-size:13px}.refresh,.composer button{border:0;border-radius:9px;background:#344b35;color:white;padding:10px 16px;font-weight:650;cursor:pointer}.workspace{display:grid;grid-template-columns:minmax(240px,300px) minmax(0,1fr) 260px;height:calc(100dvh - 220px);min-height:500px;max-height:900px;border:1px solid #dfe6dd;border-radius:14px;overflow:hidden;background:#fff}.conversation-list{border-right:1px solid #e3e9e1;overflow:auto}.context-pane{border-left:1px solid #e3e9e1;background:#fbfcfa;padding:13px;overflow:auto;display:grid;align-content:start;gap:14px}.context-pane header{font-size:13px}.context-pane section{display:grid;gap:7px;font-size:12px}.context-pane select{border:1px solid #dfe6dd;border-radius:7px;padding:8px;background:white}.context-pane button{border:1px solid #dfe6dd;border-radius:7px;padding:7px;background:white;text-align:left;font-size:11px;color:#344b35}.context-pane small{font-size:10px;color:#748071}.tag-option{display:flex;gap:7px;align-items:center;font-size:11px}.list-title,.thread-head{padding:15px 17px;border-bottom:1px solid #e8ede7;display:flex;justify-content:space-between;align-items:center}.list-title span{color:#728071;font-size:12px}.list-tools{padding:11px 12px;border-bottom:1px solid #edf0eb;display:grid;gap:9px}.conversation-search{width:100%;box-sizing:border-box;border:1px solid #dfe6dd;border-radius:9px;padding:10px 11px;font:inherit;font-size:12px}.filter-tabs{display:flex;gap:6px}.filter-tabs button{border:1px solid #e2e8df;background:#fff;color:#687667;border-radius:20px;padding:5px 11px;font-size:11px;cursor:pointer}.filter-tabs button.active{background:#eaf2e7;border-color:#d3e2cf;color:#315238;font-weight:700}.conversation{width:100%;display:flex;align-items:center;gap:11px;text-align:left;padding:13px;border:0;border-bottom:1px solid #f0f2ef;background:white;cursor:pointer;color:inherit}.conversation.chosen{background:#f0f5ed}.avatar{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:#e6eddf;color:#344b35;font-weight:700;flex:none}.conversation-copy{display:grid;gap:4px;min-width:0;flex:1}.conversation-copy strong,.thread-head strong{font-size:13px}.conversation-copy small,.thread-head small{font-size:11px;color:#778276;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.unread{background:#3e6844;color:white;border-radius:20px;padding:2px 7px;font-size:11px}.thread{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden}.thread-head{align-items:center}.thread-head div{display:grid;gap:4px}.thread-head>span{font-size:11px;color:#758171}.messages{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:22px;background:#f6f8f4}.date-divider{display:flex;align-items:center;justify-content:center;margin:14px 0;color:#788477;font-size:10px}.date-divider span{background:#e9eee6;border-radius:12px;padding:4px 10px}.bubble-row{display:flex;margin:4px 0}.bubble-row.grouped{margin-top:1px}.bubble{padding:7px 10px}.bubble p{margin-bottom:4px}.draft-wrap{position:relative;display:flex;flex:1;min-width:0}.draft-wrap input{width:100%}.quick-replies{position:absolute;bottom:calc(100% + 8px);left:0;right:0;background:white;border:1px solid #dfe6dd;border-radius:9px;box-shadow:0 8px 22px #17211b20;padding:5px;z-index:30;display:grid}.quick-replies button{background:white;color:#26382a;border:0;text-align:left;padding:7px;display:grid;gap:3px}.quick-replies small{font-size:10px;color:#748071}.template-secondary{white-space:nowrap;border:1px solid #d9e1d6;background:#f7faf5;color:#344b35;border-radius:9px;padding:9px 10px;font-size:11px}.context-order{display:grid;gap:2px;border-bottom:1px solid #e8ede7;padding:4px 0}.context-order b{font-size:11px}.bubble-row.outbound{justify-content:flex-end}.bubble{max-width:min(78%,520px);background:white;border:1px solid #e3e9e1;border-radius:12px 12px 12px 3px;padding:10px 12px;box-shadow:0 1px 2px #1a2a1a0a}.outbound .bubble{background:#e8f3e5;border-color:#d9e9d5;border-radius:12px 12px 3px 12px}.bubble p{margin:0 0 7px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.bubble small{font-size:10px;color:#758171}.composer{display:flex;flex:0 0 auto;gap:9px;padding:14px;border-top:1px solid #e5eae3;background:#fff;position:sticky;bottom:0;z-index:2}.composer input{min-width:0;flex:1;border:1px solid #d9e1d6;border-radius:9px;padding:11px 12px;font:inherit}.composer button:disabled,.refresh:disabled{opacity:.55;cursor:default}.empty{padding:18px;color:#788477;font-size:13px}.empty-thread{margin:auto;text-align:center;color:#718071}.empty-thread span{font-size:30px}.empty-thread strong{display:block;color:#26382a;margin-top:10px}.empty-thread p{font-size:13px}.alert{padding:10px 13px;border-radius:9px;margin:10px 0;font-size:13px}.error{background:#fff0ed;color:#9b3024}.footnote{font-size:11px;color:#7b8678;margin-top:12px}@media(max-width:760px){:global(.page-content:has(.wa-page)){min-height:0!important;height:auto!important;flex:1 1 0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;overscroll-behavior:none!important;padding:6px 10px 0!important}.wa-page{height:100%;min-height:0;max-height:100%;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;overscroll-behavior:none;padding:0}.wa-header{flex:0 0 auto;display:flex;flex-direction:column;align-items:stretch;gap:5px;margin:0 0 6px}.wa-header>div:first-child{min-width:0}.eyebrow{display:none}.wa-header h1{font-size:16px;line-height:1.15;white-space:nowrap}.sub{display:none}.header-actions{display:flex;flex-direction:row;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:4px}.header-actions button{font-size:9px;padding:5px 7px;border-radius:7px;white-space:nowrap}.alert{flex:0 0 auto;max-height:34px;overflow:auto;padding:5px 8px;margin:3px 0;font-size:10px;line-height:1.2}.workspace{display:flex;flex:1 1 0;flex-direction:column;width:100%;min-height:0;height:auto;max-height:none;box-sizing:border-box;overflow:hidden}.conversation-list{height:100%;max-height:none;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;border:0}.workspace.mobile-thread-open .conversation-list{display:none}.thread{display:none;flex:1 1 0;min-height:0;height:auto;overflow:hidden}.context-pane{display:none}.workspace.mobile-thread-open .thread{display:flex}.workspace.mobile-thread-open .context-pane{display:none}.thread-head{flex:0 0 auto;display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-rows:auto auto;align-items:center;column-gap:8px;row-gap:7px;padding:9px 12px}.thread-head>.mobile-back{grid-column:1;grid-row:1;white-space:nowrap}.thread-head>div{grid-column:2;grid-row:1;min-width:0}.thread-head>div strong,.thread-head>div small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.thread-head>select{grid-column:1;grid-row:2;width:100%;min-width:0}.thread-head>span{grid-column:2;grid-row:2;justify-self:start;white-space:nowrap}.mobile-back{display:inline-flex;align-items:center;gap:4px;flex:none;border:0;background:#edf3e9;color:#344b35;border-radius:8px;padding:8px 10px;font:inherit;font-size:12px;font-weight:700}.thread-head>span{font-size:10px}.messages{flex:1 1 0;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:12px}.composer{display:flex!important;position:relative;box-sizing:border-box;width:auto;min-height:58px;gap:7px;padding:8px 9px;border:1px solid #dfe6dd;border-radius:12px;background:#fff;z-index:1000;box-shadow:0 3px 18px #1a2a1a24}.composer input{display:block;min-width:0;flex:1 1 auto;font-size:16px;padding:10px 11px}.composer button{display:block;flex:0 0 auto;padding:10px 14px}.footnote{display:none}}@media(min-width:761px){.mobile-back{display:none}}@media(max-width:1050px){.workspace{grid-template-columns:minmax(230px,280px) minmax(0,1fr)}.context-pane{display:none}}

  /* Desktop/laptop WhatsApp layout corrections */
  .wa-page{padding-top:clamp(22px,2.5vw,34px)}
  .wa-header{padding-top:4px}
  .workspace{grid-template-columns:minmax(220px,280px) minmax(320px,1fr) minmax(220px,250px);min-height:520px}
  .thread{min-width:0;min-height:0;height:100%}
  .filter-tabs{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  .filter-tabs button{flex:0 0 auto;white-space:nowrap;word-break:normal;overflow-wrap:normal;min-width:max-content}
  .messages{flex:1 1 0;min-height:280px;overflow-y:auto;overscroll-behavior:contain}
  .team-notes{min-width:0;display:grid;gap:7px;border:1px solid #eee4b8;border-radius:9px;background:#fff9df;padding:9px;overflow:visible}.team-notes header{display:grid;gap:3px}.note-list{display:grid;gap:5px;max-height:150px;overflow-y:auto;margin:0}.note-composer{display:flex;gap:6px;min-width:0}.note-composer input{min-width:0;width:0;flex:1 1 auto}.note-composer button{white-space:nowrap;flex:0 0 auto}
  .note-list{max-height:38px;overflow-y:auto;margin:4px 0}
  .internal-note{padding:4px 7px}
  .internal-note p{font-size:11px;margin:0 0 2px}
  .note-composer input{padding:6px 8px}
  .note-composer button{white-space:nowrap;flex:0 0 auto}
  .composer{display:flex;flex:0 0 auto;flex-wrap:wrap;align-items:center;gap:6px;padding:8px;min-height:52px;height:auto;position:relative;}.composer:has(.template-action){flex-wrap:nowrap}.composer:has(.template-action) .media-open{padding:8px 9px;font-size:11px}.composer:has(.template-action) .template-action{padding:8px 9px;font-size:11px;min-width:0}
  .composer>*{min-width:0;flex:0 0 auto}
  .composer .media-entry{flex:0 0 auto;min-width:max-content}
  .composer .media-open,.composer button{white-space:nowrap;word-break:normal;overflow-wrap:normal;flex:0 0 auto;min-height:38px}
  .composer .draft-wrap{flex:1 1 160px;min-width:140px}
  .composer .draft-wrap input{min-width:0;width:100%;box-sizing:border-box}
  .composer .template-action{flex:0 0 auto;min-width:max-content}
  .row-archive{display:inline-grid;place-items:center;flex:0 0 28px;width:28px;height:28px;min-width:28px;box-sizing:border-box;border:1px solid #e1e8df;border-radius:7px;background:#f8faf7;color:#526450;font-size:17px;line-height:1;padding:0;cursor:pointer}
  .row-archive:hover,.row-archive:focus-visible{background:#eaf2e7;border-color:#b9cdb3;outline:2px solid transparent}
  .empty-thread{flex:1 1 auto;min-height:280px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:32px;text-align:center;box-sizing:border-box}
  .empty-thread strong{margin-top:0}
  .empty-thread p{margin:0;max-width:340px;line-height:1.5}
  @media(max-width:1200px) and (min-width:761px){.workspace{grid-template-columns:minmax(205px,240px) minmax(300px,1fr) minmax(205px,225px)}}
  @media(max-width:1050px) and (min-width:761px){.workspace{grid-template-columns:minmax(220px,270px) minmax(320px,1fr)}.context-pane{display:none}}
  @media(max-width:760px){.wa-page{padding-top:0}.workspace{min-height:0}.messages{min-height:0;flex:1 1 0}.team-notes{max-height:100px}.composer>*{flex:0 0 auto}.composer .draft-wrap{flex:1 1 130px}}



  /* WhatsApp inbox visual refinement */
  .wa-page{background:#f5f7f3;padding:14px!important;gap:10px}
  .wa-header{margin:0!important;padding:2px 2px 8px!important;align-items:center}
  .wa-header h1{font-size:22px;letter-spacing:-.025em;color:#1d2d21}
  .workspace{height:auto!important;max-height:none!important;min-height:0!important;flex:1 1 auto;grid-template-columns:minmax(230px,270px) minmax(0,1fr) minmax(225px,260px)!important;border:1px solid #e1e8df;border-radius:14px;box-shadow:0 4px 18px #2030200a;background:#fff}
  .conversation-list,.thread,.context-pane{min-height:0}
  .list-title{padding:17px 16px 13px}
  .list-title strong,.context-pane>header strong{font-size:14px;letter-spacing:-.01em}
  .list-tools{padding:10px 12px 13px;gap:10px}
  .conversation-search{height:40px;border-radius:11px;background:#fbfcfa}
  .filter-tabs{gap:6px}
  .filter-tabs button{padding:7px 11px;border-radius:999px;font-size:11px}
  .conversation{padding:13px 12px;min-height:76px;transition:background .15s ease}
  .conversation:hover{background:#f7faf5}
  .conversation.chosen{background:#edf5ea;box-shadow:inset 3px 0 #527b4e}
  .conversation-copy strong{font-size:13px;color:#26372a}
  .conversation-copy small{line-height:1.35}
  .thread{background:#fff}
  .thread-head{min-height:58px;padding:10px 14px;gap:12px;background:#fff}
  .thread-head>div{min-width:0;flex:1}
  .thread-head>div strong{font-size:14px}
  .thread-head select{max-width:170px;border:1px solid #e0e7dd;border-radius:9px;padding:8px 10px;background:#fbfcfa}
  .thread-head>span{white-space:nowrap}
  .mobile-back{display:inline-grid!important;place-items:center;width:30px;height:30px;min-width:30px;padding:0!important;border:1px solid #e0e7dd!important;border-radius:8px!important;background:#f7faf5!important;color:#344b35!important;font-size:17px!important;line-height:1;cursor:pointer}
  .mobile-back:hover{background:#eaf2e7!important;border-color:#c8d8c2!important}
  .messages{background:#f4f7f2;padding:22px 24px}
  .bubble-row{width:100%;align-items:flex-end;margin:7px 0}
  .bubble{width:fit-content;min-width:38px;max-width:min(76%,620px);padding:10px 13px;border-radius:14px 14px 14px 4px;box-shadow:0 1px 3px #1a2a1a0d}
  .outbound .bubble{border-radius:14px 14px 4px 14px}
  .bubble p{font-size:13px;line-height:1.5}
  .bubble small{display:block;text-align:right;margin-top:4px}
  .composer{flex-wrap:nowrap!important;gap:8px!important;padding:10px!important;border-top:1px solid #e8ede6!important;background:#fff!important}
  .composer .media-entry{flex:0 0 40px!important;min-width:40px!important}
  .composer .media-open{width:40px;height:40px;display:grid;place-items:center;padding:0!important;border-radius:11px!important;font-size:0!important;background:#f0f5ed!important;color:#315238!important;border:1px solid #dce7d8!important}
  .composer .media-open::before{content:"＋";font-size:24px;font-weight:400;line-height:1}
  .composer .draft-wrap{flex:1 1 auto!important;min-width:80px!important}
  .composer .draft-wrap input{height:42px;border-radius:11px;background:#fbfcfa;padding:10px 13px}
  .composer .icon-action{width:40px;height:40px;min-width:40px;border-radius:11px}
  .composer .send-action{font-size:18px}
  .context-pane{padding:15px!important;gap:15px!important;background:#fcfdfa!important}
  .context-pane section{padding-bottom:12px;border-bottom:1px solid #edf1eb;gap:8px}
  .context-pane section:last-child{border-bottom:0}
  .context-pane section>strong{font-size:12px;color:#344536}
  .context-pane select{min-height:38px;border-radius:9px}
  .context-pane button{border-radius:9px;padding:9px 10px}
  .team-notes{max-height:220px;border-radius:11px!important}
  .note-composer button{width:36px;height:36px;min-width:36px;display:grid;place-items:center;padding:0!important}
  @media(max-width:1050px){.workspace{grid-template-columns:minmax(220px,260px) minmax(0,1fr)!important}}
  @media(max-width:760px){
   .wa-page.reading .wa-header,.list-title{display:none}
   :global(.app-frame.whatsapp-focus) .wa-page{
     position:fixed;top:var(--visible-top,0px);left:0;height:var(--visible-height,100dvh);
     padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)!important;
     gap:0;background:white;
   }
   .wa-header{flex-direction:row;gap:4px;padding:2px 14px 2px 4px!important}
   .wa-title-row{gap:3px}
   .wa-header .wa-title-row h1{font-size:18px}
   .wa-back{flex-basis:44px;height:44px;border:none;background:none;font-size:22px}
   .wa-header .mobile-count{display:block;background:#edf2e7;color:#38532d;border-radius:16px;padding:4px 10px;font-size:13px;font-weight:650}
   .workspace{border:0;border-radius:0}
   .list-tools{grid-template-columns:minmax(0,1fr);padding:6px 12px 4px;gap:4px}
   .conversation-search{height:44px;font-size:16px;background:#f5f7f3}
   .filter-tabs{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;gap:4px}
   .filter-tabs button{height:44px;font-size:13px;color:#425342;border:none;border-radius:12px;background:#f3f5f0}
   .filter-tabs button.active{background:#395735;color:white}
   .thread-head{grid-template-columns:44px minmax(0,1fr) auto;padding:4px 10px;gap:2px 8px}
   .thread-head>.mobile-back{width:44px;height:44px;font-size:20px!important}
   .thread-head>div{grid-column:2/-1}
   .thread-head>select{grid-column:1/3;max-width:none;height:44px;font-size:16px}
   .thread-head>span{grid-column:3;font-size:12px;color:#475a40}
   .messages{padding:10px 12px}
   .bubble p{font-size:15px}
   .composer{gap:5px!important;padding:6px!important;box-shadow:none;border-radius:0}
   .composer .icon-action,.composer :global(.media-open){width:44px;height:44px;padding:0}
   .composer .draft-wrap input{height:44px}
   .alert{font-size:13px;max-height:20vh}
  }

  .mobile-count{display:none}
  .header-meta{display:flex;align-items:center;gap:6px;flex:none}
  .wa-title-row{flex:1;min-width:0}
  .wa-title-row>div{min-width:0}
  .wa-header h1{overflow:hidden;text-overflow:ellipsis}
  .thread-head>.thread-identity{display:flex;align-items:center;gap:6px;min-width:0}
  .thread-contact{flex:1;min-width:0}
  .thread-contact strong,.thread-contact small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sync-indicator{flex:none;display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:650;color:#53665b;line-height:16px;white-space:nowrap}
  .sync-dot{flex:none;width:6px;height:6px;border-radius:50%;background:#879784}
  .sync-indicator.live{color:#21743f}.sync-indicator.live .sync-dot{background:#279c50}
  .sync-indicator.retrying{color:#9b5d18}.sync-indicator.retrying .sync-dot{background:#d18b38}
  .sync-short{display:none}
  @media(max-width:760px){
    .sync-full{display:none}
    .sync-short{display:inline}
    .sync-indicator{font-size:10px;gap:3px}
    .thread-head>.thread-identity{grid-column:2/-1}
    .wa-header .mobile-count{padding:3px 7px;font-size:12px;white-space:nowrap}
    .header-meta{gap:5px}
  }
  .conversation-row{display:flex;align-items:center;border-bottom:1px solid #ebefe9}
  .conversation-row .conversation{min-width:0;flex:1;gap:8px;padding:9px 2px 9px 10px;min-height:66px;border:0}
  .conversation-copy{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:3px 6px}
  .conversation-copy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px}
  .conversation-copy small{font-size:13px;color:#536451}
  .conversation-copy .stamp{font-size:12px;justify-self:end}
  .conversation-copy .preview:last-child{grid-column:1/-1}
  .unread{justify-self:end;font-size:12px}
  .conversation-row .row-archive{flex-basis:44px;height:44px;background:transparent;border:none}
  .conversation-row .row-archive:hover{background:#edf2e8}
  .wa-page :is(button,summary,input,select):focus-visible{outline:2px solid #58783e;outline-offset:-3px}
  .filter-tabs button.active:focus-visible{outline-color:#fff}

  .template-overlay{position:fixed;inset:0;z-index:2000;background:#17211b80;display:grid;place-items:center;padding:18px}
  .template-manager{width:min(760px,96vw);max-height:min(88dvh,850px);overflow:auto;background:#fff;border:1px solid #dfe6dd;border-radius:16px;padding:20px;box-shadow:0 20px 60px #0003;color:#243327;display:grid;gap:16px}
  .template-manager-head,.template-list-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
  .template-manager h2{margin:0;font-size:20px}.template-manager h3{margin:0;font-size:14px}.template-manager p{margin:4px 0 0;color:#748071;font-size:12px}
  .template-close{border:0;background:#f1f4ef;border-radius:9px;width:34px;height:34px;font-size:22px}
  .template-create{display:grid;gap:10px;background:#f8faf6;border:1px solid #e5ebe2;border-radius:12px;padding:14px}
  .template-form-grid{display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px}
  .template-manager label{display:grid;gap:5px;font-size:11px;font-weight:650;color:#4b5a4d}
  .template-manager input,.template-manager select,.template-manager textarea{width:100%;box-sizing:border-box;border:1px solid #d9e1d6;border-radius:8px;padding:9px;background:#fff;font:inherit;font-size:12px;color:#243327}
  .template-manager small{font-size:10px;color:#748071}
  .template-submit,.template-card-actions button{border:0;border-radius:8px;background:#344b35;color:#fff;padding:9px 12px;font-weight:650;font-size:11px;justify-self:start}
  .template-submit:disabled{opacity:.5}.template-list-head button{border:1px solid #dfe6dd;border-radius:8px;background:#fff;padding:7px 10px;color:#344b35}
  .sent-template-button{display:block;margin-top:4px;border-top:1px solid #b5d3bc;padding:5px;text-align:center;font-size:11px;color:#276b46}
  .wa-send-toast{position:fixed;z-index:1200;bottom:calc(86px + env(safe-area-inset-bottom, 0px));left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;box-sizing:border-box;width:max-content;max-width:calc(100vw - 28px);padding:8px 10px;border:1px solid #c4dfc0;border-radius:12px;background:#edf7eb;color:#315f35;box-shadow:0 3px 14px #17211b26;font-size:12px;line-height:1.3}
  .wa-send-toast button{border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:18px;padding:0 4px;line-height:1}
  .template-history-label{display:block;margin-top:3px;font-size:9px;line-height:1.3;color:#667765;font-style:italic}
  .template-send-error{margin:0;padding:8px 10px;border-radius:8px;background:#fdf0ed;color:#952e20;font-size:12px;line-height:1.35}
  .template-sync-actions{display:flex;align-items:center;gap:6px}.template-sync-status{font-size:10px;font-weight:650;color:#526553;white-space:nowrap}.template-list-head .template-sync-actions button{min-height:34px;min-width:34px;padding:3px 6px;font-size:16px}
  .invoice-consent-card{display:grid;gap:9px;padding:11px;border:1px solid #d8e6d5;border-radius:10px;background:#f5f8f2;min-width:0}.invoice-consent-card strong{font-size:13px;color:#315238}.invoice-consent-card .invoice-consent-check{display:flex;align-items:center;gap:9px;line-height:1.4}.invoice-consent-card .invoice-consent-check input{width:20px;height:20px;flex:none;margin:0;accent-color:#315238}.invoice-consent-record{background:#315238;color:white;border:0;border-radius:9px;padding:11px;font-weight:700}.invoice-consent-record:disabled{opacity:.5}
  .template-attachment{display:grid;gap:10px;padding:12px;border:1px solid #e5ebe2;border-radius:10px;min-width:0}.template-attachment p{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:13px}.template-attachment small{font-size:12px;color:#687468;overflow-wrap:anywhere}.template-attachment input,.template-attachment select{width:100%;min-width:0;box-sizing:border-box;font:inherit;padding:9px;border:1px solid #d9e5d8;border-radius:8px;background:#fff}.template-attachment label{font-size:12px;font-weight:700}.template-attachment .template-confirm{background:#315238;color:white;padding:12px;border:0;border-radius:9px;font-weight:700}.template-attachment .template-change{justify-self:start;background:transparent;border:0;color:#315238;font-weight:700;padding:5px}.template-attachment button:disabled{opacity:.5}
  .template-list{display:grid;gap:8px}.template-card{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;border:1px solid #e5ebe2;border-radius:10px;padding:11px}
  .template-card>div:first-child{min-width:0}.template-card strong{font-size:12px}.template-card small{display:block;color:#748071;font-size:10px;margin-top:3px}.template-card p{white-space:pre-wrap;line-height:1.4;color:#344536;font-size:12px;margin-top:7px}
  .template-card-actions{display:grid;justify-items:end;gap:8px;flex:none}.template-card-actions span{font-size:10px;font-weight:700;background:#f1f3ef;color:#697468;border-radius:20px;padding:5px 8px}.template-card-actions span.approved{background:#e8f4e5;color:#276333}.template-card-actions span.rejected{background:#fff0ed;color:#a33}
  .template-card-actions button:disabled{opacity:.4}.template-rejection{color:#a33!important}
  @media(max-width:620px){.template-manager{padding:13px}.template-form-grid{grid-template-columns:1fr}.template-card{flex-direction:column}.template-card-actions{display:flex;align-items:center;justify-items:start}.template-card-actions button{justify-self:auto}}
  /* Compact message timeline and explicit latest-message navigation. */
  .message-viewport{position:relative;flex:1 1 0;min-height:0;display:flex;flex-direction:column;overflow:hidden}
  .message-viewport .messages{min-height:0;flex:1 1 0;overflow-y:auto;overflow-anchor:none}
  .latest-message{position:absolute;right:14px;bottom:12px;z-index:3;min-height:44px;padding:0 14px;border:1px solid #d8e4d5;border-radius:999px;background:#fff;color:#315238;box-shadow:0 2px 9px #1a2a1a18;font-weight:650;cursor:pointer}
  .bubble-row{margin:3px 0}
  .bubble-row.grouped{margin-top:1px}
  .bubble{padding:7px 10px;border-radius:11px 11px 11px 4px}
  .outbound .bubble{border-radius:11px 11px 4px 11px}
  .bubble p{display:inline;margin:0;line-height:1.35}
  .bubble small{display:inline-block;margin:0 0 0 8px;white-space:nowrap;font-size:10px;vertical-align:baseline}
  @media(max-width:760px){
    .thread-head{min-height:0;padding:3px 8px;gap:2px 7px}
    .thread-head>div strong{font-size:15px}
    .thread-head>div small{font-size:11px}
    .thread-head>select{font-size:14px}
    .thread-head>span{font-size:11px}
    .message-viewport .messages{padding:8px 10px}
    .bubble{max-width:82%;padding:7px 9px}
    .bubble p{font-size:15px}
    .composer .draft-wrap input{padding:8px 10px}
  }
  .bubble.wa-unavailable{border-style:dashed;max-width:min(88%,420px)}
  .wa-unavailable-detail{display:block;color:#526457;font-size:11px;line-height:1.45;margin:4px 0;white-space:normal;overflow-wrap:break-word}
  .context-trigger,.context-back{display:none}
  .context-header>div{display:grid;gap:3px;min-width:0}.context-header>div strong,.context-header>div small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  @media(max-width:1050px){
    .thread-head>.context-trigger,.context-header>.context-back{display:grid;place-items:center;flex:0 0 44px;width:44px;height:44px;min-width:44px;border:1px solid #d9e5d8;border-radius:10px;background:#f5f8f3;color:#315238;cursor:pointer;padding:0;font-size:20px}
    .workspace.context-open .thread{display:none}
    .workspace.context-open .context-pane{display:grid;align-content:start;min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:12px;background:#fbfcfa;border:0}
    .context-header{display:flex;align-items:center;gap:10px;position:sticky;top:0;z-index:3;background:#fbfcfa;padding:4px 0 8px;border-bottom:1px solid #e1e8dd}
    .context-header>div{flex:1}.context-pane section{background:white;border:1px solid #dce5da;border-radius:12px;padding:12px}
    .context-pane section strong{font-size:14px}.context-pane section small{font-size:12px}.context-pane .tag-option{font-size:13px;min-height:32px}.context-pane section button{min-height:40px;font-size:12px}.context-pane section input,.context-pane section select{font-size:16px}
    .context-pane .team-notes{max-height:none}
  }
  @media(max-width:760px){
    .thread-head>.thread-identity{grid-column:2;grid-row:1}
    .thread-head>.context-trigger{grid-column:3;grid-row:1;justify-self:end}
    .workspace.context-open.mobile-thread-open .context-pane{display:grid;flex:1 1 auto;min-height:0;width:100%;box-sizing:border-box}
    .workspace.context-open.mobile-thread-open .thread{display:none}
  }
  .context-pane .context-tags{display:flex;flex-wrap:wrap;align-items:center;gap:7px;min-width:0}
  .context-pane .context-tags .tag-option{display:inline-flex;flex:0 0 auto;align-items:center;justify-content:flex-start;gap:7px;min-width:0;width:auto;min-height:36px;padding:6px 10px;border:1px solid #dce5da;border-radius:999px;background:#f7faf5;color:#344b35;white-space:nowrap;word-break:normal;font-size:12px;line-height:1.2;cursor:pointer}
  .context-pane .context-tags .tag-option>input[type=checkbox]{appearance:auto;flex:0 0 17px;width:17px!important;height:17px!important;min-width:17px!important;min-height:17px!important;max-width:17px!important;max-height:17px!important;margin:0!important;padding:0!important;accent-color:#315d38}
  .context-pane .context-tags .tag-option span{white-space:nowrap;word-break:normal;overflow-wrap:normal}
  .context-order{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere;padding:7px 0;border-bottom:1px solid #edf1eb}.context-pane input[aria-label='Search customer order history']{width:100%;min-width:0}.context-pane .context-identity-hint{padding:7px 9px;background:#fff5df;border-radius:8px;color:#775c23;line-height:1.4}
  @media(max-width:1050px){.context-pane .context-tags .tag-option{min-height:44px;font-size:13px}}
  .thread-head>.sales-desk-trigger{display:inline-grid;place-items:center;width:36px;height:36px;min-width:36px;flex:none;border:1px solid #d9e5d8;border-radius:9px;background:#f5f8f3;color:#315238;cursor:pointer;padding:0}
  @media(max-width:767px){.thread-head.has-sales-desk{grid-template-columns:44px minmax(0,1fr) 44px 44px;column-gap:4px}.thread-head.has-sales-desk>.sales-desk-trigger{grid-column:3;grid-row:1;width:44px;height:44px;min-width:44px}.thread-head.has-sales-desk>.context-trigger:not(.sales-desk-trigger){grid-column:4;grid-row:1}.thread-head.has-sales-desk>span{grid-column:3/5}}
  /* Compact conversation controls; preserve the existing responsive message viewport. */
  .thread-head .window-pill{min-width:0;max-width:100%;justify-self:end;background:#edf4ec;color:#326345;border-radius:999px;padding:5px 8px;font-size:11px;line-height:1.3;white-space:nowrap}
  .thread-head .window-pill.window-expired{background:#fff0e9;color:#a23e2c}
  .thread-contact strong{font-size:15px;line-height:1.25}
  .thread-contact small{font-size:11px;line-height:1.25;margin-top:2px}
  .closed-window-info{flex:1 1 0;min-width:0;padding-left:4px;display:grid;gap:2px;color:#425f4a}
  .closed-window-info strong{font-size:12px;line-height:1.2}.closed-window-info small{font-size:10px;color:#6b7d6c;line-height:1.2}
  .composer:has(.closed-template) .closed-template{display:inline-flex!important;justify-content:center;align-items:center;gap:6px;height:44px;width:auto!important;min-width:0!important;padding:0 12px!important;font-size:13px!important;flex:0 0 auto!important;background:#315d45;color:#fff;border-color:#315d45}
  .composer .closed-template span{font-size:12px;display:inline}
  .bubble{max-width:min(85%,480px);overflow-wrap:anywhere}.bubble>p{white-space:pre-wrap;line-height:1.42}
  .bubble>small{display:block;text-align:right;line-height:1.25;margin-top:4px}
  @media(max-width:760px){
    .thread-head{padding:4px 7px;gap:3px 5px}
    .thread-head>select{height:38px!important;min-height:38px!important;padding:5px 8px;font-size:13px!important;min-width:0}
    .thread-head .window-pill{font-size:11px!important;line-height:1.2}
    .thread-head>.thread-identity{gap:4px}.thread-contact strong{font-size:14px}.thread-contact small{font-size:11px}
    .messages{padding:8px 9px}.bubble{max-width:86%}.bubble p{font-size:14px}
  }
  /* A narrow desktop thread must not shrink the customer identity to zero.
     Keep name/actions on row one and assignment/window on row two. */
  @media(min-width:761px) and (max-width:1400px){
    .thread-head{display:grid;grid-template-columns:minmax(0,1fr) auto auto;grid-template-rows:auto auto;gap:4px 7px;padding:7px 10px}
    .thread-head>.thread-identity{grid-column:1;grid-row:1;min-width:0}
    .thread-head>.sales-desk-trigger{grid-column:2;grid-row:1}
    .thread-head>.context-trigger:not(.sales-desk-trigger){grid-column:3;grid-row:1}
    .thread-head>select{grid-column:1;grid-row:2;width:100%;max-width:none;min-width:0;height:34px;padding:5px 8px}
    .thread-head>.window-pill{grid-column:2/4;grid-row:2;white-space:nowrap;min-width:max-content}
  }
  /* Keep the native assignment picker compact rather than spanning the second row. */
  .thread-head .assignment-select{box-sizing:border-box;width:fit-content;max-width:156px;min-width:0;height:32px;min-height:32px;justify-self:start;border-radius:999px;border:1px solid #d9e5d8;background:#f5f8f3;color:#315238;font-size:12px;font-weight:650;padding:3px 8px;text-overflow:ellipsis;cursor:pointer}
  .thread-head .assignment-select:disabled{cursor:default;color:#637465;opacity:1}
  @media(max-width:760px){
    .thread-head .assignment-select{width:132px;max-width:100%;height:32px!important;min-height:32px!important;font-size:12px!important;padding:3px 8px}
    .thread-head .window-pill{justify-self:end}
  }
  @media(min-width:761px) and (max-width:1400px){
    .thread-head .assignment-select{width:156px;max-width:100%;height:32px;min-height:32px}
  }

  /* Compact customer communication workspace; existing narrow-pane transitions remain unchanged. */
  @media(min-width:1051px){.workspace{grid-template-columns:minmax(0,26fr) minmax(0,42fr) minmax(0,32fr)!important}}
  .filter-tabs{display:flex!important;flex-wrap:nowrap!important;min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:thin;gap:5px}
  .filter-tabs button{flex:none;white-space:nowrap}
  .conversation-row.row-chosen{background:#e5f1e5;box-shadow:inset 3px 0 #527b4e}
  .conversation-row.row-chosen .conversation{background:transparent!important;box-shadow:none!important}
  .conversation-row.row-chosen .row-archive{background:transparent}
  .conversation-copy strong,.conversation-copy .preview{min-width:0;white-space:normal!important;overflow-wrap:anywhere;overflow:visible;text-overflow:clip}
  .conversation-copy .stamp{white-space:nowrap}
  @media(hover:hover) and (pointer:fine){.row-archive{opacity:0}.conversation-row:hover .row-archive,.conversation-row:focus-within .row-archive,.row-archive:focus-visible{opacity:1}}
  @media(hover:none),(pointer:coarse){.row-archive{min-width:44px;min-height:44px}}
  .thread-head,.thread-head.has-sales-desk{display:grid!important;grid-template-columns:44px minmax(0,1fr) auto auto!important;grid-template-rows:auto auto!important;gap:5px!important;min-width:0}
  .thread-head>.mobile-back{grid-column:1;grid-row:1}
  .thread-head>.thread-identity{grid-column:2;grid-row:1;min-width:0}
  .thread-head>.sales-desk-trigger{grid-column:3;grid-row:1}
  .thread-head>.context-trigger:not(.sales-desk-trigger){grid-column:4;grid-row:1}
  .thread-head>.thread-controls{display:flex!important;grid-column:1/-1!important;grid-row:2!important;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}
  .thread-controls .assignment-select{max-width:132px;width:132px;min-width:0;height:32px!important;min-height:32px!important}
  .conversation-status-select{font:inherit;font-size:11px;min-height:31px;max-width:88px;border:1px solid #d4e1d5;border-radius:8px;background:#fff;color:#253c2b;padding:4px}
  .outbound .bubble>small{text-align:right;padding-right:4px;padding-bottom:3px}.interactive-history-button{pointer-events:none;user-select:text}
  .context-pane{min-width:0;gap:9px!important;padding:10px!important}
  .context-subnav{display:flex;flex:0 0 auto;flex-wrap:nowrap;align-items:center;min-height:42px;min-width:0;overflow-x:auto;gap:5px;scrollbar-width:thin;padding:0 0 4px}
  .context-subnav button{flex:none;white-space:nowrap;border:1px solid #d5e2d6;border-radius:8px;background:white;padding:5px 9px;min-height:36px;font:inherit;font-size:12px;font-weight:650}
  .context-subnav button[aria-pressed=true]{background:#27633e;color:white;border-color:#27633e}
  .context-pane [hidden]{display:none!important}
  .context-pane .context-card{min-width:0;gap:7px;overflow-wrap:anywhere}
  .context-pane :global(.profile-only.sales-desk){padding:0!important;border:0!important;background:transparent!important;min-width:0}
  @media(max-width:760px){.context-subnav{min-height:50px}.context-subnav button{min-height:44px}}
</style>
