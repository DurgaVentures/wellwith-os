/** Version token for the existing upcoming exhibition activation action.
 * The server independently requires a real Firestore Timestamp and rejects
 * closure records, past dates and non-matching state.
 */
export function exhibitionEnableVersion(event:{status:string;updatedAt?:unknown;createdAt?:unknown}):string{
 const version=(value:unknown)=>{
  if(!value||typeof value!=='object')return '';
  const stamp=value as {seconds?:unknown;nanoseconds?:unknown};
  return Number.isSafeInteger(stamp.seconds)&&Number.isInteger(stamp.nanoseconds)&&Number(stamp.nanoseconds)>=0&&Number(stamp.nanoseconds)<1e9?String(stamp.seconds)+':'+String(stamp.nanoseconds):'';
 };
 const updated=version(event.updatedAt);if(updated)return updated;
 const created=version(event.createdAt);
 return event.updatedAt===undefined&&['draft','planned','upcoming'].includes(event.status)&&created?'created:'+created:'';
}
