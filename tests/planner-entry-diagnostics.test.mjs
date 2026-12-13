import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { checkSameOriginEnvironment } from '../src/planner/candidate2026/sameOriginAuthority.ts';
import { AUTHORITY_DATABASE_NAME } from '../src/planner/attempts/persistence/authorityInventory.ts';
import { embeddedWindowFailure, inspectEmbeddedWorkspace, PlannerEntryFailure,
  plannerEntryReasonFromError } from '../src/planner/candidate2026/plannerEntryDiagnostics.ts';
import PlannerEntryHold from '../src/components/planner/common/PlannerEntryHold.tsx';

const parent = 'https://hosei-tsukyo-media.com';
const child = 'https://planner.hosei-tsukyo-media.com';
const admitted = { secure: true, topLevel: false, directChild: true,
  originMatches: true, pathMatches: true, parentReferrerMatches: true };

async function inBrowser(configure, run) {
  const originals = new Map(['window', 'document', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const calls = { registrations: 0, inventory: 0, storage: 0, databaseOpen: 0, locks: 0 };
  const top = {};
  const browser = {
    isSecureContext: true, self: {}, top, parent: top,
    location: { origin: child, pathname: '/child' },
    indexedDB: {
      async databases() { calls.inventory += 1; return []; },
      open() { calls.databaseOpen += 1; throw new Error('diagnosis must not open a database'); },
    },
  };
  Object.defineProperty(browser, 'localStorage', { get() {
    calls.storage += 1; throw new Error('diagnosis must not read or write localStorage');
  } });
  const navigator = {
    serviceWorker: { controller: null, async getRegistrations() { calls.registrations += 1; return []; } },
    locks: { request() { calls.locks += 1; throw new Error('diagnosis must not acquire a write lock'); } },
  };
  const document = { referrer: parent + '/' };
  const fixture = { browser, navigator, document, calls };
  try {
    for (const [key, value] of Object.entries({ window: browser, document, navigator })) {
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    configure(fixture);
    await run(fixture);
    assert.equal(calls.storage, 0);
    assert.equal(calls.databaseOpen, 0);
    assert.equal(calls.locks, 0);
  } finally {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test('embedded diagnostics preserve every combination of the previous frame admission conditions', () => {
  const fields = Object.keys(admitted);
  for (let mask = 0; mask < 64; mask += 1) {
    const facts = Object.fromEntries(fields.map((field, index) => [field, !!(mask & (1 << index))]));
    const previouslyAdmitted = facts.secure && !facts.topLevel && facts.directChild
      && facts.originMatches && facts.pathMatches && facts.parentReferrerMatches;
    assert.equal(embeddedWindowFailure(facts) === null, previouslyAdmitted);
  }
  for (const [field, value, reason] of [
    ['secure', false, 'SECURE_CONTEXT_REQUIRED'], ['topLevel', true, 'FRAME_TOP_LEVEL'],
    ['directChild', false, 'FRAME_NESTED'], ['originMatches', false, 'FRAME_ORIGIN'],
    ['pathMatches', false, 'FRAME_PATH'], ['parentReferrerMatches', false, 'FRAME_PARENT_UNVERIFIED'],
  ]) assert.equal(embeddedWindowFailure({ ...admitted, [field]: value }), reason);
});

async function embeddedBuild(env) {
  const source = await readFile(new URL('../src/planner/candidate2026/embeddedPlanner.ts', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'ts', format: 'esm', define: { 'import.meta.env': JSON.stringify(env) } });
  const diagnostics = new URL('../src/planner/candidate2026/plannerEntryDiagnostics.ts', import.meta.url).href;
  const resolved = code.replace('from "./plannerEntryDiagnostics"', 'from ' + JSON.stringify(diagnostics));
  return import('data:text/javascript;base64,' + Buffer.from(resolved).toString('base64'));
}

test('actual embedded entry keeps production OFF, the single parent entry, and direct-child refusal', async () => {
  const env = { MODE: 'main-planner-child', VITE_PLANNER_2026_URL: '/planner', VITE_PLANNER_2026_PRODUCTION_EDIT: '1' };
  const on = await embeddedBuild(env);
  const off = await embeddedBuild({ ...env, VITE_PLANNER_2026_PRODUCTION_EDIT: '0' });
  const source = await embeddedBuild({ ...env, MODE: 'main-planner-parent' });
  await inBrowser(() => {}, async ({ browser, document }) => {
    assert.equal(on.isEmbeddedPlannerDocument(), true);
    assert.equal(off.isEmbeddedPlannerDocument(), false);
    assert.equal(off.embeddedPlannerDocumentFailure(), 'PLANNER_EDIT_OFF');
    document.referrer = '';
    assert.equal(on.isEmbeddedPlannerDocument(), false);
    assert.equal(on.embeddedPlannerDocumentFailure(), 'FRAME_PARENT_UNVERIFIED');
    document.referrer = parent + '/';
    browser.self = browser.top;
    assert.equal(on.isEmbeddedPlannerDocument(), false);
    assert.equal(on.embeddedPlannerDocumentFailure(), 'FRAME_TOP_LEVEL');
    browser.location.origin = parent;
    browser.location.pathname = '/planner';
    assert.equal(source.embeddedPlannerSource(''), child + '/child');
  });
  await inBrowser(({ browser }) => {
    browser.self = browser.top;
    Object.defineProperty(browser, 'location', { get() { throw new Error('later frame properties must not be read after denial'); } });
  }, async () => {
    assert.equal(on.embeddedPlannerDocumentFailure(), 'FRAME_TOP_LEVEL');
  });
});

test('entry denies before environment inspection and rechecks the document after asynchronous inspection', async () => {
  let inspected = 0;
  const checkEnvironment = async () => { inspected += 1; };
  assert.deepEqual(await inspectEmbeddedWorkspace({ documentFailure: () => 'FRAME_TOP_LEVEL', locksAvailable: () => true, checkEnvironment }),
    { canOpen: false, reason: 'FRAME_TOP_LEVEL' });
  assert.deepEqual(await inspectEmbeddedWorkspace({ documentFailure: () => null, locksAvailable: () => false, checkEnvironment }),
    { canOpen: false, reason: 'WEB_LOCKS_UNAVAILABLE' });
  assert.equal(inspected, 0);
  let checks = 0;
  assert.deepEqual(await inspectEmbeddedWorkspace({ documentFailure: () => ++checks === 1 ? null : 'FRAME_PARENT_UNVERIFIED',
    locksAvailable: () => true, checkEnvironment }), { canOpen: false, reason: 'FRAME_PARENT_UNVERIFIED' });
  assert.equal(inspected, 1);
});

test('actual environment checks distinguish unavailable features and keep UNKNOWN closed without writes', async t => {
  const cases = [
    ['SECURE_CONTEXT_REQUIRED', ({ browser }) => { browser.isSecureContext = false; }],
    ['SERVICE_WORKER_UNAVAILABLE', ({ navigator }) => { navigator.serviceWorker = undefined; }],
    ['SERVICE_WORKER_CONTROLLED', ({ navigator }) => { navigator.serviceWorker.controller = {}; }],
    ['SERVICE_WORKER_LIST_UNAVAILABLE', ({ navigator }) => { navigator.serviceWorker.getRegistrations = async () => { throw new Error('private synthetic error'); }; }],
    ['SERVICE_WORKER_LIST_UNAVAILABLE', ({ navigator }) => { navigator.serviceWorker.getRegistrations = async () => null; }],
    ['SERVICE_WORKER_REGISTERED', ({ navigator }) => { navigator.serviceWorker.getRegistrations = async () => [{}]; }],
    ['DATABASE_UNAVAILABLE', ({ browser }) => { browser.indexedDB = undefined; }],
    ['DATABASE_LIST_UNAVAILABLE', ({ browser }) => { browser.indexedDB.databases = undefined; }],
    ['DATABASE_LIST_FAILED', ({ browser }) => { browser.indexedDB.databases = async () => { throw new Error('private synthetic error'); }; }],
    ['DATABASE_LIST_INCOMPLETE', ({ browser }) => { browser.indexedDB.databases = async () => [{}]; }],
    ['LEGACY_DATABASE_PRESENT', ({ browser }) => { browser.indexedDB.databases = async () => [{ name: AUTHORITY_DATABASE_NAME }]; }],
  ];
  for (const [reason, configure] of cases) await t.test(reason, () => inBrowser(configure, async () => {
    const result = await inspectEmbeddedWorkspace({ documentFailure: () => null, locksAvailable: () => true,
      checkEnvironment: () => checkSameOriginEnvironment(() => true) });
    assert.deepEqual(result, { canOpen: false, reason });
    assert.equal(JSON.stringify(result).includes('private synthetic error'), false);
  }));
  await t.test('empty browser passes without a first-run consent or a storage probe', () => inBrowser(() => {}, async ({ calls }) => {
    assert.deepEqual(await inspectEmbeddedWorkspace({ documentFailure: () => null, locksAvailable: () => true,
      checkEnvironment: () => checkSameOriginEnvironment(() => true) }), { canOpen: true });
    assert.equal(calls.registrations, 1);
    assert.equal(calls.inventory, 1);
  }));
  await t.test('unexpected window stays closed', () => inBrowser(() => {}, async () => {
    await assert.rejects(checkSameOriginEnvironment(() => false), error =>
      error instanceof PlannerEntryFailure && error.reason === 'DOCUMENT_UNEXPECTED');
  }));
});

test('Service Worker controller changes are still rejected at both asynchronous boundaries', async t => {
  await t.test('controller appears while registrations are read', () => inBrowser(({ navigator }) => {
    navigator.serviceWorker.getRegistrations = async () => { navigator.serviceWorker.controller = {}; return []; };
  }, async ({ calls }) => {
    await assert.rejects(checkSameOriginEnvironment(() => true), error => error.reason === 'SERVICE_WORKER_CONTROLLED');
    assert.equal(calls.inventory, 0);
  }));
  await t.test('controller appears while database names are read', () => inBrowser(({ browser, navigator }) => {
    browser.indexedDB.databases = async () => { navigator.serviceWorker.controller = {}; return []; };
  }, async () => {
    await assert.rejects(checkSameOriginEnvironment(() => true), error => error.reason === 'SERVICE_WORKER_CONTROLLED');
  }));
});

test('diagnostic error handling remains available without Object.hasOwn', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(Object, 'hasOwn');
  try {
    Object.defineProperty(Object, 'hasOwn', { configurable: true, value: undefined });
    const result = await inspectEmbeddedWorkspace({ documentFailure: () => null, locksAvailable: () => true,
      checkEnvironment: async () => { throw new PlannerEntryFailure('DATABASE_LIST_UNAVAILABLE'); } });
    assert.deepEqual(result, { canOpen: false, reason: 'DATABASE_LIST_UNAVAILABLE' });
  } finally {
    if (descriptor) Object.defineProperty(Object, 'hasOwn', descriptor);
    else delete Object.hasOwn;
  }
});

test('HOLD presents only a fixed diagnostic and the parent entry, with no consent or permission action', async () => {
  const privateError = new Error('synthetic token, IP, referrer, or saved course must stay private');
  const result = await inspectEmbeddedWorkspace({ documentFailure: () => null, locksAvailable: () => true,
    checkEnvironment: async () => { throw privateError; } });
  assert.deepEqual(result, { canOpen: false, reason: 'ENVIRONMENT_UNVERIFIED' });
  assert.equal(plannerEntryReasonFromError({ reason: 'FRAME_TOP_LEVEL' }), 'ENVIRONMENT_UNVERIFIED');
  const html = renderToStaticMarkup(createElement(PlannerEntryHold, { reason: result.reason }));
  assert.match(html, /この配信先の編集資格を確認できないため、履修プランナーの保存領域は開きません。/);
  assert.match(html, /href="https:\/\/hosei-tsukyo-media\.com\/planner"/);
  assert.match(html, /ENVIRONMENT_UNVERIFIED/);
  assert.doesNotMatch(html, /<button|<input|synthetic token|planner\.hosei-tsukyo-media\.com/);
});
