import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planMerge } from '../public/merge.js';

const habit = (id, updatedAt, name = id) => ({ id, updatedAt, habit: { id, updatedAt, levels: [], name } });
const doc = (id, updatedAt, name = id) => ({ id, updatedAt, deleted: false, data: JSON.stringify({ id, updatedAt, name }) });
const tombstone = (id, updatedAt) => ({ id, updatedAt, deleted: true, data: null });

test('first sync: local habits go up, remote habits come down', () => {
  const plan = planMerge([habit('a', '2026-12-01')], [doc('b', '2026-12-02')]);
  assert.deepEqual(plan.pushes.map((r) => r.id), ['a']);
  assert.deepEqual(plan.upserts.map((h) => h.id), ['b']);
  assert.deepEqual(plan.deletes, []);
});

test('newest version wins', () => {
  const plan = planMerge(
    [habit('a', '2026-12-05', 'local'), habit('b', '2026-12-01', 'local')],
    [doc('a', '2026-12-04', 'remote'), doc('b', '2026-12-03', 'remote')],
  );
  assert.deepEqual(plan.pushes.map((r) => r.id), ['a']);
  assert.equal(plan.upserts.length, 1);
  assert.equal(plan.upserts[0].name, 'remote');
  assert.equal(plan.upserts[0].updatedAt, '2026-12-03');
});

test('equal versions: nothing to do (our own write coming back)', () => {
  const plan = planMerge([habit('a', '2026-12-05')], [doc('a', '2026-12-05')]);
  assert.deepEqual(plan, { upserts: [], deletes: [], pushes: [] });
});

test('deleted on another device: removed here', () => {
  const plan = planMerge([habit('a', '2026-12-01')], [tombstone('a', '2026-12-02')]);
  assert.deepEqual(plan.deletes, [{ id: 'a', updatedAt: '2026-12-02' }]);
  assert.deepEqual(plan.pushes, []);
});

test('changed here after it was deleted elsewhere: the change wins', () => {
  const plan = planMerge([habit('a', '2026-12-03')], [tombstone('a', '2026-12-02')]);
  assert.deepEqual(plan.deletes, []);
  assert.deepEqual(plan.pushes.map((r) => r.id), ['a']);
});

test('deleted here: the deletion goes up and the habit does not come back', () => {
  const plan = planMerge([{ id: 'a', updatedAt: '2026-12-03', deleted: true }], [doc('a', '2026-12-02')]);
  assert.deepEqual(plan.upserts, []);
  assert.deepEqual(plan.pushes.map((r) => [r.id, r.deleted]), [['a', true]]);
});

test('broken remote data is skipped', () => {
  const plan = planMerge([], [{ id: 'x', updatedAt: '2026-12-01', deleted: false, data: '{oops' }]);
  assert.deepEqual(plan.upserts, []);
});
