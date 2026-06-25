import * as pdfjsLib from 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.5.136/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.5.136/pdf.worker.min.mjs';

const MM_TO_PT = 72 / 25.4;
const IDB_NAME = 'assets-db';
const IDB_STORE = 'template';
const IDB_KEY = 'base-pdf';
const TEMPLATE_PDF_ASSET = './assets/template.pdf';
const TEMPLATE_CONFIG_ASSET = './pdf/template-config.json';
const TRIAL_DAYS = 7;
const TRIAL_START_DAY_KEY = 'trial-start-day-utc';
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TEMPLATE_CONFIG = {
    pageNumber: 1,
    boxX: 41.0,
    boxY: 169.5,
    boxW: 313.5,
    boxH: 247.9
};

const els = {
    imageFile: document.getElementById('image-file'),
    pdfFileHidden: document.getElementById('pdf-file-hidden'),
    changePdfBtn: document.getElementById('change-pdf-btn'),
    pageNumber: document.getElementById('page-number'),
    boxX: document.getElementById('box-x'),
    boxY: document.getElementById('box-y'),
    boxW: document.getElementById('box-w'),
    boxH: document.getElementById('box-h'),
    imageScaleW: document.getElementById('image-scale-w'),
    imageScaleH: document.getElementById('image-scale-h'),
    fitMode: document.getElementById('fit-mode'),
    anchorPoint: document.getElementById('anchor-point'),
    generateBtn: document.getElementById('generate-btn'),
    status: document.getElementById('status'),
    trialText: document.getElementById('trial-text'),
    trialMeta: document.getElementById('trial-meta'),
    trialDaysCount: document.getElementById('trial-days-count'),
    trialProgressFill: document.getElementById('trial-progress-fill'),
    chipPreview: document.getElementById('chip-preview'),
    chipTemplate: document.getElementById('chip-template'),
    chipEditTemplate: document.getElementById('chip-edit-template'),
    templatePane: document.getElementById('template-pane'),
    previewPane: document.getElementById('preview-pane'),
    previewLoader: document.getElementById('preview-loader'),
    templateLoader: document.getElementById('template-loader'),
    canvasStage: document.getElementById('canvas-stage'),
    templateCanvas: document.getElementById('template-canvas'),
    overlay: document.getElementById('box-overlay'),
    previewFrame: document.getElementById('pdf-preview-frame'),
    updatedPlaceholder: document.getElementById('updated-placeholder')
};

const state = {
    pdfBytes: null,
    imageBytes: null,
    imageMime: '',
    baseOverlayConfig: { ...DEFAULT_TEMPLATE_CONFIG },
    previewUrl: null,
    pageCount: 0,
    previewScale: 1,
    dragMode: null,
    dragStart: null,
    overlayStart: null,
    activeView: 'preview'
};

function openDb() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = (e) => e.target.result.createObjectStore(IDB_STORE);
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = () => reject(req.error);
    });
}

async function idbGet(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
    });
}

