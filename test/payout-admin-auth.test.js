import test from 'node:test';
import assert from 'node:assert/strict';
import { isPayoutAdmin } from '../service/payout-admin-auth.js';

test('operator dashboard access requires an exact allowlisted Clerk subject',()=>{
  const admins=new Set(['user_operator_123']);
  assert.equal(isPayoutAdmin('clerk:user_operator_123',admins),true);
  assert.equal(isPayoutAdmin('clerk:user_operator_123_suffix',admins),false);
  assert.equal(isPayoutAdmin('guest:user_operator_123',admins),false);
  assert.equal(isPayoutAdmin(null,admins),false);
  assert.equal(isPayoutAdmin('clerk:user_operator_123',new Set()),false);
});
