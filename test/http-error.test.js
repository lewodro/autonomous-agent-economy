import test from 'node:test';
import assert from 'node:assert/strict';
import { publicRequestError, requestErrorStatus, isTransientPersistenceError, withStorageFailure } from '../service/http-error.js';
import { WorkerError } from '../service/worker-error.js';

test('HTTP error mapping separates client errors from unavailable local storage',()=>{
  assert.equal(requestErrorStatus(Object.assign(new Error('malformed request'),{status:409})),409);
  assert.equal(requestErrorStatus(Object.assign(new Error('record missing'),{code:'ENOENT'})),404);
  for(const code of ['EACCES','EBUSY','EIO','EMFILE','ENFILE','ENOSPC','EPERM','EROFS'])
    assert.equal(requestErrorStatus(Object.assign(new Error('private filesystem path'),{code})),503,code);
  assert.equal(requestErrorStatus(new Error('invalid action')),400);
});

test('persistence ENOENT remains a service failure while missing reads remain 404',async()=>{
  const failure=Object.assign(new Error('missing parent /private/data'),{code:'ENOENT'});
  await assert.rejects(()=>withStorageFailure('world table',async()=>{throw failure;}),error=>{
    assert.equal(error.name,'StorageError');assert.equal(error.status,503);assert.equal(error.code,'ENOENT');
    assert.equal(error.message,'Persistent world table could not be saved');
    assert.equal(requestErrorStatus(error),503);return true;
  });
  assert.equal(requestErrorStatus(failure),404);
});

test('typed Rust storage and RPC failures are reported as service unavailable',()=>{
  for(const code of ['storage_failure','rpc_unavailable']){
    const error=new WorkerError(JSON.stringify({code,detail:'internal provider detail'}));
    assert.equal(error.code,code);
    assert.equal(requestErrorStatus(error),503);
  }
});

test('transient database connection failures are reported as service unavailable',()=>{
  for(const code of ['ECONNREFUSED','ECONNRESET','ETIMEDOUT','57P01','57P03','08006']){
    const error=Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'),{code});
    assert.equal(requestErrorStatus(error),503,code);
    assert.equal(isTransientPersistenceError(error),true,code);
  }
  assert.equal(requestErrorStatus(new Error('timeout exceeded when trying to connect')),503);
  assert.equal(requestErrorStatus(new Error('Connection terminated unexpectedly')),503);
  assert.deepEqual(publicRequestError(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'),{code:'ECONNREFUSED'}),{production:true}),{
    status:503,code:'ECONNREFUSED',error:'Service temporarily unavailable',
  });
  assert.equal(requestErrorStatus(new Error('invalid action')),400);
  assert.equal(isTransientPersistenceError(new Error('invalid action')),false);
});

test('production exposes reviewed farm errors without leaking unexpected details',()=>{
  const tooFar=Object.assign(new Error('raw coordinate detail'),{status:409,code:'TOO_FAR'});
  assert.deepEqual(publicRequestError(tooFar,{production:true}),{status:409,code:'TOO_FAR',error:'Walk closer and try again.'});
  const unexpected=Object.assign(new Error('/private/path leaked'),{status:409,code:'UNREVIEWED'});
  assert.deepEqual(publicRequestError(unexpected,{production:true}),{status:409,code:'UNREVIEWED',error:'Request rejected'});
  assert.equal(publicRequestError(tooFar).error,'raw coordinate detail');
});