async function idbPut(key, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const req = db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(value, key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
}

function getPdfLib() {
    const lib = globalThis.PDFLib;
    if (!lib?.PDFDocument) {
        throw new Error('pdf-lib failed to load. Check internet connection.');
    }
    return lib;
}

function applySavedTheme() {
    const isDark = localStorage.getItem('darkMode') !== 'false';
    if (typeof window.applyAppTheme === 'function') {
        window.applyAppTheme(isDark);
    } else {
        document.body.classList.toggle('dark-mode', isDark);
        document.body.classList.toggle('light-mode', !isDark);
    }
}

function setStatus(message, isError = false) {
    els.status.textContent = message;
    els.status.style.color = isError ? '#f87171' : '';
}

function getUtcDayMs(date) {
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

async function getServerNow() {
    const endpoint = window.location.href;
    try {
        const head = await fetch(endpoint, { method: 'HEAD', cache: 'no-store' });
        const dateHeader = head.headers.get('date');
        if (dateHeader) {
            const parsed = new Date(dateHeader);
            if (!Number.isNaN(parsed.getTime())) return parsed;
        }
    } catch (_) {
        // Fallback handled below.
    }

    try {
        const getResp = await fetch(endpoint, { cache: 'no-store' });
        const dateHeader = getResp.headers.get('date');
        if (dateHeader) {
            const parsed = new Date(dateHeader);
            if (!Number.isNaN(parsed.getTime())) return parsed;
        }
    } catch (_) {
        // Final fallback to local time.
    }

    return new Date();
}

function getOrCreateTrialStartDay(todayUtcMs) {
    // Trial restarts from today's server date.
    localStorage.setItem(TRIAL_START_DAY_KEY, String(todayUtcMs));
    return todayUtcMs;
}

function renderTrialBanner(daysLeft) {
    if (!els.trialText) return;
    els.trialText.textContent = `Days left: ${daysLeft}`;

    if (els.trialDaysCount) {
        els.trialDaysCount.textContent = String(daysLeft);
    }

    if (els.trialMeta) {
        els.trialMeta.textContent = '';
    }

    const labelEl = document.querySelector('.trial-days-label');
    if (labelEl) {
        labelEl.textContent = 'Days left';
    }

    if (els.trialProgressFill) {
        const denominator = Math.max(1, TRIAL_DAYS - 1);
        const usedRatio = (denominator - Math.min(denominator, daysLeft)) / denominator;
        const progress = Math.max(0, Math.min(100, usedRatio * 100));
        els.trialProgressFill.style.width = `${progress}%`;
    }
}

async function initTrialBanner() {
    const serverNow = await getServerNow();
    const todayUtcMs = getUtcDayMs(serverNow);
    const trialStartUtcMs = getOrCreateTrialStartDay(todayUtcMs);
    const elapsedDays = Math.max(0, Math.floor((todayUtcMs - trialStartUtcMs) / DAY_MS));
    // Today counts as Day 1 in the 7-day trial, so initial display is 6 days to go.
    const daysLeft = Math.max(0, (TRIAL_DAYS - 1) - elapsedDays);
    renderTrialBanner(daysLeft);
}

function setTemplateButtonState(hasTemplate) {
    if (!els.changePdfBtn) return;
    els.changePdfBtn.classList.toggle('template-ok', !!hasTemplate);
    els.changePdfBtn.classList.toggle('template-missing', !hasTemplate);
    els.changePdfBtn.textContent = hasTemplate ? 'Set Template PDF ✓' : 'Set Template PDF ✗';
}

function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
}

function toNumber(el, fallback = 0) {
    const n = parseFloat(el.value);
    return Number.isFinite(n) ? n : fallback;
}

function getAnchorFactors(anchor) {
    const map = {
        'top-left': [0, 0],
        'top-center': [0.5, 0],
        'top-right': [1, 0],
        'center-left': [0, 0.5],
        center: [0.5, 0.5],
        'center-right': [1, 0.5],
        'bottom-left': [0, 1],
        'bottom-center': [0.5, 1],
        'bottom-right': [1, 1]
    };
    return map[anchor] || map.center;
}

function calculatePlacement(imgW, imgH, boxX, boxY, boxW, boxH, fitMode, anchorPoint) {
    const imgRatio = imgW / imgH;
    const boxRatio = boxW / boxH;

    let drawW = boxW;
    let drawH = boxH;

    if (fitMode === 'fill') {
        drawW = boxW;
        drawH = boxH;
    } else if (fitMode === 'cover') {
        if (imgRatio > boxRatio) {
            drawH = boxH;
            drawW = boxH * imgRatio;
        } else {
            drawW = boxW;
            drawH = boxW / imgRatio;
        }
    } else {
        if (imgRatio > boxRatio) {
            drawW = boxW;
            drawH = boxW / imgRatio;
        } else {
            drawH = boxH;
            drawW = boxH * imgRatio;
        }
    }

    // Optional explicit width/height scaling against fitted size.
    const sx = clamp(toNumber(els.imageScaleW, 100), 10, 300) / 100;
    const sy = clamp(toNumber(els.imageScaleH, 100), 10, 300) / 100;
    drawW *= sx;
    drawH *= sy;

    const [ax, ay] = getAnchorFactors(anchorPoint);
    const offsetX = (boxW - drawW) * ax;
    const offsetY = (boxH - drawH) * ay;

    return {
        x: boxX + offsetX,
        y: boxY + offsetY,
        width: drawW,
        height: drawH
    };
}

function getVisiblePageBox(page) {
    if (typeof page.getCropBox === 'function') {
        const crop = page.getCropBox();
        if (crop && Number.isFinite(crop.width) && Number.isFinite(crop.height)) {
            return crop;
        }
    }
    return { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() };
}

function setUpdatedPane(url, placeholderText) {
    if (url) {
        els.previewFrame.src = url;
        els.previewFrame.style.display = 'block';
        els.updatedPlaceholder.style.display = 'none';
        return;
    }
    els.updatedPlaceholder.querySelector('span').textContent = placeholderText;
    els.updatedPlaceholder.style.display = 'flex';
    els.previewFrame.style.display = 'none';
}

function setPreviewLoading(isLoading) {
    if (!els.previewLoader) return;
    els.previewLoader.style.display = isLoading ? 'flex' : 'none';
}

function setTemplateLoading(isLoading) {
    if (!els.templateLoader) return;
    els.templateLoader.style.display = isLoading ? 'flex' : 'none';
}

function updateEditTemplateChipVisibility() {
    const hasImage = !!state.imageBytes;
    els.chipEditTemplate?.classList.toggle('hidden', !hasImage);
    if (!hasImage && state.activeView === 'edit-template') {
        setActiveView('preview');
    }
}

async function setActiveView(view) {
    state.activeView = view;
    const showTemplate = view === 'template' || view === 'edit-template';
    els.templatePane.classList.toggle('hidden', !showTemplate);
    els.previewPane.classList.toggle('hidden', showTemplate);
    els.chipTemplate.classList.toggle('active', view === 'template');
    els.chipEditTemplate?.classList.toggle('active', view === 'edit-template');
    els.chipPreview.classList.toggle('active', view === 'preview');

    const canEdit = view === 'edit-template';
    els.overlay.style.pointerEvents = canEdit ? 'auto' : 'none';
    els.overlay.style.opacity = canEdit ? '1' : '0.75';
    [els.pageNumber, els.boxX, els.boxY, els.boxW, els.boxH].forEach((el) => {
        el.readOnly = !canEdit;
    });

    if (showTemplate && state.pdfBytes) {
        setTemplateLoading(true);
        try {
            await renderTemplateCanvas();
        } finally {
            setTemplateLoading(false);
        }
        return;
    }

    setTemplateLoading(false);

    if (view === 'preview' && state.imageBytes && state.previewUrl) {
        setPreviewLoading(true);
        requestAnimationFrame(() => {
            requestAnimationFrame(() => setPreviewLoading(false));
        });
        return;
    }

    if (view === 'preview') {
        setPreviewLoading(false);
    }
}

async function drawUploadedImageOnTemplateCanvas(ctx) {
    if (!state.imageBytes) return;

    const blob = new Blob([state.imageBytes], { type: state.imageMime || 'image/png' });
    const imageUrl = URL.createObjectURL(blob);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Failed to load uploaded image for template edit view.'));
            el.src = imageUrl;
        });

        const xPx = (toNumber(els.boxX) * MM_TO_PT) * state.previewScale;
        const yPx = (toNumber(els.boxY) * MM_TO_PT) * state.previewScale;
        const wPx = (toNumber(els.boxW, 10) * MM_TO_PT) * state.previewScale;
        const hPx = (toNumber(els.boxH, 10) * MM_TO_PT) * state.previewScale;

        const fitMode = els.fitMode?.value || 'contain';
        const anchorPoint = els.anchorPoint?.value || 'center';
        const placement = calculatePlacement(img.width, img.height, xPx, yPx, wPx, hPx, fitMode, anchorPoint);
        ctx.drawImage(img, placement.x, placement.y, placement.width, placement.height);
    } finally {
        URL.revokeObjectURL(imageUrl);
    }
}

