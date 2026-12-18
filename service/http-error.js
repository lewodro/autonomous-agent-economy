const STORAGE_FAILURES=new Set(['EACCES','EBUSY','EIO','EMFILE','ENFILE','ENOSPC','EPERM','EROFS']);
const SERVICE_FAILURES=new Set(['rpc_unavailable','storage_failure']);
// PostgreSQL connection/availability failures surface as pg driver codes or
// plain connection errors. They are retryable service failures, not bad input.
const TRANSIENT_PERSISTENCE_CODES=new Set([
  'ECONNREFUSED','ECONNRESET','ETIMEDOUT','EPIPE','ENOTFOUND','EAI_AGAIN','EHOSTUNREACH','ENETUNREACH',
  '08000','08001','08003','08004','08006','53300','57P01','57P02','57P03','40001','40P01',
]);
const TRANSIENT_PERSISTENCE_MESSAGE=/timeout exceeded when trying to connect|Connection terminated|server closed the connection|ECONNREFUSED|ECONNRESET/i;
const PUBLIC_DOMAIN_ERRORS=new Map([
  ['NOT_ENOUGH_CREDITS','You need more credits for that action.'],
  ['TOO_FAR','Walk closer and try again.'],
  ['PLOT_OCCUPIED','Another visitor claimed this plot first.'],
  ['PLOT_LIMIT','You are already tending the maximum number of plots.'],
  ['CROP_NOT_READY','This crop is still growing.'],
  ['NOT_OWNER','This crop belongs to another visitor.'],
  ['INVENTORY_TOO_LOW','You do not carry enough of that resource.'],
  ['MARKET_REQUIRED','Carry your produce to the Market before selling.'],
  ['LEVEL_REQUIRED','Raise your farming level to unlock this crop.'],
]);

export function isTransientPersistenceError(error){
  if(!error)return false;
  if(error.name==='StorageError')return true;
  if(TRANSIENT_PERSISTENCE_CODES.has(error.code))return true;
  return typeof error?.message==='string'&&TRANSIENT_PERSISTENCE_MESSAGE.test(error.message);
}

/** Preserve client/domain statuses while reporting storage/database faults as service failures. */
export function requestErrorStatus(error){
  if(Number.isInteger(error?.status))return error.status;
  if(error?.code==='ENOENT')return 404;
  if(STORAGE_FAILURES.has(error?.code)||SERVICE_FAILURES.has(error?.code)||isTransientPersistenceError(error))return 503;
  return 400;
}

/** Expose only reviewed domain copy in production; unexpected details stay private. */
export function publicRequestError(error,{production=false}={}){
  const status=requestErrorStatus(error);
  let detail;try{detail=JSON.parse(error?.message);}catch{}
  const code=error?.code||detail?.code;
  if(!production)return {status,code,error:error?.message||'Request failed'};
  const domainMessage=typeof code==='string'?PUBLIC_DOMAIN_ERRORS.get(code):undefined;
  const message=domainMessage||(status===404?'Not found':status===413?'Request too large':status===429?'Too many requests':status<500?'Request rejected':'Service temporarily unavailable');
  return {status,code,error:message};
}

/** Tag filesystem failures at write sites so ENOENT cannot be mistaken for a missing route. */
export async function withStorageFailure(label,operation){
  try{return await operation();}
  catch(cause){
    const code=typeof cause?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(cause.code)?cause.code:'STORAGE_FAILURE';
    throw Object.assign(new Error(`Persistent ${label} could not be saved`),{name:'StorageError',status:503,code,cause});
  }
}
