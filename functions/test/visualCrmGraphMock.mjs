import {appendFileSync} from 'node:fs';
if(process.env.CRM_VISUAL_GRAPH_MOCK!=='1'||process.env.GCLOUD_PROJECT!=='demo-visual-crm-transport'||!process.env.CRM_GRAPH_TRACE)throw Error('Synthetic CRM emulator only');
const real=globalThis.fetch;
globalThis.fetch=async(input,init)=>{const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(u.hostname==='graph.facebook.com'){appendFileSync(process.env.CRM_GRAPH_TRACE,JSON.stringify({path:u.pathname,method:init?.method??'GET'})+'\n');throw Error('No provider calls allowed in internal CRM fixture.');}return real(input,init)};
