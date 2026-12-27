// The web app uses same-origin routes. The bundled app talks to the same Worker over HTTPS.
const service = 'https://tickets2.gonzortegasalas03.workers.dev';

export function onIPhone() {
  return globalThis.Capacitor?.getPlatform?.() === 'ios';
}

export function apiFetch(path, options) {
  return globalThis.fetch(onIPhone() ? service + path : path, options);
}

export function exportScript(url) {
  return onIPhone() ? '/vendor/' + new URL(url).pathname.split('/').pop() : url;
}

export async function pickParkingPhotos() {
  const bridge = globalThis.Capacitor;
  const plugin = bridge.Plugins.ParkingPhotos;
  const { items, batch } = await plugin.pick();
  const entries = [];
  try {
    for (const item of items) {
      try {
        if (item.error) throw new Error(item.error);
        const response = await fetch(bridge.convertFileSrc(item.url));
        if (!response.ok) throw new Error('No se pudo abrir la imagen seleccionada.');
        const blob = await response.blob();
        // The temporary copy's timestamp is the import time, not the photo's date.
        const file = new File([blob], item.name, { type: blob.type, lastModified: 0 });
        const date = item.stamp ? { stamp: item.stamp, source: 'Fecha de captura (Fotos)' } : null;
        entries.push({ file, name: item.name, date });
      } catch (error) {
        entries.push({ name: item.name, error: error.message });
      }
    }
  } finally {
    if (batch) await plugin.releaseBatch({ batch });
  }
  return entries;
}

export async function shareExport(blob, name) {
  const plugin = globalThis.Capacitor.Plugins.TicketExport;
  const { id } = await plugin.begin({ name });
  try {
    // A weekly ZIP may contain many photographs. Transfer a bounded chunk per bridge call.
    const chunkSize = 256 * 1024;
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
      let text = '';
      for (let start = 0; start < bytes.length; start += 8192) {
        text += String.fromCharCode(...bytes.subarray(start, start + 8192));
      }
      await plugin.append({ id, data: btoa(text) });
    }
    await plugin.share({ id });
  } finally {
    await plugin.finish({ id });
  }
}
