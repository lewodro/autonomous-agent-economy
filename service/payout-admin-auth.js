/** Exact Clerk subject allowlist; the value must come from the signed account cookie. */
export function isPayoutAdmin(accountKey, allowlist) {
  if(typeof accountKey!=='string'||!accountKey.startsWith('clerk:'))return false;
  const subject=accountKey.slice('clerk:'.length);
  return subject.length>0&&allowlist instanceof Set&&allowlist.has(subject);
}

/** Viewing account preflight never grants transaction execution on its own. */
export function mayExecutePayout(accountKey, viewAllowlist, executorAllowlist) {
  return isPayoutAdmin(accountKey, viewAllowlist) && isPayoutAdmin(accountKey, executorAllowlist);
}
