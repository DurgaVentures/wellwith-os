import {onAuthStateChanged} from 'firebase/auth';
import {auth} from '../../services/firebase/client';
import {createCrmCallingQueueCache} from './crmCallingQueueCache';
// One in-memory viewer memo per browser module. Keep auth observation alive even
// when CRM unmounts so sign-out/re-sign-in or account changes revoke prior data.
export const crmCallingQueueMemo=createCrmCallingQueueCache();
if(auth)onAuthStateChanged(auth,user=>crmCallingQueueMemo.observeIdentity(user?.uid??null));
if(typeof window!=='undefined')window.addEventListener('offline',()=>crmCallingQueueMemo.revoke());
