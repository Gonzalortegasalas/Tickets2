import { exportWeeklyZip } from './exportZip.js';
import { buildCodificacion, dateForFx, numberOrZero, roundMoney } from './exportHelpers.js';
import { buildMileageInfo, calculateMileage } from './mileage.js';
import { parkingPhotoDate } from './parkingMetadata.js';
import { apiFetch as fetch, onIPhone, pickParkingPhotos, shareExport } from './iphone.js';

const categories = ['Alimentos', 'Supermercado', 'Restaurante', 'Transporte', 'Gasolina', 'Salud', 'Farmacia', 'Tecnologia', 'Electronica', 'Hogar', 'Ferreteria', 'Ropa', 'Otro'];
const IMAGE_DB_NAME = 'tickets2-images';
const IMAGE_STORE_NAME = 'ticketImages';
const fxRateCache = new Map();
const knownPaymentAccounts = ['3139', '6679'];

let tickets = loadLocalTickets();
let ticketImage = null;
let mileageImage = null;
let mileageEditingId = null;
let mileageBusy = false;
let mileageRoundTrip = false;
let mileageDateManual = false;
let batchQueue = [];
let batchRunning = false;
let parkingQueue = [];
let parkingBusy = false;
let currentPair = null;
let pairRunning = false;
const customPaymentEditors = new Set();
const ticketView = {
  sort: 'newest',
  account: 'all'
};

const $ = (id) => document.getElementById(id);

init();

function init() {
  $('parking-choose').addEventListener('click', chooseParkingPhotos);
  $('parking-input').addEventListener('change', loadParkingPhotos);
  $('parking-save').addEventListener('click', saveParkingPhotos);
  $('parking-clear').addEventListener('click', () => {
    parkingQueue = [];
    renderParkingQueue('');
  });
  $('mileage-clear').addEventListener('click', () => { if (!mileageBusy) resetMileageCapture(); });
  $('mileage-image').addEventListener('change', loadMileageImage);
  $('mileage-date').addEventListener('input', () => { mileageDateManual = true; });
  $('mileage-analyze').addEventListener('click', analyzeMileageImage);
  $('mileage-one-way').addEventListener('click', () => selectMileageTrip(false));
  $('mileage-round-trip').addEventListener('click', () => selectMileageTrip(true));
  $('mileage-form').addEventListener('submit', saveMileage);
  $('ticket-input').addEventListener('change', loadTicketSelection);
  $('clear-ticket').addEventListener('click', clearTicketImage);
  $('scan-btn').addEventListener('click', processTicketSelection);
  $('pair-scan-btn').addEventListener('click', processPair);
  $('manual-btn').addEventListener('click', openManualDialog);
  $('save-manual').addEventListener('click', saveManualTicket);
  $('export-csv').addEventListener('click', exportCsv);
  $('export-zip').addEventListener('click', exportZip);
  $('reload-cloud').addEventListener('click', loadFromCloud);
  $('delete-all-tickets').addEventListener('click', clearAllTickets);
  $('ticket-sort').addEventListener('change', () => {
    ticketView.sort = $('ticket-sort').value;
    renderTickets();
  });
  $('ticket-account-filter').addEventListener('change', () => {
    ticketView.account = $('ticket-account-filter').value;
    renderTickets();
  });
  $('clear-ticket-filters').addEventListener('click', clearTicketFilters);
  $('backup-json').addEventListener('click', backupJson);
  $('clear-all').addEventListener('click', clearAllTickets);

  document.querySelectorAll('.tab').forEach((button) => {
    button.addEventListener('click', () => switchView(button.dataset.view));
  });

  $('manual-category').innerHTML = categories.map((category) => `<option value="${category}">${category}</option>`).join('');
  $('manual-category').value = 'Restaurante';
  $('manual-date').valueAsDate = new Date();

  renderAll();
  resetPair();
  resetMileageCapture();
  ensureTicketsInMxn({ persist: true });
  loadFromCloud();
}

async function loadTicketSelection(event) {
  const files = [...(event.target.files || [])];
  if (!files.length) return;

  try {
    if (files.length === 1) {
      await loadSingleTicketImage(files[0]);
      return;
    }

    await loadBatchImages(files);
  } catch (error) {
    showAlert(error.message || 'No se pudo preparar la imagen.', true);
  }
}

async function loadSingleTicketImage(file) {
  resetBatchQueue();
  setStatus('Preparando imagen...');
  ticketImage = await compressImage(file, 1800, 0.82);
  $('ticket-preview').src = ticketImage;
  $('ticket-preview').hidden = false;
  $('clear-ticket').hidden = false;
  updateTicketActionButton();
  setStatus('Ticket listo para analizar');
}

async function loadBatchImages(files) {
  ticketImage = null;
  $('ticket-preview').hidden = true;
  $('ticket-preview').removeAttribute('src');
  batchQueue = files.map((file) => ({
    id: crypto.randomUUID ? crypto.randomUUID() : `batch-${Date.now()}-${Math.random()}`,
    name: file.name || 'Ticket',
    file,
    image: null,
    status: 'pendiente',
    error: null
  }));

  $('clear-ticket').hidden = false;
  updateTicketActionButton();
  renderBatchQueue();

  try {
    setStatus(`Preparando ${files.length} tickets...`);
    for (const item of batchQueue) {
      item.status = 'comprimiendo';
      renderBatchQueue();
      item.image = await compressImage(item.file, 1800, 0.82);
      item.file = null;
      item.status = 'pendiente';
      renderBatchQueue();
    }
    updateTicketActionButton();
    setStatus(`${batchQueue.length} tickets listos para analizar`);
  } catch (error) {
    setStatus('No se pudo preparar el lote', true);
    showAlert(error.message || 'No se pudieron preparar las imágenes.', true);
  }
}

function compressImage(file, maxEdge, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('La imagen no se pudo abrir.'));
      image.onload = () => {
        const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(image, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function processTicketSelection() {
  if (batchQueue.length) {
    await processBatchQueue();
    return;
  }
  await scanTicket();
}

async function scanTicket() {
  if (!ticketImage) return;

  $('scan-btn').disabled = true;
  $('scan-btn').textContent = 'Analizando...';
  $('scan-result').innerHTML = '<div class="alert ok">Leyendo ticket con OpenAI...</div>';

  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketImage, voucherImage: null })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data?.error?.message || 'No se pudo escanear el ticket.');
    }

    const info = await convertInfoToMxn(data.ticket);
    const ticket = buildTicket(info);
    await storeTicketImages(ticket.id, { ticketImage, voucherImage: null });
    tickets.unshift(ticket);
    saveLocalTickets();
    await saveToCloud({ upserts: [ticket] });
    showScanResult(ticket);
    clearTicketImage(false);
    renderAll();
    setStatus('Ticket guardado');
  } catch (error) {
    showAlert(error.message || 'Error escaneando ticket.', true);
  } finally {
    updateTicketActionButton();
  }
}

