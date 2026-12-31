import {createHash} from 'node:crypto';
import type {DocumentData} from 'firebase-admin/firestore';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
/** Exact canonical stored WhatsApp line/mobile hash; never infer from name. */
export function exactAssignmentChat(conversationId:string,chat:DocumentData|undefined,mobile:string){
 return !!chat&&typeof conversationId==='string'&&/^[a-f0-9]{64}$/.test(conversationId)&&/^[6-9]\d{9}$/.test(mobile)&&typeof chat.phoneNumberId==='string'&&/^\d{1,64}$/.test(chat.phoneNumberId)&&typeof chat.waId==='string'&&[mobile,'91'+mobile].includes(chat.waId)&&hash(chat.phoneNumberId+':'+chat.waId)===conversationId;
}
