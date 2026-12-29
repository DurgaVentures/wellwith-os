import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
const MiB=1024*1024, MAX_IMAGE=5*MiB, MAX_VIDEO=16*MiB;
const fail=(reason:string):never=>{throw new Error(reason);};
type Box={type:string;start:number;end:number};
const tag=(d:Buffer,p:number)=>d.toString('ascii',p,p+4);
const dimensions=(w:number,h:number)=>{if(!w||!h||w>4096||h>4096)fail('Choose a sample at most 4096 × 4096 pixels.');};
function verifyPng(d:Buffer){
 if(!d.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))fail('PNG signature is invalid.');
 let p=8,w=0,h=0,channels=0,header=false,end=false,idat=false,dataEnded=false;const compressed:Buffer[]=[];
 // CRC verifies chunk framing; decompression is bounded before provider upload.
 const crc=(bytes:Buffer)=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 while(p<d.length){
  if(p+12>d.length)fail('PNG chunk is truncated.');
  const len=d.readUInt32BE(p),t=tag(d,p+4),start=p+8,finish=start+len;
  if(finish+4>d.length||crc(d.subarray(p+4,finish))!==d.readUInt32BE(finish))fail('PNG chunk checksum/framing is invalid.');
  if(!header&&t!=='IHDR')fail('PNG image header is missing.');
  if(t==='IHDR'){
   if(header||len!==13)fail('PNG image header is invalid.');
   w=d.readUInt32BE(start);h=d.readUInt32BE(start+4);dimensions(w,h);
   // Narrow deterministic sample support: 8-bit noninterlaced grayscale/RGB/RGBA.
   const color=d[start+9];channels=color===0?1:color===2?3:color===4?2:color===6?4:0;
   if(d[start+8]!==8||!channels||d[start+10]||d[start+11]||d[start+12])fail('Use a standard noninterlaced 8-bit grayscale, RGB or RGBA PNG sample.');
   header=true;
  } else if(t==='IDAT'){if(dataEnded)fail('PNG image data is not contiguous.');idat=true;compressed.push(d.subarray(start,finish));}
  else if(t==='IEND'){if(len||!idat||finish+4!==d.length)fail('PNG image end is invalid.');end=true;}
  else {if(idat)dataEnded=true;if(t[0]===t[0].toUpperCase()&&t!=='PLTE')fail('PNG critical chunk is unsupported.');}
  p=finish+4;
 }
 if(!end)fail('PNG image is incomplete.');
 const row=w*channels+1,limit=row*h;
 let pixels:Buffer;try{pixels=inflateSync(Buffer.concat(compressed),{maxOutputLength:limit});}catch{return fail('PNG image data could not be decoded.');}
 if(pixels.length!==limit)fail('PNG image rows are incomplete.');
 for(let i=0;i<pixels.length;i+=row)if(pixels[i]>4)fail('PNG row filter is invalid.');
}
function verifyJpeg(d:Buffer){
 if(d.length<16||d[0]!==255||d[1]!==216||d[d.length-2]!==255||d[d.length-1]!==217)fail('JPEG start/end marker is invalid.');
 let p=2,sof=false,scan=false,entropy=false;
 while(p<d.length-2){
  if(!entropy){
   if(d[p++]!==255)fail('JPEG marker is invalid.');
   while(p<d.length&&d[p]===255)p++;
   const m=d[p++];
   if(m===0||m===216||m===217||m>=208&&m<=215||p+2>d.length)fail('JPEG segment is invalid.');
   const n=d.readUInt16BE(p),end=p+n;if(n<2||end>d.length-2)fail('JPEG segment is truncated.');
   if(m===192||m===194){
    if(sof||n<11||d[p+2]!==8)fail('Use an 8-bit baseline or progressive JPEG sample.');
    dimensions(d.readUInt16BE(p+5),d.readUInt16BE(p+3));const components=d[p+7];if(![1,3].includes(components)||n!==8+3*components)fail('JPEG components are unsupported.');sof=true;
   }else if(m>=193&&m<=207&&![194,196,200,204].includes(m))fail('JPEG encoding is unsupported.');
   if(m===218){if(!sof||n<6)fail('JPEG scan header is invalid.');scan=true;entropy=true;}
   p=end;
  }else{
   if(d[p++]!==255)continue;
   while(p<d.length&&d[p]===255)p++;
   const m=d[p];if(m===0||m>=208&&m<=215){p++;continue;}
   // Next segment begins with the final marker FF, parsed in the normal loop.
   p--;entropy=false;
  }
 }
 if(!sof||!scan)fail('JPEG image has no supported scan.');
}
function boxes(d:Buffer,start:number,end:number):Box[]{
 const list:Box[]=[];let p=start;
 while(p<end){
  if(p+8>end||list.length>=4096)fail('MP4 box structure is incomplete or excessive.');
  const n=d.readUInt32BE(p),type=tag(d,p+4);
  // Samples are bounded below 16 MiB; no extended-length or open-ended boxes.
  if(n<8||p+n>end||!(/^[\x20-\x7e]{4}$/.test(type)))fail('MP4 box framing is unsupported.');
  list.push({type,start:p+8,end:p+n});p+=n;
 }
 return list;
}
function one(list:Box[],type:string):Box{const matches=list.filter(b=>b.type===type);if(matches.length!==1)fail('MP4 requires exactly one '+type+' box.');return matches[0];}
const children=(d:Buffer,b:Box)=>boxes(d,b.start,b.end);
function verifyAvc(d:Buffer,b:Box){
 const p=b.start;if(b.end-p<11||d[p]!==1||(d[p+4]&3)!==3)fail('MP4 H.264 sample configuration is invalid.');
 let at=p+6;const sps=d[p+5]&31;if(!sps)fail('MP4 H.264 SPS is missing.');
 const nal=(kind:number)=>{if(at+2>b.end)fail('MP4 codec configuration is truncated.');const n=d.readUInt16BE(at);at+=2;if(n<1||at+n>b.end||(d[at]&31)!==kind)fail('MP4 codec configuration is invalid.');at+=n;};
 for(let i=0;i<sps;i++)nal(7);
 if(at>=b.end||!d[at])fail('MP4 H.264 PPS is missing.');
 const pps=d[at++];for(let i=0;i<pps;i++)nal(8);
}
function verifyAac(d:Buffer,b:Box){
 // Parse the ISO BMFF ES descriptor hierarchy and AAC-LC AudioSpecificConfig.
 let p=b.start+4;const descriptor=(limit:number,expected:number)=>{
  if(p>=limit||d[p++]!==expected)fail('MP4 AAC descriptor is unsupported.');
  let n=0,closed=false;for(let i=0;i<4;i++){if(p>=limit)fail('MP4 AAC descriptor is truncated.');const x=d[p++];n=(n<<7)|(x&127);if(!(x&128)){closed=true;break;}}
  if(!closed||p+n>limit)fail('MP4 AAC descriptor is invalid.');return p+n;
 };
 const esEnd=descriptor(b.end,3);if(p+3>esEnd)fail('MP4 AAC stream descriptor is incomplete.');
 p+=2;const flags=d[p++];if(flags&224)fail('MP4 AAC external stream references are unsupported.');
 const decoderEnd=descriptor(esEnd,4);if(p+13>decoderEnd||d[p]!==64||(d[p+1]>>2)!==5)fail('MP4 audio must be AAC.');
 p+=13;const configEnd=descriptor(decoderEnd,5);if(p+2>configEnd||(d[p]>>3)!==2)fail('MP4 audio must be AAC-LC.');
}
function verifySamples(d:Buffer,table:Box[],mdat:Box){
 const size=one(table,'stsz'),timing=one(table,'stts'),mapping=one(table,'stsc');
 if(size.end-size.start<12||timing.end-timing.start<16||mapping.end-mapping.start<20)fail('MP4 sample tables are incomplete.');
 const fixed=d.readUInt32BE(size.start+4),count=d.readUInt32BE(size.start+8);
 if(!count||count>1_000_000||(!fixed&&size.end-size.start!==12+4*count)||fixed&&size.end-size.start!==12)fail('MP4 sample size table is invalid.');
 let bytes=fixed*count;if(!fixed)for(let i=0;i<count;i++){const n=d.readUInt32BE(size.start+12+i*4);if(!n)fail('MP4 contains an empty sample.');bytes+=n;}
 if(!bytes||bytes>mdat.end-mdat.start)fail('MP4 sample data is incomplete.');
 const times=d.readUInt32BE(timing.start+4);if(!times||timing.end-timing.start!==8+8*times)fail('MP4 sample timing table is invalid.');
 let total=0;for(let i=0;i<times;i++){const n=d.readUInt32BE(timing.start+8+i*8),delta=d.readUInt32BE(timing.start+12+i*8);if(!n||!delta)fail('MP4 sample timing is invalid.');total+=n;}
 if(total!==count)fail('MP4 sample timing and count do not match.');
 const chunkTables=table.filter(b=>b.type==='stco'||b.type==='co64');if(chunkTables.length!==1)fail('MP4 chunk offsets are missing.');
 const offsets=chunkTables[0],width=offsets.type==='stco'?4:8;if(offsets.end-offsets.start<12)fail('MP4 chunk offsets are incomplete.');
 const chunks=d.readUInt32BE(offsets.start+4);if(!chunks||offsets.end-offsets.start!==8+chunks*width)fail('MP4 chunk offsets are invalid.');
 const maps=d.readUInt32BE(mapping.start+4);if(!maps||mapping.end-mapping.start!==8+12*maps)fail('MP4 chunk mapping is invalid.');
 const rows:{first:number;count:number}[]=[];
 for(let i=0;i<maps;i++){const at=mapping.start+8+i*12,first=d.readUInt32BE(at),n=d.readUInt32BE(at+4),entry=d.readUInt32BE(at+8);if(!n||entry!==1||first<1||first>chunks||(!i&&first!==1)||(i>0&&first<=rows[i-1].first))fail('MP4 chunk mapping is unsupported.');rows.push({first,count:n});}
 let sample=0,row=0,previousEnd=mdat.start;
 for(let i=0;i<chunks;i++){
  while(row+1<rows.length&&i+1>=rows[row+1].first)row++;
  const at=offsets.start+8+i*width,offset=width===4?d.readUInt32BE(at):Number(d.readBigUInt64BE(at));
  if(!Number.isSafeInteger(offset)||offset<mdat.start||offset<previousEnd)fail('MP4 chunk offset is invalid.');
  let chunkBytes=0;for(let j=0;j<rows[row].count;j++){if(sample>=count)fail('MP4 chunk maps too many samples.');chunkBytes+=fixed||d.readUInt32BE(size.start+12+4*sample);sample++;}
  if(offset+chunkBytes>mdat.end)fail('MP4 chunk data is truncated.');previousEnd=offset+chunkBytes;
 }
 if(sample!==count)fail('MP4 chunk mapping is incomplete.');
}
function verifyMp4(d:Buffer){
 const top=boxes(d,0,d.length),ftyp=one(top,'ftyp'),mdat=one(top,'mdat'),moov=one(top,'moov');
 if(ftyp.start!==8||ftyp.end-ftyp.start<8||mdat.end<=mdat.start||top.some(b=>b.type==='moof'))fail('Use a complete, non-fragmented MP4 clip.');
 const movie=children(d,moov),tracks=movie.filter(b=>b.type==='trak');if(tracks.length<1||tracks.length>2)fail('MP4 must have one H.264 video track and optional AAC-LC audio.');
 let videos=0,audios=0;
 for(const trak of tracks){
  const mdia=one(children(d,trak),'mdia'),media=children(d,mdia),hdlr=one(media,'hdlr');
  if(hdlr.end-hdlr.start<12)fail('MP4 media handler is missing.');
  const type=tag(d,hdlr.start+8),minf=one(media,'minf'),stbl=one(children(d,minf),'stbl'),table=children(d,stbl),stsd=one(table,'stsd');
  verifySamples(d,table,mdat);
  if(stsd.end-stsd.start<16||d.readUInt32BE(stsd.start+4)!==1)fail('MP4 must have a single codec entry per track.');
  const entries=boxes(d,stsd.start+8,stsd.end);if(entries.length!==1)fail('MP4 sample entry is invalid.');
  const e=entries[0];
  if(type==='vide'){
   videos++;if(!['avc1','avc3'].includes(e.type)||e.end-e.start<78)fail('MP4 video must be H.264 (AVC).');
   dimensions(d.readUInt16BE(e.start+24),d.readUInt16BE(e.start+26));
   verifyAvc(d,one(boxes(d,e.start+78,e.end),'avcC'));
  }else if(type==='soun'){
   audios++;if(e.type!=='mp4a'||e.end-e.start<28||d.readUInt16BE(e.start+8)!==0)fail('MP4 audio must be AAC-LC.');
   verifyAac(d,one(boxes(d,e.start+28,e.end),'esds'));
  }else fail('MP4 contains an unsupported media track.');
 }
 if(videos!==1||audios>1)fail('MP4 must have exactly one H.264 video track.');
}
/** Structural verification only for JPEG/MP4; the provider performs final decoding/approval.
 * PNG image data additionally undergoes bounded decompression.
 */
