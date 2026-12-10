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
const mergeInput = $('#merge-files');
const mergeDropzone = $('#merge-dropzone');
const mergeFileList = $('#merge-file-list');
let file = null;
let pdfBytes = null;
let pageCount = 0;
let selected = new Set();
let rangeTimer;
let outputFiles = [];
let outputUrls = [];
let mergeFiles = [];
let mergeOutputUrl = null;
const mergePreviewCache = new WeakMap();
let activeMode = 'split';

function message(text, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function setMode(mode) {
  activeMode = mode;
  const isSplit = mode === 'split';
  $('#split-tab').classList.toggle('active', isSplit);
  $('#split-tab').setAttribute('aria-selected', String(isSplit));
  $('#merge-tab').classList.toggle('active', !isSplit);
  $('#merge-tab').setAttribute('aria-selected', String(!isSplit));
  $('#split-panel').hidden = !isSplit;
  $('#merge-panel').hidden = isSplit;
  message(isSplit ? 'Modalità Dividi PDF. Il documento resta sul tuo dispositivo.' : 'Modalità Unisci PDF. I documenti restano sul tuo dispositivo.');
}

function clearMergeResult() {
  if (mergeOutputUrl) URL.revokeObjectURL(mergeOutputUrl);
  mergeOutputUrl = null;
  $('#merge-results').hidden = true;
  $('#merge-result-list').replaceChildren();
  $('#merge-result-detail').textContent = '';
}

function updateMergeList() {
  clearMergeResult();
  mergeFileList.replaceChildren();
  mergeFiles.forEach((mergeFile, index) => {
    const row = document.createElement('li');
    row.className = 'merge-file';
    const info = document.createElement('div');
    info.className = 'merge-file-info';
    const title = document.createElement('strong');
    title.textContent = mergeFile.name;
    const detail = document.createElement('small');
    detail.textContent = `${(mergeFile.size / 1024 / 1024).toFixed(2)} MB · posizione ${index + 1}`;
    info.append(title, detail);

    const actions = document.createElement('div');
    actions.className = 'merge-file-actions';
    const up = document.createElement('button');
    up.type = 'button'; up.className = 'order-button'; up.textContent = '↑';
    up.setAttribute('aria-label', `Sposta ${mergeFile.name} in alto`);
    up.disabled = index === 0;
    up.addEventListener('click', () => moveMergeFile(index, -1));
    const down = document.createElement('button');
    down.type = 'button'; down.className = 'order-button'; down.textContent = '↓';
    down.setAttribute('aria-label', `Sposta ${mergeFile.name} in basso`);
    down.disabled = index === mergeFiles.length - 1;
    down.addEventListener('click', () => moveMergeFile(index, 1));
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'remove-button'; remove.textContent = 'Rimuovi';
    remove.setAttribute('aria-label', `Rimuovi ${mergeFile.name}`);
    remove.addEventListener('click', () => {
      mergeFiles.splice(index, 1);
      updateMergeList();
      message(mergeFiles.length ? 'Ordine dei PDF aggiornato.' : 'Aggiungi almeno due PDF da unire.');
    });
    actions.append(up, down, remove);
    const heading = document.createElement('div');
    heading.className = 'merge-file-heading';
    heading.append(info, actions);
    const preview = document.createElement('div');
    preview.className = 'merge-preview';
    preview.setAttribute('aria-label', `Anteprima pagine di ${mergeFile.name}`);
    const previewTitle = document.createElement('strong');
    previewTitle.className = 'merge-preview-title';
    previewTitle.textContent = 'Anteprima delle pagine';
    const pageGrid = document.createElement('div');
    pageGrid.className = 'merge-preview-pages';
    const cached = mergePreviewCache.get(mergeFile);
    if (cached) {
      previewTitle.textContent = `${cached.length} ${cached.length === 1 ? 'pagina' : 'pagine'} · anteprima`;
      cached.forEach((imageUrl, pageIndex) => {
        const pageCard = document.createElement('div');
        pageCard.className = 'thumb merge-thumb';
        const image = document.createElement('img');
        image.src = imageUrl;
        image.alt = `Pagina ${pageIndex + 1} di ${mergeFile.name}`;
        const label = document.createElement('span');
        label.textContent = `Pagina ${pageIndex + 1}`;
        pageCard.append(image, label);
        pageGrid.append(pageCard);
      });
    } else {
      previewTitle.textContent = 'Creazione anteprima…';
      renderMergePreview(mergeFile, preview, pageGrid, previewTitle);
    }
    preview.append(previewTitle, pageGrid);
    row.append(heading, preview);
    mergeFileList.append(row);
  });
  const count = mergeFiles.length;
  $('#merge-count').textContent = count === 0 ? 'Nessun PDF selezionato' : `${count} ${count === 1 ? 'PDF selezionato' : 'PDF selezionati'}`;
  $('#merge-pdfs').disabled = count < 2;
}

async function renderMergePreview(mergeFile, container, pageGrid, title) {
  try {
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await mergeFile.arrayBuffer()) }).promise;
    const images = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 0.22 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      images.push(canvas.toDataURL('image/jpeg', 0.78));
    }
    mergePreviewCache.set(mergeFile, images);
    if (!container.isConnected) return;
    title.textContent = `${images.length} ${images.length === 1 ? 'pagina' : 'pagine'} · anteprima`;
    images.forEach((imageUrl, pageIndex) => {
      const pageCard = document.createElement('div');
      pageCard.className = 'thumb merge-thumb';
      const image = document.createElement('img');
      image.src = imageUrl;
      image.alt = `Pagina ${pageIndex + 1} di ${mergeFile.name}`;
      const label = document.createElement('span');
      label.textContent = `Pagina ${pageIndex + 1}`;
      pageCard.append(image, label);
      pageGrid.append(pageCard);
    });
  } catch (error) {
    console.error(error);
    if (container.isConnected) title.textContent = 'Anteprima non disponibile per questo PDF.';
  }
}

