/* Page-visit lines for Vercel's Logs */
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeAgent } from '../src/visits.js';
import { startServer } from './helpers.js';

test('user agents are described in plain words', () => {
  assert.deepEqual(describeAgent('Mozilla/5.0 (Linux; Android 10; CPH2083) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'),
    { device: 'Android phone', browser: 'Chrome' });
  assert.deepEqual(describeAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'),
    { device: 'iPhone', browser: 'Safari' });
  assert.deepEqual(describeAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0'),
    { device: 'Windows PC', browser: 'Edge' });
  assert.deepEqual(describeAgent(''), { device: 'Unknown device', browser: 'Other browser' });
});

test('POST /api/visit logs one line: page, who, device, browser — no IP', async () => {
  const { call, login, stop } = await startServer();
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(' ')); };
  try {
    assert.equal((await call('POST', '/visit', { page: '/tv/3', device: 'abc123' })).status, 204);
    const op = (await login('operator', 'Qori', 'Qori')).token;
    assert.equal((await call('POST', '/visit', { page: '/admin/closing', device: 'zz9\n<x>' }, op)).status, 204);
    assert.equal((await call('POST', '/visit', { page: 'javascript:alert(1)' })).status, 400);
  } finally {
    console.log = orig;
    await stop();
  }
  const visits = lines.filter((l) => l.startsWith('VISIT '));
  assert.equal(visits.length, 2);
  assert.match(visits[0], /^VISIT \/tv\/3 · guest · .+ · .+ · device abc123$/);
  assert.match(visits[1], /^VISIT \/admin\/closing · Qori \(operator\) · .+ · device zz9x$/);
  assert.ok(!/127\.0\.0\.1|::1|::ffff/.test(visits.join('\n')));
});