async function processBatchQueue() {
  if (!batchQueue.length || batchRunning) return;

  batchRunning = true;
  $('scan-btn').disabled = true;
  $('scan-btn').textContent = 'Analizando...';
  $('scan-result').innerHTML = '<div class="alert ok">Analizando lote de tickets...</div>';

  let saved = 0;
  let failed = 0;

  for (const item of batchQueue) {
    if (!item.image || item.status === 'guardado') continue;

    item.status = 'analizando';
    item.error = null;
    renderBatchQueue();
    setStatus(`Analizando ${saved + failed + 1} de ${batchQueue.length}...`);

    try {
      const info = await convertInfoToMxn(await scanReceiptImage(item.image));
      const ticket = buildTicket(info);
      await storeTicketImages(ticket.id, { ticketImage: item.image, voucherImage: null });
      tickets.unshift(ticket);
      saveLocalTickets();
      await saveToCloud({ upserts: [ticket] });
      item.status = 'guardado';
      item.ticketId = ticket.id;
      saved += 1;
    } catch (error) {
      item.status = 'error';
      item.error = error.message || 'Error';
      failed += 1;
    }

    renderBatchQueue();
    renderAll();
  }

  batchRunning = false;
  updateTicketActionButton();
  $('scan-result').innerHTML = `<div class="alert ${failed ? 'error' : 'ok'}">Lote terminado: ${saved} guardados, ${failed} con error.</div>`;
  setStatus(`Lote terminado: ${saved} guardados, ${failed} con error`, Boolean(failed));
}

async function scanReceiptImage(image) {
  const response = await fetch('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticketImage: image, voucherImage: null })
  });
  const data = await response.json();
  if (!response.ok || !data.ok || !data.ticket) {
    throw new Error(data?.error?.message || 'No se pudo leer el ticket.');
  }
  return data.ticket;
}

async function chooseParkingPhotos() {
  if (!onIPhone()) return $('parking-input').click();
  if (parkingBusy) return;
  parkingBusy = true;
  let message = '';
  renderParkingQueue('Elige tus capturas en Fotos.');
  try {
    const entries = await pickParkingPhotos();
    if (entries.length) await prepareParkingQueue(entries);
  } catch (error) {
    message = error.message || 'No se pudieron abrir las capturas.';
  } finally {
    parkingBusy = false;
    renderParkingQueue(message);
  }
}

async function loadParkingPhotos(event) {
  const files = Array.from(event.target.files || []);
  if (parkingBusy || !files.length) return;
  event.target.value = '';
  parkingBusy = true;
  try {
    await prepareParkingQueue(files.map(file => ({ file, name: file.name })));
  } finally {
    parkingBusy = false;
    renderParkingQueue('');
  }
}

async function prepareParkingQueue(entries) {
  parkingQueue = [];
  renderParkingQueue('Leyendo las fechas de las imágenes.');
  for (const entry of entries) {
    const item = { ...entry, status: entry.error || 'Pendiente' };
    if (item.file && !item.date) {
      try {
        item.date = await parkingPhotoDate(item.file);
      } catch (error) {
        item.status = error.message || 'No se pudo leer la fecha.';
      }
    }
    parkingQueue.push(item);
  }
  parkingQueue.sort((a, b) => (b.date?.stamp || '').localeCompare(a.date?.stamp || '') || a.name.localeCompare(b.name));
}

function renderParkingQueue(message) {
  const list = $('parking-list');
  list.hidden = !parkingQueue.length;
  list.innerHTML = parkingQueue.map(item => {
    const date = item.date;
    const detail = date ? `${isoToDisplayDate(date.stamp.slice(0, 10))} · ${date.stamp.slice(11)} · ${date.source}` : '';
    return `<div class="batch-item"><div><strong>${escapeHtml(item.name)}</strong>
      <div class="mileage-hint">${escapeHtml(detail)}</div></div><span>${escapeHtml(item.status)}</span></div>`;
  }).join('');
  $('parking-choose').disabled = parkingBusy;
  $('parking-input').disabled = parkingBusy;
  $('parking-clear').hidden = !parkingQueue.length;
  $('parking-clear').disabled = parkingBusy;
  $('parking-save').disabled = parkingBusy || !parkingQueue.some(item => item.date && item.file);
  $('parking-message').textContent = message;
}

async function saveParkingPhotos() {
  if (parkingBusy) return;
  parkingBusy = true;
  try {
    for (const item of parkingQueue) {
      if (!item.date || !item.file) continue;
      item.status = 'Analizando…';
      renderParkingQueue('Guardando estacionamientos…');
      try {
        const image = await compressImage(item.file, 1800, 0.82);
        const scanned = await scanReceiptImage(image);
        const { stamp, source } = item.date;
        const info = await convertInfoToMxn({
          ...scanned, tipo: 'estacionamiento', categoria: 'Estacionamientos',
          fecha: isoToDisplayDate(stamp.slice(0, 10)), hora: stamp.slice(11), fuente_fecha: source
        });
        const ticket = buildTicket(info);
        await storeTicketImages(ticket.id, { ticketImage: image });
        tickets.unshift(ticket);
        try {
          saveLocalTickets();
        } catch (error) {
          tickets = tickets.filter(record => record.id !== ticket.id);
          await deleteTicketImages(ticket.id);
          throw error;
        }
        item.file = null;
        item.status = 'Guardado';
        await saveToCloud({ upserts: [ticket] });
      } catch (error) {
        item.status = error.message || 'No se pudo guardar. Intenta de nuevo.';
      }
    }
  } finally {
    parkingBusy = false;
    const saved = parkingQueue.filter(item => item.status === 'Guardado').length;
    renderParkingQueue(`${saved} de ${parkingQueue.length} guardados.`);
    renderAll();
  }
}

function renderBatchQueue() {
  const list = $('batch-list');
  if (!batchQueue.length) {
    list.hidden = true;
    list.innerHTML = '';
    return;
  }

  list.hidden = false;
  list.innerHTML = batchQueue.map((item) => {
    const label = batchStatusLabel(item);
    return `
      <div class="batch-item">
        <span class="batch-name">${escapeHtml(item.name)}</span>
        <span class="batch-status ${label.className}" title="${escapeHtml(item.error || label.text)}">${escapeHtml(label.text)}</span>
      </div>
    `;
  }).join('');
}

function updateTicketActionButton() {
  if (batchRunning) {
    $('scan-btn').disabled = true;
    $('scan-btn').textContent = 'Analizando...';
    return;
  }

  if (batchQueue.length) {
    const hasPending = batchQueue.some((item) => item.image && item.status !== 'guardado');
    $('scan-btn').textContent = batchQueue.length === 1 ? 'Analizar un ticket' : 'Analizar varios tickets';
    $('scan-btn').disabled = !hasPending;
    return;
  }

  $('scan-btn').textContent = 'Analizar un ticket';
  $('scan-btn').disabled = !ticketImage;
}

function resetBatchQueue() {
  batchQueue = [];
  renderBatchQueue();
}

