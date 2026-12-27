import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { parkingPhotoDate } from '../public/parkingMetadata.js';
import { buildCodificacion } from '../public/exportHelpers.js';

const modified = new Date(2026, 11, 24, 18, 30, 42).getTime();
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
function pngChunk(name, data) {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write(name, 4);
  data.copy(chunk, 8);
  return chunk;
}

function exif(date) {
  // TIFF header, root directory, ExifIFD pointer and DateTimeOriginal.
  const bytes = Buffer.alloc(64);
  bytes.write('II');
  bytes.writeUInt16LE(42, 2);
  bytes.writeUInt32LE(8, 4);
  bytes.writeUInt16LE(1, 8);
  bytes.writeUInt16LE(0x8769, 10);
  bytes.writeUInt16LE(4, 12);
  bytes.writeUInt32LE(1, 14);
  bytes.writeUInt32LE(26, 18);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(0x9003, 28);
  bytes.writeUInt16LE(2, 30);
  bytes.writeUInt32LE(20, 32);
  bytes.writeUInt32LE(44, 36);
  bytes.write(date, 44);
  return bytes;
}

function photo(bytes, filename = 'ticket.png', time = modified) {
  return new File([bytes], filename, { lastModified: time });
}
const creation = pngChunk('tEXt', Buffer.from('Creation Time\x002026-12-21 06:05:04'));
const tiff = exif('2026:12:22 12:34:56');

test('embedded capture time takes precedence over PNG creation and file modification', async () => {
  const image = photo(Buffer.concat([pngHeader, creation, pngChunk('eXIf', tiff)]));
  assert.deepEqual(await parkingPhotoDate(image), { stamp: '2026-12-22T12:34:56', source: 'Fecha de toma (EXIF)' });
});

test('JPEG APP1 and WebP EXIF use the capture date', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, tiff.length + 8]), Buffer.from('Exif\0\0'), tiff]);
  const webp = Buffer.concat([Buffer.from('RIFF    WEBPEXIF'), Buffer.from([tiff.length, 0, 0, 0]), tiff]);
  for (const bytes of [jpeg, webp]) assert.equal((await parkingPhotoDate(photo(bytes))).stamp, '2026-12-22T12:34:56');
});

test('PNG screenshots use embedded creation or visibly fall back to file modification', async () => {
  const png = photo(Buffer.concat([pngHeader, creation]));
  assert.equal((await parkingPhotoDate(png)).stamp, '2026-12-21T06:05:04');
  const badExif = pngChunk('eXIf', exif('2026:02:31 09:35:00'));
  const fallback = await parkingPhotoDate(photo(Buffer.concat([pngHeader, badExif])));
  assert.deepEqual(fallback, { stamp: '2026-12-24T18:30:42', source: 'Modificación del archivo' });
  await assert.rejects(parkingPhotoDate(photo([], 'sin-fecha.png', 0)), /fecha utilizable/);
});

test('batch preview, persistence, retry, ticket order and CSV use metadata instead of OCR dates', async () => {
  const source = (await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8'))
    .replace(/^import .*;\r?\n/gm, '').replace(/^init\(\);/m, '');
  const elements = new Map();
  const photos = [photo([], 'antiguo.png', modified - 1000), photo([], 'nuevo.png')];
  const state = { stored: [], fail: true };
  const context = vm.createContext({ state, photos, crypto, parkingPhotoDate, buildCodificacion,
    localStorage: { getItem: () => null },
    document: { getElementById(id) {
      if (!elements.has(id)) elements.set(id, {});
      return elements.get(id);
    } }
  });
  const run = code => vm.runInContext(code, context);
  run(source + `
    compressImage = async file => file.name;
    scanReceiptImage = async image => {
      if (state.fail && image === 'nuevo.png') throw new Error('Sin conexión');
      return { tienda: image, total: 75, fecha: '01/01/2000', hora: '00:00', moneda: 'MXN' };
    };
    storeTicketImages = async (id, images) => state.stored.push(images.ticketImage);
    saveLocalTickets = () => {};
    saveToCloud = async () => {};
    renderAll = () => {};
    downloadBlob = csv => state.csv = csv;
  `);
  await run('loadParkingPhotos({target:{files:photos}})');
  const preview = elements.get('parking-list').innerHTML;
  assert.ok(preview.indexOf('nuevo.png') < preview.indexOf('antiguo.png'));
  await run('saveParkingPhotos()');
  assert.deepEqual(state.stored, ['antiguo.png']);
  state.fail = false;
  await run('saveParkingPhotos()');
  assert.deepEqual(state.stored, ['antiguo.png', 'nuevo.png']);
  assert.equal(run('tickets[0].info.categoria'), 'Estacionamientos');
  assert.equal(run('tickets[0].info.fecha'), '24/12/2026');
  assert.equal(run('tickets[0].info.hora'), '18:30:42');
  run("ticketView.account = 'estacionamientos'; tickets.reverse()");
  assert.equal(run('getVisibleTickets()[0].info.tienda'), 'nuevo.png');
  run('exportCsv()');
  assert.ok(state.csv.indexOf('nuevo.png') < state.csv.indexOf('antiguo.png'));
  assert.match(state.csv, /18:30:42/);
  assert.equal(elements.get('parking-save').disabled, true);
});