function getOverlayStatePayload() {
    return {
        pageNumber: Number(toNumber(els.pageNumber, DEFAULT_TEMPLATE_CONFIG.pageNumber)),
        boxX: Number(toNumber(els.boxX, DEFAULT_TEMPLATE_CONFIG.boxX).toFixed(1)),
        boxY: Number(toNumber(els.boxY, DEFAULT_TEMPLATE_CONFIG.boxY).toFixed(1)),
        boxW: Number(toNumber(els.boxW, DEFAULT_TEMPLATE_CONFIG.boxW).toFixed(1)),
        boxH: Number(toNumber(els.boxH, DEFAULT_TEMPLATE_CONFIG.boxH).toFixed(1))
    };
}

function applyOverlayState(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (Number.isFinite(payload.pageNumber)) els.pageNumber.value = String(payload.pageNumber);
    if (Number.isFinite(payload.boxX)) els.boxX.value = payload.boxX.toFixed(1);
    if (Number.isFinite(payload.boxY)) els.boxY.value = payload.boxY.toFixed(1);
    if (Number.isFinite(payload.boxW)) els.boxW.value = payload.boxW.toFixed(1);
    if (Number.isFinite(payload.boxH)) els.boxH.value = payload.boxH.toFixed(1);
}

function applyDefaultOverlayState() {
    applyOverlayState(DEFAULT_TEMPLATE_CONFIG);
}

