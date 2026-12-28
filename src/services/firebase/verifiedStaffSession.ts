import {isAppRole,type AppRole} from '../../permissions/rbac';
export type VerifiedStaffSession=Readonly<{uid:string;role:AppRole}>;
export type StaffSessionReader=()=>VerifiedStaffSession|null;
export function verifiedStaffSession(previous:VerifiedStaffSession|null,uid:string|null,profile:unknown,metadata:{fromCache:boolean;hasPendingWrites:boolean}|undefined,online:boolean):VerifiedStaffSession|null{
 if(!uid||!online||!metadata||metadata.fromCache!==false||metadata.hasPendingWrites!==false||!profile||typeof profile!=='object')return null;
 const p=profile as {status?:unknown;role?:unknown};
 if(p.status!=='active'||!isAppRole(p.role))return null;
 return previous?.uid===uid&&previous.role===p.role?previous:Object.freeze({uid,role:p.role});
}
export const permissionDenied=(e:unknown)=>{const code=(e as {code?:unknown}|null)?.code;return code==='permission-denied'||code==='firestore/permission-denied'||code==='unauthenticated'||code==='firestore/unauthenticated';};
