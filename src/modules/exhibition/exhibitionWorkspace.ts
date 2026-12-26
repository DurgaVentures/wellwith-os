import {canAccessModule,type ModuleKey} from '../../permissions/rbac';
export type ExhibitionTab='events'|'visitors'|'performance'|'prices';
export const exhibitionModules:ModuleKey[]=['exhibition','exhibitionAnalytics','exhibitionPriceGuide'];
export function isExhibitionModule(key:ModuleKey):boolean{return exhibitionModules.includes(key);}
export function exhibitionTabs(role:unknown):{id:ExhibitionTab;label:string}[]{
 return [
  ...(canAccessModule(role,'exhibition')?[{id:'events' as const,label:'Events'},{id:'visitors' as const,label:'Visitors'}]:[]),
  ...(canAccessModule(role,'exhibitionAnalytics')?[{id:'performance' as const,label:'Performance'}]:[]),
  ...(canAccessModule(role,'exhibitionPriceGuide')?[{id:'prices' as const,label:'Price guide'}]:[])
 ];
}
export function preferredExhibitionModule(role:unknown):ModuleKey|null{return exhibitionModules.find(k=>canAccessModule(role,k))??null;}
export function exhibitionTabForModule(key:ModuleKey):ExhibitionTab{return key==='exhibitionAnalytics'?'performance':key==='exhibitionPriceGuide'?'prices':'events';}
