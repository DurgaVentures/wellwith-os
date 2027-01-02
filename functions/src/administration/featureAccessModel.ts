// Shared, pure authoritative foundation. Do not add a feature until every
// server entry point for that feature has been reviewed and enforced.
export const STAFF_ROLES=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'] as const;
export type StaffRole=typeof STAFF_ROLES[number];
export const FEATURE_KEYS=['sales.general','sales.general_totals','staffAttendance.own_history','lunchAdmin.historical_entry'] as const;
export type FeatureKey=typeof FEATURE_KEYS[number];
export type FeatureValues=Record<FeatureKey,boolean>;
export type FeatureOverrides=Partial<FeatureValues>;
type Definition={roles:readonly StaffRole[];dependencies:readonly FeatureKey[];defaultOn:boolean};
export const FEATURE_DEFINITIONS:Record<FeatureKey,Definition>={
 'sales.general':{roles:STAFF_ROLES,dependencies:[],defaultOn:true},
 'sales.general_totals':{roles:STAFF_ROLES,dependencies:['sales.general'],defaultOn:true},
 'staffAttendance.own_history':{roles:STAFF_ROLES,dependencies:[],defaultOn:true},
 'lunchAdmin.historical_entry':{roles:['super_admin'],dependencies:[],defaultOn:true},
};
export const isStaffRole=(value:unknown):value is StaffRole=>typeof value==='string'&&(STAFF_ROLES as readonly string[]).includes(value);
export const isFeatureKey=(value:unknown):value is FeatureKey=>typeof value==='string'&&(FEATURE_KEYS as readonly string[]).includes(value);
export function isOverrides(value:unknown):value is FeatureOverrides{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.entries(value).every(([k,v])=>isFeatureKey(k)&&typeof v==='boolean');
}
export function featureCeiling(role:unknown,key:FeatureKey){return isStaffRole(role)&&FEATURE_DEFINITIONS[key].roles.includes(role);}
export function evaluateFeatures(role:unknown,active:boolean,roleValues:unknown={},userValues:unknown={}):FeatureValues{
 // Corrupt/unrecognized configuration fails closed, not silently to defaults.
 const valid=active&&isStaffRole(role)&&isOverrides(roleValues)&&isOverrides(userValues);
 const memo:Partial<FeatureValues>={};
 const check=(key:FeatureKey,ancestors:FeatureKey[]=[]):boolean=>{
  if(!valid||!featureCeiling(role,key)||ancestors.includes(key))return false;
  if(memo[key]!==undefined)return memo[key]!;
  const selected=userValues[key]??roleValues[key]??FEATURE_DEFINITIONS[key].defaultOn;
  return memo[key]=selected&&FEATURE_DEFINITIONS[key].dependencies.every(dep=>check(dep,[...ancestors,key]));
 };
 return Object.fromEntries(FEATURE_KEYS.map(k=>[k,check(k)])) as FeatureValues;
}