function captureBaseOverlayState() {
    state.baseOverlayConfig = getOverlayStatePayload();
}

function resetOverlayToBaseState() {
    applyOverlayState(state.baseOverlayConfig || DEFAULT_TEMPLATE_CONFIG);
}

async function loadAssetConfig() {
    const response = await fetch(TEMPLATE_CONFIG_ASSET, { cache: 'no-store' });
    if (!response.ok) return false;
    const config = await response.json();
    applyOverlayState(config);
    captureBaseOverlayState();
    return true;
}

async function loadAssetTemplatePdf() {
    const response = await fetch(TEMPLATE_PDF_ASSET, { cache: 'no-store' });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
}

function drawOverlayFromInputs() {
    const xPx = (toNumber(els.boxX) * MM_TO_PT) * state.previewScale;
    const yPx = (toNumber(els.boxY) * MM_TO_PT) * state.previewScale;
    const wPx = (toNumber(els.boxW, 10) * MM_TO_PT) * state.previewScale;
    const hPx = (toNumber(els.boxH, 10) * MM_TO_PT) * state.previewScale;

    const stageRect = els.canvasStage.getBoundingClientRect();
    const canvasRect = els.templateCanvas.getBoundingClientRect();
    const offsetLeft = canvasRect.left - stageRect.left;
    const offsetTop = canvasRect.top - stageRect.top;

    els.overlay.style.display = 'block';
    els.overlay.style.left = `${offsetLeft + xPx}px`;
    els.overlay.style.top = `${offsetTop + yPx}px`;
    els.overlay.style.width = `${wPx}px`;
    els.overlay.style.height = `${hPx}px`;
}