function moveMergeFile(index, direction) {
  const target = index + direction;
  if (target < 0 || target >= mergeFiles.length) return;
  [mergeFiles[index], mergeFiles[target]] = [mergeFiles[target], mergeFiles[index]];
  updateMergeList();
  message('Ordine dei PDF aggiornato.');
}

function addMergeFiles(files) {
  const candidates = Array.from(files || []);
  const pdfs = candidates.filter(candidate => candidate.type === 'application/pdf' || candidate.name.toLowerCase().endsWith('.pdf'));
  const rejected = candidates.length - pdfs.length;
  if (pdfs.length) {
    mergeFiles.push(...pdfs);
    updateMergeList();
  }
  if (rejected && pdfs.length) message(`${rejected} file non PDF ignorati. ${mergeFiles.length} PDF in elenco.`, true);
  else if (rejected) message('Seleziona file PDF. I file non PDF sono stati ignorati.', true);
  else if (pdfs.length) message(`${mergeFiles.length} PDF in elenco. Puoi cambiarne l’ordine prima di unirli.`);
}

async function mergePdfs() {
  if (mergeFiles.length < 2) return;
  const button = $('#merge-pdfs');
  button.disabled = true;
  clearMergeResult();
  try {
    const { PDFDocument } = window.PDFLib;
    const merged = await PDFDocument.create();
    let totalPages = 0;
    for (let i = 0; i < mergeFiles.length; i++) {
      const sourceFile = mergeFiles[i];
      message(`Apertura del PDF ${i + 1} di ${mergeFiles.length}: ${sourceFile.name}…`);
      const source = await PDFDocument.load(await sourceFile.arrayBuffer());
      const pages = await merged.copyPages(source, source.getPageIndices());
      pages.forEach(page => merged.addPage(page));
      totalPages += pages.length;
    }
    const bytes = await merged.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    mergeOutputUrl = URL.createObjectURL(blob);
    const result = document.createElement('div');
    result.className = 'result-item';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = 'pdf-unito.pdf';
    const detail = document.createElement('small');
    detail.textContent = `${mergeFiles.length} documenti · ${totalPages} ${totalPages === 1 ? 'pagina' : 'pagine'}`;
    info.append(title, detail);
    const link = document.createElement('a');
    link.className = 'download-link'; link.textContent = 'Scarica PDF';
    link.download = 'pdf-unito.pdf'; link.href = mergeOutputUrl;
    result.append(info, link);
    $('#merge-result-list').replaceChildren(result);
    $('#merge-result-detail').textContent = `${mergeFiles.length} documenti combinati in un unico file.`;
    $('#merge-results').hidden = false;
    message('Unione completata. Puoi scaricare il PDF risultante.');
    $('#merge-results').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    console.error(error);
    message('Unione non riuscita. Controlla che i PDF siano validi e non protetti da password.', true);
  } finally {
    button.disabled = mergeFiles.length < 2;
  }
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
$('#split-tab').addEventListener('click', () => setMode('split'));
$('#merge-tab').addEventListener('click', () => setMode('merge'));
$('#choose-merge-files').addEventListener('click', () => mergeInput.click());
mergeDropzone.addEventListener('click', () => mergeInput.click());
mergeDropzone.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); mergeInput.click(); } });
mergeInput.addEventListener('change', () => {
  addMergeFiles(mergeInput.files);
  mergeInput.value = '';
});
$('#merge-pdfs').addEventListener('click', mergePdfs);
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
function activeDropzone() { return activeMode === 'merge' ? mergeDropzone : dropzone; }
document.addEventListener('dragenter', event => {
  if (!containsFiles(event)) return;
  event.preventDefault(); dragDepth++; activeDropzone().classList.add('dragover');
});
document.addEventListener('dragover', event => {
  if (!containsFiles(event)) return;
  event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('dragleave', event => {
  if (!containsFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) activeDropzone().classList.remove('dragover');
});
document.addEventListener('drop', event => {
  if (!containsFiles(event)) return;
  event.preventDefault(); dragDepth = 0; activeDropzone().classList.remove('dragover');
  const droppedFiles = Array.from(event.dataTransfer.files || []);
  if (activeMode === 'merge') addMergeFiles(droppedFiles);
  else {
    const droppedFile = droppedFiles.find(candidate => candidate.type === 'application/pdf' || candidate.name.toLowerCase().endsWith('.pdf'));
    if (droppedFile) loadFile(droppedFile); else message('Trascina un file PDF.', true);
  }
});
