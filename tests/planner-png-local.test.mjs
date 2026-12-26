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

test('media sharing uses the current generated file synchronously and preserves its bytes', async () => {
  const { shareMediaPng } = await import('../src/planner/exports/mediaImageExport.ts');
  const { createPngFile } = await import('../src/planner/exports/pngExport.ts');
  const { blob } = await preparePngData({}, async () => dataUrl);
  const file = createPngFile(blob, 'メディアスクーリング進捗.png');
  let sent;
  const sharing = shareMediaPng(file, {
    canShare({ files }) { return files.length === 1 && files[0] === file; },
    async share({ files }) { sent = files[0]; },
  });
  assert.equal(sent, file);
  assert.equal(await sharing, 'completed');
  assert.equal(sent.name, 'メディアスクーリング進捗.png');
  assert.equal(sent.type, 'image/png');
  const bytes = Buffer.from(await sent.arrayBuffer());
  assert.deepEqual(bytes, Buffer.from(data, 'base64'));
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1, 1]);
});

test('media share distinguishes cancellation, failure and unsupported files', async () => {
  const { shareMediaPng } = await import('../src/planner/exports/mediaImageExport.ts');
  const file = new File([Buffer.from(data, 'base64')], 'sample.png', { type: 'image/png' });
  assert.equal(await shareMediaPng(file, {
    canShare: () => false,
    share: () => assert.fail('unsupported files must not be shared'),
  }), 'unsupported');
  assert.equal(await shareMediaPng(file, {}), 'unsupported');
  assert.equal(await shareMediaPng(file, {
    canShare: () => true,
    async share() { throw new DOMException('', 'AbortError'); },
  }), 'cancelled');
  assert.equal(await shareMediaPng(file, {
    canShare: () => true,
    async share() { throw new DOMException('', 'NotAllowedError'); },
  }), 'failed');
});

test('media image identity changes for comments, templates, and visible progress', async () => {
  const { mediaPngKey } = await import('../src/planner/exports/mediaImageExport.ts');
  const first = [{ deliveryCategory: '前期', courses: [], totalLessons: 1, totalVideoCompleted: 0, totalTestCompleted: 0 }];
  const progress = [{ ...first[0], totalVideoCompleted: 1 }];
  const key = mediaPngKey(first, '', '2026-12-19', 'progress');
  assert.notEqual(key, mediaPngKey(first, ' ', '2026-12-19', 'progress'));
  assert.notEqual(key, mediaPngKey(first, '', '2026-12-19', 'progress_with_assessments'));
  assert.notEqual(key, mediaPngKey(progress, '', '2026-12-19', 'progress'));
});
