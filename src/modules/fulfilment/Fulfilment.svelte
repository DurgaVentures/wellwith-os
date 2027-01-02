<script lang="ts">
  import { tick, onDestroy, untrack } from 'svelte';
  import { INDIA_POST_LABEL_CONFIG, normalizeArticle, isIndiaPostCourier, findDuplicateArticle, labelReady, createLabelModel, combineA4Labels, buildLabelPdf, labelPrintDocument, buildBulkLabelModels, buildBulkLabelPdf, bulkLabelPrintDocument, labelSvg } from './indiaPostLabel.mjs';
  import { takeLabelTarget } from './dispatchLabelNavigation.mjs';
  import { dispatchSaveFields, dispatchSaveDisposition, rtoComparable } from './dispatchSaveContract.mjs';
  import RecordPager from '../shared/RecordPager.svelte';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, limit, query, where, serverTimestamp, Timestamp, runTransaction } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';

  let {embedded=false,saleId='',mode='details',expectedInvoiceNo='',orderSource,onClose,onChanged,onScanRequested}: {embedded?:boolean;saleId?:string;mode?:'details'|'scan'|'bulk';expectedInvoiceNo?:string;orderSource?:'pos'|'app';onClose?:()=>void;onScanRequested?:()=>void;onChanged?:(receipt?:{saleId:string;trackingNumber:string;status:'dispatched'})=>void|Promise<void>}=$props();
  let standaloneScan=$state(false);
  const scanMode=$derived((embedded&&mode==='scan')||standaloneScan);
  let scanReceipt=$state(false),scanLabelReady=$state(false);
  type Sale = {
    id: string; invoiceNo: string; channel: string; status: string; paymentMode: string; source?:string; sourceOrderId?:string; sourcePaymentId?:string;
    customerName: string; customerMobile: string; customerAlternateMobile: string; customerAddress: string; deliveryCallingMobile?:string; orderContactDeclared?:boolean;
    shippingAddress: string; shippingCity: string; shippingState: string; shippingPincode: string; shippingPostOffice: string;
    shippingPostOfficeType: string; shippingPostOfficeDeliveryStatus: string; shippingPostOfficeCircle: string;
    shippingPostOfficeRegion: string; shippingPostOfficeDivision: string;
    total: number; saleDate: string; createdAt?: unknown;
  };
  type DispatchRecord = {
    id: string; saleId: string; invoiceNo: string; recipientName: string; recipientMobile: string; sourceOrderId?:string; sourceType?:string;
    addressLine: string; city: string; state: string; pincode: string; postOffice: string;
    postOfficeType: string; postOfficeDeliveryStatus: string; postOfficeCircle: string; postOfficeRegion: string; postOfficeDivision: string;
    courier: string; trackingNumber: string; status: string; codAmount: number; shippingCharge: number;
    notes: string; rtoReason: string; rtoStatus: string; rtoTrackingNumber: string; rtoReceivedCondition: string; rtoStockDisposition: string; rtoRemarks: string; rtoUpdatedAt?: unknown; createdAt?: unknown; updatedAt?: unknown;
  };

  const statuses = [
    { value: 'pending', label: 'Pending' }, { value: 'packed', label: 'Packed' },
    { value: 'dispatched', label: 'Dispatched' }, { value: 'in_transit', label: 'In transit' },
    { value: 'delivered', label: 'Delivered' }, { value: 'returned', label: 'Returned' },
    { value: 'cancelled', label: 'Cancelled' }
  ];
  type DispatchEvent = { id:string; type:'status'|'communication'; status?:string; previousStatus?:string|null; message?:string; actorName:string; createdAt?:unknown; channel?:string; courier?:string; trackingNumber?:string };
  let eventHistory = $state<Record<string, DispatchEvent[]>>({});
  let historyLoaded=$state<Record<string,boolean>>({}),historyLoading=$state<Record<string,boolean>>({}),historyErrors=$state<Record<string,string>>({});
  let listGeneration=$state(0);let destroyed=false;
  let sales = $state<Sale[]>([]);
  let records = $state<Record<string, DispatchRecord>>({});
  let loading = $state(true); let saving = $state(false); let authorized = $state(false);
  let page=$state(1);const pageSize=12;
  let error = $state(''); let notice = $state(''); let search = $state(''); let filter = $state('all');
  let selected = $state<Sale | null>(null); let draft = $state<DispatchRecord | null>(null);
  // Only sheet presentation state; the existing saved shipment remains authoritative.
  let addressEditing=$state(false),openedDraftFingerprint=$state('');
  const hasUnsavedEdits=$derived(!!draft&&JSON.stringify(draft)!==openedDraftFingerprint);
  const shipmentSteps=[{key:'pending',label:'To pack'},{key:'packed',label:'Packed'},{key:'dispatched',label:'Dispatched'},{key:'delivered',label:'Delivered'}];
  const stepIndex=(status:string)=>shipmentSteps.findIndex(step=>step.key===(status==='in_transit'?'dispatched':status));
  const savedShipmentStage=$derived(selected?records[selected.id]?.status??'pending':'pending');
  const canOpenScan=$derived(savedShipmentStage==='packed'&&(!embedded||!!onScanRequested));
  function openSheetScan(){if(!canOpenScan||saving||hasUnsavedEdits)return;if(embedded)onScanRequested?.();else startStandaloneDispatch();}
  let cameraOpen = $state(false); let cameraError = $state(''); let videoElement = $state<HTMLVideoElement>(); let cameraStream: MediaStream | null = null; let scanEpoch=0; let scannerControls: {stop:()=>void}|null=null; let confirmedTracking=$state(''); let scanOpening=$state(false);
  let labelLayout=$state<'full'|'boxed'>('boxed');let labelPlacement=$state<'left'|'right'|'two'|'a5'>('left');let secondSaleId=$state('');let secondConfirmed=$state('');
  let bulkLayout=$state<'full'|'boxed'>('boxed');let bulkOpen=$state(false),bulkSearch=$state(''),bulkSelected=$state<Record<string,string>>({}),oddSide=$state<'left'|'right'>('left'),bulkError=$state(''),bulkReview=$state(false),bulkBusy=$state(false),bulkReviewAt=0,previewPage=$state(0);
  const bulkEligible=$derived(sales.filter(s=>{const r=records[s.id];return !!r&&s.status==='completed'&&s.channel==='online'&&isIndiaPostCourier(r.courier)&&!!normalizeArticle(r.trackingNumber).value&&!['returned','cancelled'].includes(r.status)&&!findDuplicateArticle(records,s.id,r.trackingNumber);}));
  const bulkVisible=$derived(bulkEligible.filter(s=>[s.invoiceNo,s.customerName,records[s.id].trackingNumber].join(' ').toLowerCase().includes(bulkSearch.trim().toLowerCase())));
  const bulkCount=$derived(Object.keys(bulkSelected).length);
  const bulkFingerprint=(r:Partial<DispatchRecord>)=>JSON.stringify([r.trackingNumber,r.invoiceNo,r.saleId,r.recipientName,r.recipientMobile,r.addressLine,r.city,r.state,r.pincode,r.postOffice,r.courier].map(v=>String(v??'')).concat([String(Number(r.codAmount??0)),String(r.status??'pending')]));
  function openBulk(){bulkOpen=true;bulkSearch='';bulkSelected={};bulkError='';bulkReview=false;previewPage=0;}
  function toggleBulk(s:Sale,checked:boolean){bulkReview=false;bulkError='';const next={...bulkSelected};if(!checked)delete next[s.id];else if(Object.keys(next).length>=50){bulkError='Print at most 50 stickers per PDF.';return;}else next[s.id]=bulkFingerprint(records[s.id]);bulkSelected=next;}
  function bulkModels(){
    if(isTelecaller||!authorized||auth?.currentUser?.uid!==currentUid)throw Error('Sign in with an authorized dispatch account.');
    const selectedRows=Object.keys(bulkSelected).map(id=>{const sale=bulkEligible.find(s=>s.id===id),saved=records[id];if(!sale||!saved||bulkSelected[id]!==bulkFingerprint(saved))throw Error('A selected dispatch record changed. Reselect and reconfirm the sticker.');return {saved,sale,confirmed:normalizeArticle(saved.trackingNumber).value};});
    return buildBulkLabelModels(selectedRows,oddSide,bulkLayout);
  }
  const bulkPreview=$derived.by(()=>{if(!bulkReview)return '';try{return labelSvg(bulkModels()[previewPage]);}catch{return '';}});
  async function reviewBulk(){
    if(bulkBusy||!db||!currentUid)return;
    bulkError='';bulkReview=false;bulkBusy=true;const uid=currentUid,selection=JSON.stringify(bulkSelected),ids=Object.keys(bulkSelected),reviewOddSide=oddSide,reviewLayout=bulkLayout;
    try{
      bulkModels();
      const firestore=db;
      for(let offset=0;offset<ids.length;offset+=5){
        await Promise.all(ids.slice(offset,offset+5).map(async id=>{
          const article=normalizeArticle(records[id]?.trackingNumber).value,sale=sales.find(row=>row.id===id);
          if(!article||!sale)throw Error('A selected article is no longer valid.');
          const [dispatchDoc,saleDoc,articleDocs]=await Promise.all([getDocFromServer(doc(firestore,'dispatchOrders',id)),getDocFromServer(doc(firestore,'sales',id)),getDocsFromServer(query(collection(firestore,'dispatchOrders'),where('trackingNumber','==',article)))]);
          if(!dispatchDoc.exists()||!saleDoc.exists()||bulkSelected[id]!==bulkFingerprint(dispatchDoc.data())||saleDoc.data().status!=='completed'||saleDoc.data().channel!=='online'||saleDoc.data().invoiceNo!==records[id]?.invoiceNo||String(saleDoc.data().paymentMode??'')!==sale.paymentMode||Number(saleDoc.data().total??0)!==sale.total||articleDocs.docs.length!==1||articleDocs.docs[0].id!==id)throw Error('A selected order or saved article changed or is duplicated on the server. Refresh and compare the original sticker again.');
        }));
      }
      if(!bulkOpen||currentUid!==uid||auth?.currentUser?.uid!==uid||selection!==JSON.stringify(bulkSelected)||reviewOddSide!==oddSide||reviewLayout!==bulkLayout)throw Error('Selection changed. Review the labels again.');
      bulkModels();previewPage=0;bulkReviewAt=Date.now();bulkReview=true;
    }catch(e){bulkError=e instanceof Error?e.message:'Unable to review labels.';}finally{bulkBusy=false;}
  }
  function bulkReviewFresh(){if(!bulkReview)return false;if(Date.now()-bulkReviewAt>120000){bulkReview=false;bulkError='Review the selected stickers again to refresh the saved details.';return false;}return true;}
  function printBulk(){bulkError='';if(!bulkReviewFresh())return;try{const models=bulkModels(),preview=window.open('','_blank');if(!preview)throw Error('Allow pop-ups or download the PDF.');preview.document.open();preview.document.write(bulkLabelPrintDocument(models));preview.document.close();}catch(e){bulkError=e instanceof Error?e.message:'Unable to print labels.';}}
  function downloadBulk(){bulkError='';if(!bulkReviewFresh())return;try{const models=bulkModels();let bytes:Uint8Array;try{bytes=buildBulkLabelPdf(models);}catch(e){if(e instanceof Error&&e.message==='Unicode print rendering required.'){printBulk();return;}throw e;}
    const file=new File([new Uint8Array(bytes)],'India-Post-'+bulkCount+'-labels.pdf',{type:'application/pdf'}),url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=file.name;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){bulkError=e instanceof Error?e.message:'Unable to download labels.';}}
  const pendingPreparations=new Map<string,{requestId:string;message:string;uid:string}>();
  const activePreparations=new Set<string>();
  let currentUid = ''; let currentRole = $state<AppRole | null>(null);
  const isTelecaller = $derived(currentRole === 'telecaller');
  function eventDate(value: unknown) {
    let date: Date | null = null;
    if (value && typeof value === 'object' && 'toDate' in value && typeof (value as {toDate?:unknown}).toDate === 'function') {
      date = (value as {toDate:()=>Date}).toDate();
    } else if (value && typeof value === 'object' && 'seconds' in value) {
      date = new Date(Number((value as {seconds:number}).seconds) * 1000);
    }
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleString('en-IN', { dateStyle:'medium', timeStyle:'short' }) : 'Time unavailable';
  }
  const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n || 0));
  const dateLabel = (s: Sale) => s.saleDate || '—';
  const statusLabel = (s: Sale) => statuses.find(x => x.value === displayStatus(s))?.label ?? displayStatus(s);
  function trackingUrl(_s: Sale) { return ''; }
  async function copyTrackingNumber(s: Sale) {
    const trackingNumber = records[s.id]?.trackingNumber?.trim();
    if (!trackingNumber) return;
    try {
      await navigator.clipboard.writeText(trackingNumber);
      notice = `Tracking number copied: ${trackingNumber}`;
      error = '';
    } catch {
      error = 'Clipboard access was blocked. Select and copy the tracking number manually.';
    }
  }
  function customerUpdateMessage(s: Sale) {
    const r = records[s.id];
    const status = displayStatus(s);
    const labels: Record<string, string> = {
      pending: 'Your order is being prepared',
      packed: 'Your order has been packed and is awaiting dispatch',
      dispatched: 'Your order has been dispatched',
      in_transit: 'Your order is in transit',
      delivered: 'Your order is marked as delivered',
      returned: 'Your shipment is marked as returned; our team will assist you',
      cancelled: 'Your order has been cancelled'
    };
    const tracking = r?.trackingNumber ? `\nCourier: ${r.courier || 'Courier'}\nConsignment number: ${r.trackingNumber}${trackingUrl(s) ? `\nTrack shipment: ${trackingUrl(s)}` : ''}` : '';
    return `Hello ${s.customerName || 'Customer'},\n\nWellwith order update: ${s.invoiceNo}\n${labels[status] || statusLabel(s)}.${tracking}\n\nFor assistance, please reply to this message.`;
  }
  function whatsAppUrl(s: Sale) {
    // New declared delivery contacts are for calling/courier, not proof of
    // WhatsApp identity. Never create a full-detail manual link for them.
    if(s.orderContactDeclared)return '';
    const phone = (records[s.id]?.recipientMobile || s.customerMobile || '').replace(/\D/g, '');
    if (!phone) return '';
    return `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(customerUpdateMessage(s))}`;
  }
  const displayStatus = (s: Sale) => records[s.id]?.status ?? 'pending';
  async function recordWhatsAppPrepared(sale: Sale) {
    if (sale.orderContactDeclared || !functions || !currentUid || !authorized || loading || auth?.currentUser?.uid!==currentUid || !isTelecaller || activePreparations.has(sale.id)) return;
    const operator=currentUid,message=customerUpdateMessage(sale),generation=listGeneration;
    let pending=pendingPreparations.get(sale.id);
    if(pending && pending.uid!==operator){pendingPreparations.delete(sale.id);pending=undefined;}
    if(pending && pending.message!==message){error='An earlier preparation may have been recorded. Refresh the order history before preparing changed text.';return;}
    if(!pending){pending={requestId:crypto.randomUUID(),message,uid:operator};pendingPreparations.set(sale.id,pending);}
    activePreparations.add(sale.id);
    try {
      const result=await httpsCallable(functions,'recordDispatchCommunication')({saleId:sale.id,requestId:pending.requestId,expectedMessage:message});
      const receipt=result.data as {id?:string;prepared?:boolean};
      if(!receipt?.id||!receipt.prepared)throw new Error('Preparation could not be confirmed.');
      pendingPreparations.delete(sale.id);
      if(!isCurrentList(generation,operator)||!isTelecaller)return;
      const history=eventHistory[sale.id]??[];
      if(!history.some(item=>item.id===receipt.id))eventHistory={...eventHistory,[sale.id]:[
        {id:receipt.id,type:'communication',channel:'whatsapp',message:'WhatsApp update prepared · '+statusLabel(sale),actorName:auth?.currentUser?.displayName||'Telecaller'},
        ...history
      ]};
    } catch(e) {
      const code=String((e as {code?:string})?.code??'');
      if(/invalid-argument|permission-denied|unauthenticated|failed-precondition|not-found/.test(code))pendingPreparations.delete(sale.id);
      if(isCurrentList(generation,operator)&&isTelecaller)error=e instanceof Error?'Unable to record customer update: '+e.message:'Unable to record customer update.';
    } finally {activePreparations.delete(sale.id);}
  }
  const queued = $derived(sales.filter(s => s.status === 'completed'));
  const filtered = $derived(queued.filter(s => {
    const r = records[s.id]; const term = search.trim().toLowerCase();
    const matches = !term || [s.invoiceNo, s.customerName, s.customerMobile, s.customerAddress, s.shippingPostOffice, r?.trackingNumber ?? ''].join(' ').toLowerCase().includes(term);
    const status=r?.status??'pending';
    return matches && (filter === 'all' || (filter === 'rto' ? status === 'returned' : filter==='preparing'?['pending','packed'].includes(status):filter==='on_route'?['dispatched','in_transit'].includes(status):filter==='other'?!statuses.some(item=>item.value===status):status===filter));
  }));
  const currentPage=$derived(Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize))));
  const visibleOrders=$derived(filtered.slice((currentPage-1)*pageSize,currentPage*pageSize));
  const rtoCount = $derived(queued.filter(s => displayStatus(s) === 'returned').length);
  const dispatchedCount = $derived(queued.filter(s => ['dispatched','in_transit'].includes(displayStatus(s))).length);
  const pendingCount = $derived(queued.filter(s => ['pending','packed'].includes(displayStatus(s))).length);
  const deliveredCount = $derived(queued.filter(s => displayStatus(s) === 'delivered').length);
  const cancelledCount=$derived(queued.filter(s=>displayStatus(s)==='cancelled').length);
  const otherCount=$derived(queued.length-pendingCount-dispatchedCount-deliveredCount-rtoCount-cancelledCount);
  const metricChips=$derived([{key:'all',label:'All orders',count:queued.length},{key:'preparing',label:'Pending / packed',count:pendingCount},{key:'on_route',label:'On route',count:dispatchedCount},{key:'delivered',label:'Delivered',count:deliveredCount},{key:'rto',label:'RTO',count:rtoCount},{key:'cancelled',label:'Cancelled',count:cancelledCount},...(otherCount>0?[{key:'other',label:'Other',count:otherCount}]:[])]);
  function filterDispatch(key:string){filter=key;page=1;}


  let shipmentHistoryOpen=$state(false),shipmentHistoryBusy=$state(false),shipmentHistoryReady=$state(false),shipmentHistoryError=$state(''),shipmentHistory=$state<DispatchEvent[]>([]);
  let historyEpoch=0;
  function resetShipmentHistory(){historyEpoch++;shipmentHistoryOpen=false;shipmentHistoryBusy=false;shipmentHistoryReady=false;shipmentHistoryError='';shipmentHistory=[];}
  async function loadShipmentHistory(){
    if(!selected||!db||!authorized||isTelecaller||!currentUid||auth?.currentUser?.uid!==currentUid||shipmentHistoryBusy||shipmentHistoryReady)return;
    const uid=currentUid,id=selected.id,generation=listGeneration,epoch=historyEpoch,firestore=db;
    const valid=()=>isCurrentList(generation,uid)&&authorized&&!isTelecaller&&selected?.id===id&&historyEpoch===epoch;
    shipmentHistoryBusy=true;shipmentHistoryError='';
    try{
      const {orderBy}=await import('firebase/firestore');
      if(!valid())return;
      const snap=await getDocsFromServer(query(collection(firestore,'dispatchOrders',id,'statusHistory'),orderBy('createdAt','desc'),limit(50)));
      if(!valid())return;
      if(snap.metadata.fromCache||snap.metadata.hasPendingWrites)throw Error('Shipment history could not be verified from the server.');
      shipmentHistory=snap.docs.map(d=>({id:d.id,...(d.data() as Omit<DispatchEvent,'id'>),type:'status' as const}));shipmentHistoryReady=true;
    }catch{if(valid())shipmentHistoryError='Shipment history unavailable. Retry.';}
    finally{if(valid())shipmentHistoryBusy=false;}
  }
  function isCurrentList(generation:number,uid:string){
    return !destroyed&&generation===listGeneration&&auth?.currentUser?.uid===uid;
  }
  // Only the telecaller activity list consumes event history. Keep the existing
  // status/actor-scoped full history query for each visible order, but do not
  // put it on the list's critical path or read unused histories for other roles.
  async function loadVisibleHistory(saleId:string){
    const uid=currentUid,generation=listGeneration,firestore=db;
    if(!firestore||!uid||!authorized||!isTelecaller||loading||!isCurrentList(generation,uid)||!visibleOrders.some(s=>s.id===saleId)||historyLoading[saleId]||historyLoaded[saleId])return;
    historyLoading={...historyLoading,[saleId]:true};historyErrors={...historyErrors,[saleId]:''};
    try{
      const [historySnap,communicationSnap]=await Promise.all([
        getDocs(collection(firestore,'dispatchOrders',saleId,'statusHistory')),
        getDocs(query(collection(firestore,'dispatchOrders',saleId,'communicationLog'),where('actorUid','==',uid)))
      ]);
      if(!isCurrentList(generation,uid)||!authorized||!isTelecaller)return;
      const history:DispatchEvent[]=[
        ...historySnap.docs.map(d=>({id:d.id,...(d.data() as Omit<DispatchEvent,'id'>),type:'status' as const})),
        ...communicationSnap.docs.map(d=>({id:d.id,...(d.data() as Omit<DispatchEvent,'id'>),type:'communication' as const}))
      ].sort((a,b)=>((b.createdAt as {seconds?:number}|undefined)?.seconds??0)-((a.createdAt as {seconds?:number}|undefined)?.seconds??0));
      // A WhatsApp preparation may finish while these reads are in flight.
      // Keep its existing optimistic row until a persisted matching event is read.
      const optimistic=(eventHistory[saleId]??[]).filter(e=>!history.some(h=>h.id===e.id));
      eventHistory={...eventHistory,[saleId]:[...optimistic,...history]};
      historyLoaded={...historyLoaded,[saleId]:true};
    }catch{
      if(isCurrentList(generation,uid)&&authorized&&isTelecaller)historyErrors={...historyErrors,[saleId]:'History unavailable. Retry.'};
    }finally{
      if(isCurrentList(generation,uid)&&authorized&&isTelecaller)historyLoading={...historyLoading,[saleId]:false};
    }
  }
  $effect(()=>{
    if(!authorized||loading||!isTelecaller)return;
    const visibleIds=visibleOrders.map(s=>s.id);
    untrack(()=>{for(const id of visibleIds)void loadVisibleHistory(id);});
  });

  async function load() {
    const generation=++listGeneration;
    loading = true; error = ''; notice = '';
    eventHistory={};historyLoaded={};historyLoading={};historyErrors={};resetShipmentHistory();
    const firestore = db; const user = auth?.currentUser;
    if (!firestore || !user) { authorized = false; currentUid='';currentRole=null;sales=[];records={};loading = false; error = 'Sign in with an active Dispatch, Manager, Owner or Super Admin account.'; return; }
    const uid=user.uid;
    if(currentUid!==uid){authorized=false;currentRole=null;sales=[];records={};}
    try {
      const profile = await (embedded?getDocFromServer:getDoc)(doc(firestore, 'users', user.uid));
      if(!isCurrentList(generation,uid))return;
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role as AppRole, 'fulfilment')) throw new Error('Your role does not have access to Fulfilment & Dispatch.');
      const nextRole=profile.data().role as AppRole,telecaller=nextRole==='telecaller';
      // Role changes invalidate previously visible data and selections even if uid is unchanged.
      if(currentRole!==nextRole){authorized=false;sales=[];records={};stopCameraScan();selected=null;draft=null;confirmedTracking='';bulkOpen=false;bulkSelected={};bulkReview=false;}
      if(embedded&&(!canAccessModule(nextRole,'appOrders')||telecaller))throw new Error('Your role cannot use the embedded online order tools.');
      if(embedded&&mode!=='bulk'&&(!saleId||saleId.includes('/')))throw new Error('An exact online invoice is required.');
      const exactEmbedded=embedded&&mode!=='bulk';
      const labelTarget=exactEmbedded?saleId:(!embedded&&!telecaller?takeLabelTarget(user.uid):null);
      // Telecallers receive a narrowly scoped, read-only queue: only completed
      // online sales attributed to their Firebase UID. Managers/dispatch retain
      // the existing operational queue and editing workflow.
      const salesQuery = telecaller
        ? query(collection(firestore, 'sales'), where('channel', '==', 'online'), where('status', '==', 'completed'), where('sourceLeadAssignedToUid', '==', user.uid), limit(500))
        : query(collection(firestore, 'sales'), limit(500));
      const salesSnap = exactEmbedded?{docs:[]}:await getDocs(salesQuery);
      if(!isCurrentList(generation,uid))return;
      const targetSale=labelTarget&&!salesSnap.docs.some(d=>d.id===labelTarget)?await (exactEmbedded?getDocFromServer:getDoc)(doc(firestore,'sales',labelTarget)):null;
      if(!isCurrentList(generation,uid))return;
      const salesDocs=[...salesSnap.docs,...(targetSale?.exists()?[targetSale]:[])];
      const nextSales = salesDocs.map(d => { const v=d.data()!; return {
        id:d.id, invoiceNo:String(v.invoiceNo??d.id), channel:String(v.channel??'store'), status:String(v.status??''),source:String(v.source??''),sourceOrderId:String(v.sourceOrderId??''),sourcePaymentId:String(v.sourcePaymentId??''),
        paymentMode:String(v.paymentMode??''), customerName:String(v.customerName??''), customerMobile:String(v.customerMobile??''), customerAlternateMobile:String(v.customerAlternateMobile??''),deliveryCallingMobile:String(v.deliveryCallingMobile??''),orderContactDeclared:v.orderContactDeclared===true,
        customerAddress:String(v.customerAddress??''),
        shippingAddress:String(v.shippingAddress??v.customerAddress??''), shippingCity:String(v.shippingCity??''),
        shippingState:String(v.shippingState??''), shippingPincode:String(v.shippingPincode??''),
        shippingPostOffice:String(v.shippingPostOffice??''), shippingPostOfficeType:String(v.shippingPostOfficeType??''),
        shippingPostOfficeDeliveryStatus:String(v.shippingPostOfficeDeliveryStatus??''), shippingPostOfficeCircle:String(v.shippingPostOfficeCircle??''),
        shippingPostOfficeRegion:String(v.shippingPostOfficeRegion??''), shippingPostOfficeDivision:String(v.shippingPostOfficeDivision??''),
        total:Number(v.total??0), saleDate:String(v.saleDate??''), createdAt:v.createdAt
      }; }).filter(s => s.channel === 'online' && s.status === 'completed').sort((a,b)=>b.saleDate.localeCompare(a.saleDate));
      const next: Record<string, DispatchRecord> = {};
      if (telecaller) {
        // Firestore rules authorize each document read only when its linked
        // online sale belongs to this telecaller's assigned CRM lead.
        const dispatchDocs = await Promise.all(nextSales.map(s => getDoc(doc(firestore, 'dispatchOrders', s.id))));
        if(!isCurrentList(generation,uid))return;
        for (const d of dispatchDocs) if (d.exists()) {
          const v=d.data(); next[d.id] = {
            id:d.id, saleId:String(v.saleId??d.id), invoiceNo:String(v.invoiceNo??''),sourceOrderId:String(v.sourceOrderId??''),sourceType:String(v.sourceType??''),
            recipientName:String(v.recipientName??''), recipientMobile:String(v.recipientMobile??''),
            addressLine:String(v.addressLine??''), city:String(v.city??''), state:String(v.state??''),
            pincode:String(v.pincode??''), postOffice:String(v.postOffice??''),
            postOfficeType:String(v.postOfficeType??''), postOfficeDeliveryStatus:String(v.postOfficeDeliveryStatus??''),
            postOfficeCircle:String(v.postOfficeCircle??''), postOfficeRegion:String(v.postOfficeRegion??''),
            postOfficeDivision:String(v.postOfficeDivision??''), courier:String(v.courier??''),
            trackingNumber:String(v.trackingNumber??''), status:String(v.status??'pending'),
            codAmount:Number(v.codAmount??0), shippingCharge:Number(v.shippingCharge??0),
            notes:'', rtoReason:String(v.rtoReason??''), rtoStatus:String(v.rtoStatus??'not_started'), rtoTrackingNumber:String(v.rtoTrackingNumber??''), rtoReceivedCondition:String(v.rtoReceivedCondition??''), rtoStockDisposition:String(v.rtoStockDisposition??''), rtoRemarks:String(v.rtoRemarks??''), rtoUpdatedAt:v.rtoUpdatedAt, createdAt:v.createdAt, updatedAt:v.updatedAt
          };
        }
      } else {
        const dispatchSnap = exactEmbedded?{docs:[]}:await getDocs(query(collection(firestore, 'dispatchOrders'), limit(500)));
        if(!isCurrentList(generation,uid))return;
        const targetDispatch=labelTarget&&!dispatchSnap.docs.some(d=>d.id===labelTarget)?await (exactEmbedded?getDocFromServer:getDoc)(doc(firestore,'dispatchOrders',labelTarget)):null;
        if(!isCurrentList(generation,uid))return;
        const dispatchDocs=[...dispatchSnap.docs,...(targetDispatch?.exists()?[targetDispatch]:[])];
        for (const d of dispatchDocs) { const v=d.data()!; next[d.id] = {
          id:d.id, saleId:String(v.saleId??d.id), invoiceNo:String(v.invoiceNo??''),sourceOrderId:String(v.sourceOrderId??''),sourceType:String(v.sourceType??''), recipientName:String(v.recipientName??''),
          recipientMobile:String(v.recipientMobile??''), addressLine:String(v.addressLine??''), city:String(v.city??''),
          state:String(v.state??''), pincode:String(v.pincode??''), postOffice:String(v.postOffice??''),
          postOfficeType:String(v.postOfficeType??''), postOfficeDeliveryStatus:String(v.postOfficeDeliveryStatus??''),
          postOfficeCircle:String(v.postOfficeCircle??''), postOfficeRegion:String(v.postOfficeRegion??''), postOfficeDivision:String(v.postOfficeDivision??''),
          courier:String(v.courier??''), trackingNumber:String(v.trackingNumber??''),
          status:String(v.status??'pending'), codAmount:Number(v.codAmount??0), shippingCharge:Number(v.shippingCharge??0),
          notes:String(v.notes??''), rtoReason:String(v.rtoReason??''), rtoStatus:String(v.rtoStatus??'not_started'), rtoTrackingNumber:String(v.rtoTrackingNumber??''), rtoReceivedCondition:String(v.rtoReceivedCondition??''), rtoStockDisposition:String(v.rtoStockDisposition??''), rtoRemarks:String(v.rtoRemarks??''), rtoUpdatedAt:v.rtoUpdatedAt, createdAt:v.createdAt, updatedAt:v.updatedAt
        }; }
      }
      if(!isCurrentList(generation,uid))return;
      sales=nextSales;records=next;currentUid=uid;currentRole=nextRole;authorized=true;
      if(embedded&&mode==='bulk'){openBulk();}
      else if(labelTarget&&!telecaller){const target=sales.find(row=>row.id===labelTarget);if(target){if(exactEmbedded&&expectedInvoiceNo&&target.invoiceNo!==expectedInvoiceNo)throw Error('The selected invoice no longer matches the online order. Refresh and review.');openOrder(target);if(!scanMode)notice='';}else error='This online invoice is not available in the authorised dispatch queue.';}
    } catch (e) {
      if(isCurrentList(generation,uid)){authorized=false;currentUid='';currentRole=null;sales=[];records={};stopCameraScan();selected=null;draft=null;confirmedTracking='';bulkOpen=false;bulkSelected={};bulkReview=false;error=e instanceof Error ? e.message : 'Unable to load dispatch orders.';}
    }
    finally {if(isCurrentList(generation,uid))loading=false;}
  }

  function openOrder(sale: Sale) {
    if(!authorized||isTelecaller||auth?.currentUser?.uid!==currentUid||!sales.some(row=>row.id===sale.id))return;
    resetShipmentHistory();stopCameraScan(); standaloneScan=false;scanReceipt=false;scanLabelReady=false;confirmedTracking=''; secondSaleId='';secondConfirmed='';cameraError='';addressEditing=false;
    selected = sale;
    const existing = records[sale.id];
    draft = existing ? { ...existing } : {
      id:sale.id, saleId:sale.id, invoiceNo:sale.invoiceNo, recipientName:sale.customerName,
      recipientMobile:sale.deliveryCallingMobile||sale.customerMobile, addressLine:sale.shippingAddress || sale.customerAddress,
      city:sale.shippingCity, state:sale.shippingState, pincode:sale.shippingPincode, postOffice:sale.shippingPostOffice,
      postOfficeType:sale.shippingPostOfficeType, postOfficeDeliveryStatus:sale.shippingPostOfficeDeliveryStatus,
      postOfficeCircle:sale.shippingPostOfficeCircle, postOfficeRegion:sale.shippingPostOfficeRegion,
      postOfficeDivision:sale.shippingPostOfficeDivision,
      courier:'', trackingNumber:'', status:'pending', codAmount:sale.paymentMode.toLowerCase()==='cod'?sale.total:0,
      shippingCharge:0, notes:'', rtoReason:'', rtoStatus:'not_started', rtoTrackingNumber:'', rtoReceivedCondition:'', rtoStockDisposition:'', rtoRemarks:''
    };
    openedDraftFingerprint=JSON.stringify(draft);
  }
  function handleDispatchPinInput(event: Event) {
    if (!draft) return;
    const input = event.currentTarget as HTMLInputElement;
    draft.pincode = input.value.replace(/\D/g, '').slice(0, 6);
    draft.postOffice = '';
    draft.postOfficeType = '';
    draft.postOfficeDeliveryStatus = '';
    draft.postOfficeCircle = '';
    draft.postOfficeRegion = '';
    draft.postOfficeDivision = '';
  }


  function handleDispatchLocalityInput(event:Event){
    if(!draft)return;const value=(event.currentTarget as HTMLInputElement).value;if(value===draft.postOffice)return;
    draft.postOffice=value;draft.postOfficeType='';draft.postOfficeDeliveryStatus='';draft.postOfficeCircle='';draft.postOfficeRegion='';draft.postOfficeDivision='';
  }

  function acceptScannedArticle(raw: string, epoch: number) {
    if(epoch!==scanEpoch||!draft||!selected||isTelecaller||auth?.currentUser?.uid!==currentUid)return;
    const result=normalizeArticle(raw);
    if(!result.value){cameraError=result.error;return;}
    if(findDuplicateArticle(records,selected.id,result.value)){cameraError='This article number is already assigned to another dispatch order.';return;}
    if(scanMode){stopCameraScan();void scanDispatch(result.value);return;}
    draft.trackingNumber=result.value;confirmedTracking='';
    if(!draft.courier.trim())draft.courier='India Post';
    stopCameraScan();cameraError=result.warning;notice='Article number scanned. Compare it with the sticker, then confirm and save dispatch details.';
  }
  async function startCameraScan() {
    if(scanOpening||cameraOpen||!draft||!selected||isTelecaller||saving)return;
    cameraError='';confirmedTracking='';
    if(!navigator.mediaDevices?.getUserMedia){cameraError='Camera requires HTTPS and permission. Enter the number manually if unavailable.';return;}
    const epoch=++scanEpoch;scanOpening=true;cameraOpen=true;
    try{
      await tick();
      if(epoch!==scanEpoch||!videoElement)return;
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(epoch!==scanEpoch){stream.getTracks().forEach(track=>track.stop());return;}
      cameraStream=stream;
      const {BrowserMultiFormatReader}=await import('@zxing/browser');
      const {BarcodeFormat,DecodeHintType}=await import('@zxing/library');
      if(epoch!==scanEpoch||!videoElement){stream.getTracks().forEach(track=>track.stop());return;}
      const hints=new Map();hints.set(DecodeHintType.POSSIBLE_FORMATS,[BarcodeFormat.CODE_128,BarcodeFormat.CODE_39,BarcodeFormat.CODE_93,BarcodeFormat.ITF,BarcodeFormat.QR_CODE,BarcodeFormat.DATA_MATRIX]);
      const reader=new BrowserMultiFormatReader(hints);
      const controls=await reader.decodeFromStream(stream,videoElement,(result)=>{
        if(result)acceptScannedArticle(result.getText(),epoch);
      });
      if(epoch!==scanEpoch){controls.stop();stream.getTracks().forEach(track=>track.stop());return;}
      scannerControls=controls;
    }catch(e){
      if(epoch===scanEpoch){stopCameraScan();cameraError=e instanceof Error?'Camera unavailable: '+e.message+'. Enter the article number manually.':'Camera unavailable; enter manually.';}
    }finally{if(epoch===scanEpoch)scanOpening=false;}
  }
  function stopCameraScan() {
    scanEpoch++;scanOpening=false;cameraOpen=false;
    scannerControls?.stop();scannerControls=null;
    cameraStream?.getTracks().forEach(track=>track.stop());cameraStream=null;
    if(videoElement)videoElement.srcObject=null;
  }
  async function scanDispatch(raw:string){
    if(!scanMode||!authorized||!selected||!draft||!db||saving||scanReceipt||auth?.currentUser?.uid!==currentUid)return;
    const parsed=normalizeArticle(raw);cameraError='';
    if(!parsed.value||parsed.warning){cameraError=parsed.error||parsed.warning;return;}
    const id=selected.id,article=parsed.value,current=records[id];
    if(embedded&&id!==saleId){cameraError='The selected invoice changed. Reopen the correct packed order.';return;}
    if(!current||!(current.status==='packed'||(current.status==='dispatched'&&normalizeArticle(current.trackingNumber).value===article))){cameraError='Only a packed order can be dispatched. Refresh the order and check its recorded stage.';return;}
    if(current.courier.trim()&&!isIndiaPostCourier(current.courier)){cameraError='This shipment already has a different courier. Its saved carrier and tracking remain unchanged.';return;}
    if(current.trackingNumber&&normalizeArticle(current.trackingNumber).value!==article){cameraError='This order already has a different saved physical article. Reopen and review.';return;}
    if(findDuplicateArticle(records,id,article)){cameraError='This article number is already assigned to another dispatch order.';return;}
    stopCameraScan();
    await saveDispatch(article);
  }
  function confirmArticleNumber() {
    if(!draft||!selected||isTelecaller||saving)return;
    const result=normalizeArticle(draft.trackingNumber);confirmedTracking='';cameraError='';
    if(!result.value){cameraError=result.error;return;}
    if(draft.courier.trim()&&!isIndiaPostCourier(draft.courier)){cameraError='Choose India Post or Speed Post as the courier first.';return;}
    if(findDuplicateArticle(records,selected.id,result.value)){cameraError='This article number is already assigned to another dispatch order.';return;}
    if(result.warning&&!window.confirm(result.warning+' Is this exactly what is printed on the sticker?'))return;
    draft.trackingNumber=result.value;if(!draft.courier.trim())draft.courier='India Post';
    confirmedTracking=result.value;error='';
    notice='Article number confirmed. Save dispatch details before downloading or printing.';
  }
  function onTrackingInput(event:Event) {
    if(!draft)return;draft.trackingNumber=(event.currentTarget as HTMLInputElement).value;confirmedTracking='';cameraError='';
  }
  const readyForLabel=$derived(!!selected&&labelReady(draft,records[selected.id],confirmedTracking));
  const secondCandidates=$derived(sales.filter(s=>s.id!==selected?.id&&!!records[s.id]&&isIndiaPostCourier(records[s.id].courier)&&!!normalizeArticle(records[s.id].trackingNumber).value&&normalizeArticle(records[s.id].trackingNumber).value!==confirmedTracking&&!['returned','cancelled'].includes(records[s.id].status)));
  const secondSale=$derived(secondCandidates.find(s=>s.id===secondSaleId));
  const secondRecord=$derived(secondSale?records[secondSale.id]:null);
  const readyForOutput=$derived(readyForLabel&&(labelPlacement!=='two'||!!secondRecord&&labelReady(secondRecord,secondRecord,secondConfirmed)));
  function confirmSecondSticker(){
    if(!secondRecord||saving||findDuplicateArticle(records,secondRecord.saleId,secondRecord.trackingNumber))return;
    const value=normalizeArticle(secondRecord.trackingNumber).value;
    if(!value)return;
    if(window.confirm('Confirm the second physical India Post sticker: '+value+' for '+secondRecord.invoiceNo+'. Is this the exact article number?'))secondConfirmed=value;
  }
  function buildSelectedLabel(){
    if(!draft||!selected||!readyForOutput)throw Error('Confirm and save all required article numbers first.');
    if(labelPlacement==='two'){
      if(!secondRecord||!secondSale)throw Error('Select a second saved order.');
      return combineA4Labels(createLabelModel(draft,selected,'left',labelLayout),createLabelModel(secondRecord,secondSale,'right',labelLayout));
    }
    return createLabelModel(draft,selected,labelPlacement,labelLayout);
  }
  function openLabelPrint(model:ReturnType<typeof createLabelModel>){
    const preview=window.open('','_blank');
    if(!preview){cameraError='Your browser blocked the label preview. Allow pop-ups and try again.';return;}
    preview.document.open(); preview.document.write(labelPrintDocument(model)); preview.document.close();
  }
  function printParcelLabel() {
    if(!draft||!selected||!readyForOutput||saving||auth?.currentUser?.uid!==currentUid)return;
    try{openLabelPrint(buildSelectedLabel());}catch(e){cameraError=e instanceof Error?e.message:'Unable to create the label.';}
  }
  async function downloadParcelLabel() {
    if(!draft||!selected||!readyForLabel||saving||auth?.currentUser?.uid!==currentUid)return;
    try{
      const model=buildSelectedLabel();
      let bytes:Uint8Array;
      try{bytes=buildLabelPdf(model);}catch(e){
        if(e instanceof Error&&e.message==='Unicode print rendering required.'){openLabelPrint(model);notice='Use Print / Save PDF to preserve your address characters.';return;}
        throw e;
      }
      const file=new File([new Uint8Array(bytes)],'India-Post-'+model.article+'-'+labelPlacement+'.pdf',{type:'application/pdf'});
      if(navigator.share&&navigator.canShare?.({files:[file]})){
        try{await navigator.share({files:[file],title:'India Post parcel label'});return;}catch(e){if(e instanceof Error&&e.name==='AbortError')return;}
      }
      const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=file.name;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
      notice='Parcel PDF generated. Print at actual size (100%). No order status or stock was changed.';
    }catch(e){cameraError=e instanceof Error?e.message:'Unable to generate the A5 label.';}
  }
  const directPos=(sale:Pick<Sale,'source'|'sourceOrderId'|'sourcePaymentId'>|null,record:Pick<DispatchRecord,'sourceOrderId'|'sourceType'>|null|undefined)=>!!sale&&(!embedded||orderSource==='pos')&&sale.source!=='customer_store_order'&&!sale.sourceOrderId&&!sale.sourcePaymentId&&!record?.sourceOrderId&&record?.sourceType!=='customer_store_order';
  const permittedStatus=(previous:string,next:string,isPos:boolean)=>next===previous||(previous==='pending'&&next==='packed'&&isPos)||(['pending','packed'].includes(previous)&&next==='cancelled'&&isPos)||(['dispatched','in_transit','delivered','returned'].includes(previous)&&['in_transit','returned','cancelled',...(isPos?['delivered']:[])].includes(next));
  function startStandaloneDispatch(){if(embedded||!selected||!draft||saving||records[selected.id]?.status!=='packed')return;standaloneScan=true;scanReceipt=false;cameraError='';}
  function closeOrder() { if(saving)return; resetShipmentHistory();stopCameraScan(); standaloneScan=false;scanReceipt=false;scanLabelReady=false; selected = null; draft = null; confirmedTracking=''; if(embedded)onClose?.(); }

  async function saveDispatch(scanArticle?:string) {
    if (isTelecaller || !authorized || loading || auth?.currentUser?.uid!==currentUid || !db || !draft || !selected || !currentUid || saving) return;
    error=''; notice='';
    const isScan=scanMode&&typeof scanArticle==='string';
    if(scanMode&&!isScan)return;
    const proposed=isScan?{...$state.snapshot(draft),trackingNumber:scanArticle,courier:isIndiaPostCourier(draft.courier)?draft.courier:'India Post',status:'dispatched'}:$state.snapshot(draft);
    if(!isScan){
      const saved=records[selected.id],previousStatus=saved?.status??'pending';
      if(proposed.trackingNumber!==(saved?.trackingNumber??'')||proposed.courier!==(saved?.courier??'')){error='Use Scan & dispatch from a packed order to assign a tracking number.';return;}
      if(!permittedStatus(previousStatus,proposed.status,directPos(selected,saved))){error='Update packing and dispatch from the online order stage controls.';return;}
    }
    if (!proposed.recipientName.trim() || !proposed.recipientMobile.trim() || !proposed.addressLine.trim() || !proposed.city.trim() || !proposed.state.trim() || !/^\d{6}$/.test(proposed.pincode.trim())) {
      error='Complete recipient name, mobile, address, city, state and 6-digit PIN code.'; return;
    }
    if (proposed.trackingNumber.trim() && !proposed.courier.trim()) { error='Select or enter the courier before adding a tracking number.'; return; }
    const isPostal=isIndiaPostCourier(proposed.courier)&&!!proposed.trackingNumber.trim();
    const previousArticle=records[selected.id]?.trackingNumber??'';
    if(isPostal&&(normalizeArticle(proposed.trackingNumber).value!==normalizeArticle(previousArticle).value||!isIndiaPostCourier(records[selected.id]?.courier))&&!isScan&&confirmedTracking!==normalizeArticle(proposed.trackingNumber).value){error='Confirm the India Post article number before saving.';return;}
    if(isPostal&&!normalizeArticle(proposed.trackingNumber).value){error=normalizeArticle(proposed.trackingNumber).error;return;}
    const reopenSaleId=selected.id,reopenArticle=isScan?scanArticle!:confirmedTracking,saveUid=currentUid;
    if (proposed.codAmount < 0 || proposed.shippingCharge < 0) { error='COD amount and shipping charge cannot be negative.'; return; }
    if (proposed.status === 'returned' && !proposed.rtoReason.trim()) { error='Enter the RTO reason before saving a returned shipment.'; return; }
    if (['received','inspected','closed'].includes(proposed.rtoStatus) && (!proposed.rtoReceivedCondition || !proposed.rtoStockDisposition)) { error='Record the returned parcel condition and stock disposition before marking this RTO stage complete.'; return; }
    const firestore=db,selectedSale=$state.snapshot(selected),savedDraft=proposed,
      expectedDispatch=records[reopenSaleId]?$state.snapshot(records[reopenSaleId]):null,
      article=isPostal?normalizeArticle(savedDraft.trackingNumber).value:savedDraft.trackingNumber.trim(),
      desired=dispatchSaveFields(selectedSale,savedDraft,article),nextStatus=savedDraft.status,
      actorName=auth?.currentUser?.displayName||auth?.currentUser?.email||'Dispatch team';
    stopCameraScan();saving=true;
    try {
      if(isPostal){
        const duplicates=await getDocsFromServer(query(collection(firestore,'dispatchOrders'),where('trackingNumber','==',article),limit(2)));
        if(duplicates.metadata.fromCache||duplicates.metadata.hasPendingWrites)throw new Error('Unable to confirm article uniqueness from the server. Reconnect and retry.');
        if(duplicates.docs.some(row=>row.id!==reopenSaleId))throw new Error('This article number is already assigned to another dispatch order.');
      }
      if(auth?.currentUser?.uid!==saveUid||!authorized||selected?.id!==reopenSaleId)throw new Error('Order or account changed before saving. Reopen and review.');
      const ref=doc(firestore,'dispatchOrders',reopenSaleId),saleRef=doc(firestore,'sales',reopenSaleId),
        historyRef=doc(collection(firestore,'dispatchOrders',reopenSaleId,'statusHistory'));
      const result=await runTransaction(firestore, async (transaction) => {
        const saleSnapshot=await transaction.get(saleRef),dispatchSnapshot=await transaction.get(ref);
        if(auth?.currentUser?.uid!==saveUid||!authorized||selected?.id!==reopenSaleId)throw new Error('Order or account changed before saving. Reopen and review.');
        const sale=saleSnapshot.data();
        if(!saleSnapshot.exists()||!sale||sale.channel!=='online'||sale.status!=='completed'||String(sale.invoiceNo??reopenSaleId)!==selectedSale.invoiceNo||Number(sale.total??0)!==selectedSale.total||String(sale.paymentMode??'')!==selectedSale.paymentMode)throw new Error('The linked online invoice changed. Reopen and review before saving.');
        const current=dispatchSnapshot.exists()?dispatchSnapshot.data():null;
        if(current&&(current.saleId!==reopenSaleId||current.invoiceNo!==selectedSale.invoiceNo))throw new Error('Linked dispatch identity changed. Reopen and review.');
        if(isScan&&(!current||!(current.status==='packed'||(current.status==='dispatched'&&normalizeArticle(current.trackingNumber).value===article))||(current.trackingNumber&&normalizeArticle(current.trackingNumber).value!==article)||(String(current.courier??'').trim()&&!isIndiaPostCourier(current.courier))||String(current.courier??'').trim()!==String(expectedDispatch?.courier??'').trim()))throw new Error('Only a packed order can be dispatched. The recorded stage changed; reopen and review.');
        const sameSource=String(sale.source??'')===String(selectedSale.source??'')&&String(sale.sourceOrderId??'')===String(selectedSale.sourceOrderId??'')&&String(sale.sourcePaymentId??'')===String(selectedSale.sourcePaymentId??'')&&String(current?.sourceOrderId??'')===String(expectedDispatch?.sourceOrderId??'')&&String(current?.sourceType??'')===String(expectedDispatch?.sourceType??'');
        if(!sameSource)throw Error('The order source identity changed. Reopen and review.');
        if(!isScan&&!permittedStatus(String(current?.status??'pending'),nextStatus,directPos(sale,current)))throw Error('This order stage must be updated through its original app workflow.');
        const disposition=dispatchSaveDisposition(expectedDispatch,current,desired);
        if(disposition==='stale')throw new Error('Dispatch details changed. Reopen and review before saving.');
        // A lost response or simultaneous same-order retry cannot create a
        // second status event or incentive. Preserve the existing Delivered
        // path which may still need its initial CRM follow-up.
        if(disposition==='already'&&!(nextStatus==='delivered'&&!sale.crmFollowUp))return {walletCredited:false,replayed:true};
        const previousStatus=current?String(current.status??'pending'):'';
        const rtoChanged=Boolean(current)&&rtoComparable(current!)!==rtoComparable(desired);
        const statusChanged=!current||previousStatus!==nextStatus||rtoChanged;
        const walletRef=nextStatus==='dispatched'&&previousStatus!=='dispatched'?doc(firestore,'staffWalletTransactions',`dispatch_${reopenSaleId}`):null;
        const walletSnapshot=walletRef?await transaction.get(walletRef):null;
        const assignmentSnapshot=nextStatus==='delivered'?await transaction.get(doc(firestore,'businessSettings','crmAssignment')):null;
        if(auth?.currentUser?.uid!==saveUid||!authorized||selected?.id!==reopenSaleId)throw new Error('Order or account changed before saving. Reopen and review.');
        transaction.set(ref,{
          ...desired,...(nextStatus==='returned'?{rtoUpdatedAt:serverTimestamp()}:{}),
          ...(!current?{createdAt:serverTimestamp(),createdBy:saveUid}:{}),updatedAt:serverTimestamp(),updatedBy:saveUid
        },{merge:true});
        if(statusChanged)transaction.set(historyRef,{
          eventType:'status',status:nextStatus,previousStatus:previousStatus||null,
          ...(rtoChanged?{message:`RTO update · ${savedDraft.rtoStatus} · ${savedDraft.rtoReason}`}:{}),
          ...(nextStatus==='returned'?{rtoStatus:savedDraft.rtoStatus,rtoReason:savedDraft.rtoReason.trim()}:{}),
          actorUid:saveUid,actorName,createdAt:serverTimestamp(),invoiceNo:selectedSale.invoiceNo,
          courier:savedDraft.courier.trim(),trackingNumber:article
        });
        if(nextStatus==='delivered'&&!sale.crmFollowUp){
          const assignment=assignmentSnapshot?.exists()?assignmentSnapshot.data():{};
          const useDefault=assignment.enabled===true&&typeof assignment.defaultAssigneeUid==='string'&&assignment.defaultAssigneeUid.trim();
          transaction.update(saleRef,{
            crmFollowUp:{
              sourceChannel:'online',dueAt:Timestamp.fromMillis(Date.now()+48*60*60*1000),
              deliveredAt:serverTimestamp(),deliveredBy:saveUid,status:'pending',
              assignedToUid:useDefault?String(assignment.defaultAssigneeUid):saveUid,
              assignedToName:useDefault?String(assignment.defaultAssigneeName??'Telecaller'):(auth?.currentUser?.displayName||'Dispatch Team'),
              productSummary:Array.isArray(sale.items)?sale.items.map((item:any)=>String(item.productName??'')).filter(Boolean).join(', ').slice(0,500):'',
              saleTotal:Number(sale.total??0),createdAt:serverTimestamp(),createdBy:saveUid,callHistory:[]
            },updatedAt:serverTimestamp(),updatedBy:saveUid
          });
        }
        const walletCredited=Boolean(walletRef&&walletSnapshot&&!walletSnapshot.exists()&&statusChanged);
        if(walletCredited&&walletRef)transaction.set(walletRef,{
          staffUid:saveUid,staffName:actorName,type:'credit',amount:35,source:'dispatch',sourceId:reopenSaleId,
          invoiceNo:selectedSale.invoiceNo,historyEventId:historyRef.id,description:`Dispatch incentive · ${selectedSale.invoiceNo}`,
          createdBy:saveUid,createdAt:serverTimestamp()
        });
        return {walletCredited,replayed:false};
      });
      notice=result.walletCredited?`Dispatch details saved. ₹35 incentive credited to your staff wallet for ${selectedSale.invoiceNo}.`:`Dispatch details saved for ${selectedSale.invoiceNo}.`;
      if(isScan){
        if(!destroyed&&auth?.currentUser?.uid===saveUid&&selected?.id===reopenSaleId){scanReceipt=true;notice='Dispatched · '+article+(result.walletCredited?' · ₹35 incentive credited.':'');await onChanged?.({saleId:reopenSaleId,trackingNumber:article,status:'dispatched'});if(embedded){
          try{
            const saved=await getDocFromServer(doc(firestore,'dispatchOrders',reopenSaleId));
            const v=saved.data();
            if(!destroyed&&auth?.currentUser?.uid===saveUid&&selected?.id===reopenSaleId&&saved.exists()&&!!v&&!saved.metadata.fromCache&&!saved.metadata.hasPendingWrites&&v.saleId===reopenSaleId&&v.invoiceNo===selectedSale.invoiceNo&&v.trackingNumber===article&&v.status==='dispatched'&&isIndiaPostCourier(v.courier)){
              records={...records,[reopenSaleId]:{...savedDraft,...v,id:reopenSaleId} as DispatchRecord};draft={...records[reopenSaleId]};confirmedTracking=article;labelPlacement='left';scanLabelReady=true;
            }
          }catch{/* Receipt confirmed; label tools remain reachable from the order. */}
        }if(!embedded){standaloneScan=false;await load();const refreshed=sales.find(row=>row.id===reopenSaleId);if(refreshed&&records[reopenSaleId]?.trackingNumber===article){openOrder(refreshed);confirmedTracking=article;notice='Dispatched · '+article;}}}
        return;
      }
      const completedNotice=notice;
      saving=false;if(embedded){await onChanged?.();await load();}else{closeOrder();await load();}
      if(reopenArticle&&auth?.currentUser?.uid===saveUid&&records[reopenSaleId]?.trackingNumber===reopenArticle){const sale=sales.find(row=>row.id===reopenSaleId);if(sale){openOrder(sale);confirmedTracking=reopenArticle;}}
      if(auth?.currentUser?.uid===saveUid&&authorized&&!isTelecaller)notice=completedNotice;
    } catch(e) { error=e instanceof Error?e.message:'Unable to save dispatch details.'; if(scanMode)cameraError=error; }
    finally { saving=false; }
  }

  onDestroy(()=>{destroyed=true;listGeneration++;stopCameraScan();});
  if (auth) observeComponentAuth(auth, () => { resetShipmentHistory();stopCameraScan();confirmedTracking='';selected=null;draft=null;bulkOpen=false;bulkSelected={};bulkReview=false; authorized=false;currentUid='';currentRole=null;sales=[];records={}; void load(); });
  else { loading=false; error='Firebase Authentication is not configured.'; }
  import './Fulfilment.css';
