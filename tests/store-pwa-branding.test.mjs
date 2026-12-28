import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
const root=resolve('public');
const read=(dir,file)=>readFileSync(resolve(dir,file));
const text=(dir,file)=>read(dir,file).toString('utf8');
const files=['wellwith-store-mark-v1.svg','wellwith-store-180-v1.png','wellwith-store-192-v1.png','wellwith-store-512-v1.png','wellwith-store-badge-96-v1.png'];
const green=[18,81,61,255];
function paeth(a,b,c){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;}
function decodePng(bytes){
 assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);
 let width,height;const idat=[];
 for(let pos=8;pos<bytes.length;){const n=bytes.readUInt32BE(pos),type=bytes.toString('ascii',pos+4,pos+8),data=bytes.subarray(pos+8,pos+8+n);assert.equal(data.length,n);if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);assert.deepEqual([...data.subarray(8)],[8,6,0,0,0],'8-bit non-interlaced RGBA');}if(type==='IDAT')idat.push(data);pos+=n+12;if(type==='IEND')break;}
 const stride=width*4,raw=inflateSync(Buffer.concat(idat)),rgba=new Uint8Array(width*height*4);assert.equal(raw.length,(stride+1)*height);
 for(let y=0;y<height;y++){const type=raw[y*(stride+1)];assert.ok(type<=4);for(let x=0;x<stride;x++){const i=y*stride+x,a=x>=4?rgba[i-4]:0,b=y?rgba[i-stride]:0,c=y&&x>=4?rgba[i-stride-4]:0;rgba[i]=(raw[y*(stride+1)+x+1]+[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][type])&255;}}
 return {width,height,rgba};
}
test('existing official path is unchanged, premium icon PNG sizes are opaque and maskable safe, badge has white alpha silhouette',()=>{
 const old=text(root,'icons/wellwith-icon.svg'),mark=text(root,'icons/wellwith-store-mark-v1.svg');
 assert.equal(mark.match(/<path[^>]* d="([^"]+)"/)?.[1],old.match(/<path[^>]* d="([^"]+)"/)?.[1]);assert.ok(!/<text\b/.test(mark));
 for(const size of [180,192,512]){
  const icon=decodePng(read(root,'icons/wellwith-store-'+size+'-v1.png'));assert.equal(icon.width,size);assert.equal(icon.height,size);let white=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const rgba=[...icon.rgba.subarray((y*size+x)*4,(y*size+x)*4+4)];assert.equal(rgba[3],255);if(rgba[0]===green[0]&&rgba[1]===green[1]&&rgba[2]===green[2])continue;
   assert.ok(Math.hypot(x+.5-size/2,y+.5-size/2)<size*.4,'white mark and antialias remain inside safe zone');if(rgba.slice(0,3).every(c=>c>=245))white++;}
  assert.ok(white>size*size*.025,'visible white symbol');
 }
 const badge=decodePng(read(root,'icons/wellwith-store-badge-96-v1.png'));assert.equal(badge.width,96);assert.equal(badge.height,96);assert.equal(badge.rgba[3],0);let ink=0;
 for(let i=0;i<badge.rgba.length;i+=4)if(badge.rgba[i+3]){assert.deepEqual([...badge.rgba.subarray(i,i+3)],[255,255,255]);ink++;}
 assert.ok(ink>96*96*.03&&ink<96*96*.4);
});
test('dedicated customer manifest identity, install mode and scope unchanged; staff manifest untouched',()=>{
 const shared=JSON.parse(text(root,'manifest.webmanifest')),store=JSON.parse(text(root,'manifest-store-v1.webmanifest'));
 const {icons:a,...identityA}=shared,{icons:b,...identityB}=store;assert.deepEqual(identityA,identityB);
 for(const size of [192,512])assert.deepEqual(b.find(x=>x.sizes===size+'x'+size),{src:'./icons/wellwith-store-'+size+'-v1.png',sizes:size+'x'+size,type:'image/png',purpose:'any maskable'});
 assert.equal(b.length,2);
});
test('actual Vite app/store builds reference correct manifest, Apple touch and notification files, no staff icon replacement',()=>{
 const app=resolve('dist-app'),store=resolve('dist-store');
 const appHtml=text(app,'index.html'),storeHtml=text(store,'index.html');
 assert.match(appHtml,/<link rel="manifest" href="\.\/manifest\.webmanifest"/);
 assert.match(appHtml,/<link rel="apple-touch-icon" href="\.\/icons\/wellwith-icon\.svg"/);
 assert.match(appHtml,/<link rel="icon" type="image\/svg\+xml" href="\.\/icons\/wellwith-icon\.svg"/);
 assert.ok(!appHtml.includes('wellwith-store-mark-v1'));
 assert.match(storeHtml,/<link rel="manifest" href="\.\/manifest-store-v1\.webmanifest"/);
 assert.match(storeHtml,/<link rel="apple-touch-icon" sizes="180x180" href="\.\/icons\/wellwith-store-180-v1\.png"/);
 assert.match(storeHtml,/<link rel="icon" type="image\/svg\+xml" href="\.\/icons\/wellwith-store-mark-v1\.svg"/);
 for(const dir of [app,store])for(const file of ['manifest.webmanifest','manifest-store-v1.webmanifest','icons/wellwith-icon.svg','icons/wellwith-maskable.svg','sw.js',...files.map(x=>'icons/'+x)])assert.deepEqual(read(dir,file),read(root,file),file+' deployed bytes');
});
