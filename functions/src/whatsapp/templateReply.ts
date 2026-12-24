import { randomUUID } from 'node:crypto';
import { getApp } from 'firebase-admin/app';
import { Timestamp, type DocumentData } from 'firebase-admin/firestore';
import { WHATSAPP_BUSINESS_ACCOUNT_ID } from './templateSync.js';

// No live routes. The fixture pins an approved template identity AND position.
// Never derive the payload or team from text, label, browser input or history.
const fixture = {name:'demo_invoice_help',language:'en_IN',templateId:'demo-v1',index:0};
const isolated = () => process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:18496' &&
  getApp().options.projectId === 'demo-wa-replies';

export function prepareReply(name:string,language:string,templateId:string,quickReply:boolean) {
  if (!isolated() || !quickReply || name !== fixture.name || language !== fixture.language ||
      templateId !== fixture.templateId) return;
  const payload = 'invoice_help_v1.'+randomUUID();
  return {
    components:[{type:'button',sub_type:'quick_reply',index:String(fixture.index),
      parameters:[{type:'payload',payload}]}],
    metadata:{...fixture,payload,account:WHATSAPP_BUSINESS_ACCOUNT_ID}
  };
}

export function replyContext(account:unknown, message:DocumentData) {
  const id = message.context?.id;
  if (!isolated() || account !== WHATSAPP_BUSINESS_ACCOUNT_ID || message.type !== 'button' ||
      typeof id !== 'string' || !/^wamid\.[^\s/]{1,506}$/.test(id) ||
      typeof message.id !== 'string' || !/^wamid\.[^\s/]{1,506}$/.test(message.id) ||
      typeof message.button?.payload !== 'string' || typeof message.timestamp !== 'string' ||
      !/^\d{10}$/.test(message.timestamp)) return;
  return id;
}

export function correlate(account:unknown, phone:string, message:DocumentData, origin?:DocumentData) {
  const context = replyContext(account,message);
  const pin = origin?.replyOrigin;
  const content = origin?.content;
  if (!context || !origin || origin.wamid !== context || origin.direction !== 'outbound' ||
      origin.type !== 'template' || origin.phoneNumberId !== phone || origin.waId !== message.from ||
      !['sent','delivered','read'].includes(origin.status) || origin.replyClaim ||
      !(origin.messageAt instanceof Timestamp) || Number(message.timestamp) < origin.messageAt.seconds ||
      Number(message.timestamp) > Timestamp.now().seconds ||
      content?.type !== 'template' || content.name !== fixture.name || content.language !== fixture.language ||
      content.templateSnapshot?.templateId !== fixture.templateId ||
      pin?.account !== account || pin.index !== fixture.index || pin.templateId !== fixture.templateId ||
      pin.name !== fixture.name || pin.language !== fixture.language ||
      typeof pin.payload !== 'string' || !/^invoice_help_v1\.[a-f0-9-]{36}$/.test(pin.payload) ||
      message.button.payload !== pin.payload) return;
  return {contextWamid:context, ...fixture, mode:'preview', team:'support'};
}