</script>
<div class="fulfilment-module">
{#if !embedded}
<div class="page-heading dispatch-hub-heading">
  <h1>{currentRole==='inventory_manager'?'Online Orders':currentRole==='telecaller'?'Order tracking':'Dispatch & labels'}</h1>
  <div class="dispatch-header-actions">
    {#if authorized&&!isTelecaller}<button type="button" class="secondary dispatch-bulk-button" onclick={openBulk} disabled={loading}><span aria-hidden="true">▣</span> Bulk print labels</button>{/if}
    <button type="button" class="refresh" onclick={load} disabled={loading} aria-label={loading?'Loading orders':'Refresh orders'} title="Refresh orders"><span aria-hidden="true">↻</span><span class="dispatch-refresh-text">{loading?'Loading…':'Refresh'}</span></button>
  </div>
</div>
{#if error}<div class="message error">{error}</div>{/if}
{#if notice}<div class="message success">{notice}</div>{/if}
{#if authorized}
  <nav class="dispatch-status-chips" aria-label="Dispatch status overview">
    {#each metricChips as chip (chip.key)}
      <button type="button" class="dispatch-status-chip" class:active={filter===chip.key||(chip.key==='rto'&&filter==='returned')} aria-pressed={filter===chip.key||(chip.key==='rto'&&filter==='returned')} onclick={()=>filterDispatch(chip.key)}><span>{chip.label}</span><strong>{chip.count}</strong></button>
    {/each}
  </nav>
  <section class="panel dispatch-register-panel">
    <div class="toolbar dispatch-register-toolbar"><input aria-label="Search orders" bind:value={search} oninput={()=>page=1} placeholder="Search invoice, customer or tracking…"/><select aria-label="Dispatch status" bind:value={filter} onchange={()=>page=1}><option value="all">All statuses</option><option value="preparing">Pending / packed</option><option value="on_route">Dispatched / in transit</option><option value="rto">RTO only</option>{#each statuses as status}<option value={status.value}>{status.label}</option>{/each}{#if otherCount>0||filter==='other'}<option value="other">Other statuses</option>{/if}</select></div>
    {#if loading}<div class="empty">Loading online orders…</div>
    {:else if filtered.length===0}<div class="empty"><strong>No online orders found</strong><span>Completed POS orders with the Online sales channel will appear here.</span></div>
    {:else}
      <RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={(next)=>page=next} label="dispatch orders"/><div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Mobile</th>{#if !isTelecaller}<th>PIN / Post office</th><th>Order value</th><th>Payment</th>{/if}<th>Dispatch status</th><th>RTO status</th><th>Courier / Tracking</th>{#if isTelecaller}<th>Customer update</th>{:else}<th></th>{/if}</tr></thead><tbody>
        {#each visibleOrders as s (s.id)}
          <tr><td><strong>{s.invoiceNo}</strong></td><td>{dateLabel(s)}</td><td>{s.customerName||'—'}</td><td>{s.customerMobile||'—'}</td>{#if !isTelecaller}<td>{records[s.id]?.pincode||s.shippingPincode||'—'} · {records[s.id]?.postOffice||s.shippingPostOffice||'—'}</td><td>{money(s.total)}</td><td>{s.paymentMode||'—'}</td>{/if}<td><span class="status" class:done={displayStatus(s)==='delivered'}>{statuses.find(x=>x.value===displayStatus(s))?.label??displayStatus(s)}</span></td><td>{displayStatus(s)==='returned' ? (records[s.id]?.rtoStatus || 'Not started').replaceAll('_',' ') : '—'}</td><td>{records[s.id]?.courier||'—'}{#if records[s.id]?.trackingNumber}<br/><strong>{records[s.id].trackingNumber}</strong><br/><button class="tracking-copy" type="button" onclick={() => copyTrackingNumber(s)}>Copy tracking number</button>{#if trackingUrl(s)}<br/><a class="tracking-link" href={trackingUrl(s)} target="_blank" rel="noreferrer">Open courier tracking ↗</a>{/if}{/if}</td>{#if isTelecaller}<td>{#if whatsAppUrl(s)}<a class="action" href={whatsAppUrl(s)} target="_blank" rel="noreferrer" onclick={() => { void recordWhatsAppPrepared(s); }}>WhatsApp</a>{:else}—{/if}</td>{:else}<td><button class="action" onclick={()=>openOrder(s)}>{records[s.id]?'Manage':'Prepare'}</button></td>{/if}</tr>
        {/each}
      </tbody></table></div>
      <div class="dispatch-mobile-cards" aria-label="Online dispatch orders">
        {#each visibleOrders as s (s.id)}
          <article class="dispatch-mobile-card">
            <div class="dispatch-card-top">
              <div><strong>{s.invoiceNo}</strong><small>{dateLabel(s)}</small></div>
              <span class="status" class:done={displayStatus(s)==='delivered'}>{statuses.find(x=>x.value===displayStatus(s))?.label??displayStatus(s)}</span>
            </div>
            <div class="dispatch-card-customer"><strong>{s.customerName||'—'}</strong><span>{s.customerMobile||'No mobile'}</span></div>
            {#if !isTelecaller}
              <div class="dispatch-card-meta"><span>{records[s.id]?.pincode||s.shippingPincode||'—'} · {records[s.id]?.postOffice||s.shippingPostOffice||'—'}</span><strong>{money(s.total)}</strong></div>
              <div class="dispatch-card-meta"><span>{s.paymentMode||'Payment not specified'}</span><span>{displayStatus(s)==='returned' ? `RTO: ${(records[s.id]?.rtoStatus || 'Not started').replaceAll('_',' ')}` : 'No RTO'}</span></div>
              <div class="dispatch-card-tracking">{#if records[s.id]?.trackingNumber}<span>{records[s.id]?.courier||'Courier'} · {records[s.id].trackingNumber}</span><button class="tracking-copy" type="button" onclick={() => copyTrackingNumber(s)}>Copy</button>{:else}<span class="muted">Tracking number not added</span>{/if}</div>
              <button class="action dispatch-card-action" onclick={()=>openOrder(s)}>{records[s.id]?'Manage shipment':'Prepare shipment'}</button>
            {:else}
              <div class="dispatch-card-tracking">{#if records[s.id]?.trackingNumber}<span>{records[s.id]?.courier||'Courier'} · {records[s.id].trackingNumber}</span><button class="tracking-copy" type="button" onclick={() => copyTrackingNumber(s)}>Copy</button>{:else}<span class="muted">Tracking not available</span>{/if}</div>
              {#if whatsAppUrl(s)}<a class="action dispatch-card-action" href={whatsAppUrl(s)} target="_blank" rel="noreferrer" onclick={() => { void recordWhatsAppPrepared(s); }}>WhatsApp customer</a>{/if}
            {/if}
          </article>
        {/each}
      </div><RecordPager page={currentPage} {pageSize} total={filtered.length} onPage={(next)=>page=next} label="dispatch orders"/>
    {/if}
    {#if isTelecaller}
      <div class="activity-list">
        <h3>Recent customer updates on this page</h3>
        {#each visibleOrders as sale (sale.id)}
          {#if historyLoading[sale.id]||historyErrors[sale.id]||(eventHistory[sale.id] ?? []).length}
            <div class="activity-order"><strong>{sale.invoiceNo} · {sale.customerName}</strong>
              {#if historyLoading[sale.id]}<p class="muted" role="status">Loading recent updates…</p>{:else if historyErrors[sale.id]}<p class="muted">{historyErrors[sale.id]} <button type="button" class="secondary" onclick={()=>loadVisibleHistory(sale.id)}>Retry history</button></p>{/if}
              {#each (eventHistory[sale.id] ?? []).slice(0,4) as event (event.id)}
                <div class="activity-event"><span>{event.type === 'status' ? (event.message ?? `Status: ${event.previousStatus ? `${event.previousStatus.replace('_',' ')} → ${event.status ?? 'updated'}` : (event.status ?? 'updated')}${event.trackingNumber ? ` · ${event.courier || 'Courier'}: ${event.trackingNumber}` : ''}`) : (event.message ?? 'Customer update prepared')}</span><small>{eventDate(event.createdAt)} · {event.actorName || 'Team'} · {event.type === 'communication' ? 'WhatsApp prepared' : 'Dispatch history'}</small></div>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
    <p class="footnote">{isTelecaller ? 'Showing only completed online orders attributed to your assigned CRM leads. Shipment tracking is updated manually; use Copy tracking number on the courier website. WhatsApp actions are logged as prepared, not confirmed delivered.' : 'Only completed online-channel sales are shown. Store and B2B invoices are not included in this dispatch queue.'}</p>
  </section>
{/if}

{/if}
{#if embedded&&loading}<div class="overlay" role="presentation"><dialog open class="drawer" aria-label="Loading shipment"><p>Loading shipment…</p><button class="close" onclick={onClose}>Close</button></dialog></div>{:else if embedded&&error&&!selected&&!bulkOpen}<div class="overlay" role="presentation"><dialog open class="drawer" aria-label="Shipment unavailable"><p role="alert">{error}</p><button class="close" onclick={onClose}>Close</button></dialog></div>{/if}
{#if !isTelecaller && authorized && bulkOpen}
  <div class="overlay" role="presentation">
    <dialog open class="drawer" aria-label="Bulk India Post labels">
      <div class="drawer-head"><div><p class="eyebrow">A4 LANDSCAPE · 2 A5 STICKERS</p><h2>Bulk print labels</h2><p class="muted">Tick each order only after matching the original physical sticker.</p></div><button class="close" onclick={()=>{bulkOpen=false;bulkSelected={};bulkReview=false;if(embedded)onClose?.();}}>Close</button></div>
      <input aria-label="Find saved sticker" bind:value={bulkSearch} placeholder="Search invoice, customer or article"/>
      <div style="max-height:40vh;overflow:auto;padding:.5rem">
        {#each bulkVisible as s (s.id)}
          <label style="display:flex;align-items:flex-start;gap:.6rem;padding:.55rem;border-bottom:1px solid #ddd">
            <input type="checkbox" style="width:auto" checked={!!bulkSelected[s.id]} onchange={e=>toggleBulk(s,e.currentTarget.checked)}/>
            <span><strong>{s.invoiceNo} · {s.customerName}</strong><br/>{records[s.id].trackingNumber}</span>
          </label>
        {:else}<p>No eligible saved sticker numbers. Scan or enter and save them first.</p>{/each}
      </div>
      <p>{bulkCount} selected · {Math.ceil(bulkCount/2)} A4 sheets</p>
      <label>Label layout<select bind:value={bulkLayout} onchange={()=>{bulkReview=false;bulkError='';previewPage=0;}}><option value="boxed">Large-text parcel box · 100 × 140 mm</option><option value="full">Full A5</option></select><span class="field-help">Choose compact only if the parcel has a flat face at least 100 × 140 mm. Trim away unused margins; never fold the barcode over an edge.</span></label>
      {#if bulkCount%2===1}<label>Final sheet sticker<select bind:value={oddSide} onchange={()=>bulkReview=false}><option value="left">Left</option><option value="right">Right</option></select></label>{/if}
      <p class="field-help">Print at actual size (100%). Re-feed partially used label sheets only if your laser printer and label manufacturer permit it.</p>
      {#if bulkError}<p class="message error" role="alert">{bulkError}</p>{/if}
      {#if bulkPreview}<nav class="scan-actions" aria-label="Label sheet preview"><button type="button" class="secondary" disabled={previewPage===0} onclick={()=>previewPage--}>Previous sheet</button><span>Sheet {previewPage+1} of {Math.ceil(bulkCount/2)}</span><button type="button" class="secondary" disabled={previewPage+1>=Math.ceil(bulkCount/2)} onclick={()=>previewPage++}>Next sheet</button></nav><div style="max-height:240px;overflow:auto;border:1px solid #ddd">{@html bulkPreview}</div>{/if}
      <div class="scan-actions"><button type="button" class="secondary" onclick={reviewBulk} disabled={!bulkCount||bulkBusy}>{bulkBusy?'Verifying saved records…':'Review selected stickers'}</button><button type="button" class="secondary" onclick={downloadBulk} disabled={!bulkReview||bulkBusy}>Download bulk PDF</button><button type="button" class="secondary" onclick={printBulk} disabled={!bulkReview||bulkBusy}>Print bulk labels</button></div>
    </dialog>
  </div>
{/if}

{#if authorized && !isTelecaller && selected && draft && scanMode}
  <div class="overlay" role="presentation">
    <dialog open class="drawer" aria-label="Scan & dispatch">
      <div class="drawer-head"><div><p class="eyebrow">PACKED ORDER</p><h2>{selected.invoiceNo}</h2><p class="muted">{selected.customerName}</p></div><button type="button" class="close" onclick={closeOrder} disabled={saving}>Close</button></div>
      {#if scanReceipt}<p class="message success" role="status">{notice}</p>{#if scanLabelReady}<div class="scan-actions"><button type="button" class="secondary" onclick={downloadParcelLabel} disabled={!readyForOutput||saving}>Download label PDF</button><button type="button" class="secondary" onclick={printParcelLabel} disabled={!readyForOutput||saving}>Print label</button></div>{:else}<p class="field-help">Open Label · address · history from the order to review and print the saved label.</p>{/if}{:else}
        <p class="field-help">Scan the physical India Post sticker to dispatch this packed order, or enter its exact article number below.</p>
        <label>Tracking / Consignment number<input value={draft.trackingNumber} oninput={onTrackingInput} maxlength="13" disabled={saving}/></label>
        <div class="scan-actions"><button type="button" class="secondary" onclick={startCameraScan} disabled={saving||cameraOpen||scanOpening}>Scan India Post sticker</button><button type="button" class="primary" onclick={()=>void scanDispatch(draft?.trackingNumber??'')} disabled={saving||!draft.trackingNumber.trim()}>{saving?'Dispatching…':'Scan & dispatch'}</button></div>
        {#if cameraOpen}<div class="camera-panel"><video bind:this={videoElement} playsinline muted></video><div><span>Align the physical sticker barcode.</span><button type="button" class="close" onclick={stopCameraScan}>Stop camera</button></div></div>{/if}
      {/if}
      {#if cameraError||error}<p class="message error" role="alert">{cameraError||error}</p>{/if}
    </dialog>
  </div>
{:else if authorized && !isTelecaller && selected && draft}
  <div class="overlay" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget)closeOrder();}}>
    <dialog open class="drawer shipment-sheet" aria-label="Dispatch order details">
      <header class="drawer-head shipment-head">
        <div class="shipment-heading"><p class="eyebrow">SHIPMENT</p><h2>{selected.invoiceNo}</h2><p class="muted">{selected.customerName} · {money(selected.total)}</p></div>
        <button type="button" class="close" onclick={closeOrder} disabled={saving}>Close</button>
      </header>
      {#if error}<p role="alert" class="message error">{error}</p>{/if}
      <div class="shipment-body">
        {#if notice}<p role="status" class="message success">{notice}</p>{/if}
        <section class="shipment-stage-card" aria-label="Shipment progress">
          <div class="shipment-stage-top">
            <div><span>Shipment status</span><strong class="shipment-stage-badge">{savedShipmentStage==='pending'?'To pack':statuses.find(s=>s.value===savedShipmentStage)?.label??savedShipmentStage}</strong></div>
            <div class="shipment-cod"><span>COD amount</span><strong>{money(draft.codAmount)}</strong></div>
          </div>
          {#if stepIndex(savedShipmentStage)>=0}
            <ol class="shipment-steps" aria-label="Shipment stages">
              {#each shipmentSteps as stage,i}<li class:step-complete={i<stepIndex(savedShipmentStage)} class:step-current={i===stepIndex(savedShipmentStage)} aria-current={i===stepIndex(savedShipmentStage)?'step':undefined}><span aria-hidden="true">{i<stepIndex(savedShipmentStage)?'✓':i+1}</span>{stage.label}</li>{/each}
            </ol>
          {/if}
        </section>
        <section class="shipment-card" aria-label="Delivery address">
          <div class="shipment-card-head"><h3>Delivery address</h3><button type="button" class="secondary" aria-expanded={addressEditing} onclick={()=>addressEditing=!addressEditing} disabled={saving}>{addressEditing?'Hide form':'Edit'}</button></div>
          {#if !addressEditing}
            <div class="shipment-address"><strong>{draft.recipientName||'Recipient required'}</strong><span>{draft.recipientMobile||'Mobile number required'}</span><p>{[draft.addressLine,draft.postOffice].filter(Boolean).join(', ')||'Address required'}</p><p>{[draft.city,draft.state,draft.pincode].filter(Boolean).join(', ')}</p></div>
          {:else}
            <fieldset class="form-grid shipment-form" disabled={saving}>
              <label>Recipient name *<input bind:value={draft.recipientName}/></label>
              <label>Mobile number *<input bind:value={draft.recipientMobile}/></label>
              <label class="wide">Full address *<textarea rows="2" bind:value={draft.addressLine}></textarea></label>
              <label>City *<input bind:value={draft.city}/></label><label>State *<input bind:value={draft.state}/></label>
              <label>PIN code *<input maxlength="6" inputmode="numeric" value={draft.pincode} oninput={handleDispatchPinInput}/></label>
              <label>Area / locality (optional)<input value={draft.postOffice} oninput={handleDispatchLocalityInput} placeholder="Neighbourhood or delivery locality"/></label>
            </fieldset>
          {/if}
        </section>
        <section class="shipment-card shipment-label-card" aria-label="Shipment label">
          <div class="shipment-card-head"><h3>Courier &amp; label</h3><span class="shipment-label-chip">{draft.courier||'Not assigned'}</span></div>
          <fieldset class="form-grid shipment-form" disabled={saving}>
            <label class="wide">Tracking / Consignment number<input value={draft.trackingNumber} oninput={onTrackingInput} placeholder="No saved article" disabled={saving} readonly/></label>
            <div class="scan-actions wide shipment-label-actions"><button type="button" class="secondary" onclick={confirmArticleNumber} disabled={saving||!draft.trackingNumber.trim()}>Confirm article number</button><button type="button" class="primary" onclick={printParcelLabel} disabled={!readyForOutput||saving}>Print label</button><button type="button" class="secondary" onclick={downloadParcelLabel} disabled={!readyForOutput||saving}>Download label PDF</button></div>
            <p class="field-help wide shipment-readiness" role="status">{readyForOutput?'Confirmed and saved. Ready for label.':readyForLabel&&labelPlacement==='two'?'Confirm the second saved sticker to enable the two-order sheet.':confirmedTracking?'Confirmed. Save dispatch details to enable the label.':draft.trackingNumber?'Confirm the saved article before printing.':'Scan & dispatch after packing to assign tracking.'}</p>
            <details class="wide shipment-label-options"><summary>Label layout &amp; sticker placement</summary><div class="form-grid shipment-form">
        <label class="wide">Label layout<select bind:value={labelLayout} onchange={()=>{if(cameraError.includes('Choose Full A5'))cameraError='';}}><option value="boxed">Large-text parcel box · 100 × 140 mm</option><option value="full">Full A5</option></select><span class="field-help">Choose compact only if the parcel has a flat face at least 100 × 140 mm. Trim away unused margins; never fold the barcode over an edge.</span></label>
        <label class="wide">Sticker sheet / placement<select bind:value={labelPlacement} onchange={()=>{secondSaleId='';secondConfirmed='';}}><option value="left">A4 landscape - left A5 sticker</option><option value="right">A4 landscape - right A5 sticker</option><option value="two">A4 landscape - two orders (left + right)</option><option value="a5">A5 - one portrait label</option></select><span class="field-help">A4 landscape · two portrait A5 stickers. Print at Actual size / 100%. Re-feed a partial sheet only if its label stock and laser printer allow it.</span></label>
        {#if labelPlacement==='two'}
          <label class="wide">Second saved order (right sticker)<select bind:value={secondSaleId} onchange={()=>secondConfirmed=''}><option value="">Choose another order with saved tracking</option>{#each secondCandidates as row}<option value={row.id}>{row.invoiceNo} · {records[row.id].trackingNumber}</option>{/each}</select></label>
          <button type="button" class="secondary wide" disabled={!secondRecord||saving} onclick={confirmSecondSticker}>{secondConfirmed?'Second sticker confirmed':'Confirm second physical sticker'}</button>
        {/if}

            </div></details>
        {#if cameraError}<p class="camera-error wide">{cameraError}</p>{/if}
        {#if cameraOpen}<div class="camera-panel wide"><video bind:this={videoElement} playsinline muted></video><div><span>Align the consignment barcode or QR code inside the camera view.</span><button type="button" class="close" onclick={stopCameraScan}>Stop camera</button></div></div>{/if}

          </fieldset>
      {#if readyForLabel}
        <div class="postal-label-preview"><p>India Post · Customer ID {INDIA_POST_LABEL_CONFIG.customerId}</p><p>Confirmed article: {confirmedTracking}</p><small>Use the original India Post sticker on the parcel. The label contains the same number and its Code128 representation.</small></div>
      {/if}

        </section>
        <section class="shipment-card" aria-label="Dispatch details">
          <div class="shipment-card-head"><h3>Dispatch details</h3></div>
          <fieldset class="form-grid shipment-form" disabled={saving}>
            <label>Dispatch status<select bind:value={draft.status}>{#each statuses as s}<option value={s.value} disabled={!permittedStatus(records[selected.id]?.status??'pending',s.value,directPos(selected,records[selected.id]))}>{s.label}</option>{/each}</select></label>
            <label>Courier / service<input bind:value={draft.courier} readonly placeholder="Not assigned"/></label>
            <details class="wide shipment-label-options"><summary>Charges &amp; notes</summary><div class="form-grid shipment-form">
              <label>COD amount (₹)<input type="number" min="0" step="0.01" bind:value={draft.codAmount}/></label>
              <label>Shipping charge (₹)<input type="number" min="0" step="0.01" bind:value={draft.shippingCharge}/></label>
              <label class="wide">Dispatch notes<textarea rows="2" bind:value={draft.notes} placeholder="Packing instructions, delivery remarks…"></textarea></label>
            </div></details>
        {#if draft.status === 'returned' || draft.rtoStatus !== 'not_started'}
          <div class="wide rto-panel">
            <div class="rto-heading"><strong>Return to Origin (RTO) management</strong><span>Record return progress and stock inspection. This does not automatically change inventory.</span></div>
            <div class="form-grid rto-grid">
              <label>RTO reason *<select bind:value={draft.rtoReason}><option value="">Select reason</option><option value="customer_unavailable">Customer unavailable</option><option value="customer_refused">Customer refused</option><option value="address_incomplete">Incomplete / incorrect address</option><option value="delivery_attempt_failed">Delivery attempts failed</option><option value="cod_not_paid">COD not paid</option><option value="undelivered_return">Undelivered – returned by courier</option><option value="other">Other</option></select></label>
              <label>Return shipment status<select bind:value={draft.rtoStatus}><option value="not_started">Not started</option><option value="initiated">RTO initiated</option><option value="in_transit">Returning to sender</option><option value="received">Received at store</option><option value="inspected">Inspected</option><option value="closed">Closed</option></select></label>
              <label>Return tracking / AWB<input bind:value={draft.rtoTrackingNumber} placeholder="Return consignment number" /></label>
              <label>Parcel condition on receipt<select bind:value={draft.rtoReceivedCondition}><option value="">Not inspected</option><option value="sealed_intact">Sealed and intact</option><option value="opened_intact">Opened, products intact</option><option value="damaged">Damaged</option><option value="missing_items">Items missing</option></select></label>
              <label>Stock disposition<select bind:value={draft.rtoStockDisposition}><option value="">Not decided</option><option value="restock_after_check">Restock after quality check</option><option value="quarantine">Quarantine for inspection</option><option value="damaged_writeoff">Damaged – hold for write-off review</option><option value="missing_items_review">Missing items – reconciliation required</option></select></label>
              <label class="wide">RTO remarks<textarea rows="2" bind:value={draft.rtoRemarks} placeholder="Courier remarks, inspection notes, reconciliation details…"></textarea></label>
            </div>
            <p class="rto-warning">Important: RTO receipt and stock disposition are recorded here only. Inventory quantities are not adjusted automatically; complete a separate verified stock receipt / adjustment.</p>
          </div>
        {/if}

          </fieldset>
        </section>
        <div class="shipment-card shipment-history">
      <details bind:open={shipmentHistoryOpen} ontoggle={(e)=>{if(e.currentTarget.open)void loadShipmentHistory();}}>
        <summary>Shipment history</summary>
        {#if shipmentHistoryOpen}
          {#if shipmentHistoryBusy}<p role="status" class="muted">Loading shipment history…</p>
          {:else if shipmentHistoryError}<p class="message error" role="alert">{shipmentHistoryError}</p><button type="button" class="secondary" onclick={loadShipmentHistory}>Retry shipment history</button>
          {:else if shipmentHistoryReady&&!shipmentHistory.length}<p class="muted">No recorded shipment history.</p>
          {:else if shipmentHistoryReady}<p class="field-help">Latest recorded shipment events (up to 50).</p>{#each shipmentHistory as event (event.id)}<div class="activity-event"><span>{event.message??(event.previousStatus?event.previousStatus.replaceAll('_',' ')+' → ':'')+(event.status??'updated').replaceAll('_',' ')}</span><small>{eventDate(event.createdAt)} · {event.actorName||'Team'}{event.trackingNumber?' · '+event.trackingNumber:''}</small></div>{/each}{/if}
        {/if}
      </details>

        </div>
      </div>
      <footer class="drawer-foot shipment-foot">
        {#if hasUnsavedEdits}<span class="hint" role="status">Unsaved changes · save before scanning.</span>{:else}<span class="hint">Invoice and stock remain unchanged.</span>{/if}
        <div class="shipment-foot-actions">
          <button type="button" class={canOpenScan?'secondary':'primary'} onclick={()=>void saveDispatch()} disabled={saving}>{saving?'Saving…':'Save dispatch details'}</button>
          {#if canOpenScan}<button type="button" class="primary" onclick={openSheetScan} disabled={saving||hasUnsavedEdits}>Scan &amp; dispatch</button>{/if}
        </div>
      </footer>
    </dialog>
  </div>
{/if}
</div>