function batchStatusLabel(item) {
  if (item.status === 'comprimiendo') return { text: 'Comprimiendo', className: 'running' };
  if (item.status === 'analizando') return { text: 'Analizando', className: 'running' };
  if (item.status === 'guardado') return { text: 'Guardado', className: 'done' };
  if (item.status === 'error') return { text: 'Error', className: 'error' };
  return { text: 'Pendiente', className: '' };
}

function resetPair() {
  currentPair = {
    ticketImage: null,
    voucherImage: null,
    ticketName: '',
    voucherName: '',
    status: 'pendiente',
    error: null
  };
  renderPair();
}

async function loadPairImage(event, kind) {
  const file = event.target.files?.[0];
  const pair = currentPair;
  if (!file || pairRunning || pair.status === 'comprimiendo') return;

  try {
    pair.status = 'comprimiendo';
    pair.error = null;
    pair[kind + 'Image'] = null;
    pair[kind + 'Name'] = '';
    renderPair();
    pair[kind + 'Image'] = await compressImage(file, 1800, 0.82);
    pair[kind + 'Name'] = file.name || (kind === 'ticket' ? 'Ticket' : 'Comprobante');
    pair.status = pairReady(pair) ? 'listo' : 'pendiente';
  } catch (error) {
    pair.status = 'error';
    pair.error = error.message || 'No se pudo preparar la imagen.';
  } finally {
    renderPair();
  }
}

async function processPair() {
  const pair = currentPair;
  if (!pairReady(pair) || pairRunning || pair.status === 'comprimiendo') return;

  pairRunning = true;
  pair.status = 'analizando';
  pair.error = null;
  renderPair();
  $('scan-btn').disabled = true;
  $('scan-result').innerHTML = '<div class="alert ok">Analizando ticket y comprobante...</div>';
  setStatus('Analizando par...');

  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketImage: pair.ticketImage, voucherImage: pair.voucherImage })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data?.error?.message || 'No se pudo escanear este par.');
    }

    const info = await convertInfoToMxn(data.ticket);
    const ticket = buildTicket(info);
    await storeTicketImages(ticket.id, { ticketImage: pair.ticketImage, voucherImage: pair.voucherImage });
    tickets.unshift(ticket);
    try {
      saveLocalTickets();
    } catch (error) {
      tickets = tickets.filter((item) => item.id !== ticket.id);
      throw error;
    }
    await saveToCloud({ upserts: [ticket] });
    resetPair();
    renderAll();
    $('scan-result').innerHTML = '<div class="alert ok">Par guardado. Ya puedes cargar el siguiente ticket y comprobante.</div>';
    setStatus('Par guardado. Listo para el siguiente.');
  } catch (error) {
    pair.status = 'error';
    pair.error = error.message || 'No se pudo analizar el par.';
    $('scan-result').innerHTML = '<div class="alert error">No se pudo guardar el par. Las fotos siguen seleccionadas para reintentar.</div>';
    setStatus(pair.error, true);
  } finally {
    pairRunning = false;
    updateTicketActionButton();
    renderPair();
  }
}

function renderPair() {
  const pair = currentPair;
  const list = $('pair-list');
  const label = pairStatusLabel(pair);
  const busy = pairRunning || pair.status === 'comprimiendo';
  list.innerHTML = `
    <div class="pair-item">
      <div class="pair-grid">
        ${[['ticket', 'Ticket'], ['voucher', 'Comprobante']].map(([kind, title]) => `
          <label class="pair-picker">
            <input data-pair-input data-kind="${kind}" type="file" accept="image/*" ${busy ? 'disabled' : ''}>
            <span>${title}</span>
            <small>${escapeHtml(pair[kind + 'Name'] || 'Seleccionar foto')}</small>
            ${pair[kind + 'Image'] ? `<img class="preview" src="${escapeHtml(pair[kind + 'Image'])}" alt="Vista previa: ${title}">` : ''}
          </label>
        `).join('')}
      </div>
      <div class="pair-status ${label.className}" role="status">${escapeHtml(label.text)}</div>
    </div>
  `;
  list.querySelectorAll('input[data-pair-input]').forEach((input) => {
    input.addEventListener('change', (event) => loadPairImage(event, input.dataset.kind));
  });
  $('pair-scan-btn').disabled = busy || !pairReady(pair);
  $('pair-scan-btn').textContent = pairRunning ? 'Analizando par...' : 'Analizar par';
}


function pairReady(pair) {
  return Boolean(pair.ticketImage && pair.voucherImage);
}

function pairStatusLabel(pair) {
  if (pair.status === 'comprimiendo') return { text: 'Comprimiendo', className: 'running' };
  if (pair.status === 'analizando') return { text: 'Analizando', className: 'running' };
  if (pair.status === 'error') return { text: pair.error || 'Error', className: 'error' };
  if (!pair.ticketImage && !pair.voucherImage) return { text: 'Faltan ticket y comprobante', className: '' };
  if (!pair.ticketImage) return { text: 'Falta ticket', className: '' };
  if (!pair.voucherImage) return { text: 'Falta comprobante', className: '' };
  return { text: 'Listo', className: 'done' };
}

function buildTicket(info) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `ticket-${Date.now()}`,
    info,
    savedAt: now,
    updatedAt: now
  };
}

function showScanResult(ticket) {
  const info = ticket.info;
  $('scan-result').innerHTML = `
    <article class="ticket-card">
      <div class="ticket-row">
        <div>
          <h3 class="ticket-title">${escapeHtml(info.tienda || 'Comercio')}</h3>
          <p class="ticket-meta">${escapeHtml(info.categoria || 'Otro')} · ${escapeHtml(info.fecha || 'Sin fecha')}</p>
        </div>
        <div class="ticket-total">${formatCurrency(info.total)}</div>
      </div>
      ${info.notas ? `<p class="ticket-meta">${escapeHtml(info.notas)}</p>` : ''}
      <div class="alert ok">Guardado correctamente</div>
    </article>`;
}

function clearTicketImage(clearResult = true) {
  ticketImage = null;
  $('ticket-input').value = '';
  $('ticket-preview').hidden = true;
  $('ticket-preview').removeAttribute('src');
  $('clear-ticket').hidden = true;
  resetBatchQueue();
  updateTicketActionButton();
  if (clearResult) $('scan-result').innerHTML = '';
}

function renderAll() {
  renderTickets();
  renderSummary();
}

