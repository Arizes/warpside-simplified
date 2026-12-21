import assert from 'node:assert/strict';
import test from 'node:test';
import { createLookups } from '../src/census.js';
import { createState } from '../src/store.js';

function fixture(respond) {
  let time = 0;
  const calls = [];
  const state = createState();
  const lookups = createLookups({
    state, serviceId: 'test', now: () => time,
    fetchImpl: async (url) => {
      const key = new URL(url).pathname.split('/').slice(-2).join('/');
      calls.push(key);
      return respond(key, calls.length);
    },
  });
  return { state, calls, lookups, flushAt: (t) => { time = t; return lookups.flush(); } };
}

test('failed weapon and outfit batches recover without another game event', async () => {
  const { state, calls, lookups, flushAt } = fixture((key, n) => {
    if (n <= 2) throw new Error('timeout');
    return Response.json(key.endsWith('/item')
      ? { item_list: [{ item_id: '7', name: { en: 'Rifle' } }] }
      : { outfit_list: [{ outfit_id: '8', alias: 'ABC' }] });
  });
  lookups.request(1, { weapon: '7' });
  lookups.requestOutfit(1, '8');
  await flushAt(0);
  await flushAt(29999);
  assert.deepEqual(calls, ['ps2:v2/item', 'ps2:v2/outfit']);
  await flushAt(30000);
  assert.equal(state.items['7'].n, 'Rifle');
  assert.equal(state.outfits['8'].tag, 'ABC');
  await flushAt(60000);
  assert.equal(calls.length, 4);
});

test('a PC character timeout leaves console characters and PC weapons available', async () => {
  const { calls, lookups, flushAt } = fixture((key, n) => {
    if (n === 1) throw new Error('timeout');
    return Response.json({ character_list: [], item_list: [] });
  });
  lookups.request(40, { attacker: '1', weapon: '3' });
  lookups.requestCharacter(1000, '2');
  await flushAt(0);
  assert.deepEqual(calls, ['ps2:v2/character', 'ps2ps4us:v2/character', 'ps2:v2/item']);
  await flushAt(30000);
  assert.deepEqual(calls.slice(3), ['ps2:v2/character']);
});

test('rate limits pause every queue, then both batches resume', async () => {
  const { calls, lookups, flushAt } = fixture((key, n) => n === 1
    ? new Response(null, { status: 429 })
    : Response.json({ character_list: [], item_list: [] }));
  lookups.request(1, { attacker: '5', weapon: '7' });
  await flushAt(0);
  await flushAt(29000);
  assert.equal(calls.length, 1);
  await flushAt(30000);
  assert.deepEqual(calls, ['ps2:v2/character', 'ps2:v2/character', 'ps2:v2/item']);
});
