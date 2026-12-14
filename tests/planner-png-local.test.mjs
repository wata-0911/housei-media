import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preparePngData } from '../src/planner/exports/pngExport.ts';

const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVioAAAAASUVORK5CYII=';
const dataUrl = 'data:image/png;base64,' + data;

test('decodes the renderer PNG locally without fetch', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('PNG generation must not fetch'));
  const { dataUrl: returnedUrl, blob } = await preparePngData({}, async () => dataUrl);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(returnedUrl, dataUrl);
  assert.equal(blob.type, 'image/png');
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), Buffer.from(data, 'base64'));
});

test('rejects network URLs, empty PNG data, and other MIME types without reading them', async () => {
  for (const value of ['https://example.invalid/a.png', 'data:image/png;base64,', 'data:image/jpeg;base64,' + data]) {
    await assert.rejects(preparePngData({}, async () => value), /Invalid PNG/);
  }
});

test('keeps the injected reader contract', async () => {
  const customBlob = new Blob([Buffer.from(data, 'base64')], { type: 'image/png' });
  const result = await preparePngData({}, async () => dataUrl, async url => {
    assert.equal(url, dataUrl);
    return { ok: true, blob: async () => customBlob };
  });
  assert.equal(result.blob, customBlob);
});

test('a media image keeps its download URL briefly after a tap and disposes unused URLs immediately', async t => {
  const { createMediaPngDownload } = await import('../src/planner/exports/mediaImageExport.ts');
  const file = new File([Buffer.from(data, 'base64')], 'メディアスクーリング進捗.png', { type: 'image/png' });
  const first = createMediaPngDownload(file);
  const second = createMediaPngDownload(file);
  let retire;
  const schedule = t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    assert.ok(delay > 0);
    retire = callback;
  });
  second.markDownload();
  first.dispose();
  await assert.rejects(fetch(first.url));
  assert.equal(schedule.mock.callCount(), 0);
  second.dispose();
  second.dispose();
  assert.equal(schedule.mock.callCount(), 1);
  assert.deepEqual(Buffer.from(await (await fetch(second.url)).arrayBuffer()), Buffer.from(data, 'base64'));
  retire();
  await assert.rejects(fetch(second.url));
});

test('PNG share starts in the user event and distinguishes unavailable, cancelled and failed', async () => {
  const { sharePngFile, shareResultMessage } = await import('../src/planner/exports/pngExport.ts');
  const file = new File([Buffer.from(data, 'base64')], 'メディアスクーリング進捗.png', { type: 'image/png' });
  let synchronous = false;
  const pending = sharePngFile(file, { canShare: () => true, share: async value => {
    assert.equal(value.files[0], file);
    synchronous = true;
  } });
  assert.ok(synchronous);
  assert.equal(await pending, 'completed');
  assert.match(shareResultMessage('completed'), /保存先をご確認/);
  assert.equal(await sharePngFile(file, {}), 'unsupported');
  assert.equal(await sharePngFile(file, { canShare: () => true, share: async () => { throw new DOMException('', 'AbortError'); } }), 'cancelled');
  assert.equal(await sharePngFile(file, { canShare: () => true, share: async () => { throw new DOMException('', 'NotAllowedError'); } }), 'failed');
});
