import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inventoryRow, inventoryWindow} from '../src/analytics/inventory.js';

const month = {from: '2026-11-15T00:00:00Z', to: '2026-12-15T00:00:00Z'};

test('validation windows retain the exclusive end across a year boundary', () => {
  const to = '2027-01-02T12:00:00Z';
  for (const [days, date] of [['3', '30'], ['5', '28'], ['7', '26']]) {
    assert.deepEqual(inventoryWindow(to, days), {from: `2026-12-${date}T12:00:00Z`, to});
  }
  for (const days of ['0', '4', '3.5', '31', '']) assert.throws(() => inventoryWindow(to, days), /days/);
});

test('inventory counts only verified time and keeps disjoint gap reasons', () => {
  assert.deepEqual(inventoryWindow(month.to), month);
  assert.throws(() => inventoryWindow('2026-12-15T00:00:00.1Z'), /whole UTC second/);
  const week = {from: '2026-12-03T00:00:00Z', to: '2026-12-10T00:00:00Z'};
  const gaps = [{from: month.from, to: week.from, reason: 'outside_supported_window'},
    {from: week.to, to: month.to, reason: 'missing_verification'}];
  assert.deepEqual(inventoryRow(month, 'partial', {effective: [week], gaps}),
    {status: 'partial', effectiveSeconds: 604800, gapSeconds: 1987200, gaps});
  assert.throws(() => inventoryRow(month, 'partial', {effective: [week, week], gaps}), /partition/);
  assert.throws(() => inventoryRow(month, 'partial', {effective: [week], gaps: gaps.slice(0, 1)}), /partition/);
});

test('complete time coverage does not promote partial amount status', () => {
  assert.deepEqual(inventoryRow(month, 'partial', {effective: [month], gaps: []}),
    {status: 'partial', effectiveSeconds: 2592000, gapSeconds: 0, gaps: []});
  assert.equal(inventoryRow(month, 'unavailable', {effective: [], gaps: [month]}).gapSeconds, 2592000);
});
