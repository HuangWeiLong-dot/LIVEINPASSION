import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lazyPage, RouteModuleError } from '../src/router/routeModules.js';

test('preload and navigation share the same module request', async () => {
  let calls = 0;
  const page = { default: {} };
  const load = lazyPage(async () => { calls++; return page; });
  const preload = load();
  assert.equal(load(), preload);
  assert.equal(await preload, page);
  assert.equal(calls, 1);
});

test('a rejected module is recoverable and does not poison a later attempt', async () => {
  const cause = new Error('Failed to fetch dynamically imported module');
  let calls = 0;
  const page = { default: {} };
  const load = lazyPage(async () => { if (++calls === 1) throw cause; return page; });
  await assert.rejects(load(), error => error instanceof RouteModuleError && error.cause === cause);
  assert.equal(await load(), page);
});

test('an indefinitely pending module fails at a bounded deadline', async () => {
  const load = lazyPage(() => new Promise(() => {}), 20);
  await assert.rejects(load(), error => error instanceof RouteModuleError && error.cause.message.includes('timed out'));
});