function syncInputsFromOverlay() {
    const stageRect = els.canvasStage.getBoundingClientRect();
    const canvasRect = els.templateCanvas.getBoundingClientRect();
    const offsetLeft = canvasRect.left - stageRect.left;
    const offsetTop = canvasRect.top - stageRect.top;

    const leftPx = parseFloat(els.overlay.style.left || '0') - offsetLeft;
    const topPx = parseFloat(els.overlay.style.top || '0') - offsetTop;
    const widthPx = parseFloat(els.overlay.style.width || '0');
    const heightPx = parseFloat(els.overlay.style.height || '0');

    els.boxX.value = ((leftPx / state.previewScale) / MM_TO_PT).toFixed(1);
    els.boxY.value = ((topPx / state.previewScale) / MM_TO_PT).toFixed(1);
    els.boxW.value = ((widthPx / state.previewScale) / MM_TO_PT).toFixed(1);
    els.boxH.value = ((heightPx / state.previewScale) / MM_TO_PT).toFixed(1);
}

function startOverlayDrag(event) {
    if (state.activeView !== 'edit-template') return;
    if (!state.pdfBytes) return;

    const isResize = event.target.classList.contains('resize-handle');
    state.dragMode = isResize ? 'resize' : 'move';
    state.dragStart = { x: event.clientX, y: event.clientY };
    state.overlayStart = {
        left: parseFloat(els.overlay.style.left || '0'),
        top: parseFloat(els.overlay.style.top || '0'),
        width: parseFloat(els.overlay.style.width || '0'),
        height: parseFloat(els.overlay.style.height || '0')
    };

    window.addEventListener('mousemove', onOverlayDrag);
    window.addEventListener('mouseup', stopOverlayDrag);
    event.preventDefault();
}

function onOverlayDrag(event) {
    if (!state.dragMode || !state.overlayStart) return;

    const dx = event.clientX - state.dragStart.x;
    const dy = event.clientY - state.dragStart.y;

    const stageRect = els.canvasStage.getBoundingClientRect();
    const canvasRect = els.templateCanvas.getBoundingClientRect();
    const offsetLeft = canvasRect.left - stageRect.left;
    const offsetTop = canvasRect.top - stageRect.top;

    if (state.dragMode === 'move') {
        const maxLeft = offsetLeft + els.templateCanvas.width - state.overlayStart.width;
        const maxTop = offsetTop + els.templateCanvas.height - state.overlayStart.height;

        const nextLeft = clamp(state.overlayStart.left + dx, offsetLeft, Math.max(offsetLeft, maxLeft));
        const nextTop = clamp(state.overlayStart.top + dy, offsetTop, Math.max(offsetTop, maxTop));

        els.overlay.style.left = `${nextLeft}px`;
        els.overlay.style.top = `${nextTop}px`;
    } else {
        const maxWidth = offsetLeft + els.templateCanvas.width - state.overlayStart.left;
        const maxHeight = offsetTop + els.templateCanvas.height - state.overlayStart.top;

        const nextWidth = clamp(state.overlayStart.width + dx, 30, maxWidth);
        const nextHeight = clamp(state.overlayStart.height + dy, 30, maxHeight);

        els.overlay.style.width = `${nextWidth}px`;
        els.overlay.style.height = `${nextHeight}px`;
    }

    syncInputsFromOverlay();
}

function stopOverlayDrag() {
    state.dragMode = null;
    state.dragStart = null;
    state.overlayStart = null;
    window.removeEventListener('mousemove', onOverlayDrag);
    window.removeEventListener('mouseup', stopOverlayDrag);
    if (state.imageBytes) {
        refreshPreview();
    }
}


