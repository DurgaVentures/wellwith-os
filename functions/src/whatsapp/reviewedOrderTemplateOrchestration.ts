/** This is the provider boundary for reviewed text template creation only.
 * Dependencies are injectable so tests cannot contact Meta or mutate real records.
 * A confirmed name check precedes a durable, fresh-role-checked claim.
 * After claim, even an ambiguous POST cannot be attempted twice.
 */
type ProviderResult = {id:string|null};
type Fetcher=typeof fetch;
export function reviewedTemplateProvider(input:{token:string;wabaId:string;name:string;payload:unknown},fetcher:Fetcher=fetch) {
  const endpoint=new URL('https://graph.facebook.com/v27.0/'+input.wabaId+'/message_templates');
  const headers={Authorization:'Bearer '+input.token};
  return {
    async catalogue():Promise<unknown>{
      const url=new URL(endpoint);
      url.searchParams.set('name',input.name);url.searchParams.set('fields','name');url.searchParams.set('limit','100');
      const response=await fetcher(url,{headers,redirect:'error',signal:AbortSignal.timeout(25000)});
      if(!response.ok) throw Error('Could not verify whether this template already exists. Refresh before retrying.');
      return response.json();
    },
    async submit():Promise<ProviderResult>{
      const response=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(input.payload)});
      const result=await response.json().catch(()=>({})) as {id?:unknown};
      return {id:response.ok&&typeof result.id==='string'&&/^\d{1,64}$/.test(result.id)?result.id:null};
    }
  };
}
export async function runReviewedTemplateSubmission<T>(input:{
  catalogue:()=>Promise<unknown>;assertAvailable:(result:unknown)=>void;
  claim:()=>Promise<T>;submit:()=>Promise<ProviderResult>;recordOutcome:(claim:T,id:string|null)=>Promise<void>;
}):Promise<ProviderResult>{
  input.assertAvailable(await input.catalogue());
  const attempt=await input.claim();
  let id:string|null=null;
  try{id=(await input.submit()).id;}catch{/* POST may have reached Meta; never retry automatically. */}
  try{await input.recordOutcome(attempt,id);}catch{/* durable original claim remains */}
  return {id};
}
