import * as pdfjsLib from './pdfjs/pdf.min.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdfjs/pdf.worker.min.js';

const $ = selector => document.querySelector(selector);
const input = $('#pdf-file');
const chooser = $('#choose-file');
const dropzone = $('#dropzone');
const controls = $('#controls');
const thumbnails = $('#thumbnails');
const rangeInput = $('#page-ranges');
const status = $('#status');
let file = null;
let pdfBytes = null;
let pageCount = 0;
let selected = new Set();
let rangeTimer;
let outputFiles = [];
let outputUrls = [];

function message(text, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function parseRanges(text) {
  if (!text.trim()) return [];
  const result = new Set();
  for (const part of text.split(',')) {
    const token = part.trim();
    const match = token.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) throw new Error(`Intervallo non valido: “${token}”. Usa, per esempio, 1-3, 5, 8-10.`);
    const start = Number(match[1]);
    const end = Number(match[2] || start);
    if (start < 1 || end > pageCount || end < start) throw new Error(`L’intervallo “${token}” è fuori dai limiti (1-${pageCount}).`);
    for (let n = start; n <= end; n++) result.add(n);
  }
  return [...result].sort((a, b) => a - b);
}

function syncSelectionFromRanges() {
  try {
    selected = new Set(parseRanges(rangeInput.value));
    updateSelectionUI();
    message('Selezione aggiornata.');
  } catch (error) { message(error.message, true); }
}

function updateSelectionUI() {
  thumbnails.querySelectorAll('.thumb').forEach(button => {
    const page = Number(button.dataset.page);
    const active = selected.has(page);
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', String(active));
    button.querySelector('.check').textContent = active ? '✓' : '';
  });
  const pages = [...selected].sort((a, b) => a - b);
  rangeInput.value = pagesToRanges(pages);
  $('#selection-count').textContent = `${pages.length} ${pages.length === 1 ? 'pagina selezionata' : 'pagine selezionate'}`;
  $('#split').disabled = pages.length === 0;
}

function pagesToRanges(pages) {
  const groups = [];
  for (const p of pages) {
    const last = groups.at(-1);
    if (last && p === last[1] + 1) last[1] = p;
    else groups.push([p, p]);
  }
  return groups.map(([a, b]) => a === b ? String(a) : `${a}-${b}`).join(', ');
}