export function validateTemplateMedia(value:unknown){
 const v=value as {name?:unknown;mimeType?:unknown;base64?:unknown;format?:unknown}|null;
 if(!v||!['IMAGE','VIDEO'].includes(String(v.format)))fail('Choose an image or video header.');
 const format=String(v!.format),mimeType=String(v!.mimeType),limit=format==='IMAGE'?MAX_IMAGE:MAX_VIDEO;
 if(!(format==='IMAGE'?['image/jpeg','image/png'].includes(mimeType):mimeType==='video/mp4')||typeof v!.name!=='string'||!v!.name.trim()||v!.name.length>180||typeof v!.base64!=='string'||v!.base64.length>Math.ceil(limit/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(v!.base64))fail('Choose a JPEG/PNG image up to 5 MiB or H.264 MP4 clip up to 16 MiB.');
 const data=Buffer.from(v!.base64 as string,'base64');if(!data.length||data.length>limit||data.toString('base64')!==v!.base64)fail('Sample data is invalid.');
 if(mimeType==='image/png')verifyPng(data);else if(mimeType==='image/jpeg')verifyJpeg(data);else verifyMp4(data);
 return {format:format as 'IMAGE'|'VIDEO',mimeType,name:(v!.name as string).replace(/[\\/\u0000-\u001f]/g,'_'),data,sha256:createHash('sha256').update(data).digest('hex')};
}
