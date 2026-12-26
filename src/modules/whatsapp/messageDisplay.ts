type ReceivedMessage={type:string;direction?:string;content:Record<string,unknown>};
const attachmentLabels:Record<string,string>={image:'Photo',video:'Video',audio:'Voice message / audio',document:'Document',sticker:'Sticker'};
export function preferredCustomerName(profileName:string,waId:string,verifiedName?:string|null):string {
 return verifiedName?.trim()||profileName.trim()||waId;
}
export function receivedAttachment(message:ReceivedMessage){
 if(message.direction!=='inbound'||!Object.hasOwn(attachmentLabels,message.type))return null;
 const fileName=String(message.content.fileName||message.content.filename||'').trim();
 const caption=typeof message.content.caption==='string'?message.content.caption.trim():'';
 return {label:attachmentLabels[message.type],fileName,caption,available:/^\d{1,40}$/.test(String(message.content.mediaId??''))};
}

export function unavailableMessage(message:ReceivedMessage):boolean {
  return message.content.unavailable===true ||
    (['unsupported','unknown'].includes(message.type) && ![message.content.text,message.content.caption].some(v=>typeof v==='string'&&v.trim()));
}
export function displayReceivedMessage(message:ReceivedMessage):string {
  if(unavailableMessage(message))return 'Message content unavailable';
  if(message.type==='reaction'){
    const emoji=message.content.emoji;
    return typeof emoji==='string'&&emoji?'Reaction: '+emoji:'Reaction update';
  }
  if(message.type==='location'){
    const parts=[message.content.name,message.content.address].filter((v):v is string=>typeof v==='string'&&!!v.trim());
    const {latitude,longitude}=message.content;
    if(typeof latitude==='number'&&typeof longitude==='number'&&Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180)parts.push(latitude.toFixed(6)+', '+longitude.toFixed(6));
    return parts.length?'Shared location: '+parts.join(' · '):'Location message';
  }
  const text=[message.content.text,message.content.caption].find(v=>typeof v==='string'&&v.trim());
  return typeof text==='string'?text:attachmentLabels[message.type]||message.type+' message';
}

export function sentTemplateDocument(message:ReceivedMessage){
 if(message.direction!=='outbound'||message.type!=='template'||typeof message.content.documentName!=='string'||!message.content.documentName.toLowerCase().endsWith('.pdf'))return null;
 const invoice=typeof message.content.text==='string'&&message.content.text.includes('[Invoice PDF attached]');
 if(!invoice&&message.content.attachmentType!=='document')return null;
 return {label:'Sent PDF',fileName:message.content.documentName,caption:'',available:invoice||/^\d{1,40}$/.test(String(message.content.mediaId??''))};
}
