/** Business attendance is always keyed to Asia/Kolkata, regardless of device time zone. */
export function indiaAttendanceDate(now = new Date()): string {
  const p = new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Kolkata'}).formatToParts(now);
  const v=(name:string)=>p.find(item=>item.type===name)?.value??'';
  return `${v('year')}-${v('month')}-${v('day')}`;
}
