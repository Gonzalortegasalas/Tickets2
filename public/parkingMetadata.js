// Read the original file before canvas compression strips its metadata.
const decoder = new TextDecoder('latin1');
const pad = number => String(number).padStart(2, '0');

function localStamp(date) {
  if (!Number.isFinite(date.getTime())) return null;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function calendarStamp(text) {
  const parts = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)$/.exec(text.trim());
  if (!parts) return null;
  const [, y, m, d, h, min, s] = parts;
  const stamp = `${y}-${m}-${d}T${h}:${min}:${s}`;
  const check = new Date(stamp + 'Z');
  return y >= '1900' && Number.isFinite(check.getTime()) && check.toISOString().startsWith(stamp) ? stamp : null;
}

function exifStamp(bytes) {
  if (decoder.decode(bytes.subarray(0, 6)) === 'Exif\0\0') bytes = bytes.subarray(6);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < 8) return null;
  const endian = view.getUint16(0);
  if (endian !== 0x4949 && endian !== 0x4d4d) return null;
  const little = endian === 0x4949;
  const short = pos => view.getUint16(pos, little);
  const long = pos => view.getUint32(pos, little);
  if (short(2) !== 42) return null;
  const dates = new Map();
  function readDirectory(offset) {
    if (offset < 8 || offset + 2 > bytes.length) return 0;
    const count = short(offset);
    let subdirectory = 0;
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      if (entry + 12 > bytes.length) break;
      const tag = short(entry);
      const value = long(entry + 8);
      if (tag === 0x8769 && short(entry + 2) === 4) subdirectory = value;
      if (![0x9003, 0x9004, 0x0132].includes(tag) || short(entry + 2) !== 2 || long(entry + 4) < 19 || value + 19 > bytes.length) continue;
      const stamp = calendarStamp(decoder.decode(bytes.subarray(value, value + 19)));
      if (stamp) dates.set(tag, stamp);
    }
    return subdirectory;
  }
  const exifDirectory = readDirectory(long(4));
  if (exifDirectory) readDirectory(exifDirectory);
  for (const [tag, source] of [[0x9003, 'Fecha de toma (EXIF)'], [0x9004, 'Fecha de digitalización (EXIF)'], [0x0132, 'Modificación de la imagen (EXIF)']]) {
    if (dates.has(tag)) return { stamp: dates.get(tag), source };
  }
  return null;
}

function embeddedDate(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < 12) return null;
  const name = (pos, length) => decoder.decode(bytes.subarray(pos, pos + length));
  if (view.getUint16(0) === 0xffd8) {
    let pos = 2;
    while (pos + 4 <= bytes.length && bytes[pos++] === 0xff) {
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if (marker === 0xda || marker === 0xd9 || pos + 2 > bytes.length) break;
      const size = view.getUint16(pos);
      if (size < 2 || pos + size > bytes.length) break;
      if (marker === 0xe1 && name(pos + 2, 6) === 'Exif\0\0') {
        const result = exifStamp(bytes.subarray(pos + 2, pos + size));
        if (result) return result;
      }
      pos += size;
    }
  }
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    let creation = null;
    let exif = null;
    for (let pos = 8; pos + 12 <= bytes.length;) {
      const size = view.getUint32(pos);
      if (pos + 12 + size > bytes.length) break;
      const type = name(pos + 4, 4);
      const start = pos + 8;
      if (type === 'eXIf') exif = exifStamp(bytes.subarray(start, start + size));
      if (type === 'tEXt' && size < 256 && name(start, 14) === 'Creation Time\0') {
        const text = name(start + 14, size - 14).trim();
        // Zoned timestamps denote an instant. Unzoned dates retain the image's wall time.
        creation = calendarStamp(text);
        if (!creation && /(?:Z|GMT|[+-]\d\d:?\d\d)$/i.test(text)) creation = localStamp(new Date(text));
      }
      pos += size + 12;
    }
    if (exif?.source === 'Fecha de toma (EXIF)') return exif;
    if (creation) return { stamp: creation, source: 'Fecha de creación (PNG)' };
    return exif;
  }
  if (name(0, 4) === 'RIFF' && name(8, 4) === 'WEBP') {
    for (let pos = 12; pos + 8 <= bytes.length;) {
      const size = view.getUint32(pos + 4, true);
      if (pos + 8 + size > bytes.length) break;
      if (name(pos, 4) === 'EXIF') return exifStamp(bytes.subarray(pos + 8, pos + 8 + size));
      pos += 8 + size + (size % 2);
    }
  }
  return null;
}

export async function parkingPhotoDate(file) {
  const embedded = embeddedDate(new Uint8Array(await file.arrayBuffer()));
  if (embedded) return embedded;
  const stamp = Number.isFinite(file.lastModified) && file.lastModified > 0 && localStamp(new Date(file.lastModified));
  if (!stamp) throw new Error('La imagen no contiene una fecha utilizable. Elige el archivo original.');
  return { stamp, source: 'Modificación del archivo' };
}
