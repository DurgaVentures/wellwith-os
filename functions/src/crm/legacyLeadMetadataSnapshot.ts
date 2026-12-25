// A version token for genuinely unversioned, otherwise valid lead metadata.
// The whole exact snapshot is canonicalized in memory only. Unsupported or
// oversized legacy values are not eligible. Never store or send raw snapshots.
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const timestamp=(v:unknown):[number,number]|null=>{
  if(!record(v)||typeof v.toMillis!=='function'||!Number.isSafeInteger(v.seconds)||!Number.isInteger(v.nanoseconds))return null;
  const seconds=Number(v.seconds),nanos=Number(v.nanoseconds);
  return seconds>=-62135596800&&seconds<=253402300799&&nanos>=0&&nanos<1e9?[seconds,nanos]:null;
};
export const isLegacyLeadMetadataDigest=(v:unknown):v is string=>typeof v==='string'&&/^legacy-sha256:[0-9a-f]{64}$/.test(v);
export function legacyLeadMetadataSnapshot(data:unknown):string|null {
  if(!record(data)||!(data.updatedAt===undefined||data.updatedAt===null)||!timestamp(data.createdAt))return null;
  let nodes=0;
  const encode=(v:unknown,depth:number):unknown=>{
    if(++nodes>2000||depth>8)throw new Error('snapshot limit');
    if(v===null||typeof v==='boolean'||typeof v==='string')return v;
    if(typeof v==='number'&&Number.isFinite(v))return ['number',Object.is(v,-0)?'-0':String(v)];
    if(Array.isArray(v))return ['array',v.map(x=>encode(x,depth+1))];
    const ts=timestamp(v);
    if(ts)return ['timestamp',...ts];
    if(record(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)){
      return ['map',Object.keys(v).sort().map(k=>[k,encode(v[k],depth+1)])];
    }
    throw new Error('unsupported legacy value');
  };
  try{
    const result=JSON.stringify(encode(data,0));
    return result.length<=65536?result:null;
  }catch{return null;}
}