async function loadFile(nextFile) {
  if (!nextFile) return;
  if (nextFile.type !== 'application/pdf' && !nextFile.name.toLowerCase().endsWith('.pdf')) {
    message('Seleziona un file PDF valido.', true);
    return;
  }
  if (!window.PDFLib || !window.JSZip) {
    message('Caricamento delle librerie non riuscito. Ricarica la pagina e riprova.', true);
    return;
  }
  file = nextFile;
  outputUrls.forEach(url => URL.revokeObjectURL(url));
  outputUrls = [];
  outputFiles = [];
  $('#results').hidden = true;
  $('#result-list').replaceChildren();
  message('Apertura PDF e creazione anteprima…');
  $('#file-name').textContent = file.name;
  $('#file-details').textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB · elaborazione locale`;
  try {
    pdfBytes = await file.arrayBuffer();
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes.slice(0)) }).promise;
    pageCount = doc.numPages;
    $('#page-count').textContent = `${pageCount} ${pageCount === 1 ? 'pagina nel documento' : 'pagine nel documento'}`;
    thumbnails.replaceChildren();
    selected = new Set(Array.from({ length: pageCount }, (_, i) => i + 1));
    rangeInput.value = `1-${pageCount}`;
    controls.hidden = false;
    dropzone.hidden = true;
    for (let n = 1; n <= pageCount; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 0.32 });
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'thumb selected'; button.dataset.page = String(n);
      button.setAttribute('aria-label', `Pagina ${n}, selezionata`); button.setAttribute('aria-pressed', 'true');
      const check = document.createElement('span'); check.className = 'check'; check.textContent = '✓';
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const label = document.createElement('span'); label.textContent = `Pagina ${n}`;
      button.append(check, canvas, label);
      button.addEventListener('click', () => {
        selected.has(n) ? selected.delete(n) : selected.add(n);
        updateSelectionUI(); message('Selezione aggiornata.');
      });
      thumbnails.append(button);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    }
    updateSelectionUI();
    message('PDF pronto. Seleziona le pagine dall’anteprima o modifica l’elenco.');
  } catch (error) {
    console.error(error);
    controls.hidden = true; dropzone.hidden = false;
    message('Non è stato possibile leggere questo PDF. Potrebbe essere protetto da password o danneggiato.', true);
  }
}

function makeGroups(pages, mode) {
  if (mode === 'all') return [pages];
  if (mode === 'pages') return pages.map(page => [page]);
  return rangeInput.value.split(',').map(part => part.trim()).filter(Boolean).map(token => {
    const match = token.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) return [];
    const a = Number(match[1]), b = Number(match[2] || a);
    return Array.from({ length: b - a + 1 }, (_, i) => a + i).filter(p => selected.has(p));
  }).filter(group => group.length);
}

async function splitPdf() {
  if (!file || !pdfBytes || selected.size === 0) return;
  const button = $('#split'); button.disabled = true;
  outputUrls.forEach(url => URL.revokeObjectURL(url));
  outputUrls = [];
  try {
    const { PDFDocument } = window.PDFLib;
    const source = await PDFDocument.load(pdfBytes);
    const pages = [...selected].sort((a, b) => a - b);
    const groups = makeGroups(pages, $('#split-mode').value);
    const base = file.name.replace(/\.pdf$/i, '') || 'documento';
    outputFiles = [];
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      const out = await PDFDocument.create();
      const copied = await out.copyPages(source, group.map(n => n - 1));
      copied.forEach(page => out.addPage(page));
      const suffix = $('#split-mode').value === 'all' ? 'selezione' : $('#split-mode').value === 'pages' ? `pagina-${group[0]}` : `pagine-${group[0]}-${group.at(-1)}`;
      outputFiles.push({ name: `${base}-${suffix}.pdf`, bytes: await out.save(), pages: group });
      message(`Preparazione file ${i + 1} di ${groups.length}…`);
    }
    const list = $('#result-list'); list.replaceChildren();
    outputFiles.forEach((item, index) => {
      const row = document.createElement('div'); row.className = 'result-item';
      const info = document.createElement('div');
      const title = document.createElement('strong'); title.textContent = item.name;
      const detail = document.createElement('small'); detail.textContent = `${item.pages.length === 1 ? 'Pagina' : 'Pagine'} ${pagesToRanges(item.pages)}`;
      info.append(title, detail);
      const link = document.createElement('a'); link.className = 'download-link'; link.textContent = 'Scarica PDF'; link.download = item.name;
      const blob = new Blob([item.bytes], { type: 'application/pdf' });
      link.href = URL.createObjectURL(blob); outputUrls.push(link.href);
      row.append(info, link); list.append(row);
    });
    $('#results-count').textContent = `${outputFiles.length} ${outputFiles.length === 1 ? 'file PDF pronto' : 'file PDF pronti'}. Se vuoi, scarica i file singolarmente.`;
    $('#results').hidden = false;
    message('Divisione completata. Puoi scaricare ogni PDF separatamente oppure creare uno ZIP.');
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    console.error(error);
    message('Divisione non riuscita. Il PDF potrebbe essere protetto o non supportato.', true);
  } finally { button.disabled = false; }
}

chooser.addEventListener('click', () => input.click());
dropzone.addEventListener('click', () => input.click());
dropzone.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); input.click(); } });
input.addEventListener('change', () => loadFile(input.files?.[0]));
rangeInput.addEventListener('input', () => { clearTimeout(rangeTimer); rangeTimer = setTimeout(syncSelectionFromRanges, 250); });
$('#select-all').addEventListener('click', () => { selected = new Set(Array.from({ length: pageCount }, (_, i) => i + 1)); updateSelectionUI(); });
$('#select-none').addEventListener('click', () => { selected.clear(); updateSelectionUI(); });
$('#split').addEventListener('click', splitPdf);
$('#download-zip').addEventListener('click', async () => {
  const zip = new window.JSZip();
  for (const item of outputFiles) zip.file(item.name, item.bytes);
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${file.name.replace(/\.pdf$/i, '') || 'documento'}-diviso.zip`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});

let dragDepth = 0;
function containsFiles(event) { return Array.from(event.dataTransfer?.types || []).includes('Files'); }
document.addEventListener('dragenter', event => {
  if (!containsFiles(event)) return;
  event.preventDefault(); dragDepth++; dropzone.classList.add('dragover');
});
document.addEventListener('dragover', event => {
  if (!containsFiles(event)) return;
  event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('dragleave', event => {
  if (!containsFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropzone.classList.remove('dragover');
});
document.addEventListener('drop', event => {
  if (!containsFiles(event)) return;
  event.preventDefault(); dragDepth = 0; dropzone.classList.remove('dragover');
  const droppedFile = Array.from(event.dataTransfer.files || []).find(candidate => candidate.type === 'application/pdf' || candidate.name.toLowerCase().endsWith('.pdf'));
  if (droppedFile) loadFile(droppedFile); else message('Trascina un file PDF.', true);
});