function renderTickets() {
  const list = $('tickets-list');
  const visibleTickets = getVisibleTickets();
  const filtered = visibleTickets.length !== tickets.length || ticketView.account !== 'all';
  $('tickets-count').textContent = filtered
    ? `${visibleTickets.length} de ${tickets.length} tickets`
    : `${tickets.length} ${tickets.length === 1 ? 'ticket' : 'tickets'}`;
  if (!tickets.length) {
    list.innerHTML = '<div class="empty">Escanea o registra tu primer ticket.</div>';
    return;
  }
  if (!visibleTickets.length) {
    list.innerHTML = '<div class="empty">No hay tickets con esos filtros.</div>';
    return;
  }

  list.innerHTML = visibleTickets.map((ticket) => {
    const info = ticket.info;
    if (info.tipo === 'millas') return renderMileageCard(ticket);
    const paymentValue = paymentSelectValue(ticket);
    const customValue = paymentDigits(info.tarjeta);
    const faceAmount = ticketFaceAmount(info);
    const faceCurrency = ticketFaceCurrency(info);
    const conversionMeta = faceCurrency === 'EUR' && info.tipo_cambio
      ? `Original: EUR ${faceAmount.toFixed(2)} · TC ${info.tipo_cambio}`
      : '';
    const items = (info.items || []).slice(0, 8).map((item) => `
      <div class="item">
        <span>${escapeHtml(item.nombre || 'Producto')}</span>
        <span>${formatCurrency(item.precio)}</span>
      </div>
    `).join('');

    return `
      <article class="ticket-card">
        <div class="ticket-row">
          <div>
            <h3 class="ticket-title">${escapeHtml(info.tienda || 'Comercio')}</h3>
            <p class="ticket-meta">${escapeHtml(info.categoria || 'Otro')} · ${escapeHtml(info.fecha || 'Sin fecha')} ${info.tarjeta ? `· ${escapeHtml(info.tarjeta)}` : ''}</p>
            ${conversionMeta ? `<p class="ticket-meta">${escapeHtml(conversionMeta)}</p>` : ''}
            ${info.tipo === 'estacionamiento' ? `<p class="ticket-meta">${escapeHtml(info.hora)} · ${escapeHtml(info.fuente_fecha)}</p>` : ''}
          </div>
          <div class="ticket-total">${formatCurrency(info.total)}</div>
        </div>
        ${items ? `<div class="items">${items}</div>` : ''}
        <div class="ticket-actions">
          <div class="ticket-edit-controls">
            <div class="payment-control">
              <label>
                <span>Cuenta</span>
                <select data-action="payment-select" data-id="${ticket.id}">
                  <option value="cash" ${paymentValue === 'cash' ? 'selected' : ''}>Efectivo</option>
                  <option value="3139" ${paymentValue === '3139' ? 'selected' : ''}>3139</option>
                  <option value="6679" ${paymentValue === '6679' ? 'selected' : ''}>6679</option>
                  <option value="other" ${paymentValue === 'other' ? 'selected' : ''}>Otro...</option>
                </select>
              </label>
              ${paymentValue === 'other' ? `
                <input class="payment-input" data-payment-input="${ticket.id}" type="text" inputmode="numeric" maxlength="4" placeholder="4 dígitos" value="${escapeHtml(customValue)}">
                <button class="mini-btn" data-action="payment-save" data-id="${ticket.id}" type="button">Guardar</button>
              ` : ''}
            </div>
            <label class="amount-control">
              <span>Monto ticket</span>
              <input data-ticket-amount="${ticket.id}" type="text" inputmode="decimal" value="${faceAmount.toFixed(2)}">
            </label>
            <label class="currency-control">
              <span>Moneda</span>
              <select data-ticket-currency="${ticket.id}">
                <option value="MXN" ${faceCurrency === 'MXN' ? 'selected' : ''}>MXN</option>
                <option value="EUR" ${faceCurrency === 'EUR' ? 'selected' : ''}>EUR</option>
              </select>
            </label>
            <button class="mini-btn" data-action="currency-apply" data-id="${ticket.id}" type="button">Aplicar</button>
          </div>
          <button class="mini-btn" data-action="duplicate" data-id="${ticket.id}" type="button">Duplicar</button>
          <button class="mini-btn danger" data-action="delete" data-id="${ticket.id}" type="button">Eliminar</button>
        </div>
      </article>
    `;
  }).join('');

  list.querySelectorAll('button[data-action]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.action === 'delete') deleteTicket(button.dataset.id);
      if (button.dataset.action === 'duplicate') duplicateTicket(button.dataset.id);
      if (button.dataset.action === 'payment-save') saveCustomPayment(button.dataset.id);
      if (button.dataset.action === 'currency-apply') applyTicketAmountCurrency(button.dataset.id);
      if (button.dataset.action === 'mileage-edit') editMileage(button.dataset.id);
    });
  });

  list.querySelectorAll('select[data-action="payment-select"]').forEach((select) => {
    select.addEventListener('change', () => handlePaymentSelect(select.dataset.id, select.value));
  });

  list.querySelectorAll('input[data-payment-input]').forEach((input) => {
    input.addEventListener('input', () => {
      input.value = paymentDigits(input.value);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') saveCustomPayment(input.dataset.paymentInput);
    });
  });
}

function getVisibleTickets() {
  return tickets
    .filter((ticket) => matchesAccountFilter(ticket))
    .slice()
    .sort(compareTicketsForView);
}

function matchesAccountFilter(ticket) {
  if (ticketView.account === 'all') return true;
  if (ticketView.account === 'estacionamientos') return ticket.info?.tipo === 'estacionamiento';
  const account = ticketAccountGroup(ticket);
  return account === ticketView.account;
}

function ticketAccountGroup(ticket) {
  if (ticket.info?.tipo === 'millas') return 'millas';
  const digits = paymentDigits(ticket.info?.tarjeta);
  if (!digits) return 'cash';
  if (digits === '3139' || digits === '6679') return digits;
  return 'other';
}

function compareTicketsForView(a, b) {
  if (ticketView.sort === 'oldest') {
    return ticketDateValue(a) - ticketDateValue(b);
  }
  if (ticketView.sort === 'amount-desc') {
    return numberOrZero(b.info?.total) - numberOrZero(a.info?.total);
  }
  if (ticketView.sort === 'amount-asc') {
    return numberOrZero(a.info?.total) - numberOrZero(b.info?.total);
  }
  return ticketDateValue(b) - ticketDateValue(a);
}

function ticketDateValue(ticket) {
  const parsed = parseTicketDate(ticket.info?.fecha);
  if (parsed && ticket.info.tipo === 'estacionamiento' && /^\d{2}:\d{2}:\d{2}$/.test(ticket.info.hora)) {
    parsed.setHours(...ticket.info.hora.split(':').map(Number));
  }
  if (parsed) return parsed.getTime();
  const saved = new Date(ticket.savedAt || ticket.updatedAt || 0).getTime();
  return Number.isFinite(saved) ? saved : 0;
}

