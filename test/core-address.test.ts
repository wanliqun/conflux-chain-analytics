import assert from 'node:assert/strict';
import {test} from 'node:test';
import {coreMainnetHex} from '../src/crossspace/core-address.js';

test('Core identities compare equally across legacy transaction, typed CIP-37 and hex spellings', () => {
  const sender = '0x1386b4185a223ef49592233b69291bbe5a80c527';
  assert.equal(coreMainnetHex('cfx:aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz91'), sender);
  assert.equal(coreMainnetHex('CFX:TYPE.USER:AAK2RRA2NJVD77EZWJVX04KKDS9FZAGFE6KU8SCZ91'), sender);
  assert.equal(coreMainnetHex(sender.toUpperCase()), sender);
  assert.equal(coreMainnetHex('cfx:type.contract:acbwvzt8ckk50ju7z7aja5rmydyujcbmya60v9k3f4'),
    '0x8328d5fe1253bb221daf40806daaa0e904082aa0');
  assert.equal(coreMainnetHex('cfx:type.builtin:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv'),
    '0x0888000000000000000000000000000000000006');
});

test('Core identities reject wrong networks, conflicting types and malformed encodings', () => {
  for (const address of ['cfxtest:aarc9abycue0hhzgyrr53m6cxedgccrmmy8m50bu1p',
    'cfx:type.contract:aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz91',
    'cfx:aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz92',
    'cfx:Aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz91', '0x1234']) {
    assert.throws(() => coreMainnetHex(address));
  }
});
