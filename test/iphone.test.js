import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiFetch, exportScript, pickParkingPhotos, shareExport } from '../public/iphone.js';
import { parkingPhotoDate } from '../public/parkingMetadata.js';

function native(t, plugins = {}) {
  Object.defineProperty(globalThis, 'Capacitor', {
    configurable: true, value: { getPlatform: () => 'ios', Plugins: plugins, convertFileSrc: url => url }
  });
  t.after(() => delete globalThis.Capacitor);
}

test('only the bundled iPhone app routes requests to Cloudflare and loads local export scripts', async t => {
  t.mock.method(globalThis, 'fetch', async url => url);
  const library = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  assert.equal(await apiFetch('/kv/load'), '/kv/load');
  assert.equal(exportScript(library), library);
  native(t);
  assert.equal(await apiFetch('/kv/load'), 'https://tickets2.gonzortegasalas03.workers.dev/kv/load');
  assert.equal(exportScript(library), '/vendor/jszip.min.js');
});

test('parking preserves Photos dates and never assigns import time to undated screenshots', async t => {
  let released;
  const stamp = '2026-12-21T09:05:11';
  native(t, { ParkingPhotos: {
    pick: async () => ({ batch: 'selection', items: [
      { name: 'captura.png', url: 'first', stamp }, { name: 'reenviada.png', url: 'second' },
      { name: 'sin-red.png', error: 'Sin conexión' }
    ] }),
    releaseBatch: async value => { released = value.batch; }
  } });
  t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['image'])));
  const [dated, undated, unavailable] = await pickParkingPhotos();
  assert.deepEqual(dated.date, { stamp, source: 'Fecha de captura (Fotos)' });
  await assert.rejects(parkingPhotoDate(undated.file), /fecha utilizable/);
  assert.equal(unavailable.error, 'Sin conexión');
  assert.equal(released, 'selection');
});

test('the native share sheet gets the complete export and releases partial files on failure', async t => {
  const chunks = [];
  let shared = 0;
  let finished = 0;
  let fail = false;
  native(t, { TicketExport: {
    begin: async () => ({ id: 'file' }),
    append: async ({ data }) => { if (fail) throw Error('disco lleno'); chunks.push(Buffer.from(data, 'base64')); },
    share: async () => { shared++; },
    finish: async () => { finished++; }
  } });
  const bytes = Buffer.alloc(300000, 0xe2);
  await shareExport(new Blob([bytes]), 'gastos.zip');
  assert.deepEqual(Buffer.concat(chunks), bytes);
  assert.equal(chunks.length, 2);
  fail = true;
  await assert.rejects(shareExport(new Blob([bytes]), 'gastos.zip'), /disco lleno/);
  assert.equal(shared, 1);
  assert.equal(finished, 2);
});