function parseTicketDate(fecha) {
  const value = String(fecha || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parts = value.split('/').map(Number);
  if (parts.length === 3 && parts.every(Boolean)) {
    const [day, month, year] = parts;
    const date = new Date(year, month - 1, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function clearTicketFilters() {
  ticketView.sort = 'newest';
  ticketView.account = 'all';
  $('ticket-sort').value = ticketView.sort;
  $('ticket-account-filter').value = ticketView.account;
  renderTickets();
}

function paymentSelectValue(ticket) {
  if (customPaymentEditors.has(ticket.id)) return 'other';
  const digits = paymentDigits(ticket.info.tarjeta);
  if (!digits) return 'cash';
  return knownPaymentAccounts.includes(digits) ? digits : 'other';
}

function paymentDigits(value) {
  return String(value || '').replace(/\D/g, '').slice(-4);
}

function handlePaymentSelect(id, value) {
  if (value === 'other') {
    customPaymentEditors.add(id);
    renderTickets();
    return;
  }

  customPaymentEditors.delete(id);
  updateTicketPayment(id, value === 'cash' ? null : value);
}

function saveCustomPayment(id) {
  const input = [...document.querySelectorAll('input[data-payment-input]')].find((element) => element.dataset.paymentInput === id);
  const digits = paymentDigits(input?.value);
  if (digits.length !== 4) {
    showAlert('Ingresa 4 dígitos para la cuenta.', true);
    input?.focus();
    return;
  }

  customPaymentEditors.delete(id);
  updateTicketPayment(id, digits);
}

function updateTicketPayment(id, account) {
  const ticket = tickets.find((item) => item.id === id);
  if (!ticket) return;

  ticket.info.tarjeta = account || null;
  ticket.updatedAt = new Date().toISOString();
  saveLocalTickets();
  saveToCloud({ upserts: [ticket] });
  renderAll();
  setStatus(account ? `Cuenta actualizada a ${account}` : 'Cuenta actualizada a efectivo');
}

function ticketFaceCurrency(info) {
  const manualCurrency = String(info.moneda_ticket || '').toUpperCase();
  if (manualCurrency === 'EUR' || manualCurrency === 'MXN') return manualCurrency;
  const originalCurrency = String(info.moneda_original || '').toUpperCase();
  if (originalCurrency === 'EUR') return 'EUR';
  return 'MXN';
}

function ticketFaceAmount(info) {
  const manualAmount = numberOrZero(info.monto_ticket);
  if (manualAmount > 0) return manualAmount;
  if (ticketFaceCurrency(info) === 'EUR' && numberOrZero(info.total_original) > 0) {
    return numberOrZero(info.total_original);
  }
  return numberOrZero(info.total);
}

async function applyTicketAmountCurrency(id) {
  const ticket = tickets.find((item) => item.id === id);
  const amountInput = [...document.querySelectorAll('input[data-ticket-amount]')].find((input) => input.dataset.ticketAmount === id);
  const currencySelect = [...document.querySelectorAll('select[data-ticket-currency]')].find((select) => select.dataset.ticketCurrency === id);
  if (!ticket || !amountInput || !currencySelect) return;

  const amount = parseMoneyInput(amountInput.value);
  const currency = currencySelect.value === 'EUR' ? 'EUR' : 'MXN';
  if (!Number.isFinite(amount) || amount <= 0) {
    showAlert('Ingresa un monto válido del ticket.', true);
    amountInput.focus();
    return;
  }

  try {
    setStatus(`Aplicando monto en ${currency}...`);
    ticket.info = await buildCurrencyCorrectedInfo(ticket.info, amount, currency);
    ticket.updatedAt = new Date().toISOString();
    saveLocalTickets();
    await saveToCloud({ upserts: [ticket] });
    renderAll();
    setStatus(currency === 'EUR' ? 'Monto convertido de EUR a MXN' : 'Monto guardado como MXN');
  } catch (error) {
    showAlert(error.message || 'No se pudo aplicar la moneda.', true);
  }
}

async function buildCurrencyCorrectedInfo(info, amount, currency) {
  let fx = null;
  let totalMxn = roundMoney(amount);

  if (currency === 'EUR') {
    const date = dateForFx(info.fecha);
    fx = await getHistoricalRate('EUR', date);
    totalMxn = roundMoney(amount * fx.rate);
  }

  const currentTotal = numberOrZero(info.total);
  const factor = currentTotal > 0 ? totalMxn / currentTotal : 1;
  const corrected = currentTotal > 0 ? scaleTicketAmounts(info, factor) : { ...info };

  corrected.total = totalMxn;
  corrected.moneda = 'MXN';
  corrected.monto_ticket = roundMoney(amount);
  corrected.moneda_ticket = currency;
  corrected.moneda_original = currency === 'EUR' ? 'EUR' : null;
  corrected.total_original = currency === 'EUR' ? roundMoney(amount) : 0;
  corrected.tipo_cambio = fx?.rate || null;
  corrected.fecha_tipo_cambio = fx?.date || null;
  corrected.fuente_tipo_cambio = fx?.source || null;
  corrected.notas = appendUniqueNote(
    corrected.notas,
    currency === 'EUR'
      ? 'Corregido manualmente: monto del ticket en EUR convertido a MXN'
      : 'Corregido manualmente: monto del ticket en MXN sin conversion'
  );

  return corrected;
}

function scaleTicketAmounts(info, factor) {
  const scaled = {
    ...info,
    total: roundMoney(numberOrZero(info.total) * factor),
    subtotal: roundMoney(numberOrZero(info.subtotal) * factor),
    impuestos: roundMoney(numberOrZero(info.impuestos) * factor),
    total_ticket: roundMoney(numberOrZero(info.total_ticket) * factor),
    total_comprobante: roundMoney(numberOrZero(info.total_comprobante) * factor),
    propina: roundMoney(numberOrZero(info.propina) * factor)
  };

  if (Array.isArray(info.items)) {
    scaled.items = info.items.map((item) => ({
      ...item,
      precio: roundMoney(numberOrZero(item.precio) * factor)
    }));
  }

  return scaled;
}

function parseMoneyInput(value) {
  const raw = String(value || '').trim().replace(/\s/g, '');
  const normalized = raw.includes(',') && raw.includes('.')
    ? raw.replace(/,/g, '')
    : raw.replace(',', '.');
  return Number(normalized);
}

function renderSummary() {
  const total = tickets.reduce((sum, ticket) => sum + Number(ticket.info.total || 0), 0);
  const byCategory = new Map();
  tickets.forEach((ticket) => {
    const category = ticket.info.categoria || 'Otro';
    byCategory.set(category, (byCategory.get(category) || 0) + Number(ticket.info.total || 0));
  });

  $('stat-count').textContent = String(tickets.length);
  $('stat-total').textContent = formatCurrency(total);
  $('stat-categories').textContent = String(byCategory.size);
  $('stat-average').textContent = formatCurrency(tickets.length ? total / tickets.length : 0);

  const bars = $('category-bars');
  if (!byCategory.size) {
    bars.innerHTML = '<div class="empty">Guarda tickets para ver estadísticas.</div>';
    return;
  }

  const max = Math.max(...byCategory.values());
  bars.innerHTML = `<div class="bar-card">${
    [...byCategory.entries()].sort((a, b) => b[1] - a[1]).map(([category, value]) => `
      <div class="bar-line">
        <div class="bar-label"><span>${escapeHtml(category)}</span><strong>${formatCurrency(value)}</strong></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round((value / max) * 100)}%"></div></div>
      </div>
    `).join('')
  }</div>`;
}

async function loadFromCloud() {
  try {
    setStatus('Sincronizando...');
    const response = await fetch('/kv/load');
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data?.error?.message || 'No se pudo cargar Cloudflare KV.');
    if (data.configured && Array.isArray(data.tickets)) {
      const merged = new Map(tickets.map((ticket) => [ticket.id, ticket]));
      data.tickets.forEach((ticket) => merged.set(ticket.id, ticket));
      tickets = [...merged.values()].sort((a, b) => new Date(b.savedAt || 0) - new Date(a.savedAt || 0));
      await ensureTicketsInMxn();
      saveLocalTickets();
      renderAll();
      setStatus('Sincronizado con Cloudflare');
    } else {
      setStatus('Modo local: KV no configurado');
    }
  } catch (error) {
    setStatus('Modo local: Cloudflare no respondió', true);
  }
}

async function saveToCloud(patch) {
  try {
    const response = await fetch('/kv/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data?.error?.message || 'No se pudo guardar en KV.');
    setStatus('Guardado en Cloudflare');
  } catch {
    setStatus('Guardado localmente', true);
  }
}

function deleteTicket(id) {
  const ticket = tickets.find((item) => item.id === id);
  if (!ticket || !confirm(`Eliminar ticket de ${ticket.info.tienda || 'este comercio'}?`)) return;
  tickets = tickets.filter((item) => item.id !== id);
  saveLocalTickets();
  deleteTicketImages(id);
  saveToCloud({ upserts: [], deletes: [id] });
  renderAll();
}

async function duplicateTicket(id) {
  const source = tickets.find((item) => item.id === id);
  if (!source) return;
  const copy = buildTicket(structuredClone(source.info));
  const sourceImages = await getTicketImages(id);
  if (sourceImages) await storeTicketImages(copy.id, sourceImages);
  tickets.unshift(copy);
  saveLocalTickets();
  saveToCloud({ upserts: [copy] });
  renderAll();
}

function resetMileageCapture() {
  mileageEditingId = null;
  mileageImage = null;
  mileageRoundTrip = false;
  mileageDateManual = false;
  $('mileage-form').reset();
  $('mileage-route').value = '';
  $('mileage-destination').value = '';
  $('mileage-km').value = '';
  $('mileage-image').value = '';
  $('mileage-title').textContent = 'Registrar millas';
  $('mileage-clear').hidden = true;
  $('mileage-save').hidden = true;
  $('mileage-preview').hidden = true;
  $('mileage-preview').removeAttribute('src');
  $('mileage-analyze').disabled = true;
  $('mileage-analyze').textContent = 'Analizar trayecto';
  $('mileage-message').textContent = '';
  const today = new Date();
  $('mileage-date').value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  $('mileage-one-way').setAttribute('aria-pressed', 'true');
  $('mileage-round-trip').setAttribute('aria-pressed', 'false');
  updateMileageCalculation();
}

async function editMileage(id) {
  if (mileageBusy) return;
  const ticket = tickets.find((item) => item.id === id);
  if (!ticket) return;
  resetMileageCapture();
  mileageEditingId = id;
  $('mileage-title').textContent = 'Editar millas';
  $('mileage-clear').hidden = false;
  $('mileage-save').hidden = false;
  $('mileage-route').value = ticket.info.tienda || '';
  $('mileage-destination').value = ticket.info.direccion_destino || '';
  $('mileage-date').value = dateForFx(ticket.info.fecha);
  mileageDateManual = true;
  $('mileage-km').value = ticket.info.kilometros;
  selectMileageTrip(ticket.info.ida_vuelta === true);
  switchView('scan');
  $('mileage-panel').scrollIntoView({ block: 'start' });
  setMileageBusy(true);
  try {
    const images = await getTicketImages(id);
    mileageImage = images?.ticketImage || null;
    if (mileageImage) {
      $('mileage-preview').src = mileageImage;
      $('mileage-preview').hidden = false;
    } else {
      $('mileage-message').textContent = 'La foto no está en este dispositivo. Puedes cambiar la fecha o el tipo de recorrido; para exportar el PDF, usa el dispositivo con la foto o adjúntala de nuevo.';
    }
  } catch {
    $('mileage-message').textContent = 'No se pudo leer la foto local. Puedes cambiar la fecha o el tipo de recorrido, o adjuntar la captura de nuevo.';
  } finally { setMileageBusy(false); }
}

function setMileageBusy(busy) {
  mileageBusy = busy;
  ['mileage-image', 'mileage-date', 'mileage-clear', 'mileage-one-way', 'mileage-round-trip'].forEach((id) => { $(id).disabled = busy; });
  $('mileage-save').disabled = busy || (!mileageImage && !mileageEditingId) || !Number($('mileage-km').value);
  $('mileage-analyze').disabled = busy || !mileageImage;
}

async function loadMileageImage(event) {
  if (mileageBusy) return;
  const file = event.target.files?.[0];
  if (!file) return;
  if (!mileageEditingId) {
    const roundTrip = mileageRoundTrip;
    const date = $('mileage-date').value;
    const dateManual = mileageDateManual;
    resetMileageCapture();
    selectMileageTrip(roundTrip);
    $('mileage-date').value = date;
    mileageDateManual = dateManual;
  }
  setMileageBusy(true);
  mileageImage = null;
  $('mileage-km').value = '';
  $('mileage-route').value = '';
  $('mileage-destination').value = '';
  updateMileageCalculation();
  $('mileage-preview').hidden = true;
  $('mileage-clear').hidden = false;
  $('mileage-message').textContent = 'Preparando captura...';
  try {
    mileageImage = await compressImage(file, 1800, 0.9);
    $('mileage-preview').src = mileageImage;
    $('mileage-preview').hidden = false;
  } catch (error) {
    $('mileage-message').textContent = error.message;
  } finally { setMileageBusy(false); }
  if (mileageImage) await analyzeMileageImage();
}

async function analyzeMileageImage() {
  if (!mileageImage || mileageBusy) return;
  setMileageBusy(true);
  $('mileage-message').textContent = 'Leyendo trayecto...';
  try {
    const response = await fetch('/api/scan-mileage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routeImage: mileageImage })
    });
    const data = await response.json();
    if (!response.ok || !data.ok || !data.route) throw new Error(data?.error?.message || 'No se pudo leer la captura.');
    $('mileage-km').value = data.route.kilometros ?? '';
    if (typeof data.route.kilometros !== 'number' || !Number.isFinite(data.route.kilometros) || data.route.kilometros <= 0) {
      throw new Error('No se pudo identificar una distancia clara.');
    }
    $('mileage-route').value = data.route.trayecto || '';
    $('mileage-destination').value = data.route.direccion_destino || '';
    if (!mileageDateManual && /^\d{4}-\d{2}-\d{2}$/.test(data.route.fecha || '')) $('mileage-date').value = data.route.fecha;
    updateMileageCalculation();
    await persistMileage();
  } catch (error) {
    $('mileage-message').textContent = `${error.message} Reintenta o sube una captura donde se vea claramente la distancia.`;
    $('mileage-analyze').textContent = 'Reintentar análisis';
  } finally { setMileageBusy(false); }
}

function selectMileageTrip(roundTrip) {
  if (mileageBusy) return;
  mileageRoundTrip = roundTrip;
  $('mileage-one-way').setAttribute('aria-pressed', String(!roundTrip));
  $('mileage-round-trip').setAttribute('aria-pressed', String(roundTrip));
  updateMileageCalculation();
}

function updateMileageCalculation() {
  try {
    const values = calculateMileage(parseMoneyInput($('mileage-km').value), mileageRoundTrip);
    $('mileage-calculation').hidden = false;
    $('mileage-calculation').textContent = `${mileageRoundTrip ? 'Ida y vuelta' : 'Solo ida'}: ${values.km} km ÷ 1.609344${mileageRoundTrip ? ' × 2' : ''} = ${values.miles.toFixed(4)} millas × $10 = MXN$ ${values.total.toFixed(2)}`;
  } catch {
    $('mileage-calculation').hidden = true;
    $('mileage-calculation').textContent = '';
  }
}

async function saveMileage(event) {
  event.preventDefault();
  if (mileageBusy) return;
  setMileageBusy(true);
  try {
    await persistMileage();
  } catch (error) {
    $('mileage-message').textContent = error.message || 'No se pudo guardar el trayecto.';
  } finally { setMileageBusy(false); }
}

async function persistMileage() {
  const previous = tickets.find((item) => item.id === mileageEditingId);
  if (!mileageImage && !previous) throw new Error('Adjunta la foto del trayecto.');
  const info = buildMileageInfo({ km: parseMoneyInput($('mileage-km').value), date: $('mileage-date').value, route: $('mileage-route').value, destinationAddress: $('mileage-destination').value, roundTrip: mileageRoundTrip });
  const ticket = previous ? { ...previous, info, updatedAt: new Date().toISOString() } : buildTicket(info);
  if (mileageImage) await storeTicketImages(ticket.id, { ticketImage: mileageImage, voucherImage: null });
  const previousTickets = tickets.slice();
  if (previous) tickets = tickets.map((item) => item.id === ticket.id ? ticket : item);
  else tickets.unshift(ticket);
  try { saveLocalTickets(); } catch (error) { tickets = previousTickets; throw error; }
  mileageEditingId = ticket.id;
  await saveToCloud({ upserts: [ticket] });
  renderAll();
  const message = `Trayecto guardado como MILLAS · ${mileageRoundTrip ? 'Ida y vuelta' : 'Solo ida'} · ${formatCurrency(info.total)}`;
  resetMileageCapture();
  $('mileage-message').textContent = `${message}. Ya puedes subir otra captura.`;
  setStatus(message);
}

function renderMileageCard(ticket) {
  const info = ticket.info;
  return `<article class="ticket-card">
    <div class="ticket-row"><div><h3 class="ticket-title">${escapeHtml(info.tienda)}</h3>
      <p class="ticket-meta">MILLAS · ${escapeHtml(info.fecha)}</p>
      ${info.direccion_destino ? `<p class="ticket-meta">Dirección del destino: ${escapeHtml(info.direccion_destino)}</p>` : ''}
      <p class="ticket-meta">${info.ida_vuelta === true ? 'Ida y vuelta' : 'Solo ida'} · ${numberOrZero(info.kilometros)} km${info.ida_vuelta === true ? ' × 2' : ''} → ${numberOrZero(info.millas).toFixed(4)} millas · $10 MXN/milla</p>
    </div><div class="ticket-total">${formatCurrency(info.total)}</div></div>
    <div class="ticket-actions">
      <button class="mini-btn" data-action="mileage-edit" data-id="${ticket.id}" type="button">Editar trayecto</button>
      <button class="mini-btn" data-action="duplicate" data-id="${ticket.id}" type="button">Duplicar</button>
      <button class="mini-btn danger" data-action="delete" data-id="${ticket.id}" type="button">Eliminar</button>
    </div></article>`;
}

function openManualDialog() {
  $('manual-store').value = '';
  $('manual-total').value = '';
  $('manual-card').value = '';
  $('manual-date').valueAsDate = new Date();
  $('manual-dialog').showModal();
}

function saveManualTicket() {
  const total = Number($('manual-total').value);
  if (!Number.isFinite(total) || total < 0) {
    showAlert('Ingresa un total válido.', true);
    return;
  }

  const info = {
    tienda: $('manual-store').value.trim() || 'Comercio',
    fecha: isoToDisplayDate($('manual-date').value),
    hora: null,
    categoria: $('manual-category').value || 'Otro',
    items: [],
    subtotal: total,
    impuestos: 0,
    total,
    total_ticket: total,
    total_comprobante: 0,
    propina: 0,
    fuente_total: 'ticket',
    moneda: 'MXN',
    moneda_original: null,
    total_original: 0,
    tarjeta: $('manual-card').value.trim() || null,
    direccion: null,
    notas: 'Capturado manualmente',
    confianza: 1
  };

  const ticket = buildTicket(info);
  tickets.unshift(ticket);
  saveLocalTickets();
  saveToCloud({ upserts: [ticket] });
  $('manual-dialog').close();
  renderAll();
  showAlert('Ticket manual guardado.', false);
}

function switchView(view) {
  document.querySelectorAll('.view').forEach((section) => section.classList.toggle('active', section.id === `view-${view}`));
  document.querySelectorAll('.tab').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  const titles = { scan: 'Escanear Ticket', tickets: 'Mis Tickets', summary: 'Resumen', settings: 'Configuración' };
  $('page-title').textContent = titles[view] || 'Tickets IA';
  renderAll();
}

function ticketsForExport() {
  const parking = tickets.filter(ticket => ticket.info.tipo === 'estacionamiento')
    .sort((a, b) => ticketDateValue(b) - ticketDateValue(a));
  let next = 0;
  return tickets.map(ticket => ticket.info.tipo === 'estacionamiento' ? parking[next++] : ticket);
}

function exportCsv() {
  if (!tickets.length) return;
  const includeParkingTime = tickets.some(ticket => ticket.info.tipo === 'estacionamiento');
  const rows = [
    ['Colaborador', 'Fecha', 'Tienda', 'Categoria', 'Total MXN', 'Moneda', 'Tarjeta', 'Codificacion', 'Total ticket', 'Total comprobante', 'Propina', 'Fuente total', 'Notas', 'Kilometros', 'Millas', 'Tarifa MXN por milla', 'Tipo de trayecto', 'Factor recorrido', 'Direccion del destino', ...(includeParkingTime ? ['Hora'] : [])],
    ...ticketsForExport().map((ticket) => [
      'GOS',
      ticket.info.fecha || '',
      ticket.info.tienda || '',
      ticket.info.categoria || '',
      ticket.info.total || 0,
      ticket.info.moneda || 'MXN',
      ticket.info.tipo === 'millas' ? 'MILLAS' : ticket.info.tarjeta || '',
      buildCodificacion(ticket.info),
      ticket.info.total_ticket || '',
      ticket.info.total_comprobante || '',
      ticket.info.propina || '',
      ticket.info.fuente_total || '',
      ticket.info.notas || '',
      ticket.info.kilometros || '',
      ticket.info.millas || '',
      ticket.info.tarifa_milla || '',
      ticket.info.tipo === 'millas' ? (ticket.info.ida_vuelta === true ? 'Ida y vuelta' : 'Solo ida') : '',
      ticket.info.tipo === 'millas' ? (ticket.info.ida_vuelta === true ? 2 : 1) : '',
      ticket.info.tipo === 'millas' ? ticket.info.direccion_destino || '' : '',
      ...(includeParkingTime ? [ticket.info.hora || ''] : [])
    ])
  ];
  downloadBlob(toCsv(rows), 'tickets.csv', 'text/csv;charset=utf-8');
}

async function exportZip() {
  if (!tickets.length) return;
  const button = $('export-zip');
  button.disabled = true;
  button.textContent = 'Generando ZIP...';
  setStatus('Generando ZIP semanal...');

  try {
    const { warnings } = await exportWeeklyZip(ticketsForExport(), getTicketImages);
    if (warnings.length) alert(warnings.join('\n'));
    setStatus(warnings.length ? 'ZIP generado; faltan fotos de trayectos' : 'ZIP generado', Boolean(warnings.length));
  } catch (error) {
    showAlert(error.message || 'No se pudo generar el ZIP.', true);
    setStatus('No se pudo generar el ZIP', true);
  } finally {
    button.disabled = false;
    button.textContent = 'Exportar ZIP semanal';
  }
}

function backupJson() {
  downloadBlob(JSON.stringify(tickets, null, 2), `tickets-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
}

function clearAllTickets() {
  if (!tickets.length || !confirm('Borrar todos los tickets de este dispositivo?')) return;
  const ids = tickets.map((ticket) => ticket.id);
  tickets = [];
  saveLocalTickets();
  clearAllTicketImages();
  saveToCloud({ upserts: [], deletes: ids });
  renderAll();
}

function toCsv(rows) {
  return rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\n');
}

function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  if (onIPhone()) return shareExport(blob, filename).catch(error => showAlert(error.message, true));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}

function loadLocalTickets() {
  try {
    const parsed = JSON.parse(localStorage.getItem('tickets_v3') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalTickets() {
  localStorage.setItem('tickets_v3', JSON.stringify(tickets));
}

async function ensureTicketsInMxn({ persist = false } = {}) {
  let changed = false;

  for (const ticket of tickets) {
    try {
      const before = JSON.stringify(ticket.info);
      ticket.info = await convertInfoToMxn(ticket.info);
      if (JSON.stringify(ticket.info) !== before) {
        ticket.updatedAt = new Date().toISOString();
        changed = true;
      }
    } catch (error) {
      console.warn('No se pudo convertir ticket a MXN:', error);
    }
  }

  if (changed) {
    tickets = tickets.sort((a, b) => new Date(b.savedAt || 0) - new Date(a.savedAt || 0));
    saveLocalTickets();
    renderAll();
    if (persist) saveToCloud({ upserts: tickets });
  }
}

async function convertInfoToMxn(info) {
  if (info.moneda === 'MXN') {
    return { ...info, moneda: 'MXN' };
  }

  const sourceCurrency = getSourceCurrency(info);
  if (sourceCurrency === 'MXN') {
    return { ...info, moneda: 'MXN' };
  }

  const date = dateForFx(info.fecha);
  const fx = await getHistoricalRate(sourceCurrency, date);
  const originalTotal = numberOrZero(info.total_original) || numberOrZero(info.total);
  const converted = {
    ...info,
    moneda: 'MXN',
    moneda_original: info.moneda_original || sourceCurrency,
    total_original: originalTotal,
    total: roundMoney(originalTotal * fx.rate),
    subtotal: roundMoney(numberOrZero(info.subtotal) * fx.rate),
    impuestos: roundMoney(numberOrZero(info.impuestos) * fx.rate),
    total_ticket: roundMoney(numberOrZero(info.total_ticket) * fx.rate),
    total_comprobante: roundMoney(numberOrZero(info.total_comprobante) * fx.rate),
    propina: roundMoney(numberOrZero(info.propina) * fx.rate),
    tipo_cambio: fx.rate,
    fecha_tipo_cambio: fx.date || date,
    fuente_tipo_cambio: fx.source || 'frankfurter'
  };

  if (Array.isArray(info.items)) {
    converted.items = info.items.map((item) => ({
      ...item,
      precio: roundMoney(numberOrZero(item.precio) * fx.rate)
    }));
  }

  converted.notas = appendUniqueNote(
    converted.notas,
    `Convertido a MXN desde ${sourceCurrency} con TC ${fx.rate} (${converted.fecha_tipo_cambio})`
  );

  return converted;
}

function getSourceCurrency(info) {
  if (info.moneda && info.moneda !== 'MXN') {
    const currency = String(info.moneda).toUpperCase();
    return /^[A-Z]{3}$/.test(currency) ? currency : 'MXN';
  }
  if (info.moneda_original && info.moneda_original !== 'MXN') {
    const currency = String(info.moneda_original).toUpperCase();
    return /^[A-Z]{3}$/.test(currency) ? currency : 'MXN';
  }
  return 'MXN';
}

async function getHistoricalRate(currency, date) {
  const key = `${currency}:${date}`;
  if (fxRateCache.has(key)) return fxRateCache.get(key);

  const response = await fetch(`/fx/${currency}/${date}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.rate) {
    throw new Error(`No se pudo convertir ${currency} a MXN para ${date}.`);
  }

  fxRateCache.set(key, data);
  return data;
}

function appendUniqueNote(notes, note) {
  if (notes && notes.includes(note)) return notes;
  return notes ? `${notes} | ${note}` : note;
}

function openImageDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IMAGE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(IMAGE_STORE_NAME, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir IndexedDB.'));
  });
}

