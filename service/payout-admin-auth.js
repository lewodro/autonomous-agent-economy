/** Exact Clerk subject allowlist; the value must come from the signed account cookie. */
export function isPayoutAdmin(accountKey, allowlist) {
  if(typeof accountKey!=='string'||!accountKey.startsWith('clerk:'))return false;
  const subject=accountKey.slice('clerk:'.length);
  return subject.length>0&&allowlist instanceof Set&&allowlist.has(subject);
}
