import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exhibitionEnableVersion as token} from '../src/modules/customers/exhibitionEnableVersion.ts';
test('existing exact update version preferred, legacy creation token distinct and restricted',()=>{
 const createdAt={seconds:1,nanoseconds:2},updatedAt={seconds:3,nanoseconds:4};
 assert.equal(token({status:'upcoming',createdAt,updatedAt}),'3:4');
 for(const status of ['draft','planned','upcoming'])assert.equal(token({status,createdAt}),'created:1:2');
 for(const status of ['closed','active','completed'])assert.equal(token({status,createdAt}),'');
 for(const v of [null,{},'legacy',{seconds:1,nanoseconds:1e9}])assert.equal(token({status:'upcoming',createdAt,updatedAt:v}),'');
 assert.equal(token({status:'upcoming'}),'');
});
