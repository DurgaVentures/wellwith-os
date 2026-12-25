<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
  import { auth, db, functions } from '../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';

  type Sale = {
    id: string; invoiceNo: string; channel: string; status: string; paymentMode: string;
    customerName: string; customerMobile: string; customerAlternateMobile: string; customerAddress: string;
    shippingAddress: string; shippingCity: string; shippingState: string; shippingPincode: string; shippingPostOffice: string;
    shippingPostOfficeType: string; shippingPostOfficeDeliveryStatus: string; shippingPostOfficeCircle: string;
    shippingPostOfficeRegion: string; shippingPostOfficeDivision: string;
    total: number; saleDate: string; createdAt?: unknown;
  };
  type DispatchRecord = {
    id: string; saleId: string; invoiceNo: string; recipientName: string; recipientMobile: string;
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
  let sales = $state<Sale[]>([]);
  let records = $state<Record<string, DispatchRecord>>({});
  let loading = $state(true); let saving = $state(false); let authorized = $state(false);
  let error = $state(''); let notice = $state(''); let search = $state(''); let filter = $state('all');
  let selected = $state<Sale | null>(null); let draft = $state<DispatchRecord | null>(null);
  type DispatchDetails=Pick<DispatchRecord,'recipientName'|'recipientMobile'|'addressLine'|'city'|'state'|'pincode'|'postOffice'|'courier'|'trackingNumber'|'status'|'codAmount'|'shippingCharge'|'notes'|'rtoReason'|'rtoStatus'|'rtoTrackingNumber'|'rtoReceivedCondition'|'rtoStockDisposition'|'rtoRemarks'>;
  type DispatchRequest={saleId:string;requestId:string;expectedVersion:string|null;details:DispatchDetails};
  type PendingDispatch={uid:string;invoiceNo:string;payload:DispatchRequest};
  let draftVersion=$state<string|null|undefined>(undefined);
  let dispatchOwner=$state('');
  let dispatchPending=$state<PendingDispatch|null>(null);
  let dispatchRecoveryBlocked=$state(false);
  const dispatchKey=(uid:string)=>'wellwith-dispatch-v1:'+uid;
  function dispatchVersion(value:unknown):string|null{
    const v=value as {seconds?:unknown;nanoseconds?:unknown}|null;
    return v&&Number.isSafeInteger(v.seconds)&&Number.isInteger(v.nanoseconds)?String(v.seconds)+':'+String(v.nanoseconds):null;
  }
  function restoreDispatch(uid:string){
    dispatchOwner=uid;dispatchPending=null;dispatchRecoveryBlocked=false;selected=null;draft=null;draftVersion=undefined;
    if(!uid)return;
    try{
      const raw=sessionStorage.getItem(dispatchKey(uid));if(!raw)return;
      const item=JSON.parse(raw) as PendingDispatch,p=item.payload;
      if(item.uid!==uid||typeof item.invoiceNo!=='string'||!p||typeof p.saleId!=='string'||!p.saleId||
        typeof p.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(p.requestId)||
        (p.expectedVersion!==null&&(typeof p.expectedVersion!=='string'||!/^\d{1,12}:\d{1,9}$/.test(p.expectedVersion)))||
        !p.details||typeof p.details!=='object'||!statuses.some(s=>s.value===p.details.status))throw new Error('Invalid saved dispatch request.');
      dispatchPending=item;
    }catch{dispatchRecoveryBlocked=true;}
  }
  async function retryDispatch(){
    if(saving||loading||!authorized||isTelecaller||!functions||!dispatchPending)return;
    const pending=$state.snapshot(dispatchPending);
    if(auth?.currentUser?.uid!==pending.uid||currentUid!==pending.uid||dispatchOwner!==pending.uid){error='Reconnect the same authorized account to confirm this shipment.';return;}
    saving=true;error='';notice='';
    try{
      const response=await httpsCallable<DispatchRequest,{saleId:string;replayed:boolean;historyId:string|null;incentiveCredited:boolean}>(functions,'saveDispatchRecord')(pending.payload);
      if(auth?.currentUser?.uid!==pending.uid||dispatchOwner!==pending.uid)return;
      if(response.data.saleId!==pending.payload.saleId||typeof response.data.replayed!=='boolean'||typeof response.data.incentiveCredited!=='boolean')throw new Error('Unconfirmed dispatch result.');
      sessionStorage.removeItem(dispatchKey(pending.uid));dispatchPending=null;closeOrder();
      await load();
      if(auth?.currentUser?.uid===pending.uid&&dispatchOwner===pending.uid)notice=response.data.incentiveCredited?'Dispatch saved. ₹35 incentive recorded for '+pending.invoiceNo+'.':'Dispatch details saved for '+pending.invoiceNo+'.';
    }catch(e){
      if(auth?.currentUser?.uid!==pending.uid||dispatchOwner!==pending.uid)return;
      const code=(e as {code?:string})?.code;
      if(code==='functions/invalid-argument'||code==='functions/failed-precondition'){
        try{sessionStorage.removeItem(dispatchKey(pending.uid));dispatchPending=null;closeOrder();await load();if(auth?.currentUser?.uid===pending.uid)error=e instanceof Error?e.message:'Dispatch not saved. Review the latest record.';}
        catch{error='Could not clear the saved request. Retry the same submission.';}
      }else if(code==='functions/already-exists')error='The saved dispatch request conflicts with an existing receipt. Ask an administrator to review it; do not submit a replacement.';
      else error='Dispatch result is unconfirmed. Retry the same saved submission.';
    }finally{saving=false;}
  }
  let cameraOpen = $state(false); let cameraError = $state(''); let videoElement = $state<HTMLVideoElement>(); let cameraStream: MediaStream | null = null; let scanActive = false;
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
    const phone = (records[s.id]?.recipientMobile || s.customerMobile || '').replace(/\D/g, '');
    if (!phone) return '';
    return `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(customerUpdateMessage(s))}`;
  }
  const displayStatus = (s: Sale) => records[s.id]?.status ?? 'pending';
  async function recordWhatsAppPrepared(sale: Sale) {
    if (!functions || !currentUid || !isTelecaller || activePreparations.has(sale.id)) return;
    const operator=currentUid,message=customerUpdateMessage(sale);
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
      if(currentUid!==operator)return;
      const history=eventHistory[sale.id]??[];
      if(!history.some(item=>item.id===receipt.id))eventHistory={...eventHistory,[sale.id]:[
        {id:receipt.id,type:'communication',channel:'whatsapp',message:'WhatsApp update prepared · '+statusLabel(sale),actorName:auth?.currentUser?.displayName||'Telecaller'},
        ...history
      ]};
    } catch(e) {
      const code=String((e as {code?:string})?.code??'');
      if(/invalid-argument|permission-denied|unauthenticated|failed-precondition|not-found/.test(code))pendingPreparations.delete(sale.id);
      error=e instanceof Error?'Unable to record customer update: '+e.message:'Unable to record customer update.';
    } finally {activePreparations.delete(sale.id);}
  }
  const queued = $derived(sales.filter(s => s.status === 'completed'));
  const filtered = $derived(queued.filter(s => {
    const r = records[s.id]; const term = search.trim().toLowerCase();
    const matches = !term || [s.invoiceNo, s.customerName, s.customerMobile, s.customerAddress, s.shippingPostOffice, r?.trackingNumber ?? ''].join(' ').toLowerCase().includes(term);
    return matches && (filter === 'all' || (filter === 'rto' ? (r?.status ?? 'pending') === 'returned' : (r?.status ?? 'pending') === filter));
  }));
  const rtoCount = $derived(queued.filter(s => displayStatus(s) === 'returned').length);
  const dispatchedCount = $derived(queued.filter(s => ['dispatched','in_transit','delivered'].includes(displayStatus(s))).length);
  const pendingCount = $derived(queued.filter(s => ['pending','packed'].includes(displayStatus(s))).length);
  const deliveredCount = $derived(queued.filter(s => displayStatus(s) === 'delivered').length);


  async function load() {
    loading = true; error = ''; notice = '';
    const firestore = db; const user = auth?.currentUser;
    if(dispatchOwner!==(user?.uid??'')){authorized=false;currentUid='';currentRole=null;restoreDispatch(user?.uid??'');stopCameraScan();}
    if (!firestore || !user) { authorized = false; loading = false; error = 'Sign in with an active Dispatch, Manager, Owner or Super Admin account.'; return; }
    try {
      const profile = await getDoc(doc(firestore, 'users', user.uid));
      if (!profile.exists() || profile.data().status !== 'active' || !canAccessModule(profile.data().role as AppRole, 'fulfilment')) throw new Error('Your role does not have access to Fulfilment & Dispatch.');
      authorized = true; currentUid = user.uid; currentRole = profile.data().role as AppRole;
      // Telecallers receive a narrowly scoped, read-only queue: only completed
      // online sales attributed to their Firebase UID. Managers/dispatch retain
      // the existing operational queue and editing workflow.
      const salesQuery = isTelecaller
        ? query(collection(firestore, 'sales'), where('channel', '==', 'online'), where('status', '==', 'completed'), where('sourceLeadAssignedToUid', '==', user.uid), limit(500))
        : query(collection(firestore, 'sales'), limit(500));
      const salesSnap = await getDocs(salesQuery);
      sales = salesSnap.docs.map(d => { const v=d.data(); return {
        id:d.id, invoiceNo:String(v.invoiceNo??d.id), channel:String(v.channel??'store'), status:String(v.status??''),
        paymentMode:String(v.paymentMode??''), customerName:String(v.customerName??''), customerMobile:String(v.customerMobile??''), customerAlternateMobile:String(v.customerAlternateMobile??''),
        customerAddress:String(v.customerAddress??''),
        shippingAddress:String(v.shippingAddress??v.customerAddress??''), shippingCity:String(v.shippingCity??''),
        shippingState:String(v.shippingState??''), shippingPincode:String(v.shippingPincode??''),
        shippingPostOffice:String(v.shippingPostOffice??''), shippingPostOfficeType:String(v.shippingPostOfficeType??''),
        shippingPostOfficeDeliveryStatus:String(v.shippingPostOfficeDeliveryStatus??''), shippingPostOfficeCircle:String(v.shippingPostOfficeCircle??''),
        shippingPostOfficeRegion:String(v.shippingPostOfficeRegion??''), shippingPostOfficeDivision:String(v.shippingPostOfficeDivision??''),
        total:Number(v.total??0), saleDate:String(v.saleDate??''), createdAt:v.createdAt
      }; }).filter(s => s.channel === 'online' && s.status === 'completed').sort((a,b)=>b.saleDate.localeCompare(a.saleDate));
      const next: Record<string, DispatchRecord> = {};
      if (isTelecaller) {
        // Firestore rules authorize each document read only when its linked
        // online sale belongs to this telecaller's assigned CRM lead.
        const dispatchDocs = await Promise.all(sales.map(s => getDoc(doc(firestore, 'dispatchOrders', s.id))));
        for (const d of dispatchDocs) if (d.exists()) {
          const v=d.data(); next[d.id] = {
            id:d.id, saleId:String(v.saleId??d.id), invoiceNo:String(v.invoiceNo??''),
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
        const dispatchSnap = await getDocs(query(collection(firestore, 'dispatchOrders'), limit(500)));
        for (const d of dispatchSnap.docs) { const v=d.data(); next[d.id] = {
          id:d.id, saleId:String(v.saleId??d.id), invoiceNo:String(v.invoiceNo??''), recipientName:String(v.recipientName??''),
          recipientMobile:String(v.recipientMobile??''), addressLine:String(v.addressLine??''), city:String(v.city??''),
          state:String(v.state??''), pincode:String(v.pincode??''), postOffice:String(v.postOffice??''),
          postOfficeType:String(v.postOfficeType??''), postOfficeDeliveryStatus:String(v.postOfficeDeliveryStatus??''),
          postOfficeCircle:String(v.postOfficeCircle??''), postOfficeRegion:String(v.postOfficeRegion??''), postOfficeDivision:String(v.postOfficeDivision??''),
          courier:String(v.courier??''), trackingNumber:String(v.trackingNumber??''),
          status:String(v.status??'pending'), codAmount:Number(v.codAmount??0), shippingCharge:Number(v.shippingCharge??0),
          notes:String(v.notes??''), rtoReason:String(v.rtoReason??''), rtoStatus:String(v.rtoStatus??'not_started'), rtoTrackingNumber:String(v.rtoTrackingNumber??''), rtoReceivedCondition:String(v.rtoReceivedCondition??''), rtoStockDisposition:String(v.rtoStockDisposition??''), rtoRemarks:String(v.rtoRemarks??''), rtoUpdatedAt:v.rtoUpdatedAt, createdAt:v.createdAt, updatedAt:v.updatedAt
        }; }
      }
      records = next;
      const histories: Record<string, DispatchEvent[]> = {};
      await Promise.all(sales.map(async sale => {
        const historySnap = await getDocs(collection(firestore, 'dispatchOrders', sale.id, 'statusHistory'));
        const communicationSnap = isTelecaller
          ? await getDocs(query(collection(firestore, 'dispatchOrders', sale.id, 'communicationLog'), where('actorUid', '==', user.uid)))
          : await getDocs(collection(firestore, 'dispatchOrders', sale.id, 'communicationLog'));
        histories[sale.id] = [
          ...historySnap.docs.map(d => ({ id:d.id, ...(d.data() as Omit<DispatchEvent,'id'>), type:'status' as const })),
          ...communicationSnap.docs.map(d => ({ id:d.id, ...(d.data() as Omit<DispatchEvent,'id'>), type:'communication' as const }))
        ].sort((a,b) => {
          const av = (a.createdAt as {seconds?:number}|undefined)?.seconds ?? 0;
          const bv = (b.createdAt as {seconds?:number}|undefined)?.seconds ?? 0;
          return bv-av;
        });
      }));
      eventHistory = histories;
    } catch (e) { authorized = false; error = e instanceof Error ? e.message : 'Unable to load dispatch orders.'; }
    finally { loading = false; }
  }

  function openOrder(sale: Sale) {
    if(dispatchPending||dispatchRecoveryBlocked||saving||loading||auth?.currentUser?.uid!==dispatchOwner)return;
    selected = sale;
    const existing = records[sale.id];
    draftVersion=existing?(dispatchVersion(existing.updatedAt)??undefined):null;
    draft = existing ? { ...existing } : {
      id:sale.id, saleId:sale.id, invoiceNo:sale.invoiceNo, recipientName:sale.customerName,
      recipientMobile:sale.customerMobile, addressLine:sale.shippingAddress || sale.customerAddress,
      city:sale.shippingCity, state:sale.shippingState, pincode:sale.shippingPincode, postOffice:sale.shippingPostOffice,
      postOfficeType:sale.shippingPostOfficeType, postOfficeDeliveryStatus:sale.shippingPostOfficeDeliveryStatus,
      postOfficeCircle:sale.shippingPostOfficeCircle, postOfficeRegion:sale.shippingPostOfficeRegion,
      postOfficeDivision:sale.shippingPostOfficeDivision,
      courier:'', trackingNumber:'', status:'pending', codAmount:sale.paymentMode.toLowerCase()==='cod'?sale.total:0,
      shippingCharge:0, notes:'', rtoReason:'', rtoStatus:'not_started', rtoTrackingNumber:'', rtoReceivedCondition:'', rtoStockDisposition:'', rtoRemarks:''
    };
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


  type BarcodeDetectorLike = { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> };
  type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  async function startCameraScan() {
    cameraError = '';
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
    if (!Detector) { cameraError = 'Camera barcode scanning is not supported by this browser. Use a USB/Bluetooth 2D scanner or enter the number manually.'; return; }
    if (!navigator.mediaDevices?.getUserMedia) { cameraError = 'Camera access requires HTTPS or localhost and browser permission.'; return; }
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      cameraOpen = true;
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (!videoElement) throw new Error('Camera preview could not be initialized.');
      videoElement.srcObject = cameraStream;
      await videoElement.play();
      scanActive = true;
      const detector = new Detector({ formats: ['qr_code','code_128','code_39','code_93','ean_13','ean_8','itf','data_matrix','pdf417','aztec','codabar','upc_a','upc_e'] });
      const scan = async () => {
        if (!scanActive || !videoElement) return;
        try {
          const hits = await detector.detect(videoElement);
          const value = hits.find(hit => hit.rawValue?.trim())?.rawValue?.trim();
          if (value && draft) { draft.trackingNumber = value; stopCameraScan(); notice = 'Consignment number scanned. Save dispatch details to keep it.'; return; }
        } catch { /* Continue scanning while the camera adjusts. */ }
        if (scanActive) window.setTimeout(() => { void scan(); }, 250);
      };
      void scan();
    } catch (e) { stopCameraScan(); cameraError = e instanceof Error ? e.message : 'Unable to access the camera.'; }
  }
  function stopCameraScan() {
    scanActive = false; cameraOpen = false;
    cameraStream?.getTracks().forEach(track => track.stop()); cameraStream = null;
    if (videoElement) videoElement.srcObject = null;
  }
  function printParcelLabel() {
    if (!draft) return;
    const label = document.querySelector<HTMLElement>('.print-label');
    if (!label) { error = 'Parcel label preview is not ready. Close and reopen this order, then try again.'; return; }

    // Open synchronously from the click so browser popup blockers allow printing.
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      error = 'The print window was blocked. Allow pop-ups for localhost and click Print parcel label again.';
      return;
    }

    const labelMarkup = label.outerHTML;
    const printDocument = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parcel label - ${draft.invoiceNo.replace(/[&<>"']/g, '')}</title>
<style>
  @page { size: A5 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { width: 148mm; height: 210mm; margin: 0; padding: 0; background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; }
  body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .print-label { width: 148mm; height: 210mm; margin: 0; padding: 8mm; border: 0.35mm solid #111; background: #fff; color: #000; display: flex; flex-direction: column; overflow: hidden; }
  .label-booking-instructions { display:grid; grid-template-columns:1fr 1.35fr; gap:4mm; padding:4mm; margin-bottom:5mm; border:0.7mm solid #000; background:#fff; }
  .label-booking-instructions > div { display:flex; flex-direction:column; gap:2mm; min-width:0; }
  .label-booking-instructions span { font-size:8pt; font-weight:800; letter-spacing:.2mm; }
  .label-booking-instructions strong { font-size:19pt; line-height:1.15; overflow-wrap:anywhere; }
  .label-booking-instructions .label-payment { border-left:0.4mm solid #000; padding-left:4mm; }
  .label-booking-instructions .label-payment strong { font-size:17pt; }
  .label-brand { display:flex; justify-content:space-between; align-items:flex-start; gap:5mm; border-bottom:0.5mm solid #000; padding-bottom:5mm; font-size:12pt; line-height:1.25; }
  .label-brand strong { font-size:15pt; font-weight:800; }
  .label-brand span { font-size:9pt; font-weight:700; text-align:right; }
  .label-grid { display:grid; grid-template-columns:1fr 1fr; gap:7mm; padding:7mm 0; }
  .label-grid > div { display:flex; flex-direction:column; gap:2mm; min-width:0; font-size:10pt; line-height:1.35; overflow-wrap:anywhere; }
  .label-grid > div > b { font-size:9pt; border-bottom:0.3mm solid #555; padding-bottom:2mm; margin-bottom:1mm; }
  .label-grid strong { font-size:12pt; line-height:1.3; }
  .label-bottom { margin-top:auto; border-top:0.5mm solid #000; padding-top:5mm; display:flex; flex-direction:column; gap:3mm; font-size:10pt; line-height:1.35; }
  .label-bottom strong { font-size:14pt; letter-spacing:.15mm; overflow-wrap:anywhere; }
  @media screen { body { margin: 16px auto; box-shadow: 0 2px 18px #0002; } }
</style></head><body>${labelMarkup}</body></html>`;

    printWindow.addEventListener('load', () => {
      printWindow.focus();
      printWindow.print();
    }, { once: true });
    printWindow.document.open();
    printWindow.document.write(printDocument);
    printWindow.document.close();
  }

  function closeOrder() { stopCameraScan(); selected = null; draft = null; draftVersion=undefined; }

  async function saveDispatch() {
    if(isTelecaller||!db||!draft||!selected||!currentUid||saving||loading||!authorized||auth?.currentUser?.uid!==currentUid||dispatchOwner!==currentUid)return;
    if(dispatchRecoveryBlocked){error='A saved dispatch request needs review before this shipment can be edited.';return;}
    if(dispatchPending){await retryDispatch();return;}
    error='';notice='';
    if(!functions){error='Dispatch service unavailable. Nothing was saved.';return;}
    if(draftVersion===undefined){error='This dispatch record has no valid version. Refresh and ask an administrator to review it.';return;}
    if (!draft.recipientName.trim() || !draft.recipientMobile.trim() || !draft.addressLine.trim() || !draft.city.trim() || !draft.state.trim() || !/^\d{6}$/.test(draft.pincode.trim())) {
      error='Complete recipient name, mobile, address, city, state and 6-digit PIN code.'; return;
    }
    if(draft.trackingNumber.trim()&&!draft.courier.trim()){error='Select or enter the courier before adding a tracking number.';return;}
    if(!Number.isFinite(Number(draft.codAmount))||!Number.isFinite(Number(draft.shippingCharge))||draft.codAmount<0||draft.shippingCharge<0){error='COD amount and shipping charge must be nonnegative numbers.';return;}
    if(draft.status==='returned'&&!draft.rtoReason.trim()){error='Enter the RTO reason before saving a returned shipment.';return;}
    if(['received','inspected','closed'].includes(draft.rtoStatus)&&(!draft.rtoReceivedCondition||!draft.rtoStockDisposition)){error='Record the returned parcel condition and stock disposition first.';return;}
    const details:DispatchDetails={
      recipientName:draft.recipientName.trim(),recipientMobile:draft.recipientMobile.trim(),addressLine:draft.addressLine.trim(),
      city:draft.city.trim(),state:draft.state.trim(),pincode:draft.pincode.trim(),postOffice:draft.postOffice.trim(),
      courier:draft.courier.trim(),trackingNumber:draft.trackingNumber.trim(),status:draft.status,codAmount:Number(draft.codAmount||0),shippingCharge:Number(draft.shippingCharge||0),notes:draft.notes.trim(),
      rtoReason:draft.rtoReason.trim(),rtoStatus:draft.rtoStatus||'not_started',rtoTrackingNumber:draft.rtoTrackingNumber.trim(),
      rtoReceivedCondition:draft.rtoReceivedCondition,rtoStockDisposition:draft.rtoStockDisposition,rtoRemarks:draft.rtoRemarks.trim()
    };
    const pending:PendingDispatch={uid:currentUid,invoiceNo:selected.invoiceNo,payload:{saleId:selected.id,requestId:crypto.randomUUID(),expectedVersion:draftVersion,details}};
    try{sessionStorage.setItem(dispatchKey(currentUid),JSON.stringify(pending));dispatchPending=pending;stopCameraScan();await retryDispatch();}
    catch{error='Unable to preserve the dispatch request before submitting. Nothing was saved.';}
  }

  if (auth) observeComponentAuth(auth, () => { void load(); });
  else { loading=false; error='Firebase Authentication is not configured.'; }
  import './Fulfilment.css';
</script>
<div class="fulfilment-module">
<div class="page-heading">
  <div><p class="eyebrow">INVENTORY & SUPPLY</p><h1>Fulfilment & Dispatch</h1><p class="muted">{isTelecaller ? 'Read-only tracking for online orders attributed to your CRM leads. Use the latest status and tracking details to update customers.' : 'Online POS orders arrive with saved recipient and delivery address. Manage courier dispatch and tracking manually here.'}</p></div>
  <button class="refresh" onclick={load} disabled={loading}>{loading?'Loading…':'↻ Refresh'}</button>
</div>
{#if error}<div class="message error">{error}</div>{/if}
{#if notice}<div class="message success">{notice}</div>{/if}
{#if authorized}
  {#if dispatchRecoveryBlocked}<div class="message error" role="alert">A saved dispatch submission needs review before another shipment can be edited.</div>
  {:else if dispatchPending&&!isTelecaller}<div class="message" role="status"><span>Unconfirmed dispatch submission for {dispatchPending.invoiceNo}. Retry unchanged before editing another shipment.</span> <button class="primary" onclick={retryDispatch} disabled={saving||loading}>{saving?'Confirming…':'Retry same dispatch'}</button></div>{/if}
  <div class="metrics">
    <div><span>Online orders</span><strong>{queued.length}</strong></div>
    <div><span>Pending / packed</span><strong>{pendingCount}</strong></div>
    <div><span>Dispatched / in transit</span><strong>{dispatchedCount}</strong></div>
    <div><span>Delivered</span><strong>{deliveredCount}</strong></div>
    <div><span>RTO shipments</span><strong>{rtoCount}</strong></div>
  </div>
  <section class="panel">
    <div class="toolbar"><input aria-label="Search orders" bind:value={search} placeholder="Search invoice, customer, mobile or tracking number…"/><select aria-label="Dispatch status" bind:value={filter}><option value="all">All statuses</option><option value="rto">RTO only</option>{#each statuses as s}<option value={s.value}>{s.label}</option>{/each}</select></div>
    {#if loading}<div class="empty">Loading online orders…</div>
    {:else if filtered.length===0}<div class="empty"><strong>No online orders found</strong><span>Completed POS orders with the Online sales channel will appear here.</span></div>
    {:else}
      <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Mobile</th>{#if !isTelecaller}<th>PIN / Post office</th><th>Order value</th><th>Payment</th>{/if}<th>Dispatch status</th><th>RTO status</th><th>Courier / Tracking</th>{#if isTelecaller}<th>Customer update</th>{:else}<th></th>{/if}</tr></thead><tbody>
        {#each filtered as s (s.id)}
          <tr><td><strong>{s.invoiceNo}</strong></td><td>{dateLabel(s)}</td><td>{s.customerName||'—'}</td><td>{s.customerMobile||'—'}</td>{#if !isTelecaller}<td>{records[s.id]?.pincode||s.shippingPincode||'—'} · {records[s.id]?.postOffice||s.shippingPostOffice||'—'}</td><td>{money(s.total)}</td><td>{s.paymentMode||'—'}</td>{/if}<td><span class="status" class:done={displayStatus(s)==='delivered'}>{statuses.find(x=>x.value===displayStatus(s))?.label??displayStatus(s)}</span></td><td>{displayStatus(s)==='returned' ? (records[s.id]?.rtoStatus || 'Not started').replaceAll('_',' ') : '—'}</td><td>{records[s.id]?.courier||'—'}{#if records[s.id]?.trackingNumber}<br/><strong>{records[s.id].trackingNumber}</strong><br/><button class="tracking-copy" type="button" onclick={() => copyTrackingNumber(s)}>Copy tracking number</button>{#if trackingUrl(s)}<br/><a class="tracking-link" href={trackingUrl(s)} target="_blank" rel="noreferrer">Open courier tracking ↗</a>{/if}{/if}</td>{#if isTelecaller}<td>{#if whatsAppUrl(s)}<a class="action" href={whatsAppUrl(s)} target="_blank" rel="noreferrer" onclick={() => { void recordWhatsAppPrepared(s); }}>WhatsApp</a>{:else}—{/if}</td>{:else}<td><button class="action" onclick={()=>openOrder(s)} disabled={!!dispatchPending||dispatchRecoveryBlocked||saving||loading}>{records[s.id]?'Manage':'Prepare'}</button></td>{/if}</tr>
        {/each}
      </tbody></table></div>
      <div class="dispatch-mobile-cards" aria-label="Online dispatch orders">
        {#each filtered as s (s.id)}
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
              <button class="action dispatch-card-action" onclick={()=>openOrder(s)} disabled={!!dispatchPending||dispatchRecoveryBlocked||saving||loading}>{records[s.id]?'Manage shipment':'Prepare shipment'}</button>
            {:else}
              <div class="dispatch-card-tracking">{#if records[s.id]?.trackingNumber}<span>{records[s.id]?.courier||'Courier'} · {records[s.id].trackingNumber}</span><button class="tracking-copy" type="button" onclick={() => copyTrackingNumber(s)}>Copy</button>{:else}<span class="muted">Tracking not available</span>{/if}</div>
              {#if whatsAppUrl(s)}<a class="action dispatch-card-action" href={whatsAppUrl(s)} target="_blank" rel="noreferrer" onclick={() => { void recordWhatsAppPrepared(s); }}>WhatsApp customer</a>{/if}
            {/if}
          </article>
        {/each}
      </div>
    {/if}
    {#if isTelecaller}
      <div class="activity-list">
        <h3>Recent customer updates & status changes</h3>
        {#each filtered as sale (sale.id)}
          {#if (eventHistory[sale.id] ?? []).length}
            <div class="activity-order"><strong>{sale.invoiceNo} · {sale.customerName}</strong>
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

{#if !isTelecaller && selected && draft}
  <div class="overlay" role="presentation" onclick={(e)=>{if(e.target===e.currentTarget)closeOrder();}}>
    <dialog open class="drawer" aria-label="Dispatch order details">
      <div class="drawer-head"><div><p class="eyebrow">SHIPMENT WORKSPACE</p><h2>{selected.invoiceNo}</h2><p class="muted">{selected.customerName} · {money(selected.total)}</p></div><button class="close" onclick={closeOrder}>Close</button></div>
      <div class="form-grid">
        {#if dispatchPending}<p class="wide message" role="status">Submission is unconfirmed. Retry the same saved details below.</p>{/if}
        <label>Recipient name *<input bind:value={draft.recipientName} disabled={saving||!!dispatchPending}/></label>
        <label>Mobile number *<input bind:value={draft.recipientMobile} disabled={saving||!!dispatchPending}/></label>
        <label class="wide">Full address *<textarea rows="2" bind:value={draft.addressLine} disabled={saving||!!dispatchPending}></textarea></label>
        <label>City *<input bind:value={draft.city} disabled={saving||!!dispatchPending}/></label><label>State *<input bind:value={draft.state} disabled={saving||!!dispatchPending}/></label>
        <label>PIN code *<input maxlength="6" inputmode="numeric" value={draft.pincode} disabled={saving||!!dispatchPending} oninput={handleDispatchPinInput}/></label>
        <label>Area / locality (optional)<input bind:value={draft.postOffice} disabled={saving||!!dispatchPending} placeholder="Neighbourhood or delivery locality"/></label>
        <label>Dispatch status<select bind:value={draft.status} disabled={saving||!!dispatchPending}>{#each statuses as s}<option value={s.value}>{s.label}</option>{/each}</select></label>
        <label>Courier / service<input bind:value={draft.courier} disabled={saving||!!dispatchPending} placeholder="Enter courier / service name"/></label>
        <label class="wide">Tracking / Consignment number<input bind:value={draft.trackingNumber} disabled={saving||!!dispatchPending} placeholder="Scan or enter courier tracking number"/><span class="field-help">A USB/Bluetooth 2D scanner works here like a keyboard. Click the camera option to scan with a supported mobile browser.</span></label>
        <div class="scan-actions wide"><button type="button" class="secondary" onclick={startCameraScan} disabled={saving||!!dispatchPending}>▣ Scan with camera</button><button type="button" class="secondary" onclick={printParcelLabel} disabled={saving||!!dispatchPending||draft.status === 'pending' || draft.status === 'cancelled' || draft.status === 'returned'}>Download / Print A5 India Post label</button></div>
        {#if cameraError}<p class="camera-error wide">{cameraError}</p>{/if}
        {#if cameraOpen}<div class="camera-panel wide"><video bind:this={videoElement} playsinline muted></video><div><span>Align the consignment barcode or QR code inside the camera view.</span><button type="button" class="close" onclick={stopCameraScan}>Stop camera</button></div></div>{/if}
        <label>COD amount (₹)<input type="number" min="0" step="0.01" bind:value={draft.codAmount} disabled={saving||!!dispatchPending}/></label>
        <label>Shipping charge (₹)<input type="number" min="0" step="0.01" bind:value={draft.shippingCharge} disabled={saving||!!dispatchPending}/></label>
        <label class="wide">Dispatch notes<textarea rows="2" bind:value={draft.notes} disabled={saving||!!dispatchPending} placeholder="Packing instructions, delivery remarks…"></textarea></label>
        {#if draft.status === 'returned' || draft.rtoStatus !== 'not_started'}
          <div class="wide rto-panel">
            <div class="rto-heading"><strong>Return to Origin (RTO) management</strong><span>Record return progress and stock inspection. This does not automatically change inventory.</span></div>
            <div class="form-grid rto-grid">
              <label>RTO reason *<select bind:value={draft.rtoReason} disabled={saving||!!dispatchPending}><option value="">Select reason</option><option value="customer_unavailable">Customer unavailable</option><option value="customer_refused">Customer refused</option><option value="address_incomplete">Incomplete / incorrect address</option><option value="delivery_attempt_failed">Delivery attempts failed</option><option value="cod_not_paid">COD not paid</option><option value="undelivered_return">Undelivered – returned by courier</option><option value="other">Other</option></select></label>
              <label>Return shipment status<select bind:value={draft.rtoStatus} disabled={saving||!!dispatchPending}><option value="not_started">Not started</option><option value="initiated">RTO initiated</option><option value="in_transit">Returning to sender</option><option value="received">Received at store</option><option value="inspected">Inspected</option><option value="closed">Closed</option></select></label>
              <label>Return tracking / AWB<input bind:value={draft.rtoTrackingNumber} disabled={saving||!!dispatchPending} placeholder="Return consignment number" /></label>
              <label>Parcel condition on receipt<select bind:value={draft.rtoReceivedCondition} disabled={saving||!!dispatchPending}><option value="">Not inspected</option><option value="sealed_intact">Sealed and intact</option><option value="opened_intact">Opened, products intact</option><option value="damaged">Damaged</option><option value="missing_items">Items missing</option></select></label>
              <label>Stock disposition<select bind:value={draft.rtoStockDisposition} disabled={saving||!!dispatchPending}><option value="">Not decided</option><option value="restock_after_check">Restock after quality check</option><option value="quarantine">Quarantine for inspection</option><option value="damaged_writeoff">Damaged – hold for write-off review</option><option value="missing_items_review">Missing items – reconciliation required</option></select></label>
              <label class="wide">RTO remarks<textarea rows="2" bind:value={draft.rtoRemarks} disabled={saving||!!dispatchPending} placeholder="Courier remarks, inspection notes, reconciliation details…"></textarea></label>
            </div>
            <p class="rto-warning">Important: RTO receipt and stock disposition are recorded here only. Inventory quantities are not adjusted automatically; complete a separate verified stock receipt / adjustment.</p>
          </div>
        {/if}
      </div>
      <section class="print-label" aria-label="A5 India Post Speed Post label">
        <div class="label-booking-instructions">
          <div><span>INDIA POST CUSTOMER ID</span><strong>13090751</strong></div>
          <div class="label-payment"><span>BOOKING PAYMENT METHOD</span><strong>{(selected.paymentMode.toLowerCase().includes('cod') || selected.paymentMode.toLowerCase().includes('cash on delivery')) ? `COD – ${money(draft.codAmount || selected.total)}` : 'PREPAID'}</strong></div>
        </div>
        <div class="label-brand"><strong>INDIA POST · SPEED POST</strong><span>DOMESTIC CONSIGNMENT</span></div>
        <div class="label-grid">
          <div><b>FROM / SENDER</b><strong>DURGA VENTURES</strong><span>Shop No. 6, Upper Ground Floor</span><span>Kadri Mallikatte Market Complex</span><span>Mangaluru, Karnataka – 575002</span><span>Mobile: 8618486377</span></div>
          <div><b>TO / RECIPIENT</b><strong>{selected.customerName}</strong><span>Mobile: {selected.customerMobile}</span><span>{selected.shippingAddress || selected.customerAddress}</span><span>{selected.shippingCity}, {selected.shippingState}</span><strong>PIN: {selected.shippingPincode}</strong><span>{selected.shippingPostOffice}</span></div>
        </div>
        <div class="label-bottom"><span>Order / Invoice: {selected.invoiceNo}</span><strong>CONSIGNMENT NO.: {draft.trackingNumber || 'TO BE ENTERED AFTER BOOKING'}</strong></div>
      </section>
      <div class="drawer-foot"><span class="hint">This updates the separate dispatch record; the original sales invoice and stock movements remain unchanged.</span><button class="primary" onclick={saveDispatch} disabled={saving||dispatchRecoveryBlocked||loading}>{saving?'Saving…':dispatchPending?'Retry same dispatch':'Save dispatch details'}</button></div>
    </dialog>
  </div>
{/if}
</div>