async function storeTicketImages(id, images) {
  const db = await openImageDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE_NAME, 'readwrite');
    tx.objectStore(IMAGE_STORE_NAME).put({
      id,
      ticketImage: images.ticketImage || null,
      voucherImage: images.voucherImage || null,
      savedAt: new Date().toISOString()
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar la imagen local.'));
  });
}

async function getTicketImages(id) {
  const db = await openImageDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE_NAME, 'readonly');
    const request = tx.objectStore(IMAGE_STORE_NAME).get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('No se pudo leer la imagen local.'));
  });
}

async function deleteTicketImages(id) {
  const db = await openImageDb();
  return new Promise((resolve) => {
    const tx = db.transaction(IMAGE_STORE_NAME, 'readwrite');
    tx.objectStore(IMAGE_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function clearAllTicketImages() {
  const db = await openImageDb();
  return new Promise((resolve) => {
    const tx = db.transaction(IMAGE_STORE_NAME, 'readwrite');
    tx.objectStore(IMAGE_STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

function setStatus(message, isError = false) {
  $('sync-status').textContent = message;
  $('sync-status').style.color = isError ? 'var(--danger)' : 'var(--muted)';
}

function showAlert(message, isError) {
  $('scan-result').innerHTML = `<div class="alert ${isError ? 'error' : 'ok'}">${escapeHtml(message)}</div>`;
}

function formatCurrency(value) {
  return `MXN$ ${numberOrZero(value).toFixed(2)}`;
}

function isoToDisplayDate(iso) {
  if (!iso) return null;
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