async function renderTemplateCanvas() {
    if (!state.pdfBytes) {
        els.overlay.style.display = 'none';
        const ctx = els.templateCanvas.getContext('2d');
        ctx.clearRect(0, 0, els.templateCanvas.width, els.templateCanvas.height);
        return;
    }

    const previewBytes = new Uint8Array(state.pdfBytes.slice(0));
    const pdf = await pdfjsLib.getDocument({ data: previewBytes }).promise;
    state.pageCount = pdf.numPages;

    const pageIndex = clamp(toNumber(els.pageNumber, 1), 1, state.pageCount);
    els.pageNumber.value = String(pageIndex);
    const page = await pdf.getPage(pageIndex);

    const baseViewport = page.getViewport({ scale: 1 });
    const maxWidth = Math.max(320, els.canvasStage.clientWidth - 24);
    const scale = Math.min(2, maxWidth / baseViewport.width);
    const viewport = page.getViewport({ scale });
    state.previewScale = scale;

    els.templateCanvas.width = Math.floor(viewport.width);
    els.templateCanvas.height = Math.floor(viewport.height);

    const ctx = els.templateCanvas.getContext('2d', { alpha: false });
    await page.render({ canvasContext: ctx, viewport }).promise;
    await drawUploadedImageOnTemplateCanvas(ctx);
    drawOverlayFromInputs();
}

async function buildPreviewBlob() {
    const { PDFDocument } = getPdfLib();
    const pdfDoc = await PDFDocument.load(state.pdfBytes.slice(0));
    const pageIndex = clamp(toNumber(els.pageNumber, 1), 1, pdfDoc.getPageCount()) - 1;
    const page = pdfDoc.getPage(pageIndex);

    if (state.imageBytes) {
        const img = state.imageMime === 'image/png'
            ? await pdfDoc.embedPng(state.imageBytes.slice(0))
            : await pdfDoc.embedJpg(state.imageBytes.slice(0));

        const visible = getVisiblePageBox(page);
        const xPt = visible.x + (toNumber(els.boxX) * MM_TO_PT);
        const yTopPt = toNumber(els.boxY) * MM_TO_PT;
        const wPt = toNumber(els.boxW, 10) * MM_TO_PT;
        const hPt = toNumber(els.boxH, 10) * MM_TO_PT;
        const drawY = visible.y + (visible.height - (yTopPt + hPt));

        const fitMode = els.fitMode?.value || 'contain';
        const anchorPoint = els.anchorPoint?.value || 'center';
        const placement = calculatePlacement(img.width, img.height, xPt, drawY, wPt, hPt, fitMode, anchorPoint);

        page.drawImage(img, {
            x: placement.x,
            y: placement.y,
            width: placement.width,
            height: placement.height
        });
    }

    return new Blob([await pdfDoc.save()], { type: 'application/pdf' });
}

async function refreshPreview() {
    setTemplateButtonState(!!state.pdfBytes);
    if (!state.pdfBytes) {
        setPreviewLoading(false);
        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
        state.previewUrl = null;
        setUpdatedPane(null, 'Upload an image to see updated preview');
        els.overlay.style.display = 'none';
        setStatus('No template PDF — click "Set Template PDF" to upload one.', true);
        return;
    }

    await renderTemplateCanvas();

    if (!state.imageBytes) {
        updateEditTemplateChipVisibility();
        setPreviewLoading(false);
        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
        state.previewUrl = null;
        setUpdatedPane(null, 'Upload an image to see updated preview');
        setStatus('Template ready. Upload an image to generate preview.');
        return;
    }

    setStatus('Generating preview…');
    updateEditTemplateChipVisibility();
    setPreviewLoading(true);
    let waitForPreviewFrameLoad = false;
    try {
        const blob = await buildPreviewBlob();
        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
        state.previewUrl = URL.createObjectURL(blob);
        setUpdatedPane(state.previewUrl, '');
        waitForPreviewFrameLoad = true;
        setStatus('Preview updated.');
    } catch (err) {
        console.error(err);
        setStatus(`Preview failed: ${err.message || 'Unknown error'}`, true);
        setPreviewLoading(false);
    } finally {
        if (!waitForPreviewFrameLoad) {
            setPreviewLoading(false);
        }
    }
}

