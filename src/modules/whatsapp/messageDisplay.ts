type ReceivedMessage={type:string;content:Record<string,unknown>};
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
  return String(message.content.text ?? message.content.caption ?? (message.type+' message'));
}
