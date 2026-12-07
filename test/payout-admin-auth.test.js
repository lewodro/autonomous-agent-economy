import test from 'node:test';
import assert from 'node:assert/strict';
import { isPayoutAdmin, mayExecutePayout } from '../service/payout-admin-auth.js';

test('operator dashboard access requires an exact allowlisted Clerk subject',()=>{
  const admins=new Set(['user_operator_123']);
  assert.equal(isPayoutAdmin('clerk:user_operator_123',admins),true);
  assert.equal(isPayoutAdmin('clerk:user_operator_123_suffix',admins),false);
  assert.equal(isPayoutAdmin('guest:user_operator_123',admins),false);
  assert.equal(isPayoutAdmin(null,admins),false);
  assert.equal(isPayoutAdmin('clerk:user_operator_123',new Set()),false);
});

test('read-only operator permission never implies payout execution', () => {
  const viewers = new Set(['viewer', 'executor']);
  const executors = new Set(['executor']);
  assert.equal(isPayoutAdmin('clerk:viewer', viewers), true);
  assert.equal(mayExecutePayout('clerk:viewer', viewers, executors), false);
  assert.equal(mayExecutePayout('clerk:executor', viewers, executors), true);
  assert.equal(mayExecutePayout('clerk:executor', viewers, new Set()), false);
  assert.equal(mayExecutePayout('clerk:outsider', viewers, executors), false);
});