async function generateUpdatedPdf() {
    if (!state.pdfBytes) {
        setStatus('No template PDF loaded.', true);
        return;
    }
    if (!state.imageBytes) {
        setStatus('Upload an image first.', true);
        return;
    }

    setStatus('Generating PDF…');
    try {
        const blob = await buildPreviewBlob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `updated_${Date.now()}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setStatus('PDF downloaded.');
    } catch (err) {
        console.error(err);
        setStatus(`Download failed: ${err.message || 'Unknown error'}`, true);
    }
}

async function loadPdfBytes(bytes) {
    state.pdfBytes = new Uint8Array(bytes);
    await idbPut(IDB_KEY, state.pdfBytes);
    await refreshPreview();
}

async function onTemplateSelected(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
        setStatus('Please select a valid PDF file.', true);
        return;
    }
    setStatus('Saving template PDF…');
    await loadPdfBytes(await file.arrayBuffer());
    setTemplateButtonState(true);
    setStatus('Template PDF saved and loaded.');
    event.target.value = '';
}

async function initTemplatePdf() {
    setStatus('Loading template from project assets…');
    setTemplateButtonState(false);
    applyDefaultOverlayState();
    captureBaseOverlayState();
    await loadAssetConfig().catch(() => false);

    try {
        const saved = await idbGet(IDB_KEY);
        if (saved) {
            state.pdfBytes = new Uint8Array(saved);
            await refreshPreview();
            setTemplateButtonState(true);
            setStatus('Loaded saved browser template.');
            return;
        }

        const assetPdf = await loadAssetTemplatePdf();
        if (!assetPdf) {
            setStatus('Could not find /assets/template.pdf.', true);
            setUpdatedPane(null, 'Upload an image to see updated preview');
            return;
        }

        state.pdfBytes = assetPdf;
        await refreshPreview();
        setTemplateButtonState(true);
    } catch (err) {
        console.error(err);
        setTemplateButtonState(false);
        setStatus('Could not load /assets/template.pdf.', true);
    }
}

async function onImageSelected(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)) {
        setStatus('Use a PNG or JPG image.', true);
        return;
    }
    // Keep edits runtime-only: reset overlay for each newly uploaded image.
    resetOverlayToBaseState();
    state.imageBytes = new Uint8Array(await file.arrayBuffer());
    state.imageMime = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
    updateEditTemplateChipVisibility();
    await refreshPreview();
}

function bindEvents() {
    els.imageFile.addEventListener('change', onImageSelected);
    els.pdfFileHidden.addEventListener('change', onTemplateSelected);
    els.changePdfBtn.addEventListener('click', () => els.pdfFileHidden.click());
    els.generateBtn.addEventListener('click', generateUpdatedPdf);
    els.chipPreview?.addEventListener('click', () => setActiveView('preview'));
    els.chipTemplate?.addEventListener('click', () => setActiveView('template'));
    els.chipEditTemplate?.addEventListener('click', () => setActiveView('edit-template'));
    els.previewFrame.addEventListener('load', () => {
        if (state.activeView === 'preview') {
            setPreviewLoading(false);
        }
    });
    els.overlay.addEventListener('mousedown', startOverlayDrag);

    [els.pageNumber, els.boxX, els.boxY, els.boxW, els.boxH, els.fitMode, els.anchorPoint, els.imageScaleW, els.imageScaleH].forEach((el) => {
        el.addEventListener('change', async () => {
            if (state.pdfBytes) {
                if (el === els.pageNumber) await renderTemplateCanvas();
                else drawOverlayFromInputs();
            }
            if (state.imageBytes) await refreshPreview();
        });
    });

    window.addEventListener('resize', () => {
        if (state.pdfBytes) {
            renderTemplateCanvas();
        }
    });
}

applySavedTheme();
bindEvents();
setTemplateButtonState(false);
updateEditTemplateChipVisibility();
setActiveView('preview');
initTrialBanner();
initTemplatePdf();
