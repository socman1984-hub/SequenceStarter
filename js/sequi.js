'use strict';

// "Make a sequence" tab: load the show, plan what lights up when, watch it
// in the preview, save the .xsq.
(() => {
    // Elements of the preview can live in the pop-out window, so look there too.
    const $ = id => document.getElementById(id) || (popWin && !popWin.closed ? popWin.document.getElementById(id) : null);
    let popWin = null;
    const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

    const S = {
        show: null,
        plan: null,
        history: [],
        future: [],
        open: new Set(),
        nowId: null,
        gen: null,
        prep: null,
        dirty: true,
        lastT: -1,
        tabVisible: false,
        view: null,          // viewer geometry
        zoom: 1,             // preview zoom factor (1 = fit everything)
        pan: { x: 0, y: 0 }, // preview pan offset (world units) on top of the zoom
        propsOnly: false,       // preview: hide the house photo, fit just the picked prop(s)
        selectedProps: new Set(), // props clicked on the house (Ctrl-click adds/removes more); Props only isolates these
        propsOnlyIdx: new Set(), // their indices into S.view.models, while Props only is active and something is picked
    };

    // ---------- show folder ----------

    function setShowStatus(msg, isError) {
        $('showStatus').textContent = msg;
        $('showStatus').classList.toggle('error', !!isError);
    }

    async function useShow(loader) {
        try {
            setShowStatus('Reading your show…');
            const show = await loader();
            S.show = show;
            S.xsqSavedAt = 0;
            setTimeout(() => document.dispatchEvent(new CustomEvent('xl:show')), 0);
            loadPropTypes();
            const faces = [...show.models.values()].filter(m => m.faces.length).length;
            const skipped = show.skipped && show.skipped.length ? ` · ${show.skipped.length} prop${show.skipped.length > 1 ? 's' : ''} couldn't be read and ${show.skipped.length > 1 ? 'are' : 'is'} left out (${show.skipped.slice(0, 3).join(', ')}${show.skipped.length > 3 ? ', …' : ''})` : '';
            const far = show.farAway && show.farAway.length ? ` · ${show.farAway.length} prop${show.farAway.length > 1 ? 's are' : ' is'} placed far outside the xLights preview, so the view leaves ${show.farAway.length > 1 ? 'them' : 'it'} out (${show.farAway.slice(0, 3).join(', ')}${show.farAway.length > 3 ? ', …' : ''}); move ${show.farAway.length > 1 ? 'them' : 'it'} back in xLights' Layout to see ${show.farAway.length > 1 ? 'them' : 'it'} here` : '';
            setShowStatus(`Show: "${show.folderName}"${show.xlightsVersion ? ` (xLights ${show.xlightsVersion})` : ''} · ${show.models.size} models, ${show.groups.size} groups, ${show.nodeCount.toLocaleString()} lights${faces ? `, ${faces} singing face${faces > 1 ? 's' : ''}` : ''}${show.backgroundUrl ? '' : ' · no house photo found'}${skipped}${far}`);
            // once loaded the panel is one line; the folder can still be changed
            $('showPanel').classList.add('loaded');
            $('pickShow').textContent = 'Choose a different folder…';
            $('pickShow').classList.remove('primary');
            $('pickShowFiles').textContent = show.folder ? 'Or pick the two files…' : 'Pick different files…';
            $('reloadShow').hidden = !show.folder;
            $('previewPanel').hidden = false;
            $('gridPanel').hidden = false;
            $('planPanel').hidden = false;
            $('saveXsq').hidden = !show.folder;
            await setupViewer();
            loadPlan();
            regenerate();
        } catch (err) {
            if (err && err.name === 'AbortError') { setShowStatus(''); return; }
            console.error(err);
            setShowStatus(err.message || String(err), true);
        }
    }

    $('pickShow').addEventListener('click', () => {
        if (!Show.canPickFolder()) {
            setShowStatus('This browser cannot open folders. Use "Or pick the two files…" instead (Chrome or Edge can open the folder).', true);
            return;
        }
        useShow(async () => Show.loadFromFolder(await Show.pickFolder()));
    });
    $('reuseShow').addEventListener('click', async () => {
        const h = await Show.savedFolder();
        if (!h) return;
        useShow(async () => {
            if (!(await Show.permission(h, 'read'))) throw new Error('Permission to read the folder was not given.');
            return Show.loadFromFolder(h);
        });
    });
    // read the same folder again (after changing the layout in xLights); the plan stays
    $('reloadShow').addEventListener('click', () => {
        const h = S.show && S.show.folder;
        if (!h) return;
        useShow(async () => {
            if (!(await Show.permission(h, 'read'))) throw new Error('Permission to read the folder was not given.');
            return Show.loadFromFolder(h);
        });
    });
    $('pickShowFiles').addEventListener('click', () => { $('showFiles').value = ''; $('showFiles').click(); });
    $('showFiles').addEventListener('change', e => {
        const files = e.target.files;
        if (files && files.length) useShow(() => Show.loadFromFiles(files));
    });
    (async () => {
        if (!Show.canPickFolder()) return;
        const h = await Show.savedFolder();
        if (h) { $('reuseShow').hidden = false; $('reuseShow').textContent = `Use "${h.name}" again`; }
    })();

    // Reconnect to the folder used last time without asking where it is.
    // Browsers drop the permission to read it between visits unless the user
    // chose "allow on every visit": if it is still granted, load quietly; if
    // not, ask for it on the click that opens this tab (asking needs a click).
    let autoTried = false;
    async function autoShow(mayAsk) {
        if (S.show || S.autoBusy || !Show.canPickFolder() || !XLWeb.song()) return;
        const h = await Show.savedFolder();
        if (!h) return;
        let ok = false;
        try {
            ok = (await h.queryPermission({ mode: 'read' })) === 'granted';
            if (!ok && mayAsk) ok = (await h.requestPermission({ mode: 'read' })) === 'granted';
        } catch (e) { ok = false; }
        if (!ok) {
            if (mayAsk) setShowStatus(`Press "Use "${h.name}" again" to open your show folder (the browser needs your OK).`);
            return;
        }
        S.autoBusy = true;
        try { await useShow(() => Show.loadFromFolder(h)); } finally { S.autoBusy = false; }
    }
    document.addEventListener('xl:song', () => { if (!autoTried) { autoTried = true; autoShow(false); } });
    document.addEventListener('xl:tab', e => { if (e.detail === 'seq') autoShow(true); });

    // ---------- preview ----------

    const canvas = $('viewer');
    let bgImg = null;

    async function setupViewer() {
        const show = S.show;
        bgImg = null;
        if (show.backgroundUrl) {
            bgImg = new Image();
            bgImg.src = show.backgroundUrl;
            await new Promise(r => { bgImg.onload = r; bgImg.onerror = r; });
            if (!bgImg.naturalWidth) bgImg = null;
        }
        // flatten all points: x, y, node index
        let offset = 0, n = 0;
        for (const m of show.models.values()) { m.offset = offset; offset += m.nodes.length; for (const nd of m.nodes) n += nd.pts.length; }
        const px = new Float32Array(n), py = new Float32Array(n), pn = new Int32Array(n), ps = new Float32Array(n), pm = new Int32Array(n);
        const models = [...show.models.values()];
        let k = 0;
        models.forEach((m, mi) => {
            m.nodes.forEach((nd, i) => {
                for (const p of nd.pts) { px[k] = p.x + (show.center0 ? show.previewW / 2 : 0); py[k] = show.previewH - p.y; pn[k] = m.offset + i; ps[k] = m.pixelSize; pm[k] = mi; k++; }
            });
        });
        S.view = { px, py, pn, ps, pm, models, total: offset };
        // props placed miles away (see Show.farAway) stay drawn but don't set the view
        const farSet = new Set(show.farAway || []);
        S.view.far = new Set(models.map((m, mi) => farSet.has(m.name) ? mi : -1).filter(mi => mi >= 0));
        // moving heads: their spot on the house, for drawing beams
        S.view.heads = [];
        models.forEach((m, mi) => {
            if (!m.mh) return;
            const k = pm.indexOf(mi);
            if (k >= 0) S.view.heads.push({ g: m.offset, mi, x: px[k], y: py[k], scale: Math.max(parseFloat(m.attrs.ScaleX) || 0, parseFloat(m.attrs.ScaleY) || 0) || 1 });
        });
        await loadPropPictures(show);
        S.modelGroups = null;
        S.hlCache = new Map();
        loadBgAdj();
        updateWindow();
        renderParts();
        S.dirty = true;
    }

    // The part of xLights' preview area the viewer shows (preview units, y down):
    // the house photo and every light, not the empty canvas beside them, even
    // lights placed outside the preview area. While the photo is being lined up
    // it also takes in the whole preview area, so the photo can move freely.
    function updateWindow() {
        const sh = S.show, V = S.view;
        if (!sh || !V) return;
        // Props only + one or more props actually picked: frame just those,
        // not the whole house. Otherwise (Props only with nothing picked
        // yet, or off) frame everything, as before.
        let only = new Set();
        if (S.propsOnly && S.selectedProps.size) {
            for (const name of S.selectedProps) {
                const i = V.models.findIndex(m => m.name === name);
                if (i >= 0) only.add(i);
            }
        }
        let win = { x: 0, y: 0, w: sh.previewW, h: sh.previewH };
        if (V.px.length) {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (let k = 0; k < V.px.length; k++) {
                if (only.size ? !only.has(V.pm[k]) : V.far.has(V.pm[k])) continue;
                const x = V.px[k], y = V.py[k];
                if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            }
            // the picked props turned out to have nothing drawable (shouldn't
            // normally happen): fall back to framing everything instead
            if (only.size && !Number.isFinite(x0)) only = new Set();
            if (!only.size) {
                for (const p of S.pictures || []) for (const c of p.model.image.corners) {
                    const x = c.x + (sh.center0 ? sh.previewW / 2 : 0), y = sh.previewH - c.y;
                    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
                }
            } else {
                for (const idx of only) {
                    const selModel = V.models[idx];
                    if (selModel.image) for (const c of selModel.image.corners) {
                        const x = c.x + (sh.center0 ? sh.previewW / 2 : 0), y = sh.previewH - c.y;
                        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
                    }
                }
            }
            if (Number.isFinite(x0)) {
                // picked prop(s) get a bit more breathing room than the whole house
                const m = (only.size ? 0.15 : 0.03) * Math.max(x1 - x0, y1 - y0, 1);
                x0 -= m; x1 += m; y0 -= m; y1 += m;
                if (S.bgAdjusting) {
                    // lining up the photo: the whole preview area too, so it can move freely
                    x0 = Math.min(x0, 0); y0 = Math.min(y0, 0);
                    x1 = Math.max(x1, sh.previewW); y1 = Math.max(y1, sh.previewH);
                } else if (!only.size && bgImg && !S.propsOnly) {
                    const r = bgRect(), top = sh.previewH - r.y - r.h;
                    x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.w);
                    y0 = Math.min(y0, top); y1 = Math.max(y1, top + r.h);
                }
                // No clamping to xLights' preview size: props are often placed past
                // its edges (xLights still shows them), and clamping cut them off.
                if (x1 - x0 > 10 && y1 - y0 > 10) win = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
                else if (x1 >= x0 && y1 >= y0) {
                    // a single point, or a tiny prop: give it a sensible box to sit in
                    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
                    win = { x: cx - 60, y: cy - 60, w: 120, h: 120 };
                }
            }
        }
        S.propsOnlyIdx = only;
        // The fitted window above is the "home" view; the zoom buttons scale
        // into it around its centre without recomputing what is in frame.
        S.baseWin = win;
        S.pan = { x: 0, y: 0 };
        applyZoom();
        updatePropHint();
    }

    // Zooming the live preview: a factor on top of the fitted window above,
    // centred on it, optionally slid around by panning. 1 / no pan = fit
    // everything (the old, only behaviour).
    function clampZoom(z) { return Math.max(0.5, Math.min(6, z)) || 1; }
    function applyZoom() {
        const base = S.baseWin;
        if (!base) return;
        const z = S.zoom = clampZoom(S.zoom);
        const w = base.w / z, h = base.h / z;
        if (!S.pan) S.pan = { x: 0, y: 0 };
        // panning can't take the window past the edges of the fitted view
        const maxPanX = Math.max(0, (base.w - w) / 2), maxPanY = Math.max(0, (base.h - h) / 2);
        S.pan.x = Math.max(-maxPanX, Math.min(maxPanX, S.pan.x));
        S.pan.y = Math.max(-maxPanY, Math.min(maxPanY, S.pan.y));
        const cx = base.x + base.w / 2 + S.pan.x, cy = base.y + base.h / 2 + S.pan.y;
        S.win = { x: cx - w / 2, y: cy - h / 2, w, h };
        S.viewW = 0;
        sizeViewer();
        const label = $('pvZoomLabel');
        if (label) label.textContent = Math.round(z * 100) + '%';
        const zOut = $('pvZoomOut'), zIn = $('pvZoomIn');
        if (zOut) zOut.disabled = z <= 0.5 + 1e-6;
        if (zIn) zIn.disabled = z >= 6 - 1e-6;
    }
    function setZoom(z) { S.zoom = z; applyZoom(); S.dirty = true; }
    // Zoom to a new level while keeping whatever is under (clientX, clientY)
    // in the same spot on screen, like a map: scroll in and the thing under
    // the cursor stays there instead of the view just scaling around its centre.
    function zoomAt(z, clientX, clientY) {
        const base = S.baseWin;
        if (!base || !S.win) { setZoom(z); return; }
        const r = canvas.getBoundingClientRect();
        const fx = (clientX - r.left) / r.width, fy = (clientY - r.top) / r.height;
        const worldX = S.win.x + fx * S.win.w, worldY = S.win.y + fy * S.win.h;
        S.zoom = z;
        const nz = clampZoom(S.zoom);
        const w = base.w / nz, h = base.h / nz;
        if (!S.pan) S.pan = { x: 0, y: 0 };
        S.pan.x = worldX - fx * w - (base.x + base.w / 2) + w / 2;
        S.pan.y = worldY - fy * h - (base.y + base.h / 2) + h / 2;
        applyZoom();
        S.dirty = true;
    }
    function panBy(dxWorld, dyWorld) {
        if (!S.pan) S.pan = { x: 0, y: 0 };
        S.pan.x += dxWorld; S.pan.y += dyWorld;
        applyZoom();
        S.dirty = true;
    }

    // "Props only" hint under the transport strip: says what's picked (if
    // anything) and offers a way out, the same way the solo/mute note does.
    function updatePropHint() {
        const el = $('pvPropHint');
        if (!el) return;
        if (!S.propsOnly) { el.hidden = true; return; }
        el.hidden = false;
        if (S.propsOnlyIdx.size) {
            const names = [...S.selectedProps];
            const who = names.length === 1 ? `<b>${esc(names[0])}</b>` : `these <b>${names.length} props</b>`;
            el.innerHTML = `Showing only ${who}, centered. <button type="button" class="link" id="propHintClear">Show every prop</button>`;
            const clear = $('propHintClear');
            if (clear) clear.addEventListener('click', () => { S.selectedProps.clear(); updateWindow(); S.dirty = true; });
        } else {
            el.textContent = 'Showing every prop, without the house photo. Click a prop on the house to zoom in on just it (Ctrl-click to pick more than one).';
        }
    }

    // Image props: the picture, plus a mask of how bright each pixel is, for
    // tinting it with the light's colour.
    async function loadPropPictures(show) {
        S.pictures = [];
        for (const m of show.models.values()) {
            const im = m.image;
            if (!im || !im.url) continue;
            const img = new Image();
            img.src = im.url;
            await new Promise(r => { img.onload = r; img.onerror = r; });
            if (!img.naturalWidth) continue;
            const w = Math.min(512, img.naturalWidth), h = Math.max(1, Math.round(img.naturalHeight * w / img.naturalWidth));
            const base = document.createElement('canvas'); base.width = w; base.height = h;
            const bg = base.getContext('2d');
            bg.drawImage(img, 0, 0, w, h);
            const data = bg.getImageData(0, 0, w, h), d = data.data;
            const mask = document.createElement('canvas'); mask.width = w; mask.height = h;
            const md = mask.getContext('2d').createImageData(w, h), mm = md.data;
            for (let i = 0; i < d.length; i += 4) {
                if (im.whiteAsAlpha && d[i] === d[i + 1] && d[i] === d[i + 2]) d[i + 3] = d[i];
                const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
                mm[i] = mm[i + 1] = mm[i + 2] = 255; mm[i + 3] = Math.min(d[i + 3], l);
            }
            bg.putImageData(data, 0, 0);
            mask.getContext('2d').putImageData(md, 0, 0);
            const tint = document.createElement('canvas'); tint.width = w; tint.height = h;
            S.pictures.push({ model: m, base, mask, tint, off: im.off / 100 });
        }
    }

    // Where a picture sits on the viewer canvas.
    function pictureRect(p) {
        const sh = S.show, win = S.win, k = S.view.W / win.w;
        const xs = p.model.image.corners.map(c => c.x + (sh.center0 ? sh.previewW / 2 : 0));
        const ys = p.model.image.corners.map(c => sh.previewH - c.y);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        return { x: (x0 - win.x) * k, y: (y0 - win.y) * k, w: (x1 - x0) * k, h: (y1 - y0) * k };
    }

    function drawPictures(g, colors) {
        for (const p of S.pictures || []) {
            if (S.propsOnlyIdx.size && !S.selectedProps.has(p.model.name)) continue;
            const r = pictureRect(p);
            if (r.w < 1 || r.h < 1) continue;
            const gi = 3 * p.model.offset;
            const R = colors ? colors[gi] : 0, G = colors ? colors[gi + 1] : 0, B = colors ? colors[gi + 2] : 0;
            const lit = Math.max(R, G, B) / 255;
            // dim when off, as xLights does (OffBrightness %)
            g.save();
            g.globalAlpha = 1;
            g.filter = `brightness(${(p.off * 0.6 + (1 - p.off) * 0.6 * lit).toFixed(3)})`;
            g.drawImage(p.base, r.x, r.y, r.w, r.h);
            g.restore();
            if (lit > 0.02) {
                const t = p.tint.getContext('2d');
                t.globalCompositeOperation = 'source-over';
                t.clearRect(0, 0, p.tint.width, p.tint.height);
                t.fillStyle = `rgb(${R | 0},${G | 0},${B | 0})`;
                t.fillRect(0, 0, p.tint.width, p.tint.height);
                t.globalCompositeOperation = 'destination-in';
                t.drawImage(p.mask, 0, 0);
                g.save();
                g.globalCompositeOperation = 'lighter';
                g.drawImage(p.tint, r.x, r.y, r.w, r.h);
                g.restore();
            }
        }
    }

    function sizeViewer() {
        if (!S.show || !S.view) return;
        const wrap = canvas.parentElement;
        let w = wrap.clientWidth || 800;
        // in its own window: as big as fits without scrolling
        if (popWin && !popWin.closed && S.win) {
            const room = popWin.innerHeight - (popWin.document.getElementById('previewPanel').offsetHeight - canvas.offsetHeight) - 24;
            if (room > 120) w = Math.min(w, Math.floor(room * S.win.w / S.win.h));
        }
        if (w === S.viewW) return;
        S.viewW = w;
        const win = S.win || { x: 0, y: 0, w: S.show.previewW, h: S.show.previewH };
        const h = Math.round(w * win.h / win.w);
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const W = Math.round(w * dpr), H = Math.round(h * dpr);
        canvas.width = W;
        canvas.height = H;
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';
        const V = S.view;
        V.W = W; V.H = H;
        // Lights are drawn on a smaller layer and scaled up (which also softens
        // them into a glow): pushing a full high-DPI frame every tick is the
        // expensive part, not the effects.
        const LW = Math.min(W, 1000), LH = Math.round(LW * H / W);
        const sx = LW / win.w, sy = LH / win.h;
        V.pix = new Int32Array(V.px.length);
        for (let k = 0; k < V.px.length; k++) {
            const x = Math.round((V.px[k] - win.x) * sx), y = Math.round((V.py[k] - win.y) * sy);
            V.pix[k] = x < 1 || y < 1 || x >= LW - 1 || y >= LH - 1 ? -1 : y * LW + x;
        }
        V.LW = LW; V.LH = LH;
        V.glow = Math.max(1, Math.round(Math.min(sx, sy) * 1.2));
        V.light = document.createElement('canvas');
        V.light.width = LW; V.light.height = LH;
        V.img = V.light.getContext('2d').createImageData(LW, LH);
        V.u32 = new Uint32Array(V.img.data.buffer);
        V.touched = new Int32Array(V.px.length * (2 * V.glow + 1) ** 2);
        V.nTouched = 0;
        // The backdrop (photo + unlit bulbs) only changes with the options.
        V.backdrop = null;
        S.dirty = true;
    }
    new ResizeObserver(() => sizeViewer()).observe(canvas.parentElement);

    // ---------- the house photo: placed the way xLights places it, then the user's adjustments ----------

    const BG_DEFAULT = { dx: 0, dy: 0, scale: 1, sx: 1, sy: 1, alpha: 0.3 };
    const bgKey = () => 'xlweb-bg:' + (S.show ? S.show.folderName + '|' + S.show.backgroundName : '');

    function loadBgAdj() {
        let v = null;
        try { v = JSON.parse(localStorage.getItem(bgKey()) || 'null'); } catch (e) { v = null; }
        S.bgAdj = { ...BG_DEFAULT, ...(S.pendingBg || v || {}) };
        if (S.pendingBg) { S.pendingBg = null; try { localStorage.setItem(bgKey(), JSON.stringify(S.bgAdj)); } catch (e) { /* storage blocked */ } }
        syncBgInputs();
    }
    function saveBgAdj() {
        try { localStorage.setItem(bgKey(), JSON.stringify(S.bgAdj)); } catch (e) { /* storage blocked */ }
        document.dispatchEvent(new CustomEvent('xl:changed'));
    }

    // Photo rectangle in preview coordinates, y up: { x, y, w, h }.
    // xLights (ModelPreview): with "scale image" off it keeps the photo's
    // proportions, fills the preview's height or width, anchored bottom-left.
    function bgRect() {
        const sh = S.show, PW = sh.previewW, PH = sh.previewH;
        let w = PW, h = PH;
        if (!sh.backgroundScaled && bgImg) {
            const nh = bgImg.naturalHeight / PH || 1, nw = bgImg.naturalWidth / PW || 1;
            if (nw < nh) w = PW * nw / nh; else h = PH * nh / nw;
        }
        const a = S.bgAdj || BG_DEFAULT;
        const W2 = w * a.scale * a.sx, H2 = h * a.scale * a.sy;
        // grow from the centre of the default placement, then move
        return { x: w / 2 - W2 / 2 + a.dx, y: h / 2 - H2 / 2 + a.dy, w: W2, h: H2 };
    }

    function backdrop() {
        const V = S.view;
        const only = S.propsOnlyIdx;
        const key = $('pvPhoto').checked + '|' + $('pvUnlit').checked + '|' + JSON.stringify(S.bgAdj) + '|' + !!S.bgAdjusting + '|' + !!S.propsOnly + '|' + [...only].sort((a, b) => a - b).join(',');
        if (V.backdrop && V.backdropKey === key) return V.backdrop;
        const c = document.createElement('canvas');
        c.width = V.W; c.height = V.H;
        const g = c.getContext('2d');
        g.fillStyle = '#05070b';
        g.fillRect(0, 0, V.W, V.H);
        if (bgImg && (S.bgAdjusting || ($('pvPhoto').checked && !S.propsOnly))) {
            const r = bgRect(), win = S.win, k = V.W / win.w;
            g.globalAlpha = S.bgAdjusting ? Math.max(0.65, S.bgAdj.alpha) : S.bgAdj.alpha;
            g.drawImage(bgImg, (r.x - win.x) * k, (S.show.previewH - r.y - r.h - win.y) * k, r.w * k, r.h * k);
            g.globalAlpha = 1;
        }
        if ($('pvUnlit').checked || S.bgAdjusting) {
            // while lining up, the bulbs are bright so they show against the photo
            g.fillStyle = S.bgAdjusting ? 'rgba(255,220,60,0.95)' : 'rgba(150,150,150,0.28)';
            const fx = V.W / V.LW, fy = V.H / V.LH, sz = Math.max(1, Math.round(fx));
            for (let k = 0; k < V.pix.length; k++) {
                if (only.size && !only.has(V.pm[k])) continue;
                const p = V.pix[k];
                if (p >= 0) g.fillRect(Math.round((p % V.LW) * fx), Math.round(Math.floor(p / V.LW) * fy), sz, sz);
            }
        }
        V.backdrop = c;
        V.backdropKey = key;
        return c;
    }

    function syncBgInputs() {
        const a = S.bgAdj || BG_DEFAULT;
        $('bgX').value = Math.round(a.dx);
        $('bgY').value = Math.round(a.dy);
        $('bgS').value = +(a.scale * 100).toFixed(1);
        $('bgW').value = +(a.sx * 100).toFixed(1);
        $('bgH').value = +(a.sy * 100).toFixed(1);
        $('bgA').value = Math.round(a.alpha * 100);
    }
    function bgChanged() { syncBgInputs(); S.dirty = true; clearTimeout(bgChanged.t); bgChanged.t = setTimeout(saveBgAdj, 300); }

    function setAdjusting(on) {
        S.bgAdjusting = on;
        $('bgAdjust').hidden = !on;
        $('bgAdjustBtn').classList.toggle('primary', on);
        canvas.classList.toggle('adjusting', on);
        canvas.tabIndex = on ? 0 : -1;
        updateWindow();
        if (on) { syncBgInputs(); canvas.focus({ preventScroll: true }); }
        S.dirty = true;
    }
    $('bgAdjustBtn').addEventListener('click', () => {
        if (!bgImg) { setShowStatus('There is no house photo to line up (xLights has no background image set, or it was not found in the show folder).', true); return; }
        setAdjusting(!S.bgAdjusting);
    });
    $('bgDone').addEventListener('click', () => setAdjusting(false));
    $('bgReset').addEventListener('click', () => { S.bgAdj = { ...BG_DEFAULT, alpha: S.bgAdj.alpha }; bgChanged(); });
    for (const [id, f] of [['bgX', v => { S.bgAdj.dx = v; }], ['bgY', v => { S.bgAdj.dy = v; }], ['bgS', v => { S.bgAdj.scale = Math.max(0.1, v / 100); }],
        ['bgW', v => { S.bgAdj.sx = Math.max(0.1, v / 100); }], ['bgH', v => { S.bgAdj.sy = Math.max(0.1, v / 100); }], ['bgA', v => { S.bgAdj.alpha = Math.max(0.05, Math.min(1, v / 100)); }]]) {
        $(id).addEventListener('input', e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) { f(v); S.dirty = true; clearTimeout(bgChanged.t); bgChanged.t = setTimeout(saveBgAdj, 300); } });
    }

    // drag to move (screen pixels -> preview units; y is up in the preview)
    let bgDrag = null;
    canvas.addEventListener('mousedown', e => {
        if (!S.bgAdjusting) return;
        e.preventDefault();
        bgDrag = { x: e.clientX, y: e.clientY, dx: S.bgAdj.dx, dy: S.bgAdj.dy, k: S.win.w / canvas.clientWidth };
        canvas.classList.add('dragging');
    });
    window.addEventListener('mousemove', e => {
        if (!bgDrag) return;
        S.bgAdj.dx = bgDrag.dx + (e.clientX - bgDrag.x) * bgDrag.k;
        S.bgAdj.dy = bgDrag.dy - (e.clientY - bgDrag.y) * bgDrag.k;
        syncBgInputs();
        S.dirty = true;
    });
    window.addEventListener('mouseup', () => { if (bgDrag) { bgDrag = null; canvas.classList.remove('dragging'); bgChanged(); } });
    canvas.addEventListener('wheel', e => {
        if (!S.bgAdjusting) return;
        e.preventDefault();
        const f = Math.exp(-e.deltaY * 0.0008);
        if (e.shiftKey) S.bgAdj.sx *= f;
        else if (e.altKey) S.bgAdj.sy *= f;
        else S.bgAdj.scale *= f;
        bgChanged();
    }, { passive: false });
    canvas.addEventListener('keydown', e => {
        if (!S.bgAdjusting) return;
        const step = e.shiftKey ? 10 : 1;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
        if (moves[e.key]) { e.preventDefault(); S.bgAdj.dx += moves[e.key][0]; S.bgAdj.dy += moves[e.key][1]; bgChanged(); }
        else if (e.key === 'Escape' || e.key === 'Enter') setAdjusting(false);
    });

    // Bulbs are blended by keeping the brightest value per pixel, not by adding:
    // a dense model (the matrix) would otherwise sum to white.
    function drawViewer(colors) {
        const show = S.show, V = S.view;
        if (!show || !V || !V.pix) return;
        const W = V.W, H = V.H;
        const g = canvas.getContext('2d');
        g.globalCompositeOperation = 'source-over';
        g.drawImage(backdrop(), 0, 0);
        drawPictures(g, colors);
        if (!colors) return;
        const d = V.img.data, u32 = V.u32, touched = V.touched;
        for (let i = 0; i < V.nTouched; i++) u32[touched[i]] = 0;
        let nt = 0;
        const R = V.glow, LW = V.LW, LH = V.LH, only = S.propsOnlyIdx;
        for (let k = 0; k < V.pix.length; k++) {
            if (only.size && !only.has(V.pm[k])) continue;
            const p = V.pix[k];
            if (p < 0) continue;
            const ni = 3 * V.pn[k];
            const r = colors[ni], gg = colors[ni + 1], b = colors[ni + 2];
            if (r + gg + b <= 6) continue;
            const x = p % LW, y = (p - x) / LW;
            for (let dy = -R; dy <= R; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= LH) continue;
                for (let dx = -R; dx <= R; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= LW) continue;
                    const f = dx === 0 && dy === 0 ? 1 : 0.6 / (dx * dx + dy * dy);
                    const px = yy * LW + xx, o = 4 * px;
                    if (!d[o + 3]) { touched[nt++] = px; d[o + 3] = 255; }
                    const rr = r * f, g2 = gg * f, bb = b * f;
                    if (rr > d[o]) d[o] = rr;
                    if (g2 > d[o + 1]) d[o + 1] = g2;
                    if (bb > d[o + 2]) d[o + 2] = bb;
                }
            }
        }
        V.nTouched = nt;
        V.light.getContext('2d').putImageData(V.img, 0, 0);
        g.globalCompositeOperation = 'lighter';
        g.imageSmoothingEnabled = true;
        g.drawImage(V.light, 0, 0, W, H);
        drawBeams(g);
        g.globalCompositeOperation = 'source-over';
        drawHeads(g);
        drawOverlays(g);
    }

    // The fixtures themselves, drawn like xLights does: base, yoke and head,
    // turned the way the beam points, the lens glowing in its colour. Never
    // smaller than easy-to-see; grey when nothing drives it.
    // how big the fixtures and beams look (a preference of this browser)
    function headView() {
        if (!S.headView) {
            try { S.headView = JSON.parse(localStorage.getItem('xlweb-headview') || 'null'); } catch (e) { S.headView = null; }
            S.headView = { size: 1, beam: 0.5, ...(S.headView || {}) };
        }
        return S.headView;
    }
    const headSize = (h, k, dpr) => headView().size * Math.max(18 * dpr, 30 * h.scale * k);

    function headAim(s) {
        if (!s) return { a: 0, yoke: 1 };
        const pan = s.pan * Math.PI / 180, tilt = s.tilt * Math.PI / 180;
        return { a: Math.atan2(Math.sin(pan) * Math.sin(tilt), Math.cos(tilt)), yoke: Math.max(0.35, Math.abs(Math.cos(pan))) };
    }
    function drawHeads(g) {
        const V = S.view, win = S.win;
        if (!V.heads || !V.heads.length) return;
        const st = Effects.movingHeadState();
        const k = V.W / win.w;
        const dpr = V.W / canvas.clientWidth;
        for (const h of V.heads) {
            if (S.propsOnlyIdx.size && !S.propsOnlyIdx.has(h.mi)) continue;
            const s = st[h.g];
            const size = headSize(h, k, dpr);                       // fixture height on the canvas
            const x = (h.x - win.x) * k, y = (h.y - win.y) * k;
            const lit = s ? Math.max(s.r, s.g, s.b) / 255 : 0;
            const { a, yoke } = headAim(s);
            g.save();
            g.translate(x, y + size * 0.35);
            g.lineJoin = 'round';
            g.lineWidth = Math.max(1, size * 0.04);
            g.strokeStyle = 'rgba(0,0,0,.65)';
            // base
            g.fillStyle = '#8a8f99';
            g.beginPath(); g.roundRect(-size * 0.42, size * 0.18, size * 0.84, size * 0.22, size * 0.05); g.fill(); g.stroke();
            // yoke: narrower as the head pans away from us
            const yw = size * 0.36 * yoke;
            g.fillStyle = '#9da3ad';
            g.beginPath();
            g.moveTo(-yw, size * 0.18); g.lineTo(-yw, -size * 0.32); g.lineTo(-yw + size * 0.1, -size * 0.32); g.lineTo(-yw + size * 0.1, size * 0.08);
            g.lineTo(yw - size * 0.1, size * 0.08); g.lineTo(yw - size * 0.1, -size * 0.32); g.lineTo(yw, -size * 0.32); g.lineTo(yw, size * 0.18);
            g.closePath(); g.fill(); g.stroke();
            // head, turned toward the beam
            g.translate(0, -size * 0.22);
            g.rotate(a);
            g.fillStyle = '#b4bac4';
            g.beginPath(); g.roundRect(-size * 0.2, -size * 0.3, size * 0.4, size * 0.42, size * 0.12); g.fill(); g.stroke();
            // lens
            g.beginPath(); g.ellipse(0, -size * 0.3, size * 0.16, size * 0.07, 0, 0, Math.PI * 2);
            if (lit > 0.03) {
                g.fillStyle = `rgb(${s.r | 0},${s.g | 0},${s.b | 0})`;
                g.shadowColor = g.fillStyle; g.shadowBlur = size * 0.5;
            } else g.fillStyle = '#2b2f36';
            g.fill(); g.shadowBlur = 0; g.stroke();
            g.restore();
        }
    }

    // Moving heads: a beam from each head, aimed by pan (left/right) and tilt
    // (away from straight up), in its colour and brightness.
    function drawBeams(g) {
        const V = S.view, win = S.win;
        if (!V.heads || !V.heads.length) return;
        const st = Effects.movingHeadState();
        const k = V.W / win.w, L = V.H * headView().beam;
        g.save();
        g.globalCompositeOperation = 'lighter';
        for (const h of V.heads) {
            if (S.propsOnlyIdx.size && !S.propsOnlyIdx.has(h.mi)) continue;
            const s = st[h.g];
            if (!s) continue;
            const a = Math.max(s.r, s.g, s.b) / 255;
            if (a < 0.03) continue;
            const pan = s.pan * Math.PI / 180, tilt = s.tilt * Math.PI / 180;
            const dx = Math.sin(pan) * Math.sin(tilt), dy = -Math.cos(tilt);
            // from the lens of the fixture drawn by drawHeads
            const size = headSize(h, k, V.W / canvas.clientWidth), ang = Math.atan2(dx, -dy);
            const x0 = (h.x - win.x) * k + Math.sin(ang) * size * 0.3, y0 = (h.y - win.y) * k + size * 0.13 - Math.cos(ang) * size * 0.3;
            const x1 = x0 + dx * L, y1 = y0 + dy * L;
            const nx = -dy, ny = dx, wEnd = L * 0.09;
            const grad = g.createLinearGradient(x0, y0, x1, y1);
            const c = `${s.r | 0},${s.g | 0},${s.b | 0}`;
            grad.addColorStop(0, `rgba(${c},${(0.75 * a).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${c},0)`);
            g.fillStyle = grad;
            g.beginPath();
            g.moveTo(x0 + nx * 2, y0 + ny * 2);
            g.lineTo(x1 + nx * wEnd, y1 + ny * wEnd);
            g.lineTo(x1 - nx * wEnd, y1 - ny * wEnd);
            g.lineTo(x0 - nx * 2, y0 - ny * 2);
            g.closePath();
            g.fill();
        }
        g.restore();
    }

    // Boxes round the props a hovered row controls, and the drag-selection box.
    function drawOverlays(g) {
        const V = S.view, win = S.win, k = V.W / win.w;
        if (S.hl && S.hl.length) {
            const rects = highlightRects(S.hl);
            g.save();
            g.lineWidth = Math.max(1.5, k * 1.6);
            g.setLineDash([6 * k, 4 * k]);
            g.strokeStyle = 'rgba(80, 220, 255, 0.95)';
            g.fillStyle = 'rgba(80, 220, 255, 0.10)';
            for (const r of rects) {
                const pad = 4;
                g.fillRect((r.x0 - pad - win.x) * k, (r.y0 - pad - win.y) * k, (r.x1 - r.x0 + 2 * pad) * k, (r.y1 - r.y0 + 2 * pad) * k);
                g.strokeRect((r.x0 - pad - win.x) * k, (r.y0 - pad - win.y) * k, (r.x1 - r.x0 + 2 * pad) * k, (r.y1 - r.y0 + 2 * pad) * k);
            }
            g.restore();
        }
        if (S.box) {
            const dpr = V.W / canvas.clientWidth;
            const b = S.box;
            g.save();
            g.strokeStyle = 'rgba(255, 210, 60, 0.95)';
            g.fillStyle = 'rgba(255, 210, 60, 0.12)';
            g.lineWidth = 1.5 * dpr;
            const x = Math.min(b.x0, b.x1) * dpr, y = Math.min(b.y0, b.y1) * dpr, w = Math.abs(b.x1 - b.x0) * dpr, h = Math.abs(b.y1 - b.y0) * dpr;
            g.fillRect(x, y, w, h);
            g.strokeRect(x, y, w, h);
            g.restore();
        }
    }

    // One rectangle (preview coords, y down) per model a list of targets touches.
    function highlightRects(targets) {
        const key = targets.join('\n');
        if (S.hlCache.has(key)) return S.hlCache.get(key);
        const byModel = new Map();
        for (const t of targets) {
            for (const n of Show.resolveTarget(S.show, t)) {
                const p = n.model.nodes[n.i].pts[0];
                const x = p.x + (S.show.center0 ? S.show.previewW / 2 : 0), y = S.show.previewH - p.y;
                let r = byModel.get(n.model.name);
                if (!r) byModel.set(n.model.name, r = { x0: x, y0: y, x1: x, y1: y });
                if (x < r.x0) r.x0 = x; if (x > r.x1) r.x1 = x; if (y < r.y0) r.y0 = y; if (y > r.y1) r.y1 = y;
            }
        }
        const rects = [...byModel.values()];
        if (S.hlCache.size > 200) S.hlCache.clear();
        S.hlCache.set(key, rects);
        return rects;
    }

    function setHighlight(targets) {
        S.hl = targets && targets.length ? targets : null;
        S.dirty = true;
    }

    // ---------- song-parts strip: click a part to jump there and open its lights ----------

    function renderParts() {
        const song = XLWeb.song();
        const box = $('scrubParts');
        if (!song) { box.innerHTML = ''; return; }
        const dur = song.model.duration;
        box.innerHTML = song.sections.map(s => `<span data-id="${s.id}" style="left:${s.s / dur * 100}%;width:${(s.e - s.s) / dur * 100}%" title="${esc(s.name)}: click to play from here, Ctrl+click to open its lights">${esc(s.name)}</span>`).join('');
        // plain click falls through to the strip (move the playhead); Ctrl/Cmd+click opens the section
        box.querySelectorAll('span').forEach(sp => sp.addEventListener('click', e => {
            if (!(e.ctrlKey || e.metaKey)) return;
            e.stopPropagation();
            goToSection(sp.dataset.id);
        }));
        S.nowId = null;
    }

    $('scrub').addEventListener('click', e => {
        const song = XLWeb.song();
        if (!song) return;
        const r = $('scrub').getBoundingClientRect();
        XLWeb.seek((e.clientX - r.left) / r.width * song.model.duration);
        S.dirty = true;
    });
    $('pvPhoto').addEventListener('change', () => { S.dirty = true; });
    $('pvUnlit').addEventListener('change', () => { S.dirty = true; });
    $('pvZoomIn').addEventListener('click', () => setZoom(S.zoom * 1.25));
    $('pvZoomOut').addEventListener('click', () => setZoom(S.zoom / 1.25));
    $('pvZoomLabel').addEventListener('click', () => { S.pan = { x: 0, y: 0 }; setZoom(1); });
    $('pvPropsOnly').addEventListener('click', () => {
        S.propsOnly = !S.propsOnly;
        const btn = $('pvPropsOnly');
        btn.classList.toggle('primary', S.propsOnly);
        btn.setAttribute('aria-pressed', String(S.propsOnly));
        btn.textContent = S.propsOnly ? '🖼 Full view' : '💡 Props only';
        btn.title = S.propsOnly ? 'Show the house photo again' : 'Hide the house photo and zoom in to fit just the props you pick';
        $('pvPhoto').disabled = S.propsOnly;
        updateWindow();
        S.dirty = true;
    });

    // ---------- zooming and moving around ----------
    //
    // Scroll to zoom in/out on whatever's under the cursor, like a map;
    // Shift + scroll pans sideways instead. Drag with the middle (scroll-
    // wheel) mouse button to look around once zoomed in.

    let panDrag = null;
    canvas.addEventListener('mousedown', e => {
        if (S.bgAdjusting || !S.show || e.button !== 1) return;
        e.preventDefault();
        panDrag = { x: e.clientX, y: e.clientY, panX: S.pan.x, panY: S.pan.y };
        canvas.classList.add('panning');
    });
    window.addEventListener('mousemove', e => {
        if (!panDrag || !S.win) return;
        const k = S.win.w / canvas.clientWidth;
        S.pan.x = panDrag.panX - (e.clientX - panDrag.x) * k;
        S.pan.y = panDrag.panY - (e.clientY - panDrag.y) * k;
        applyZoom();
        S.dirty = true;
    });
    window.addEventListener('mouseup', e => { if (e.button === 1 && panDrag) { panDrag = null; canvas.classList.remove('panning'); } });
    canvas.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
    canvas.addEventListener('wheel', e => {
        if (S.bgAdjusting) return;    // the line-up-photo wheel handler owns scrolling then
        // Prevent the page/panel behind the preview from scrolling even if
        // there's nothing to pan yet (no show loaded): a scroll "leaking"
        // out from under the canvas is confusing either way.
        e.preventDefault();
        if (!S.baseWin || !S.win) return;
        if (e.shiftKey) {
            // mouse-wheel users (no horizontal scroll) can still pan sideways
            const k = S.win.w / canvas.clientWidth;
            panBy(e.deltaY * k, 0);
            return;
        }
        // plain scroll (or a trackpad pinch, which arrives as Ctrl/⌘ + scroll)
        // zooms in/out centred on the cursor
        zoomAt(S.zoom * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    }, { passive: false });

    function goToSection(id) {
        const song = XLWeb.song();
        const sec = song && song.sections.find(s => s.id === id);
        if (!sec) return;
        if (S.loopId) S.loopId = id;    // keep looping, now this section
        XLWeb.seek(sec.s + 0.001);
        S.nowId = id;
        S.open.add(id);
        saveOpen();
        renderPlan();
        S.dirty = true;
        const card = document.querySelector(`.sec-card[data-id="${id}"]`);
        if (S.updatePvH) S.updatePvH();
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function setLoop(id) {
        S.loopId = id;
        document.querySelectorAll('.sec-card .loop').forEach(b => {
            const on = b.closest('.sec-card').dataset.id === id;
            b.classList.toggle('on', on);
            b.setAttribute('aria-pressed', String(on));
        });
        S.dirty = true;
    }

    // Looping runs on its own timer, not the drawing loop, so it still wraps
    // when the page is busy or in the background. Moving the playhead well
    // outside the section ends the loop.
    setInterval(() => {
        if (!S.loopId || !XLWeb.playing()) return;
        const song = XLWeb.song();
        const ls = song && song.sections.find(s => s.id === S.loopId);
        if (!ls) { setLoop(null); return; }
        const t = XLWeb.time();
        if (t >= ls.e - 0.04 && t < ls.e + 2) { XLWeb.seek(ls.s + 0.001); S.dirty = true; }
        else if (t < ls.s - 0.5 || t >= ls.e + 2) setLoop(null);
    }, 30);

    function loopSection(sec) {
        setLoop(sec.id);
        XLWeb.seek(sec.s + 0.001);
        XLWeb.play();
    }

    // ---------- transport strip: sections, loop, speed, beat counter ----------

    function jumpTo(sec) {
        if (!sec) return;
        if (S.loopId) setLoop(sec.id);
        XLWeb.seek(sec.s + 0.001);
        S.dirty = true;
    }
    $('tPrev').addEventListener('click', () => {
        const song = XLWeb.song(), t = XLWeb.time();
        let i = song.sections.findIndex(s => t >= s.s && t < s.e);
        if (i < 0) i = song.sections.length;
        // like a music player: past the first second, "previous" restarts this section
        if (i < song.sections.length && t - song.sections[i].s > 1) jumpTo(song.sections[i]);
        else jumpTo(song.sections[Math.max(0, i - 1)]);
    });
    $('tNext').addEventListener('click', () => {
        const song = XLWeb.song(), t = XLWeb.time();
        const next = song.sections.find(s => s.s > t + 0.01);
        if (next) jumpTo(next);
    });
    $('tPlay').addEventListener('click', () => $('play').click());
    $('tLoop').addEventListener('click', () => {
        const song = XLWeb.song(), t = XLWeb.time();
        const cur = song.sections.find(s => t >= s.s && t < s.e);
        if (!cur) return;
        if (S.loopId === cur.id) setLoop(null); else loopSection(cur);
    });
    $('tSpeed').addEventListener('change', e => { XLWeb.setRate(parseFloat(e.target.value)); S.dirty = true; });

    let lastBeat = -1;
    function updateTransport(song, t, cur) {
        const playing = XLWeb.playing();
        $('tPlay').textContent = playing ? '⏸ Pause' : '▶ Play';
        $('tLoop').classList.toggle('on', !!S.loopId);
        $('tSec').textContent = cur ? cur.name : '';
        const beats = song.grid.beats;
        let lo = 0, hi = beats.length - 1, bi = -1;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (beats[m].s <= t) { bi = m; lo = m + 1; } else hi = m - 1; }
        if (bi < 0) { $('tBeatText').textContent = 'Bar – · beat –'; return; }
        const bars = song.grid.bars;
        let bar = null;
        for (let k = bars.length - 1; k >= 0; k--) if (bars[k].s <= t + 0.0001) { bar = bars[k]; break; }
        $('tBeatText').textContent = `Bar ${bar ? bar.n : '–'} · beat ${beats[bi].n}`;
        if (bi !== lastBeat) {
            lastBeat = bi;
            if (playing) {
                const dot = $('tBeatDot');
                dot.className = beats[bi].n === 1 ? 'down' : 'on';
                clearTimeout(dot.t);
                dot.t = setTimeout(() => { dot.className = ''; }, 110);
            }
        }
    }

    // ---------- effect grid for the section that is playing ----------
    //
    // One row per prop or group (one band per layer), a block per effect over
    // time, bar lines, and the playhead: the whole section at a glance.

    const gcv = $('fxGrid');
    const G = { key: '', blocks: [], sec: null, LW: 140, x: null };

    function rowWhere(rowId) {
        if (S.plan.whole.rows.some(r => r.id === rowId)) return 'whole';
        for (const [id, c] of Object.entries(S.plan.sections)) if (c.rows.some(r => r.id === rowId)) return id;
        return null;
    }

    function buildGrid(song, sec) {
        const wrap = $('gridWrap');
        const W = Math.max(300, wrap.clientWidth);
        const rowH = 16, axisH = 20;
        const s0 = sec.s * 1000, e0 = sec.e * 1000;
        const rows = [];
        if (S.gen) {
            for (const [name, r] of S.gen.rows) {
                const layers = r.layers.map(l => l.filter(fx => fx.sMs < e0 && fx.eMs > s0)).filter(l => l.length);
                if (layers.length) rows.push({ name, layers });
            }
        }
        const nBands = rows.reduce((a, r) => a + r.layers.length, 0);
        const H = axisH + Math.max(1, nBands) * rowH + 6;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const c = document.createElement('canvas');
        c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
        const g = c.getContext('2d');
        g.scale(dpr, dpr);
        const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
        const LW = G.LW;
        const x = t => LW + (t - sec.s) / (sec.e - sec.s) * (W - LW - 6);
        g.fillStyle = css('--surface'); g.fillRect(0, 0, W, H);
        g.font = '11px system-ui, sans-serif';
        g.textBaseline = 'middle';
        // beats and bars
        for (const b of song.grid.beats) {
            if (b.s < sec.s || b.s > sec.e) continue;
            const xx = Math.round(x(b.s)) + 0.5;
            g.strokeStyle = b.n === 1 ? css('--muted') : css('--line');
            g.globalAlpha = b.n === 1 ? 0.6 : 0.5;
            g.beginPath(); g.moveTo(xx, axisH - 4); g.lineTo(xx, H); g.stroke();
            g.globalAlpha = 1;
        }
        g.fillStyle = css('--muted');
        g.textAlign = 'left';
        for (const b of song.grid.bars) {
            if (b.s < sec.s - 0.001 || b.s > sec.e) continue;
            g.fillText(String(b.n), x(b.s) + 3, 8);
        }
        const blocks = [];
        let y = axisH;
        if (!rows.length) {
            g.fillStyle = css('--muted');
            g.fillText('No effects in this section yet.', LW + 8, axisH + 8);
        }
        for (const row of rows) {
            row.layers.forEach((layer, li) => {
                g.fillStyle = css('--lane');
                g.fillRect(LW, y + 1, W - LW - 6, rowH - 2);
                if (li === 0) {
                    g.fillStyle = css('--text');
                    g.textAlign = 'left';
                    g.save(); g.beginPath(); g.rect(0, y, LW - 6, rowH); g.clip();
                    g.fillText(row.name, 4, y + rowH / 2);
                    g.restore();
                }
                for (const fx of layer) {
                    const x0 = Math.max(LW, x(fx.sMs / 1000)), x1 = Math.min(W - 6, x(fx.eMs / 1000));
                    const w = Math.max(1.5, x1 - x0 - 1);
                    const col = fx.colors[0] || '#888888';
                    g.fillStyle = col;
                    g.globalAlpha = 0.85;
                    g.fillRect(x0, y + 2, w, rowH - 4);
                    g.globalAlpha = 1;
                    if (fx.colors.length > 1 && w > 10) {
                        const sw = Math.min(6, w / fx.colors.length);
                        fx.colors.slice(1, 4).forEach((cc, k) => { g.fillStyle = cc; g.fillRect(x0 + w - (k + 1) * sw, y + rowH - 6, sw, 3); });
                    }
                    if (w > 44) {
                        const [r, gg, b] = Effects.hexToRgb(col);
                        g.fillStyle = r * 0.3 + gg * 0.59 + b * 0.11 > 150 ? '#111' : '#fff';
                        g.textAlign = 'left';
                        g.save(); g.beginPath(); g.rect(x0, y, w - 2, rowH); g.clip();
                        g.fillText(fx.eff.label, x0 + 3, y + rowH / 2);
                        g.restore();
                    }
                    blocks.push({ x0, x1: x0 + w, y0: y, y1: y + rowH, fx, name: row.name });
                }
                y += rowH;
            });
        }
        gcv.width = c.width; gcv.height = c.height;
        gcv.style.width = W + 'px'; gcv.style.height = H + 'px';
        G.static = c; G.blocks = blocks; G.sec = sec; G.x = x; G.W = W; G.H = H; G.dpr = dpr;
    }

    // the grid is drawn from the theme's colours: redraw it when they change
    document.addEventListener('xl:theme', () => { G.key = null; S.dirty = true; });

    function drawGrid(song, t, cur) {
        if ($('gridPanel').hidden || !$('gridWrap').clientWidth) return;
        const sec = cur || (G.sec && song.sections.find(s => s.id === G.sec.id)) || song.sections[0];
        if (!sec) return;
        const key = [sec.id, sec.s, sec.e, S.genVer, $('gridWrap').clientWidth].join('|');
        if (key !== G.key) { G.key = key; buildGrid(song, sec); $('gridTitle').textContent = sec.name; }
        const g = gcv.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(G.static, 0, 0);
        if (t >= sec.s && t <= sec.e) {
            const xx = G.x(t) * G.dpr;
            g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--playhead').trim();
            g.fillRect(Math.round(xx) - 1, 0, 2 * G.dpr, gcv.height);
        }
    }

    function gridHit(e) {
        const r = gcv.getBoundingClientRect();
        const px = e.clientX - r.left, py = e.clientY - r.top;
        return { px, py, b: G.blocks.find(b => px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1) };
    }

    gcv.addEventListener('mousemove', e => {
        const { px, py, b } = gridHit(e);
        const tip = $('gridTip');
        if (!b) { tip.hidden = true; if (S.gridHl) { S.gridHl = false; setHighlight(null); } gcv.style.cursor = px > G.LW ? 'pointer' : ''; return; }
        gcv.style.cursor = 'pointer';
        const fx = b.fx;
        const row = [S.plan.whole, ...Object.values(S.plan.sections)].flatMap(c => c.rows).find(r => r.id === fx.rowId);
        const trig = row && row.trigger && row.trigger !== 'span' ? ' · ' + ((Sequencer.TRIGGERS.find(x => x.id === row.trigger) || {}).label || '') : '';
        tip.innerHTML = `<b>${esc(fx.eff.label)}</b>${esc(trig)}<br>${esc(b.name)}<br><span class="muted">${fmt(fx.sMs / 1000)}–${fmt(fx.eMs / 1000)}</span>`;
        tip.hidden = false;
        tip.style.left = Math.min(px + 12, G.W - 190) + 'px';
        tip.style.top = (py + 14) + 'px';
        S.gridHl = true;
        setHighlight([b.name]);
    });
    gcv.addEventListener('mouseleave', () => { $('gridTip').hidden = true; if (S.gridHl) { S.gridHl = false; setHighlight(null); } });
    gcv.addEventListener('click', e => {
        const { px, b } = gridHit(e);
        if (b) {
            const where = rowWhere(b.fx.rowId);
            if (!where) return;
            S.open.add(where);
            S.rowOpen.add(b.fx.rowId);
            saveOpen();
            renderPlan();
            const el = document.querySelector(`.plan-row[data-row="${b.fx.rowId}"]`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.add('flash');
                setTimeout(() => el.classList.remove('flash'), 1200);
            }
            return;
        }
        if (px > G.LW && G.sec) {
            const t = G.sec.s + (px - G.LW) / (G.W - G.LW - 6) * (G.sec.e - G.sec.s);
            XLWeb.seek(Math.max(G.sec.s, Math.min(G.sec.e - 0.01, t)));
            S.dirty = true;
        }
    });

    // ---------- pop the preview out into its own window ----------
    //
    // The whole preview panel (house, strip, transport) moves into the new window
    // and keeps working; closing that window brings it back.

    let popPlaceholder = null;
    function popOut() {
        if (popWin && !popWin.closed) { popWin.focus(); return; }
        const panel = $('previewPanel');
        const r = panel.getBoundingClientRect();
        const w = window.open('', 'xlweb-preview', `width=${Math.max(900, Math.round(r.width * 1.4))},height=${Math.max(560, Math.round(r.height * 1.3))}`);
        if (!w) { setShowStatus('Your browser blocked the new window. Allow pop-ups for this site, then press ⧉ Pop out again.', true); return; }
        const theme = document.documentElement.dataset.theme;
        w.document.open();
        w.document.write(`<!doctype html><html${theme ? ` data-theme="${theme}"` : ''}><head><meta charset="utf-8"><title>Preview – SequenceStarter</title><link rel="stylesheet" href="${new URL('css/style.css', location.href)}"></head><body class="popout-body"></body></html>`);
        w.document.close();
        popPlaceholder = document.createElement('div');
        popPlaceholder.className = 'panel popped-note';
        popPlaceholder.innerHTML = '<span>⧉ The preview is in its own window.</span> <button type="button" class="btn small">Bring it back</button>';
        popPlaceholder.querySelector('button').addEventListener('click', () => popWin && popWin.close());
        panel.before(popPlaceholder);
        const go = () => {
            if (popWin === w) return;
            w.document.body.appendChild(w.document.adoptNode(panel));
            popWin = w;
            $('pvPopOut').textContent = '⧉ Bring back';
            $('pvPopOut').title = 'Put the preview back in the main window';
            // drags and keys in the new window reach the same handlers
            for (const t of ['mousemove', 'mouseup']) w.addEventListener(t, e => window.dispatchEvent(new MouseEvent(t, e)));
            w.addEventListener('keydown', e => {
                if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
                const copy = new KeyboardEvent('keydown', e);
                document.dispatchEvent(copy);
                if (copy.defaultPrevented || e.code === 'Space') e.preventDefault();
            });
            new w.ResizeObserver(() => { S.viewW = 0; sizeViewer(); }).observe(canvas.parentElement);
            w.addEventListener('pagehide', bringBack);
            S.viewW = 0; sizeViewer(); S.dirty = true;
            requestAnimationFrame(loop);
            if (S.updatePvH) S.updatePvH();
        };
        // the stylesheet first, so the panel sizes itself properly
        const link = w.document.querySelector('link');
        if (link && !link.sheet) link.addEventListener('load', go, { once: true }); else go();
        setTimeout(() => { if (!popWin) go(); }, 800);
    }
    function bringBack() {
        if (!popPlaceholder) return;
        const panel = (popWin && popWin.document.getElementById('previewPanel')) || null;
        if (panel) popPlaceholder.replaceWith(document.adoptNode(panel));
        else popPlaceholder.remove();
        popPlaceholder = null;
        popWin = null;
        $('pvPopOut').textContent = '⧉ Pop out';
        $('pvPopOut').title = 'Show the preview in its own window (for a second screen)';
        S.viewW = 0; sizeViewer(); S.dirty = true;
        requestAnimationFrame(loop);
        if (S.updatePvH) S.updatePvH();
    }
    document.addEventListener('xl:theme', () => {
        if (!popWin || popWin.closed) return;
        const t = document.documentElement.dataset.theme;
        if (t) popWin.document.documentElement.dataset.theme = t; else delete popWin.document.documentElement.dataset.theme;
    });
    $('pvPopOut').addEventListener('click', () => { if (popWin && !popWin.closed) popWin.close(); else popOut(); });
    window.addEventListener('pagehide', () => { if (popWin && !popWin.closed) popWin.close(); });

    let frameTimes = [];
    function loop() {
        // the pop-out window keeps drawing when the main window is hidden behind it
        (popWin && !popWin.closed ? popWin : window).requestAnimationFrame(loop);
        // a drawing error is reported once; the preview keeps going
        try { frame(); } catch (e) {
            if (!S.drawError) { S.drawError = true; console.error(e); window.dispatchEvent(new ErrorEvent('error', { message: 'Preview: ' + (e && e.message || e), error: e })); }
        }
    }
    function frame() {
        if ((!S.tabVisible && !popWin) || !S.show || !S.view) return;
        const song = XLWeb.song();
        if (!song) return;
        const t = XLWeb.time();
        if (!S.dirty && Math.abs(t - S.lastT) < 0.001) return;
        S.lastT = t;
        S.dirty = false;
        const t0 = performance.now();
        const colors = S.prep && !S.bgAdjusting ? Sequencer.renderFrame(S.prep, song, t) : null;
        const t1 = performance.now();
        drawViewer(colors);
        frameTimes.push([t1 - t0, performance.now() - t1]);
        if (frameTimes.length > 30) frameTimes.shift();
        $('scrubFill').style.width = (t / song.model.duration * 100) + '%';
        const avg = i => frameTimes.reduce((a, b) => a + b[i], 0) / frameTimes.length;
        const cur = song.sections.find(s => t >= s.s && t < s.e);
        const looping = S.loopId ? song.sections.find(s => s.id === S.loopId) : null;
        $('pvInfo').textContent = `${fmt(t)}${cur ? ' · ' + cur.name : ''}${looping ? ` · 🔁 looping ${looping.name}` : ''} · ${S.gen ? S.gen.count.toLocaleString() + ' effects' : 'no effects yet'} · effects ${avg(0).toFixed(0)} ms, drawing ${avg(1).toFixed(0)} ms per frame`;
        updateTransport(song, t, cur);
        drawGrid(song, t, cur);
        // highlight the part that is playing
        const nowId = cur ? cur.id : null;
        if (nowId !== S.nowId) {
            S.nowId = nowId;
            document.querySelectorAll('#scrubParts span, .sec-card').forEach(el => el.classList.toggle('now', el.dataset.id === nowId));
            if (S.onlyNow && nowId && nowId !== S.shownId) {
                if (planBusy()) S.planStale = true; else renderPlan();
            }
        }
    }
    requestAnimationFrame(loop);

    document.addEventListener('xl:tab', e => {
        S.tabVisible = e.detail === 'seq';
        if (S.tabVisible) { S.viewW = 0; sizeViewer(); renderParts(); renderPlan(); S.dirty = true; }
    });

    // ---------- the plan: storage, history ----------

    const planKey = () => 'xlweb-plan:' + (XLWeb.song() ? XLWeb.song().hash : '');
    const openKey = () => 'xlweb-open:' + (XLWeb.song() ? XLWeb.song().hash : '');

    function savePlan() {
        try { localStorage.setItem(planKey(), JSON.stringify(S.plan)); } catch (e) { /* storage blocked */ }
    }
    function loadPlan() {
        let p = null;
        try { p = JSON.parse(localStorage.getItem(planKey()) || 'null'); } catch (e) { p = null; }
        setPlan(p, true);
        S.planHash = XLWeb.song() ? XLWeb.song().hash : null;
        try { S.open = new Set(JSON.parse(localStorage.getItem(openKey()) || '[]')); } catch (e) { S.open = new Set(); }
    }
    function saveOpen() {
        try { localStorage.setItem(openKey(), JSON.stringify([...S.open])); } catch (e) { /* storage blocked */ }
    }

    // Replace the whole plan (from storage, a project file, or an idea).
    function setPlan(p, quiet) {
        S.plan = Sequencer.migrate(p, XLWeb.song());
        S.plan.whole = S.plan.whole || { rows: [] };
        S.plan.sections = S.plan.sections || {};
        // every row needs its own id (open/close, solo and mute go by it)
        const seen = new Set();
        for (const c of [S.plan.whole, ...Object.values(S.plan.sections)]) {
            for (const r of c.rows || []) {
                if (!r.id || seen.has(r.id)) r.id = Sequencer.newId();
                seen.add(r.id);
            }
        }
        // Props this show doesn't have are kept by name (left out of the preview and
        // the saved sequence) so the warning can offer to swap them; see showMissing.
        if (!quiet) { S.history = []; S.future = []; }
        renderPlan();
        regenerate();
    }

    function snapshot() { return JSON.stringify(S.plan); }

    // Every change to the plan goes through here, so it can be undone.
    function commit(change, { render = true } = {}) {
        S.history.push(snapshot());
        if (S.history.length > 100) S.history.shift();
        S.future = [];
        change();
        if (render) renderPlan();
        regenerate();
        document.dispatchEvent(new CustomEvent('xl:changed'));
    }

    // For live controls (colour pickers, number fields): one history step per edit.
    let pendingSnap = null;
    function beginEdit() { if (!pendingSnap) pendingSnap = snapshot(); }
    function endEdit() {
        if (!pendingSnap) return;
        S.history.push(pendingSnap);
        S.future = [];
        pendingSnap = null;
        document.dispatchEvent(new CustomEvent('xl:changed'));
    }

    function undo() {
        if (!S.history.length) return;
        closePalette();
        S.future.push(snapshot());
        S.plan = JSON.parse(S.history.pop());
        renderPlan();
        regenerate();
        document.dispatchEvent(new CustomEvent('xl:changed'));
        setPlanStatus('Undone.');
    }
    function redo() {
        if (!S.future.length) return;
        closePalette();
        S.history.push(snapshot());
        S.plan = JSON.parse(S.future.pop());
        renderPlan();
        regenerate();
        document.dispatchEvent(new CustomEvent('xl:changed'));
        setPlanStatus('Redone.');
    }
    $('planUndo').addEventListener('click', undo);
    $('planRedo').addEventListener('click', redo);
    document.addEventListener('keydown', e => {
        if (!S.tabVisible || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || dlg.open || copyDlg.open) return;
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
        else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    });

    function container(id) {
        if (id === 'whole') return S.plan.whole;
        if (!S.plan.sections[id]) S.plan.sections[id] = { rows: [], pool: [] };
        const c = S.plan.sections[id];
        c.pool = c.pool || [];
        return c;
    }

    let regenTimer = 0;
    function regenerate() {
        clearTimeout(regenTimer);
        regenTimer = setTimeout(() => {
            const song = XLWeb.song();
            if (!song || !S.show) return;
            S.gen = Sequencer.generate(previewPlan(), song, S.show);
            S.prep = Sequencer.prepare(S.show, S.gen, song);
            S.genVer = (S.genVer || 0) + 1;
            S.dirty = true;
            const probs = S.gen.problems.length ? ` "Singing face" only works on models with a face set up in xLights; skipped: ${S.gen.problems.join(', ')}.` : '';
            if (Date.now() - (S.statusAt || 0) > 400) setPlanStatus(S.gen.count ? `${S.gen.count.toLocaleString()} effects on ${S.gen.rows.size} rows${S.solo.size || S.mute.size ? ' in the preview' : ''}.${probs}` : 'Nothing planned yet. Open a section below and add lights, or press Suggest a plan.');
            updateSoloNote();
            showMissing();
            savePlan();
            $('planUndo').disabled = !S.history.length;
            $('planRedo').disabled = !S.future.length;
            scheduleFit();
        }, 60);
    }
    function setPlanStatus(m) { $('planStatus').textContent = m; S.statusAt = Date.now(); }

    // ---------- props the plan names but this show doesn't have ----------

    function planMissing() {
        const out = new Set();
        const check = rows => { for (const r of rows || []) for (const t of r.targets || []) if (!Show.hasTarget(S.show, t)) out.add(t); };
        check(S.plan.whole && S.plan.whole.rows);
        for (const c of Object.values(S.plan.sections || {})) check(c.rows);
        return [...out];
    }
    function showMissing() {
        const box = $('missingNote');
        const list = S.show && S.plan ? planMissing() : [];
        if (!list.length) { box.hidden = true; return; }
        box.hidden = false;
        box.innerHTML = `<span>⚠ <b>${list.length} prop${list.length > 1 ? 's' : ''} in this plan ${list.length > 1 ? "aren't" : "isn't"} in your show</b> (${list.slice(0, 4).map(esc).join(', ')}${list.length > 4 ? ', …' : ''}). ${list.length > 1 ? "They're" : "It's"} left out of the preview and the saved sequence, so xLights won't complain.</span> <button type="button" class="btn small primary">Fix…</button>`;
        box.querySelector('button').addEventListener('click', openMissing);
    }
    function openMissing() {
        const list = planMissing();
        const sh = S.show;
        const groups = [...sh.groups.keys()].sort((a, b) => a.localeCompare(b));
        const models = [...sh.models.keys()].sort((a, b) => a.localeCompare(b));
        // a likely match: same name ignoring case and spaces, else the same name after a number prefix
        const norm = x => x.toLowerCase().replace(/[^a-z0-9]/g, '');
        const guess = name => {
            const n = norm(name);
            return groups.concat(models).find(x => norm(x) === n) || groups.concat(models).find(x => n && (norm(x).endsWith(n) || n.endsWith(norm(x))) && norm(x).length > 3) || '';
        };
        const opts = sel => `<option value="">Leave it out</option><optgroup label="Groups">${groups.map(g => `<option ${g === sel ? 'selected' : ''}>${esc(g)}</option>`).join('')}</optgroup><optgroup label="Props">${models.map(m => `<option ${m === sel ? 'selected' : ''}>${esc(m)}</option>`).join('')}</optgroup>`;
        $('missingTable').innerHTML = '<tr><th>In the plan</th><th>Use instead</th></tr>' + list.map((n, i) => `<tr><td>${esc(n)}</td><td><select data-i="${i}">${opts(guess(n))}</select></td></tr>`).join('');
        $('missingCount').textContent = `${list.length} missing`;
        $('missingDlg')._list = list;
        $('missingDlg').showModal();
    }
    $('missingCancel').addEventListener('click', () => $('missingDlg').close());
    $('missingApply').addEventListener('click', () => {
        const list = $('missingDlg')._list || [];
        const map = new Map();
        $('missingTable').querySelectorAll('select').forEach(sel => map.set(list[+sel.dataset.i], sel.value));
        const fix = rows => rows
            .map(r => ({ ...r, targets: [...new Set(r.targets.map(t => (map.has(t) ? map.get(t) : t)).filter(Boolean))] }))
            .filter(r => r.targets.length);
        commit(() => {
            S.plan.whole.rows = fix(S.plan.whole.rows);
            for (const c of Object.values(S.plan.sections)) {
                c.rows = fix(c.rows);
                if (c.pool) c.pool = [...new Set(c.pool.map(t => (map.has(t) ? map.get(t) : t)).filter(Boolean))];
            }
        });
        $('missingDlg').close();
        const swapped = [...map.values()].filter(Boolean).length;
        setPlanStatus(`Fixed: ${swapped} swapped for props in your show, ${map.size - swapped} left out.`);
    });

    // ---------- fit with the music ----------
    //
    // Measured on the full plan (not solo/mute), a moment after the last change.

    let fitTimer = 0, fitSignal = null;
    function scheduleFit() {
        clearTimeout(fitTimer);
        if (fitSignal) fitSignal.cancelled = true;
        fitTimer = setTimeout(async () => {
            const song = XLWeb.song();
            if (!song || !S.show || !S.plan) return;
            const sig = fitSignal = {};
            const r = await Fit.measure(S.plan, song, S.show, sig);
            if (sig.cancelled) return;
            S.fit = r;
            renderFit();
        }, 700);
    }

    const fitMeter = (v, label, tip) => `<span class="fit-part" title="${esc(tip)}">${esc(label)} <span class="meter${v < 0.35 ? ' low' : ''}"><span style="width:${Math.round(v * 100)}%"></span></span></span>`;
    function renderFit() {
        const box = $('fitBox');
        const r = S.fit;
        if (!r) { box.hidden = true; return; }
        box.hidden = false;
        const weak = [];
        if (r.loud < 0.35) weak.push('the lights barely follow how loud the song is');
        if (r.beat < 0.35) weak.push('the beat hardly shows: give one or two props a hit on the beat over a steady base');
        if (r.lift < 0.35) weak.push('the loud parts are not brighter than the quiet ones: light more props, brighter, in choruses');
        const parts = r.raw.parts.map(p => `<tr><td>${esc(p.name)}</td><td><span class="meter"><span style="width:${Math.round(p.energy * 100)}%"></span></span></td><td><span class="meter"><span style="width:${Math.round(Math.min(1, p.bright * 2.5) * 100)}%"></span></span></td></tr>`).join('');
        box.innerHTML = `<span class="fit-score" title="How well the lights follow the music, 0-100">Fit with the music: ${r.score}</span>
            ${fitMeter(r.loud, 'Follows loudness', 'Does the house get brighter when the song gets louder?')}
            ${fitMeter(r.beat, 'On the beat', 'Do the lights change more on the beat than between beats?')}
            ${fitMeter(r.lift, 'Loud parts brighter', 'Are the loud parts (choruses) brighter than the quiet ones?')}
            ${weak.length ? `<span class="muted">Weakest: ${esc(weak[0])}.</span>` : ''}
            <details><summary>Per part: loudness vs brightness</summary><table><tr><th>Part</th><th>Loudness</th><th>Brightness</th></tr>${parts}</table></details>`;
    }

    // Solo / mute are for looking only: the preview leaves rows out, the saved
    // sequence never does.
    S.solo = new Set();
    S.mute = new Set();
    S.rowOpen = new Set();
    S.rowFind = new Map();   // part id -> its row filter text
    // Rows get removed in many places; a leftover id would hide every other row.
    function pruneSoloMute() {
        if (!S.plan || (!S.solo.size && !S.mute.size)) return;
        const live = new Set(S.plan.whole.rows.map(r => r.id));
        for (const c of Object.values(S.plan.sections)) for (const r of c.rows) live.add(r.id);
        for (const id of [...S.solo]) if (!live.has(id)) S.solo.delete(id);
        for (const id of [...S.mute]) if (!live.has(id)) S.mute.delete(id);
    }
    function previewPlan() {
        pruneSoloMute();
        if (!S.solo.size && !S.mute.size) return S.plan;
        const keep = r => S.solo.size ? S.solo.has(r.id) : !S.mute.has(r.id);
        const p = { ...S.plan, whole: { ...S.plan.whole, rows: S.plan.whole.rows.filter(keep) }, sections: {} };
        for (const [id, c] of Object.entries(S.plan.sections)) p.sections[id] = { ...c, rows: c.rows.filter(keep) };
        return p;
    }
    function updateSoloNote() {
        const el = $('pvSolo');
        if (!S.solo.size && !S.mute.size) { el.hidden = true; return; }
        el.hidden = false;
        el.innerHTML = (S.solo.size ? `Showing only ${S.solo.size} soloed row${S.solo.size > 1 ? 's' : ''}` : `${S.mute.size} row${S.mute.size > 1 ? 's' : ''} muted`) +
            ' in the preview (the saved sequence has everything). <button type="button" class="link" id="soloClear">Show all</button>';
        $('soloClear').addEventListener('click', () => { S.solo.clear(); S.mute.clear(); renderPlan(); regenerate(); });
    }

    document.addEventListener('xl:song', () => {
        if (!S.show) return;
        const song = XLWeb.song();
        if (song && song.hash !== S.planHash) { S.history = []; S.future = []; S.ideaSel = undefined; loadPlan(); }
        renderParts(); renderPlan(); regenerate();
    });
    document.addEventListener('xl:lyrics', () => { if (S.show) { renderPlan(); regenerate(); } });

    // Sections were split / joined / reset on the first tab: carry the lights along.
    document.addEventListener('xl:sections', e => {
        const d = e.detail || {};
        if (!S.plan) return;
        if (d.op === 'split' && S.plan.sections[d.from]) {
            const src = S.plan.sections[d.from];
            S.plan.sections[d.to] = { rows: Sequencer.cloneRows(src.rows.filter(r => r.trigger !== 'fixed')), pool: (src.pool || []).slice() };
            if (S.open.has(d.from)) S.open.add(d.to);
        }
        // imported effects from parts that are going away; regroupImported re-homes them by time
        const orphans = [];
        if (d.op === 'merge') {
            orphans.push(...((S.plan.sections[d.removed] || { rows: [] }).rows.filter(r => r.trigger === 'fixed')));
            delete S.plan.sections[d.removed];
        } else if (d.op === 'reset') {
            const song = XLWeb.song();
            const ids = new Set(song ? song.sections.map(s => s.id) : []);
            for (const k of Object.keys(S.plan.sections)) if (!ids.has(k)) { orphans.push(...S.plan.sections[k].rows.filter(r => r.trigger === 'fixed')); delete S.plan.sections[k]; }
        }
        if (S.plan.imported) Sequencer.regroupImported(S.plan, XLWeb.song(), orphans);
        savePlan();
    });

    // ---------- the plan: drawing ----------

    const LABELS = {
        fadeIn: 'Fade in (s)', fadeOut: 'Fade out (s)', cycles: 'Cycles', direction: 'Direction', chases: 'Chases', rotations: 'Passes',
        size: 'Length %', bars: 'Bars', count: 'Count', rotation: 'Twist', thickness: 'Thickness', arms: 'Arms', speed: 'Speed',
        twist: 'Twist', steps: 'Speed (frames)', width: 'Width', band: 'Band', skip: 'Gap', face: 'Face',
        start: 'Start %', end: 'End %',
        pattern: 'Pattern', pan: 'Aim left/right °', tilt: 'Aim up/down °', spread: 'Spread heads °', dimmer: 'Brightness %',
    };

    function effectsFor(trigger, targets = []) {
        const t = Sequencer.TRIGGERS.find(x => x.id === trigger) || Sequencer.TRIGGERS[0];
        let list;
        if (t.id === 'span') list = Effects.LIST.filter(e => e.use.includes('part'));
        else if (t.vocal) list = Effects.LIST.filter(e => e.use.includes('vocal') || e.use.includes('hit'));
        else list = Effects.LIST.filter(e => e.use.includes('hit'));
        const heads = S.show && targets.length && targets.every(x => S.show.models.has(x) ? !!S.show.models.get(x).mh : Show.movingHeadsIn(S.show, x).length > 0);
        if (heads) return Effects.LIST.filter(e => e.dmx || e.anyModel);
        // Singing face only for props with a face set up in xLights; listed first for them
        const faces = S.show && targets.some(x => { const m = S.show.models.get(x); return m && m.faces && m.faces.length; });
        list = list.filter(e => !e.dmx && (!e.needsFace || faces));
        if (faces) list.sort((a, b) => (b.needsFace ? 1 : 0) - (a.needsFace ? 1 : 0));
        return list;
    }

    // Choose a file from the show folder (pictures, videos, shaders, recordings).
    // Browsers never give a file's path, so the folder is listed and the file
    // is stored by its path inside the show folder, which xLights resolves.
    const SKIP_DIRS = /^(backup|rendercache|xscheduledata|\.|node_modules)/i;
    const fileLists = new WeakMap();
    async function listShowFiles(dir, exts) {
        let all = fileLists.get(dir);
        if (!all) {
            all = [];
            const walk = async (h, prefix, depth) => {
                for await (const [name, e] of h.entries()) {
                    if (all.length > 5000) return;
                    if (e.kind === 'directory') { if (depth < 5 && !SKIP_DIRS.test(name)) await walk(e, prefix + name + '/', depth + 1); }
                    else all.push(prefix + name);
                }
            };
            await walk(dir, '', 0);
            all.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
            fileLists.set(dir, all);
        }
        return exts && exts.length ? all.filter(p => exts.some(x => p.toLowerCase().endsWith(x))) : all;
    }
    function chooseShowFile(exts, done) {
        let dlg = document.getElementById('fileDlg');
        if (!dlg) {
            dlg = document.createElement('dialog');
            dlg.id = 'fileDlg';
            dlg.className = 'picker file-dlg';
            dlg.innerHTML = '<form method="dialog" class="picker-inner"><div class="picker-head"><h2>Choose a file from your show folder</h2><input type="search" id="fileFind" placeholder="Filter by name…" aria-label="Filter"></div><div class="pick-list file-list" id="fileList"></div><div class="picker-foot"><span class="muted small" id="fileNote"></span><button type="submit" class="btn">Cancel</button></div></form>';
            document.body.appendChild(dlg);
        }
        const list = dlg.querySelector('#fileList'), find = dlg.querySelector('#fileFind'), note = dlg.querySelector('#fileNote');
        let files = [];
        const draw = () => {
            const q = find.value.trim().toLowerCase();
            const shown = files.filter(f => !q || f.toLowerCase().includes(q)).slice(0, 400);
            list.innerHTML = shown.map(f => `<button type="button" class="file-item" data-f="${esc(f)}">${esc(f)}</button>`).join('') || '<p class="muted small">No matching files.</p>';
        };
        list.onclick = e => { const b = e.target.closest('.file-item'); if (!b) return; dlg.close(); done(b.dataset.f); };
        find.oninput = draw;
        find.value = '';
        const dir = S.show && S.show.folder;
        if (!dir) { files = []; list.innerHTML = '<p class="muted small">Open your show folder with <b>Choose show folder…</b> (not "pick the two files") to choose from it. Or type the path into the box.</p>'; note.textContent = ''; dlg.showModal(); return; }
        list.innerHTML = '<p class="muted small">Reading the show folder…</p>';
        note.textContent = exts && exts.length ? 'Showing ' + exts.join(' ') + ' files' : '';
        dlg.showModal();
        listShowFiles(dir, exts).then(f => { files = f; draw(); }).catch(err => { list.innerHTML = '<p class="muted small">Could not read the folder: ' + esc(err.message || err) + '</p>'; });
    }

    // The effect menu, grouped by kind (xLights' own name in brackets when it differs)
    function effectOptions(effs, cur) {
        const groups = new Map();
        for (const e of effs) { const c = e.cat || 'other'; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(e); }
        const opt = e => `<option value="${e.id}" ${e.id === cur ? 'selected' : ''}>${esc(e.label)}</option>`;
        if (groups.size < 2) return effs.map(opt).join('');
        return Object.keys(Effects.CATS).filter(c => groups.has(c)).map(c => `<optgroup label="${esc(Effects.CATS[c])}">${groups.get(c).map(opt).join('')}</optgroup>`).join('');
    }
    // Lists an option takes from the row's props: their state lists, or the states in one
    function dynChoices(kind, r) {
        const models = (r.targets || []).flatMap(t => S.show.models.has(t) ? [S.show.models.get(t)] : Show.resolveTarget(S.show, t).map(n => n.model)).filter(Boolean);
        const uniq = a => [...new Set(a)];
        if (kind === 'states') return uniq(models.flatMap(m => (m.states || []).map(s => s.name)));
        if (kind === 'stateNames') {
            const def = r.options.State_StateDefinition;
            return uniq(models.flatMap(m => (m.states || []).filter(s => !def || s.name === def).flatMap(s => s.list.map(x => x.name))));
        }
        return [];
    }

    function newRow() {
        const s = Effects.SCHEMES.find(x => x.id === (S.plan.ideaScheme || 'christmas')) || Effects.SCHEMES[0];
        return { id: Sequencer.newId(), trigger: 'span', targets: [], effect: 'chase', options: {}, colors: s.colors.slice(), scheme: s.id };
    }

    function summary(c) {
        if (!c.rows.length) return '<i>no lights yet</i>';
        const parts = c.rows.slice(0, 4).map(r => {
            const e = r.trigger === 'fixed' ? { label: (r.xl && r.xl.name) || 'xLights' } : Effects.get(r.effect);
            const trig = r.trigger === 'fixed' ? ' (imported)' : r.trigger && r.trigger !== 'span' ? ` (${(Sequencer.TRIGGERS.find(t => t.id === r.trigger) || {}).label || r.trigger})` : '';
            const tg = r.targets.length ? r.targets.slice(0, 2).join(', ') + (r.targets.length > 2 ? ` +${r.targets.length - 2}` : '') : 'no lights chosen';
            return `<span class="chip"><b>${esc(e ? e.label : r.effect)}</b>${esc(trig)} · ${esc(tg)}</span>`;
        });
        return parts.join(' ') + (c.rows.length > 4 ? ` <span class="muted">+${c.rows.length - 4} more</span>` : '');
    }

    // someone is typing or choosing in the plan: don't redraw under them
    function planBusy() {
        const a = document.activeElement;
        return !!(a && $('plan').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox');
    }

    function renderPlan() {
        const box = $('plan');
        const song = XLWeb.song();
        $('randAllBar').hidden = !(S.show && song && S.plan);
        if (!S.show || !song || !S.plan) { box.innerHTML = ''; return; }
        pruneSoloMute();
        // header controls
        if (S.hl) setHighlight(null);
        renderExclude();
        renderMixNote();
        const sel = $('ideaScheme');
        sel.innerHTML = Effects.SCHEMES.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('');
        sel.value = Effects.SCHEMES.some(s => s.id === S.plan.ideaScheme) ? S.plan.ideaScheme : Effects.SCHEMES[0].id;
        const fsel = $('ideaFeel');
        if (!fsel.options.length) fsel.innerHTML = Object.entries(Ideas.FEELS).map(([id, f]) => `<option value="${id}">${esc(f.label)}</option>`).join('');
        fsel.value = S.plan.ideaFeel || 'auto';
        const isel = $('ideaIntensity');
        if (!isel.options.length) isel.innerHTML = Ideas.INTENSITIES.map(x => `<option value="${x.id}">${esc(x.label)}</option>`).join('');
        isel.value = S.plan.ideaIntensity || 'auto';
        const vsel = $('ideaVariety');
        if (!vsel.options.length) vsel.innerHTML = Ideas.VARIETY.map(x => `<option value="${x.id}" title="${esc(x.note)}">${esc(x.label)}</option>`).join('');
        vsel.value = ideaVariety();
        drawVocab();
        $('ideaMatrixWords').checked = !!S.plan.ideaMatrixWords;
        drawHeadsBox();
        $('ideaPhrased').checked = S.plan.ideaPhrased !== false;
        $('ideaAlike').checked = !!S.plan.ideaAlike;
        $('onlyNow').checked = !!S.onlyNow;
        $('goSection').innerHTML = '<option value="">Go to a section…</option>' + song.sections.map(s => `<option value="${s.id}">${esc(s.name)} (${fmt(s.s)})</option>`).join('');
        $('planUndo').disabled = !S.history.length;
        $('planRedo').disabled = !S.future.length;
        renderIdeaFor();

        box.innerHTML = '';
        if (S.onlyNow) {
            const t = XLWeb.time();
            const cur = song.sections.find(s => s.id === S.nowId) || song.sections.find(s => t >= s.s && t < s.e) || song.sections[0];
            S.shownId = cur ? cur.id : null;
            const note = document.createElement('div');
            note.className = 'only-now-note';
            note.innerHTML = `<span>Showing only <b>${esc(cur ? cur.name : '')}</b>, the part that's playing. It follows the song; use ⏮ ⏭ under the preview or <i>Go to a section</i> to move.</span><button type="button" class="link">Show all parts</button>`;
            note.querySelector('button').addEventListener('click', () => { S.onlyNow = false; $('onlyNow').checked = false; try { localStorage.setItem('xlweb-onlynow', '0'); } catch (e) { /* storage blocked */ } renderPlan(); });
            box.appendChild(note);
            if (cur) { S.open.add(cur.id); box.appendChild(card(cur, false)); }
            return;
        }
        box.appendChild(card({ id: 'whole', name: 'Whole song', s: 0, e: song.model.duration }, true));
        for (const s of song.sections) box.appendChild(card(s, false));
    }

    function card(sec, isWhole) {
        const c = isWhole ? S.plan.whole : (S.plan.sections[sec.id] || { rows: [], pool: [] });
        const open = S.open.has(sec.id);
        const el = document.createElement('section');
        el.className = 'sec-card' + (open ? ' open' : '') + (S.nowId === sec.id ? ' now' : '') + (ideaPicked(isWhole ? 'whole' : sec.id) ? ' idea-on' : '');
        el.dataset.id = sec.id;
        const loud = !isWhole && c.loud != null ? c.loud / 100 : sec.energy;
        const energy = loud != null ? `<span class="meter${!isWhole && c.loud != null ? ' own' : ''}" title="${!isWhole && c.loud != null ? `Loudness, set by you: ${c.loud}%` : 'Energy'}"><span style="width:${Math.round(loud * 100)}%"></span></span>` : '';
        const brightChip = c.bright != null && c.bright !== 100 ? `<span class="tr-chip" title="Every light in this part at ${c.bright}% brightness">☀ ${c.bright}%</span>` : '';
        el.innerHTML = `
            <div class="sec-head">
              <button type="button" class="tw" aria-expanded="${open}" title="${open ? 'Collapse' : 'Expand'}">${open ? '▾' : '▸'}</button>
              <label class="idea-pick" title="Ticked: 🎲 Another idea changes this part (rows you untick inside it are kept)"><input type="checkbox" class="ipick" ${ideaPicked(isWhole ? 'whole' : sec.id) ? 'checked' : ''}> 🎲</label>
              <div class="sec-title">
                <b>${esc(sec.name)}</b>
                ${!isWhole && c.transition && c.transition !== 'cut' ? `<span class="tr-chip" title="How this part comes in (change it inside the part)">↗ ${esc((Ideas.TRANSITIONS.find(t => t[0] === c.transition) || [, c.transition])[1].replace(/ \(.*\)$/, ''))}</span>` : ''}
                <span class="muted">${isWhole ? 'under every section' : `${fmt(sec.s)}–${fmt(sec.e)}${sec.bars ? ` · ${sec.bars} bars` : ''}`}</span>
                ${!isWhole && partScheme(c) ? `<span class="own-cols" title="This part's own colors: its 🎲 Randomize and new ideas use them instead of the palette in Idea settings"><span class="rl-sw">${partScheme(c).colors.map(col => `<i style="background:${col}"></i>`).join('')}</span> own colors <button type="button" class="link clr-cols" title="Use the palette from Idea settings again">✕</button></span>` : ''}
                ${brightChip}${energy}
              </div>
              <div class="sec-btns">
                ${isWhole ? '' : '<button type="button" class="btn tiny jump" title="Jump the song to this section">▶ Jump</button>'}
                ${isWhole ? '' : `<button type="button" class="btn tiny loop${S.loopId === sec.id ? ' on' : ''}" aria-pressed="${S.loopId === sec.id}" title="Play this section over and over while you change it">🔁 Loop</button>`}
                ${isWhole ? '' : '<button type="button" class="btn tiny rnd" title="Give this section a random set of lights (from its chosen lights, if any). Press again for another idea; Undo goes back.">🎲 Randomize</button>'}
                ${isWhole ? '' : '<button type="button" class="btn tiny copy" title="Copy these lights to other sections">Copy to…</button>'}
                <button type="button" class="btn tiny recol" title="Change only the colors of these lights">🎨</button>
              </div>
            </div>
            <div class="sec-sum">${summary(c)}</div>
            <div class="sec-body" ${open ? '' : 'hidden'}></div>`;
        const tw = el.querySelector('.tw');
        const toggle = () => {
            if (S.open.has(sec.id)) S.open.delete(sec.id); else S.open.add(sec.id);
            saveOpen();
            renderPlan();
        };
        tw.addEventListener('click', toggle);
        el.querySelector('.ipick').addEventListener('change', e => setIdeaPicked(isWhole ? 'whole' : sec.id, e.target.checked));
        el.querySelector('.sec-title').addEventListener('click', toggle);
        el.querySelector('.recol').addEventListener('click', () => openRecolour([isWhole ? 'whole' : sec.id]));
        if (!isWhole) {
            el.querySelector('.jump').addEventListener('click', () => { if (S.loopId) setLoop(sec.id); XLWeb.seek(sec.s + 0.001); S.dirty = true; });
            el.querySelector('.loop').addEventListener('click', () => {
                if (S.loopId === sec.id) { setLoop(null); return; }
                loopSection(sec);
            });
            el.querySelector('.rnd').addEventListener('click', () => randomizeSection(sec));
            const cc = el.querySelector('.clr-cols');
            if (cc) cc.addEventListener('click', e => { e.stopPropagation(); commit(() => { const k = container(sec.id); delete k.colors; delete k.scheme; }); });
            el.querySelector('.copy').addEventListener('click', () => openCopy(sec));
        }
        if (open) fillBody(el.querySelector('.sec-body'), sec, isWhole);
        return el;
    }

    // How a part's rows are listed (display only; the plan keeps its order, which is the layering)
    const ROW_SORTS = [['plan', 'As planned'], ['lights', 'Lights A–Z'], ['effect', 'Effect A–Z'], ['when', 'When it plays']];
    S.rowSort = (() => { try { const v = localStorage.getItem('xlweb-rowsort'); return ROW_SORTS.some(s => s[0] === v) ? v : 'plan'; } catch (e) { return 'plan'; } })();
    function sortRows(rows, els) {
        if (S.rowSort === 'plan') return els;
        const az = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
        const lights = r => r.targets.join(', ') || '~';
        const effect = r => r.trigger === 'fixed' ? (r.xl ? r.xl.name : '') : (Effects.get(r.effect) || {}).label || r.effect;
        const when = r => { const i = Sequencer.TRIGGERS.findIndex(t => t.id === r.trigger); return i < 0 ? 999 : i; };
        const key = { lights: (a, b) => az(lights(a), lights(b)) || az(effect(a), effect(b)),
            effect: (a, b) => az(effect(a), effect(b)) || az(lights(a), lights(b)),
            when: (a, b) => when(a) - when(b) || az(lights(a), lights(b)) }[S.rowSort];
        return rows.map((r, i) => i).sort((i, j) => key(rows[i], rows[j]) || i - j).map(i => els[i]);
    }

    // A part's brightness (every light in it, on top of each row's own) and,
    // for a section, how loud ideas treat it (instead of what the song measures).
    function levelsBox(sec, c, isWhole) {
        const song = XLWeb.song();
        const measured = isWhole || !song ? null : Math.round((Ideas.partEnergies(song).get(sec.id) ?? sec.energy ?? 0.5) * 100);
        const box = document.createElement('div');
        box.className = 'part-levels';
        const b = c.bright ?? 100;
        box.innerHTML = `<label title="Every light in this ${isWhole ? 'whole-song layer' : 'part'}, on top of each row's own brightness (moving heads and imported rows keep theirs)">Brightness <input type="range" class="pbright" min="0" max="200" step="5" value="${b}"> <span class="pv">${b}%</span></label>${b !== 100 ? '<button type="button" class="link pbright0" title="Back to 100%">↺</button>' : ''}` +
            (isWhole ? '' : `<label title="How lively new ideas for this part are: more lights, faster and busier effects, more hits when loud. Starts from how loud the song is here.">Loudness <input type="range" class="ploud" min="0" max="100" step="5" value="${c.loud ?? measured}"> <span class="pv">${c.loud != null ? c.loud + '%' : `${measured}% (from the song)`}</span></label>${c.loud != null ? '<button type="button" class="link ploud0" title="Back to how loud the song is here">↺</button>' : ''}`);
        const br = box.querySelector('.pbright');
        br.addEventListener('input', () => { br.nextElementSibling.textContent = br.value + '%'; });
        br.addEventListener('change', () => commit(() => { const v = +br.value; if (v === 100) delete c.bright; else c.bright = v; }));
        const b0 = box.querySelector('.pbright0');
        if (b0) b0.addEventListener('click', () => commit(() => { delete c.bright; }));
        const ld = box.querySelector('.ploud');
        if (ld) {
            ld.addEventListener('input', () => { ld.nextElementSibling.textContent = ld.value + '%'; });
            ld.addEventListener('change', () => {
                commit(() => { c.loud = +ld.value; });
                setPlanStatus(`"${sec.name}" now counts as ${ld.value}% loud for new ideas. Press 🎲 Randomize on it (or a row's 🎲) to use it.`);
            });
        }
        const l0 = box.querySelector('.ploud0');
        if (l0) l0.addEventListener('click', () => commit(() => { delete c.loud; }));
        return box;
    }

    function fillBody(body, sec, isWhole) {
        const id = isWhole ? 'whole' : sec.id;
        const c = isWhole ? S.plan.whole : container(id);
        if (!isWhole) {
            const pool = document.createElement('div');
            pool.className = 'pool';
            pool.innerHTML = `<span class="muted">Lights to use when randomizing:</span> <span class="tlist">${c.pool.length ? c.pool.map(esc).join(', ') : 'any of your props'}</span> <button type="button" class="btn tiny">Choose…</button>${c.pool.length ? ' <button type="button" class="btn tiny clr">Any</button>' : ''}`;
            pool.querySelector('.btn').addEventListener('click', () => openPicker(c, 'pool', `Lights to randomize in ${sec.name}`));
            const clr = pool.querySelector('.clr');
            if (clr) clr.addEventListener('click', () => commit(() => { c.pool = []; }));
            body.appendChild(pool);
        }
        if (c.rows.length >= 4) {
            const fb = document.createElement('div');
            fb.className = 'row-find';
            fb.innerHTML = `<input type="search" placeholder="Filter by light or effect…" aria-label="Filter these rows by light or effect" value="${esc(S.rowFind.get(id) || '')}"> <label class="small" title="Only how the list looks here: the rows keep their order (and layering) in the sequence">Sort <select class="rsort">${ROW_SORTS.map(([k, label]) => `<option value="${k}" ${k === S.rowSort ? 'selected' : ''}>${label}</option>`).join('')}</select></label> <span class="muted small"></span>`;
            body.appendChild(fb);
        }
        const rowEls = c.rows.map(r => {
            const el = rowEditor(r, c);
            const eff = Effects.get(r.effect);
            const trig = Sequencer.TRIGGERS.find(t => t.id === r.trigger);
            el.dataset.find = [...r.targets, r.of, r.xl && r.xl.name, eff && eff.label, trig && r.trigger !== 'fixed' && trig.label].filter(Boolean).join(' ').toLowerCase();
            return el;
        });
        const fb = body.querySelector('.row-find');
        const ordered = fb ? sortRows(c.rows, rowEls) : rowEls;
        for (const el of ordered) body.appendChild(el);
        if (fb) {
            fb.querySelector('.rsort').addEventListener('change', e => {
                S.rowSort = e.target.value;
                try { localStorage.setItem('xlweb-rowsort', S.rowSort); } catch (err) { }
                renderPlan();
            });
            const inp = fb.querySelector('input');
            const apply = () => {
                const words = inp.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
                let n = 0;
                for (const el of rowEls) { const hit = words.every(w => el.dataset.find.includes(w)); el.hidden = !hit; if (hit) n++; }
                fb.querySelector('span').textContent = words.length ? `${n} of ${rowEls.length} rows` : '';
            };
            inp.addEventListener('input', () => { if (inp.value.trim()) S.rowFind.set(id, inp.value); else S.rowFind.delete(id); apply(); });
            apply();
        }
        body.appendChild(levelsBox(sec, c, isWhole));
        const foot = document.createElement('div');
        foot.className = 'btnrow tight';
        foot.innerHTML = `<button type="button" class="btn small add">+ Add lights</button>${!isWhole ? `<button type="button" class="btn small splitHere" title="Split this section where the song is now">Split at playhead</button><button type="button" class="btn small ren">Rename</button>` : ''}${c.rows.length ? '<button type="button" class="btn small clearSec">Clear</button>' : ''}${!isWhole ? `<label class="chk small" title="The lights of this part stop 1.5 beats before it ends, so the next part lands on a dark house"><input type="checkbox" class="dipChk" ${c.dip > 0 ? 'checked' : ''}> Hold a breath at the end</label>` : ''}`;
        if (!isWhole && hasHeads()) {
            const has = c.rows.some(r => r.effect === 'moving');
            foot.insertAdjacentHTML('afterbegin', `<button type="button" class="btn small addHeads" title="${has ? 'A new moving-head idea for this part' : 'Add the moving heads to this part'}; nothing else changes">${has ? '🎲 New moving heads' : '+ Moving heads'}</button>`);
            foot.querySelector('.addHeads').addEventListener('click', () => window.addHeadsTo(sec.id));
        }
        const dip = foot.querySelector('.dipChk');
        if (dip) dip.addEventListener('change', () => commit(() => { if (dip.checked) c.dip = 1.5; else delete c.dip; }));
        // how this part comes in from the one before it
        const songNow = XLWeb.song();
        const idx = !isWhole && songNow ? songNow.sections.findIndex(x => x.id === sec.id) : -1;
        if (idx > 0) {
            const prevSec = songNow.sections[idx - 1];
            const cur = c.transition || 'cut';
            foot.insertAdjacentHTML('beforeend', `<label class="small tr-pick" title="How this part takes over from ${esc(prevSec.name)}">Comes in with <select class="trSel">${Ideas.TRANSITIONS.map(([id, label]) => `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`);
            foot.querySelector('.trSel').addEventListener('change', e => {
                const move = e.target.value;
                commit(() => {
                    container(prevSec.id); container(sec.id);
                    Ideas.applyTransition(S.plan, songNow, prevSec, sec, move, { props: Ideas.transitionProps(S.show), scheme: ideaScheme() });
                });
                setPlanStatus(`${sec.name} now comes in with: ${(Ideas.TRANSITIONS.find(t => t[0] === move) || [])[1]}.`);
            });
        }
        foot.querySelector('.add').addEventListener('click', () => {
            const r = newRow();
            S.rowOpen.add(r.id);
            commit(() => { (isWhole ? S.plan.whole : container(id)).rows.push(r); });
            const rr = (isWhole ? S.plan.whole : container(id)).rows.find(x => x.id === r.id);
            openPicker(rr, 'targets', 'Choose lights');
        });
        const sp = foot.querySelector('.splitHere');
        if (sp) sp.addEventListener('click', () => {
            const t = XLWeb.time();
            if (!(t > sec.s + 0.2 && t < sec.e - 0.2)) { setPlanStatus(`Move the song inside "${sec.name}" first (play or click the strip above), then split.`); return; }
            S.history.push(snapshot());
            const right = XLWeb.splitSection(sec.id, t);
            if (right) { S.open.add(right.id); saveOpen(); setPlanStatus(`Split "${sec.name}"; the new part "${right.name}" starts with the same lights. Change either one.`); }
        });
        const rn = foot.querySelector('.ren');
        if (rn) rn.addEventListener('click', () => {
            const name = prompt('Name for this section', sec.name);
            if (name && name.trim()) XLWeb.renameSection(sec.id, name.trim());
        });
        const cl = foot.querySelector('.clearSec');
        if (cl) cl.addEventListener('click', () => commit(() => { c.rows = []; }));
        body.appendChild(foot);
    }

    // An imported xLights row: it keeps the original settings; here it can go to
    // other lights, get other colors, be muted, duplicated or removed.
    function importedRowEditor(r, c) {
        const el = document.createElement('div');
        el.className = 'plan-row imported';
        el.dataset.row = r.id;
        const xl = r.xl || { items: [] };
        const open = S.rowOpen.has(r.id);
        const soloed = S.solo.has(r.id), muted = S.mute.has(r.id);
        el.classList.toggle('open', open);
        el.classList.toggle('dim', !!(muted || (S.solo.size && !soloed)));
        el.classList.toggle('kept', !!r.keep);
        const tShort = r.targets.length ? r.targets.slice(0, 3).join(', ') + (r.targets.length > 3 ? ` +${r.targets.length - 3}` : '') : 'no lights chosen';
        const where = `layer ${xl.layer + 1}${xl.strand != null ? `, strand ${xl.strand + 1}` : ''}${xl.node != null ? `, node ${xl.node + 1}` : ''}`;
        const changed = r.xl.colors0 && r.colors.join() !== r.xl.colors0.join();
        el.innerHTML = `
            <div class="row-line">
              <input type="checkbox" class="rkeep" ${r.keep ? '' : 'checked'} title="Ticked: randomizing may replace this row. Untick to keep it as it is.">
              <button type="button" class="rtw" aria-expanded="${open}">${open ? '▾' : '▸'}</button>
              <span class="rl-text"><b>${esc(xl.name)}</b> · ${esc(tShort)} · <span class="muted" title="Imported from xLights: exported back exactly as it was (${esc(where)})">imported · ${xl.items.length} effect${xl.items.length === 1 ? '' : 's'}</span></span>
              <span class="rl-sw">${r.colors.map(col => `<i style="background:${col}"></i>`).join('')}</span>
              <button type="button" class="btn tiny solo${soloed ? ' on' : ''}" aria-pressed="${soloed}" title="Solo: show only this row in the preview">Solo</button>
              <button type="button" class="btn tiny mute${muted ? ' on' : ''}" aria-pressed="${muted}" title="Mute: hide this row in the preview (it is still saved)">Mute</button>
            </div>
            <div class="row-detail" ${open ? '' : 'hidden'}>
              <p class="muted small">From the imported sequence: ${xl.items.length} ${esc(xl.name)} effect${xl.items.length === 1 ? '' : 's'} on ${esc(where)}, with all their xLights settings. They go back into the exported sequence exactly as they were, except for the lights and colors you change here.</p>
              <div class="pr-targets"><button type="button" class="btn small pick">Lights…</button> <span class="tlist">${r.targets.map(esc).join(', ') || '<i>no lights chosen</i>'}</span></div>
              <div class="pr-fx">
                <span class="swatches">${r.colors.map((col, i) => `<input type="color" value="${col}" data-i="${i}" aria-label="Color ${i + 1}">`).join('')}</span>
                ${changed ? '<button type="button" class="btn tiny resetc" title="Back to the colors it came with">Original colors</button>' : ''}
                <span class="row-btns"><button type="button" class="btn small dup" title="Duplicate (e.g. to put the same effects on other lights)">Duplicate</button><button type="button" class="btn small del" title="Remove">Remove</button></span>
              </div>
            </div>`;
        const flip = () => { if (S.rowOpen.has(r.id)) S.rowOpen.delete(r.id); else S.rowOpen.add(r.id); renderPlan(); };
        el.querySelector('.rtw').addEventListener('click', flip);
        el.querySelector('.rl-text').addEventListener('click', flip);
        el.querySelector('.rkeep').addEventListener('change', e => commit(() => { if (!e.target.checked) r.keep = true; else delete r.keep; }, { render: false }));
        el.querySelector('.solo').addEventListener('click', () => { if (soloed) S.solo.delete(r.id); else S.solo.add(r.id); renderPlan(); regenerate(); });
        el.querySelector('.mute').addEventListener('click', () => { if (muted) S.mute.delete(r.id); else S.mute.add(r.id); renderPlan(); regenerate(); });
        el.addEventListener('mouseenter', () => setHighlight(r.targets));
        el.addEventListener('mouseleave', () => setHighlight(null));
        el.querySelector('.pick').addEventListener('click', () => openPicker(r, 'targets', 'Choose lights'));
        el.querySelectorAll('input[type=color]').forEach(inp => {
            inp.addEventListener('input', e => { beginEdit(); r.colors[+e.target.dataset.i] = e.target.value.toUpperCase(); regenerate(); });
            inp.addEventListener('change', () => { endEdit(); renderPlan(); });
        });
        const rc2 = el.querySelector('.resetc');
        if (rc2) rc2.addEventListener('click', () => commit(() => { r.colors = r.xl.colors0.slice(); }));
        el.querySelector('.del').addEventListener('click', () => commit(() => { c.rows = c.rows.filter(x => x !== r); }));
        el.querySelector('.dup').addEventListener('click', () => commit(() => { c.rows.splice(c.rows.indexOf(r) + 1, 0, Sequencer.cloneRows([r])[0]); }));
        return el;
    }

    function rowEditor(r, c) {
        if (r.trigger === 'fixed') return importedRowEditor(r, c);
        const el = document.createElement('div');
        el.className = 'plan-row';
        el.dataset.row = r.id;
        const song = XLWeb.song();
        const haveWords = !!(song && song.lyr);
        r.trigger = r.trigger || 'span';
        const effs = effectsFor(r.trigger, r.targets);
        if (!effs.some(e => e.id === r.effect)) r.effect = effs[0].id;
        const eff = Effects.get(r.effect);
        const targetsTxt = r.targets.length ? r.targets.map(esc).join(', ') : '<i>no lights chosen</i>';
        const schemeOpts = Effects.SCHEMES.map(s => `<option value="${s.id}" ${r.scheme === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('') + `<option value="custom" ${r.scheme === 'custom' ? 'selected' : ''}>Custom</option>`;
        const trigOpts = Sequencer.TRIGGERS.map(t => `<option value="${t.id}" ${t.id === r.trigger ? 'selected' : ''} ${t.vocal && !haveWords ? 'disabled' : ''}>${esc(t.label)}${t.vocal && !haveWords ? ' (find words first)' : ''}</option>`).join('');
        const open = S.rowOpen.has(r.id);
        const soloed = S.solo.has(r.id), muted = S.mute.has(r.id);
        const hidden = muted || (S.solo.size && !soloed);
        const trigLabel = r.trigger !== 'span' ? (Sequencer.TRIGGERS.find(t => t.id === r.trigger) || {}).label : '';
        const tShort = r.targets.length ? r.targets.slice(0, 3).join(', ') + (r.targets.length > 3 ? ` +${r.targets.length - 3}` : '') : 'no lights chosen';
        const rollable = r.targets.length > 0 && r.effect !== 'faces';
        const canBack = rowBackable(r);
        el.classList.toggle('open', open);
        el.classList.toggle('dim', !!hidden);
        el.classList.toggle('kept', !!r.keep);
        el.innerHTML = `
            <div class="row-line">
              <input type="checkbox" class="rkeep" ${r.keep ? '' : 'checked'} title="Ticked: randomizing may replace this row. Untick to keep it as it is.">
              <button type="button" class="rtw" aria-expanded="${open}" title="${open ? 'Hide settings' : 'Show settings'}">${open ? '▾' : '▸'}</button>
              <span class="rl-text"><b>${esc(tShort)}</b> · ${esc(eff.label)}${trigLabel ? ` · <span class="muted">${esc(trigLabel)}</span>` : ''}${r.level != null && r.level !== 100 ? ` · <span class="muted" title="Brightness">${r.level}%</span>` : ''}${r.bars ? ` · <span class="muted" title="Only these bars of the part">bars ${r.bars[0] + 1}–${r.bars[1] >= 9999 ? 'end' : r.bars[1]}</span>` : ''}${r.blend && Effects.BLENDS[r.blend] ? ` · <span class="muted" title="${esc(Effects.BLENDS[r.blend].label)}">${r.blend === 'mask' ? 'cut-out' : 'mask'}</span>` : ''}${r.of ? ` · <span class="muted" title="One part of each ${esc(r.of)} prop">part of ${esc(r.of)}</span>` : ''}</span>
              <button type="button" class="rl-sw pal" title="Choose colors from your palettes">${r.colors.map(col => `<i style="background:${col}"></i>`).join('')}</button>
              ${canBack ? '<button type="button" class="btn tiny rback" title="Back to what this row had before its last 🎲">↶</button>' : ''}
              ${rollable ? '<button type="button" class="btn tiny rrnd" title="A new effect and colors for just these lights. Press again for another; ↶ goes back.">🎲</button>' : ''}
              <button type="button" class="btn tiny solo${soloed ? ' on' : ''}" aria-pressed="${soloed}" title="Solo: show only this row in the preview">Solo</button>
              <button type="button" class="btn tiny mute${muted ? ' on' : ''}" aria-pressed="${muted}" title="Mute: hide this row in the preview (it is still saved)">Mute</button>
            </div>
            <div class="row-detail" ${open ? '' : 'hidden'}>
            <div class="pr-targets"><button type="button" class="btn small pick">Lights…</button> <span class="tlist">${targetsTxt}</span></div>
            <div class="pr-fx">
              <label>When <select class="trig">${trigOpts}</select></label>
              <label>Effect <select class="eff">${effectOptions(effs, r.effect)}</select></label>
              <label>Colors <select class="scheme">${schemeOpts}</select></label>
              <span class="swatches"><button type="button" class="btn tiny pal" title="Choose colors from your palettes">🎨</button>${r.colors.map((col, i) => `<input type="color" value="${col}" data-i="${i}" aria-label="Color ${i + 1}">`).join('')}${r.colors.length < 6 ? '<button type="button" class="btn tiny addc" title="Add a color">+</button>' : ''}${r.colors.length > 1 ? '<button type="button" class="btn tiny delc" title="Remove the last color">−</button>' : ''}</span>
              <span class="opts"></span>
              <label title="Only part of the section: from this bar to that bar (empty = the whole part)">Bars <span class="bars-in"><input type="number" class="bfrom" min="1" step="1" value="${r.bars ? r.bars[0] + 1 : ''}" placeholder="1"> to <input type="number" class="bto" min="1" step="1" value="${r.bars && r.bars[1] < 9999 ? r.bars[1] : ''}" placeholder="end"></span></label>
              ${eff.id !== 'faces' && !eff.dmx ? `<label title="How bright this row is (xLights' Brightness slider)">Brightness % <input type="number" class="lvl" min="0" max="100" step="5" value="${r.level ?? 100}"></label>` : ''}
              ${eff.id !== 'faces' && !eff.dmx && r.trigger === 'span' && eff.id !== 'on' ? `<label title="Fade out over the last seconds of the row (e.g. when the song fades)">Fade at end (s) <input type="number" class="efade" min="0" step="0.5" value="${r.endFade || 0}"></label>` : ''}
              ${eff.id !== 'faces' && !eff.dmx ? `<label title="Every effect of this row fades in over this many seconds">Fade in (s) <input type="number" class="sin" min="0" step="0.05" value="${r.softIn || 0}"></label><label title="Every effect of this row fades out over this many seconds">Fade out (s) <input type="number" class="sout" min="0" step="0.05" value="${r.softOut || 0}"></label>` : ''}
              ${r.trigger === 'span' && eff.id !== 'faces' && !eff.dmx && !eff.blackout ? `<label title="Restart the effect on every beat or bar, like most pro sequences do">Restart <select class="chop"><option value="" ${!r.chop ? 'selected' : ''}>never</option><option value="beat" ${r.chop === 'beat' ? 'selected' : ''}>every beat</option><option value="bar" ${r.chop === 'bar' ? 'selected' : ''}>every bar</option></select></label>${r.chop ? `<label title="What changes at each restart">Each time <select class="alt"><option value="" ${!r.alt ? 'selected' : ''}>the same</option><option value="dir" ${r.alt === 'dir' ? 'selected' : ''}>turns round</option><option value="colour" ${r.alt === 'colour' ? 'selected' : ''}>next color</option><option value="both" ${r.alt === 'both' ? 'selected' : ''}>both</option></select></label>` : ''}` : ''}
              ${eff.id !== 'faces' && !eff.dmx && !eff.blackout ? `<label title="White sparkles on the lit lights (xLights palette sparkles); 0 = none">Sparkles <input type="number" class="spk" min="0" max="200" step="10" value="${r.sparkles || 0}"></label><label class="chk" title="Sparkle more when the music is loud"><input type="checkbox" class="mspk" ${r.musicSparkles ? 'checked' : ''}> with the music</label>` : ''}
              ${eff.id !== 'faces' && !eff.dmx && !eff.blackout ? `<label title="How the row's first effect comes in (lasts its fade-in time, or 2 beats)">Comes in <select class="intr"><option value="" ${!r.inTr ? 'selected' : ''}>fade</option><option value="wipe" ${r.inTr === 'wipe' ? 'selected' : ''}>wipe</option><option value="circle" ${r.inTr === 'circle' ? 'selected' : ''}>circle burst</option></select></label><label title="How the row's last effect goes away">Goes <select class="outtr"><option value="" ${!r.outTr ? 'selected' : ''}>fade</option><option value="wipe" ${r.outTr === 'wipe' ? 'selected' : ''}>wipe</option><option value="circle" ${r.outTr === 'circle' ? 'selected' : ''}>circle</option></select></label><label title="Turn the whole picture this many times over each effect (0 = still)">Spin <input type="number" class="spin" min="0" max="20" step="0.5" value="${r.spin || 0}"></label>` : ''}
              ${eff.id !== 'faces' && !eff.dmx ? `<label title="How this row mixes with the rows under it on the same lights. Mask: a moving shape (blades, spirals, a ring) shows the colors of the row below only where it is lit.">Mix <select class="blend">${Object.entries(Effects.BLENDS).map(([k, b]) => `<option value="${k}" ${(r.blend || 'add') === k ? 'selected' : ''}>${esc(b.label)}</option>`).join('')}</select></label>` : ''}
              ${r.targets.some(t => S.show.groups.has(t)) && !eff.use.includes('vocal') && !eff.dmx ? `<label title="How xLights lays the effect over a group (its Render Style): Default uses the group's own layout from xLights' Layout tab, Per Preview draws one picture across the yard, Per Model runs the effect on each prop on its own, Overlay shows every prop exactly the same picture">Render style <select class="gstyle">${(() => { const st = groupStyleOf(r, eff); return [['default', 'Default (group layout)'], ['across', 'Per Preview (across the yard)'], ['each', 'Per Model (each prop on its own)'], ['same', 'Overlay (every prop the same)']].map(([v, l]) => `<option value="${v}" ${st === v ? 'selected' : ''}>${l}</option>`).join(''); })()}</select></label>` : ''}
              <span class="row-btns"><button type="button" class="btn small dup" title="Duplicate">Duplicate</button><button type="button" class="btn small del" title="Remove">Remove</button></span>
            </div>
            </div>`;

        // the one-line view: open/close, solo, mute; hovering shows its props on the house
        // Open/close in place: no full redraw, so it cannot be undone by anything else
        // the redraw does.
        const flip = () => {
            const nowOpen = !S.rowOpen.has(r.id);
            if (nowOpen) S.rowOpen.add(r.id); else S.rowOpen.delete(r.id);
            el.querySelector('.row-detail').hidden = !nowOpen;
            el.classList.toggle('open', nowOpen);
            const tw = el.querySelector('.rtw');
            tw.textContent = nowOpen ? '▾' : '▸';
            tw.setAttribute('aria-expanded', String(nowOpen));
            tw.title = nowOpen ? 'Hide settings' : 'Show settings';
        };
        el.querySelector('.rtw').addEventListener('click', flip);
        el.querySelector('.rkeep').addEventListener('change', e => {
            const keep = !e.target.checked;
            commit(() => { if (keep) r.keep = true; else delete r.keep; }, { render: false });
            el.classList.toggle('kept', keep);
        });
        el.querySelector('.rl-text').addEventListener('click', flip);
        el.querySelectorAll('.pal').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); openPalette(b, r, c); }));
        const rr = el.querySelector('.rrnd');
        if (rr) rr.addEventListener('click', () => randomizeRow(r, c));
        const rb = el.querySelector('.rback');
        if (rb) rb.addEventListener('click', () => rowBack(r, c));
        el.querySelector('.solo').addEventListener('click', () => { if (soloed) S.solo.delete(r.id); else S.solo.add(r.id); renderPlan(); regenerate(); });
        el.querySelector('.mute').addEventListener('click', () => { if (muted) S.mute.delete(r.id); else S.mute.add(r.id); renderPlan(); regenerate(); });
        el.addEventListener('mouseenter', () => setHighlight(r.targets));
        el.addEventListener('mouseleave', () => setHighlight(null));

        const opts = el.querySelector('.opts');
        for (const [k, def] of Object.entries(eff.options)) {
            const val = r.options[k] ?? def;
            if (k === 'face') {
                const m = r.targets.map(t => S.show.models.get(t)).find(mm => mm && mm.faces.length);
                const faces = m ? m.faces.map(f => f.name) : [];
                if (!faces.length) continue;
                opts.insertAdjacentHTML('beforeend', `<label>${LABELS[k]} <select data-k="${k}">${faces.map(f => `<option ${f === val ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>`);
            } else if (eff.dynChoices && eff.dynChoices[k]) {
                const list = dynChoices(eff.dynChoices[k], r);
                const lab = (eff.labels && eff.labels[k]) || k;
                if (!list.length) { opts.insertAdjacentHTML('beforeend', `<label>${esc(lab)} <span class="muted small">(none on these props)</span></label>`); continue; }
                const cur = list.includes(val) ? val : list[0];
                if (cur !== val) r.options[k] = cur;
                opts.insertAdjacentHTML('beforeend', `<label>${esc(lab)} <select data-k="${k}" data-text="1">${list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`);
            } else if (eff.choices && eff.choices[k]) {
                opts.insertAdjacentHTML('beforeend', `<label title="${esc((eff.tips && eff.tips[k]) || '')}">${(eff.labels && eff.labels[k]) || LABELS[k] || k} <select data-k="${k}" data-text="1">${eff.choices[k].map(x => `<option ${x === val ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`);
            } else if (eff.kinds && eff.kinds[k] === 'b') {
                opts.insertAdjacentHTML('beforeend', `<label class="chk" title="${esc((eff.tips && eff.tips[k]) || '')}"><input type="checkbox" data-k="${k}" data-bool="1" ${+val || val === true ? 'checked' : ''}> ${esc(((eff.labels && eff.labels[k]) || k).replace(' (0/1)', ''))}</label>`);
            } else if (eff.kinds && eff.kinds[k] === 'file') {
                opts.insertAdjacentHTML('beforeend', `<label class="wide-opt">${esc((eff.labels && eff.labels[k]) || k)} <input type="text" data-k="${k}" data-text="1" value="${esc(val)}" placeholder="path in your show folder" spellcheck="false"> <button type="button" class="btn tiny pickfile" data-k="${k}" title="Choose a file from your show folder">Choose…</button></label>`);
            } else if (eff.kinds && eff.kinds[k] === 's') {
                opts.insertAdjacentHTML('beforeend', `<label class="wide-opt" title="${esc((eff.tips && eff.tips[k]) || '')}">${esc((eff.labels && eff.labels[k]) || k)} <input type="text" data-k="${k}" data-text="1" value="${esc(val)}" spellcheck="false"></label>`);
            } else {
                const label = k === 'size' && eff.id === 'lyrictext' ? 'Text size' : ((eff.labels && eff.labels[k]) || LABELS[k] || k);
                const rg = eff.ranges && eff.ranges[k];
                opts.insertAdjacentHTML('beforeend', `<label title="${esc((eff.tips && eff.tips[k]) || '')}">${label} <input type="number" data-k="${k}" value="${val}" step="${typeof def === 'number' && def % 1 !== 0 ? 0.1 : 1}"${rg && rg[0] != null ? ` min="${rg[0]}"` : ''}${rg && rg[1] != null ? ` max="${rg[1]}"` : ''}></label>`);
            }
        }
        if (eff.needsFace && !haveWords) opts.insertAdjacentHTML('beforeend', '<span class="hint">The face sings along with the words: find them first in <b>1. Song &amp; words</b>.</span>');
        el.querySelector('.pick').addEventListener('click', () => openPicker(r, 'targets', 'Choose lights'));
        el.querySelector('.trig').addEventListener('change', e => commit(() => {
            r.trigger = e.target.value;
            const list = effectsFor(r.trigger, r.targets);
            if (!list.some(x => x.id === r.effect)) { r.effect = list[0].id; r.options = {}; }
        }));
        el.querySelector('.eff').addEventListener('change', e => commit(() => { r.effect = e.target.value; r.options = {}; delete r.perModel; }));
        el.querySelector('.scheme').addEventListener('change', e => commit(() => {
            r.scheme = e.target.value;
            const s = Effects.SCHEMES.find(x => x.id === r.scheme);
            if (s) r.colors = s.colors.slice();
            if (c !== S.plan.whole) { c.colors = partColoursFromRows(c); delete c.scheme; }
        }));
        el.querySelectorAll('input[type=color]').forEach(inp => {
            inp.addEventListener('input', e => {
                beginEdit();
                r.colors[+e.target.dataset.i] = e.target.value.toUpperCase();
                r.scheme = 'custom';
                el.querySelector('.scheme').value = 'custom';
                regenerate();
            });
            inp.addEventListener('change', () => { if (c !== S.plan.whole) { c.colors = partColoursFromRows(c); delete c.scheme; } endEdit(); renderPlan(); });
        });
        const addc = el.querySelector('.addc');
        if (addc) addc.addEventListener('click', () => commit(() => { r.colors.push('#FFFFFF'); r.scheme = 'custom'; }));
        const delc = el.querySelector('.delc');
        if (delc) delc.addEventListener('click', () => commit(() => { r.colors.pop(); r.scheme = 'custom'; }));
        opts.querySelectorAll('[data-k]').forEach(inp => inp.addEventListener('change', e => commit(() => {
            const k = e.target.dataset.k;
            r.options[k] = e.target.dataset.bool ? (e.target.checked ? 1 : 0) : e.target.dataset.text || e.target.tagName === 'SELECT' && isNaN(+e.target.value) ? e.target.value : e.target.tagName === 'SELECT' ? e.target.value : parseFloat(e.target.value);
        }, { render: !!(eff.dynChoices && eff.dynChoices[e.target.dataset.k] === 'states') })));
        opts.querySelectorAll('.pickfile').forEach(b => b.addEventListener('click', () => chooseShowFile(eff.fileTypes ? eff.fileTypes[b.dataset.k] : null, path => commit(() => { r.options[b.dataset.k] = path; }))));
        el.querySelector('.del').addEventListener('click', () => commit(() => { c.rows = c.rows.filter(x => x !== r); }));
        el.querySelector('.dup').addEventListener('click', () => commit(() => { c.rows.splice(c.rows.indexOf(r) + 1, 0, Sequencer.cloneRows([r])[0]); }));
        const lvl = el.querySelector('.lvl');
        if (lvl) lvl.addEventListener('change', () => commit(() => {
            const v = Math.max(0, Math.min(100, parseFloat(lvl.value) || 0));
            if (v === 100) delete r.level; else r.level = v;
        }));
        const setBars = () => commit(() => {
            const f = parseInt(el.querySelector('.bfrom').value, 10), t = parseInt(el.querySelector('.bto').value, 10);
            if (!(f > 1) && !(t > 0)) { delete r.bars; return; }
            const b0 = f > 1 ? f - 1 : 0, b1 = t > 0 ? Math.max(b0 + 1, t) : 9999;
            r.bars = [b0, b1];
        });
        el.querySelector('.bfrom').addEventListener('change', setBars);
        el.querySelector('.bto').addEventListener('change', setBars);
        const efade = el.querySelector('.efade');
        if (efade) efade.addEventListener('change', () => commit(() => {
            const v = Math.max(0, parseFloat(efade.value) || 0);
            if (v) r.endFade = v; else delete r.endFade;
        }, { render: false }));
        const gs = el.querySelector('.gstyle');
        if (gs) gs.addEventListener('change', () => commit(() => {
            delete r.overlay; delete r.perModel; delete r.buffer;
            if (gs.value === 'same') r.overlay = true;
            else if (gs.value === 'default') r.buffer = 'default';
            else r.perModel = gs.value === 'each';
        }, { render: false }));
        for (const [cls, key] of [['.sin', 'softIn'], ['.sout', 'softOut']]) {
            const inp = el.querySelector(cls);
            if (inp) inp.addEventListener('change', () => commit(() => {
                const v = Math.max(0, parseFloat(inp.value) || 0);
                if (v) r[key] = v; else delete r[key];
            }, { render: false }));
        }
        const setOpt = (cls, key, read) => {
            const inp = el.querySelector(cls);
            if (inp) inp.addEventListener('change', () => commit(() => { const v = read(inp); if (v) r[key] = v; else delete r[key]; }, { render: cls === '.chop' }));
        };
        setOpt('.chop', 'chop', i => i.value);
        setOpt('.alt', 'alt', i => i.value);
        setOpt('.spk', 'sparkles', i => Math.max(0, Math.min(200, parseFloat(i.value) || 0)));
        setOpt('.mspk', 'musicSparkles', i => i.checked);
        setOpt('.intr', 'inTr', i => i.value);
        setOpt('.outtr', 'outTr', i => i.value);
        setOpt('.spin', 'spin', i => Math.max(0, Math.min(20, parseFloat(i.value) || 0)));
        const bl = el.querySelector('.blend');
        if (bl) bl.addEventListener('change', () => commit(() => { if (bl.value === 'add') delete r.blend; else r.blend = bl.value; }));
        return el;
    }

    $('expandAll').addEventListener('click', () => {
        const song = XLWeb.song();
        if (!song) return;
        S.open = new Set(['whole', ...song.sections.map(s => s.id)]);
        saveOpen();
        renderPlan();
    });
    $('collapseAll').addEventListener('click', () => { S.open = new Set(); saveOpen(); renderPlan(); });
    $('goSection').addEventListener('change', e => { if (e.target.value) goToSection(e.target.value); e.target.value = ''; });
    $('ideaScheme').addEventListener('change', e => { S.plan.ideaScheme = e.target.value; savePlan(); });
    $('ideaFeel').addEventListener('change', e => { S.plan.ideaFeel = e.target.value; savePlan(); });
    $('ideaIntensity').addEventListener('change', e => { S.plan.ideaIntensity = e.target.value; savePlan(); });
    $('ideaVariety').addEventListener('change', e => { S.plan.ideaVariety = e.target.value; savePlan(); drawVocab(); });
    // A profile built from someone's own sequences is meant to look like them: Familiar.
    const ideaVariety = () => S.plan.ideaVariety || (EffectPrefs.current().about ? 'familiar' : 'mixed');
    // The effects this song drew (Variety), per kind of prop in the show.
    function drawVocab() {
        const el = $('ideaVocab');
        if (!el) return;
        const v = S.plan.vocab;
        if (!v || !S.show || ideaVariety() === 'familiar') { el.textContent = ideaVariety() === 'familiar' ? 'Every song uses the same odds.' : 'Suggest a plan to give this song its own effects.'; return; }
        const kinds = [...Ideas.candidates(S.show).keys()].filter(k => v.steady[k]);
        const name = id => (Effects.get(id) || { label: id }).label.replace(/ \(.*\)$/, '');
        el.textContent = kinds.length ? 'This song: ' + kinds.map(k => `${Ideas.CLASS_LABELS[k] || k} – ${v.steady[k].map(name).join(', ')}`).join(' · ') : '';
    }
    // the effects of the last songs made in this browser, so the next song draws away from them
    const RECENT = 'xlweb-recent-vocab';
    const recentVocab = song => { try { return (JSON.parse(localStorage.getItem(RECENT)) || []).filter(r => r.song !== song.fileName).slice(0, 5); } catch (e) { return []; } };
    function rememberVocab(song, vocab) {
        if (!vocab) return;
        try {
            const list = recentVocab(song);
            list.unshift({ song: song.fileName, steady: vocab.steady, hits: vocab.hits });
            localStorage.setItem(RECENT, JSON.stringify(list.slice(0, 5)));
        } catch (e) { /* storage blocked */ }
    }
    const ideaMood = () => ({
        feel: S.plan.ideaFeel || 'auto',
        intensity: (Ideas.INTENSITIES.find(x => x.id === (S.plan.ideaIntensity || 'auto')) || {}).value ?? null,
        exclude: S.plan.ideaExclude || [],
        mix: S.plan.ideaMix || null,
        matrixWords: !!S.plan.ideaMatrixWords,
        mhParts: S.plan.mh && Array.isArray(S.plan.mh.parts) ? S.plan.mh.parts : null,
        phrased: S.plan.ideaPhrased !== false,
        fx: EffectPrefs.current(),
        vocab: ideaVariety() !== 'familiar' && S.plan.vocab || null,
    });
    // "Arches was left out…": kinds of prop the effect choices give no effect
    function skippedNote() {
        const s = Ideas.takeSkipped();
        if (!s.length) return '';
        return ` ${s.map(c => Ideas.CLASS_LABELS[c] || c).join(', ')} ${s.length > 1 ? 'were' : 'was'} left out: no effect is switched on for ${s.length > 1 ? 'them' : 'it'} in Effects for props.`;
    }
    $('ideaMatrixWords').addEventListener('change', e => { S.plan.ideaMatrixWords = e.target.checked; savePlan(); });
    $('ideaPhrased').addEventListener('change', e => { S.plan.ideaPhrased = e.target.checked; savePlan(); });
    $('ideaAlike').addEventListener('change', e => { S.plan.ideaAlike = e.target.checked; savePlan(); });

    // Idea settings fold away to save room; remembered in this browser.
    try { $('ideaSettings').open = localStorage.getItem('xlweb-ideasettings') !== '0'; } catch (e) { $('ideaSettings').open = true; }
    $('ideaSettings').addEventListener('toggle', () => { try { localStorage.setItem('xlweb-ideasettings', $('ideaSettings').open ? '1' : '0'); } catch (e) { /* storage blocked */ } });

    // Only the part that's playing: the list shows just that part, opened, and
    // follows the song. A change made while typing waits until the field is left.
    try { S.onlyNow = localStorage.getItem('xlweb-onlynow') === '1'; } catch (e) { S.onlyNow = false; }
    $('onlyNow').addEventListener('change', e => {
        S.onlyNow = e.target.checked;
        try { localStorage.setItem('xlweb-onlynow', S.onlyNow ? '1' : '0'); } catch (err) { /* storage blocked */ }
        renderPlan();
    });
    $('plan').addEventListener('focusout', () => { if (S.planStale) setTimeout(() => { if (S.planStale && !planBusy()) { S.planStale = false; renderPlan(); } }, 0); });

    // ---------- prop mix ----------

    const mixDlg = $('mixDlg');
    const MIX_LABEL = { never: 'Never', less: 'Less', normal: 'Normal', more: 'More', always: 'Always' };

    function mixData() {
        S.plan.ideaMix = S.plan.ideaMix || { extras: [], levels: {} };
        S.plan.ideaMix.extras = S.plan.ideaMix.extras || [];
        S.plan.ideaMix.levels = S.plan.ideaMix.levels || {};
        return S.plan.ideaMix;
    }

    function drawMix() {
        const song = XLWeb.song();
        const mix = mixData();
        const kinds = [...new Set(song.sections.map(s => Sequencer.kindOf(s.name)))];
        const excluded = new Set();
        const entries = Ideas.mixEntries(S.show, excluded, mix);
        const cell = (key, col) => {
            const l = mix.levels[key] || {};
            const v = l[col] || (col === '*' ? 'normal' : '');
            const opts = (col === '*' ? [] : [['', '·']]).concat(Ideas.LEVELS.map(x => [x, MIX_LABEL[x]]));
            const shown = v || l['*'] || 'normal';
            return `<td><select class="mix-sel lv-${shown}${v ? '' : ' inherit'}" data-key="${esc(key)}" data-col="${esc(col)}" aria-label="${esc(col === '*' ? 'every part' : col)}">${opts.map(([val, lab]) => `<option value="${val}" ${val === v ? 'selected' : ''}>${lab}</option>`).join('')}</select></td>`;
        };
        $('mixTable').innerHTML = `<thead><tr><th>Prop</th><th>Every part</th>${kinds.map(k => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>` +
            entries.map(e => `<tr><th class="mix-prop" title="${esc(e.targets.join(', '))}">${esc(e.label)}${e.extra ? ` <button type="button" class="btn tiny mix-del" data-t="${esc(e.targets[0])}" title="Take this prop back out of the prop mix (it isn't deleted from your show)">Remove</button>` : ''}<span class="muted small">${e.extra ? 'added by you' : esc(e.targets.length > 1 ? `${e.targets.length} models` : e.targets[0])}${e.hiddenByDefault ? ' · only if set' : ''}</span></th>${cell(e.key, '*')}${kinds.map(k => cell(e.key, k)).join('')}</tr>`).join('') + '</tbody>';
        $('mixTable').querySelectorAll('.mix-sel').forEach(sel => sel.addEventListener('change', () => {
            commit(() => {
                const m = mixData();
                const l = m.levels[sel.dataset.key] = m.levels[sel.dataset.key] || {};
                if (sel.value && !(sel.dataset.col === '*' && sel.value === 'normal')) l[sel.dataset.col] = sel.value;
                else delete l[sel.dataset.col];
                if (!Object.keys(l).length) delete m.levels[sel.dataset.key];
            }, { render: false });
            drawMix();
            renderMixNote();
        }));
        $('mixTable').querySelectorAll('.mix-del').forEach(b => b.addEventListener('click', () => {
            commit(() => {
                const m = mixData();
                m.extras = m.extras.filter(t => t !== b.dataset.t);
                delete m.levels['target:' + b.dataset.t];
            }, { render: false });
            drawMix();
            renderMixNote();
        }));
    }

    function renderMixNote() {
        const mix = S.plan && S.plan.ideaMix;
        const n = mix ? Object.keys(mix.levels || {}).length : 0;
        $('mixBtn').classList.toggle('on', n > 0);
        $('mixBtn').textContent = n ? `Prop mix (${n} set)…` : 'Prop mix…';
    }

    $('mixBtn').addEventListener('click', () => { drawMix(); mixDlg.showModal(); });

    // ---------- prop types: what a prop is, when its name doesn't say ----------

    const typesKey = () => 'xlweb-proptypes:' + (S.show ? S.show.folderName : '');
    function loadPropTypes() {
        let v = {};
        try { v = JSON.parse(localStorage.getItem(typesKey()) || '{}') || {}; } catch (e) { v = {}; }
        S.show.propTypes = v;
        markTypesBtn();
    }
    function savePropTypes() {
        try { localStorage.setItem(typesKey(), JSON.stringify(S.show.propTypes || {})); } catch (e) { /* storage blocked */ }
        markTypesBtn();
    }
    function markTypesBtn() {
        const n = Object.keys((S.show && S.show.propTypes) || {}).length;
        $('typesBtn').textContent = n ? `Prop types (${n} set)…` : 'Prop types…';
    }
    const TYPE_CHOICES = ['megatree', 'minitree', 'arch', 'cane', 'spinner', 'wreath', 'snowflake', 'star', 'matrix', 'cross', 'peace', 'window', 'flood', 'roof', 'generic', 'skip'];
    function drawTypes() {
        const sh = S.show;
        const find = $('typesFind').value.trim().toLowerCase();
        const onlyUnknown = $('typesUnknown').checked;
        const label = c => Ideas.CLASS_LABELS[c] || c;
        const row = (name, kind, shown = name, sub = false) => {
            const guess = Ideas.guessClass(sh, name);
            if (guess === 'face') return '';
            const set = sh.propTypes[name] || '';
            if (onlyUnknown && guess !== 'generic' && !set) return '';
            if (find && !name.toLowerCase().includes(find)) return '';
            return `<tr${sub ? ' class="sub"' : ''}><td>${esc(shown)}<div class="muted small">${esc(kind)}</div></td><td><select data-name="${esc(name)}">
                <option value="">Guess: ${esc(label(guess))}</option>
                ${TYPE_CHOICES.map(c => `<option value="${c}" ${set === c ? 'selected' : ''}>${esc(label(c))}</option>`).join('')}
            </select></td></tr>`;
        };
        const groups = [...sh.groups.keys()].map(g => row(g, `group of ${Show.resolveTarget(sh, g).length.toLocaleString()} lights`)).join('');
        // each prop, then its submodels (a part can be a different kind: "MiniTree1/Star")
        const models = [...sh.models.values()].filter(m => Ideas.inUse(m, sh)).map(m => row(m.name, `${m.type}, ${m.nodes.length.toLocaleString()} lights`) +
            m.submodels.filter(s => s.nodes.length).map(s => row(m.name + '/' + s.name, `part of ${m.name}, ${s.nodes.length.toLocaleString()} lights`, s.name, true)).join('')).join('');
        $('typesTable').innerHTML = (groups ? `<tr><th colspan="2">Groups</th></tr>${groups}` : '') + (models ? `<tr><th colspan="2">Props</th></tr>${models}` : '') ||
            '<tr><td class="muted">Nothing to show.</td></tr>';
        $('typesTable').querySelectorAll('select').forEach(sel => sel.addEventListener('change', () => {
            if (sel.value) sh.propTypes[sel.dataset.name] = sel.value; else delete sh.propTypes[sel.dataset.name];
            savePropTypes();
        }));
    }
    $('typesBtn').addEventListener('click', () => {
        if (!S.show) return;
        const unknown = [...S.show.models.values()].some(m => Ideas.guessClass(S.show, m.name) === 'generic');
        $('typesUnknown').checked = unknown && !Object.keys(S.show.propTypes || {}).length;
        drawTypes();
        $('typesDlg').showModal();
    });
    $('typesFind').addEventListener('input', drawTypes);
    $('typesUnknown').addEventListener('change', drawTypes);
    $('typesReset').addEventListener('click', () => { S.show.propTypes = {}; savePropTypes(); drawTypes(); });
    $('typesDlg').addEventListener('close', () => renderMixNote());
    $('mixReset').addEventListener('click', () => {
        commit(() => { mixData().levels = {}; }, { render: false });
        drawMix();
        renderMixNote();
    });
    // "+ Add a model or group": the picker fills the mix's extra rows
    $('mixAdd').addEventListener('click', () => {
        mixDlg.close();
        openPicker(mixData(), 'extras', 'Add props or groups to the prop mix');
        S.reopenMix = true;
    });
    $('ideaExcludeBtn').addEventListener('click', () => openPicker(S.plan, 'ideaExclude', 'Leave these out of ideas'));
    function renderExclude() {
        const ex = (S.plan && S.plan.ideaExclude) || [];
        $('ideaExcludeTxt').textContent = ex.length ? `Leaving out: ${ex.slice(0, 3).join(', ')}${ex.length > 3 ? ` +${ex.length - 3}` : ''}` : '';
        $('ideaExcludeBtn').classList.toggle('on', ex.length > 0);
    }

    // ---------- choosing lights ----------

    let pick = null;       // { obj, key }
    const dlg = $('picker');

    function openPicker(obj, key, title) {
        obj[key] = obj[key] || [];
        pick = { obj, key, before: snapshot(), effect: key === 'targets' ? obj.effect : null };
        dlg.querySelector('h2').textContent = title || 'Choose lights';
        $('pickSearch').value = '';
        fillPicker();
        dlg.showModal();
        $('pickSearch').focus();
    }

    function nodeCount(name) {
        const m = S.show.models.get(name);
        return m ? m.nodes.length : Show.resolveTarget(S.show, name).length;
    }

    function fillPicker() {
        const q = $('pickSearch').value.trim().toLowerCase();
        const list = pick.obj[pick.key];
        const sel = new Set(list);
        const match = n => !q || n.toLowerCase().includes(q);
        const item = (name, label, count, extra = '') => `<label class="pick-item${extra}"><input type="checkbox" value="${esc(name)}" ${sel.has(name) ? 'checked' : ''}> <span>${esc(label)}</span> <em>${count}</em></label>`;
        const groups = [...S.show.groups.keys()].filter(match).sort((a, b) => a.localeCompare(b));
        $('pickGroups').innerHTML = groups.map(g => item(g, g, S.show.groups.get(g).members.length + ' items')).join('') || '<p class="muted">None</p>';
        const needFace = pick.effect && Effects.get(pick.effect)?.needsFace;
        const models = [...S.show.models.values()].filter(m => match(m.name) || m.submodels.some(s => match(s.name))).filter(m => !needFace || m.faces.length).sort((a, b) => a.name.localeCompare(b.name));
        $('pickModels').innerHTML = models.map(m => {
            const subs = m.submodels.filter(s => s.nodes.length && (match(m.name) || match(s.name)));
            const open = (q && subs.some(s => match(s.name))) || subs.some(s => sel.has(m.name + '/' + s.name));
            return `<div class="pick-model">${subs.length ? `<button type="button" class="tw" aria-expanded="${open}">${open ? '▾' : '▸'}</button>` : '<span class="tw"></span>'}${item(m.name, m.name, m.nodes.length + ' lights' + (m.faces.length ? ' · face' : ''))}
                ${subs.length ? `<div class="pick-subs" ${open ? '' : 'hidden'}>${subs.map(s => item(m.name + '/' + s.name, s.name, s.nodes.length + ' lights', ' sub')).join('')}</div>` : ''}</div>`;
        }).join('') || '<p class="muted">None</p>';
        dlg.querySelectorAll('.tw[aria-expanded]').forEach(b => b.addEventListener('click', () => {
            const subs = b.parentElement.querySelector('.pick-subs');
            subs.hidden = !subs.hidden;
            b.textContent = subs.hidden ? '▸' : '▾';
            b.setAttribute('aria-expanded', String(!subs.hidden));
        }));
        dlg.querySelectorAll('.pick-item input').forEach(cb => cb.addEventListener('change', () => {
            const arr = pick.obj[pick.key];
            if (cb.checked) { if (!arr.includes(cb.value)) arr.push(cb.value); }
            else pick.obj[pick.key] = arr.filter(t => t !== cb.value);
            updatePickCount();
            if (pick.key === 'ideaExclude') renderExclude();
            regenerate();
        }));
        updatePickCount();
    }

    function updatePickCount() {
        const arr = pick.obj[pick.key];
        const n = arr.length;
        $('pickCount').textContent = n ? `${n} chosen: ${arr.slice(0, 4).join(', ')}${n > 4 ? '…' : ''}` : 'Nothing chosen yet';
    }

    $('pickSearch').addEventListener('input', fillPicker);
    dlg.addEventListener('close', () => {
        if (pick && pick.before !== snapshot()) { S.history.push(pick.before); S.future = []; document.dispatchEvent(new CustomEvent('xl:changed')); }
        pick = null;
        renderPlan();
        regenerate();
        if (S.reopenMix) { S.reopenMix = false; drawMix(); mixDlg.showModal(); }
    });

    // ---------- copying a section's lights to others ----------

    const copyDlg = $('copyDlg');
    let copyFrom = null;

    function openCopy(sec) {
        copyFrom = sec;
        const song = XLWeb.song();
        const others = song.sections.filter(s => s.id !== sec.id);
        const kinds = [...new Set(others.map(s => Sequencer.kindOf(s.name)))];
        $('copyTitle').textContent = `Copy the lights of "${sec.name}" to…`;
        $('copyQuick').innerHTML = kinds.map(k => `<button type="button" class="btn tiny" data-k="${esc(k)}">All ${esc(k)}</button>`).join('') + '<button type="button" class="btn tiny" data-k="*">Every section</button><button type="button" class="btn tiny" data-k="">None</button>';
        $('copyList').innerHTML = others.map(s => {
            const n = (S.plan.sections[s.id] || { rows: [] }).rows.length;
            return `<label class="pick-item"><input type="checkbox" value="${s.id}" data-k="${esc(Sequencer.kindOf(s.name))}"> <span>${esc(s.name)}</span> <em>${fmt(s.s)} · ${n ? n + ' light rows now' : 'empty'}</em></label>`;
        }).join('');
        $('copyQuick').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
            copyDlg.querySelectorAll('#copyList input').forEach(cb => { cb.checked = b.dataset.k === '*' || (b.dataset.k !== '' && cb.dataset.k === b.dataset.k); });
        }));
        copyDlg.showModal();
    }

    $('copyGo').addEventListener('click', () => {
        const ids = [...copyDlg.querySelectorAll('#copyList input:checked')].map(cb => cb.value);
        const mode = copyDlg.querySelector('input[name=copyMode]:checked').value;
        copyDlg.close();
        if (!ids.length || !copyFrom) return;
        const src = container(copyFrom.id);
        commit(() => {
            for (const id of ids) {
                const dst = container(id);
                const rows = Sequencer.cloneRows(src.rows);
                const song = XLWeb.song();
                const dsec = song.sections.find(s => s.id === id);
                const shift = dsec ? Math.round((dsec.s - copyFrom.s) * 1000) : 0;
                for (const r of rows) if (r.trigger === 'fixed' && r.xl) r.xl = { ...r.xl, items: r.xl.items.map(it => ({ ...it, s: it.s + shift, e: it.e + shift })) };
                dst.rows = mode === 'add' ? dst.rows.concat(rows) : rows;
                if (mode !== 'add') dst.pool = src.pool.slice();
            }
        });
        const song = XLWeb.song();
        setPlanStatus(`Copied "${copyFrom.name}" to ${ids.map(id => song.sections.find(s => s.id === id).name).join(', ')}. Each copy can now be changed on its own.`);
    });
    $('copyCancel').addEventListener('click', () => copyDlg.close());

    // ---------- one row: its own 🎲, a way back, and colors from the palettes ----------

    // What a row was before each of its 🎲 presses (newest last), so ↶ can take
    // back just that row. Plain Undo works too; this only reaches one row.
    const rowBefore = new Map();
    const rowJson = r => JSON.stringify({ ...r, id: undefined });
    function rowBackable(r) {
        const st = rowBefore.get(r.id);
        // a step that Undo has already taken back is no step at all
        while (st && st.length && st[st.length - 1] === rowJson(r)) st.pop();
        return !!(st && st.length);
    }
    function sectionOf(c) {
        const song = XLWeb.song();
        if (c === S.plan.whole) return { id: 'whole', name: 'Whole song', s: 0, e: song.model.duration };
        const id = Object.keys(S.plan.sections).find(k => S.plan.sections[k] === c);
        return song.sections.find(s => s.id === id);
    }
    function randomizeRow(r, c) {
        const song = XLWeb.song(), sec = sectionOf(c);
        if (!song || !sec) return;
        const mood = ideaMood();
        const allowed = new Set(effectsFor(r.trigger, r.targets).filter(e => e.random !== false).map(e => e.id));
        const idea = Ideas.rowIdea(r, sec, song, S.show, { seed: Math.floor(Math.random() * 2 ** 31), scheme: partScheme(c) || ideaScheme(), feel: mood.feel, intensity: c.loud != null ? c.loud / 100 : mood.intensity, fx: mood.fx, allowed });
        if (!idea) { setPlanStatus(`No other effects are switched on for these lights. Turn more on in 🎛 Effects for props.`); return; }
        const st = rowBefore.get(r.id) || [];
        st.push(rowJson(r));
        if (st.length > 30) st.shift();
        rowBefore.set(r.id, st);
        commit(() => {
            if (idea.effect !== r.effect) delete r.perModel;
            Object.assign(r, idea);
        });
        setPlanStatus(`${r.targets.slice(0, 3).join(', ')}${r.targets.length > 3 ? ' …' : ''}: ${Effects.get(r.effect).label}. Press 🎲 again for another, or ↶ to go back.`);
    }
    function rowBack(r, c) {
        const st = rowBefore.get(r.id);
        if (!st || !st.length) return;
        const prev = JSON.parse(st.pop());
        commit(() => {
            for (const k of Object.keys(r)) if (k !== 'id') delete r[k];
            Object.assign(r, prev, { id: r.id });
        });
        setPlanStatus('That row is back to how it was.');
    }

    // Colors for a row from a little palette box: your color schemes (all of a
    // row's colors at once) or single colors for the color you pick.
    const PAL_COLORS = ['#FF0000', '#FF4000', '#FF8000', '#FFB000', '#FFFF00', '#80FF00', '#00FF00', '#00FF80', '#00FFFF', '#0080FF', '#0000FF', '#4000FF',
        '#8000FF', '#FF00FF', '#FF0080', '#FF8080', '#FFFFFF', '#FFE6B4', '#FFC864', '#C0C0C0', '#808080', '#804000', '#008040', '#000080'];
    let pal = null;   // { el, r, c, slot }
    function closePalette() {
        if (!pal) return;
        pal.el.remove();
        pal = null;
        document.removeEventListener('pointerdown', palOutside, true);
        document.removeEventListener('keydown', palKey, true);
    }
    const palOutside = e => { if (pal && !pal.el.contains(e.target) && !e.target.closest('.pal')) closePalette(); };
    const palKey = e => { if (e.key === 'Escape') { e.stopPropagation(); closePalette(); } };
    function setRowColors(r, c, colors) {
        commit(() => {
            r.colors = colors;
            const s = Effects.SCHEMES.find(x => x.colors.join() === colors.join());
            r.scheme = s ? s.id : 'custom';
            if (c !== S.plan.whole) { c.colors = partColoursFromRows(c); delete c.scheme; }
        });
    }
    function drawPalette() {
        const { el, r, c } = pal;
        const slot = Math.min(pal.slot, r.colors.length);
        const used = c ? partColoursFromRows(c).filter(x => !PAL_COLORS.includes(x)) : [];
        const sw = (col, cls, extra = '') => `<button type="button" class="${cls}" style="background:${col}" data-col="${col}" title="${col}" ${extra}></button>`;
        el.innerHTML = `
            <div class="pal-head"><b>Colors</b> <button type="button" class="link pal-x" title="Close">✕</button></div>
            <div class="pal-slots"><span class="muted small">Change:</span> ${r.colors.map((col, i) => `<button type="button" class="pal-slot${i === slot ? ' on' : ''}" data-i="${i}" style="background:${col}" title="Color ${i + 1}: pick it, then a color below"></button>`).join('')}${r.colors.length < 6 ? `<button type="button" class="pal-slot add${slot === r.colors.length ? ' on' : ''}" data-i="${r.colors.length}" title="Add a color">+</button>` : ''}${r.colors.length > 1 ? '<button type="button" class="btn tiny pal-del" title="Remove the color picked above">−</button>' : ''}</div>
            <div class="pal-grid">${PAL_COLORS.map(col => sw(col, 'pal-c')).join('')}</div>
            ${used.length ? `<div class="muted small">In this part</div><div class="pal-grid">${used.map(col => sw(col, 'pal-c')).join('')}</div>` : ''}
            <div class="muted small">Your palettes <span class="muted">(all colors at once)</span></div>
            <div class="pal-schemes">${Effects.SCHEMES.map(s => `<button type="button" class="pal-scheme${s.colors.join() === r.colors.join() ? ' on' : ''}" data-s="${s.id}"><span class="rl-sw">${s.colors.map(col => `<i style="background:${col}"></i>`).join('')}</span> ${esc(s.label)}</button>`).join('')}</div>`;
        el.querySelector('.pal-x').addEventListener('click', closePalette);
        el.querySelectorAll('.pal-slot').forEach(b => b.addEventListener('click', () => { pal.slot = +b.dataset.i; drawPalette(); }));
        const del = el.querySelector('.pal-del');
        if (del) del.addEventListener('click', () => {
            const i = Math.min(slot, r.colors.length - 1);
            setRowColors(r, c, r.colors.filter((_, k) => k !== i));
            pal.slot = Math.max(0, i - 1);
            drawPalette();
        });
        el.querySelectorAll('.pal-c').forEach(b => b.addEventListener('click', () => {
            const cols = r.colors.slice();
            cols[slot] = b.dataset.col;
            setRowColors(r, c, cols);
            // straight on to the next color, so a pair is two clicks
            pal.slot = Math.min(slot + 1, r.colors.length - 1);
            drawPalette();
        }));
        el.querySelectorAll('.pal-scheme').forEach(b => b.addEventListener('click', () => {
            const s = Effects.SCHEMES.find(x => x.id === b.dataset.s);
            if (s) setRowColors(r, c, s.colors.slice());
            closePalette();
        }));
    }
    function openPalette(anchor, r, c) {
        const again = pal && pal.r === r;
        closePalette();
        if (again) return;
        const el = document.createElement('div');
        el.className = 'pal-pop';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', 'Colors for this row');
        document.body.appendChild(el);
        pal = { el, r, c, slot: 0 };
        drawPalette();
        const a = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
        const x = Math.max(8, Math.min(a.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - w - 8));
        const below = a.bottom + h + 8 < window.innerHeight;
        el.style.left = x + 'px';
        el.style.top = (below ? a.bottom + 4 : Math.max(8, a.top - h - 4)) + window.scrollY + 'px';
        document.addEventListener('pointerdown', palOutside, true);
        document.addEventListener('keydown', palKey, true);
    }

    // ---------- ideas ----------

    const ideaScheme = () => Effects.SCHEMES.find(x => x.id === (S.plan.ideaScheme || 'christmas')) || Effects.SCHEMES[0];

    // A part's own colours (chosen with its 🎨, or edited by hand in its rows) win
    // over the palette in Idea settings when that part gets a new idea.
    function partScheme(c) {
        if (!c) return null;
        if (Array.isArray(c.colors) && c.colors.length) return { id: 'custom', label: 'This part', colors: c.colors.slice() };
        if (c.scheme) return Effects.SCHEMES.find(s => s.id === c.scheme) || null;
        return null;
    }
    function partSchemes() {
        const out = {};
        for (const [id, c] of Object.entries(S.plan.sections || {})) { const s = partScheme(c); if (s) out[id] = s; }
        return out;
    }
    // the colours a part's rows use now, most used first (at most four)
    function partColoursFromRows(c) {
        const n = new Map();
        for (const r of c.rows || []) if (r.effect !== 'faces') for (const col of r.colors || []) n.set(col.toUpperCase(), (n.get(col.toUpperCase()) || 0) + 1);
        return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 4);
    }

    function randomizeSection(sec) {
        const song = XLWeb.song();
        const c = container(sec.id);
        Ideas.takeSkipped();
        const mood = ideaMood();
        if (c.loud != null) mood.intensity = c.loud / 100;
        const rows = Ideas.partIdea(sec, song, S.show, { pool: c.pool, seed: Math.floor(Math.random() * 2 ** 31), scheme: partScheme(c) || ideaScheme(), ...mood });
        const note = skippedNote();
        commit(() => { const cc = container(sec.id); cc.rows = withKept(cc.rows, rows); S.open.add(sec.id); });
        saveOpen();
        // loop it, so each new idea can be judged straight away
        if (S.loopId !== sec.id || !XLWeb.playing()) loopSection(sec);
        else setLoop(sec.id);
        setPlanStatus(`New idea for "${sec.name}"${c.pool.length ? ' from its chosen lights' : ''}, looping now. Press 🎲 again for another, or Undo to go back.${note}`);
    }

    // Which parts "Suggest a plan" works on: 'whole' plus section ids. null = everything.
    const ideaSelKey = () => 'xlweb-ideasel:' + (XLWeb.song() ? XLWeb.song().hash : '');
    function ideaSelection() {
        if (S.ideaSel === undefined) {
            try { const v = JSON.parse(localStorage.getItem(ideaSelKey()) || 'null'); S.ideaSel = Array.isArray(v) ? new Set(v) : null; } catch (e) { S.ideaSel = null; }
        }
        return S.ideaSel;
    }
    function saveIdeaSel() {
        try { localStorage.setItem(ideaSelKey(), JSON.stringify(S.ideaSel ? [...S.ideaSel] : null)); } catch (e) { /* storage blocked */ }
    }
    const ideaPicked = id => { const sel = ideaSelection(); return !sel || sel.has(id); };
    function setIdeaPicked(id, on) {
        const song = XLWeb.song();
        if (!song) return;
        const all = ['whole', ...song.sections.map(s => s.id)];
        const sel = new Set(ideaSelection() || all);
        if (on) sel.add(id); else sel.delete(id);
        S.ideaSel = sel.size === all.length ? null : sel;
        saveIdeaSel();
        renderIdeaFor();
        markIdeaCards();
    }
    function markIdeaCards() {
        document.querySelectorAll('#plan .sec-card').forEach(c => {
            const on = ideaPicked(c.dataset.id);
            c.classList.toggle('idea-on', on);
            const cb = c.querySelector('.ipick');
            if (cb) cb.checked = on;
        });
    }
    // Rows the user unticked are kept when an idea replaces the part; new rows
    // drop any prop a kept row already covers (same kind of row, overlapping bars).
    function withKept(oldRows, newRows) {
        const kept = (oldRows || []).filter(r => r.keep);
        if (!kept.length) return newRows;
        const isSpan = r => (r.trigger || 'span') === 'span';
        const range = r => r.bars ? r.bars : [0, Infinity];
        const models = new Map();
        const modelsOf = t => { if (!models.has(t)) models.set(t, new Set(Show.resolveTarget(S.show, t).map(n => n.model.name))); return models.get(t); };
        const out = [];
        for (const r of newRows) {
            const blockers = kept.filter(k => isSpan(k) === isSpan(r) && range(k)[0] < range(r)[1] && range(r)[0] < range(k)[1]);
            const taken = new Set();
            for (const k of blockers) for (const t of k.targets) for (const m of modelsOf(t)) taken.add(m);
            const targets = r.targets.filter(t => ![...modelsOf(t)].some(m => taken.has(m)));
            if (targets.length) out.push({ ...r, targets });
        }
        return kept.concat(out);
    }

    function renderIdeaFor() {
        const song = XLWeb.song();
        if (!song) return;
        const kinds = [...new Set(song.sections.map(s => Sequencer.kindOf(s.name)))];
        $('ideaQuick').innerHTML = '<button type="button" class="btn tiny" data-k="*">Everything</button>' + kinds.map(k => `<button type="button" class="btn tiny" data-k="${esc(k)}">Only ${esc(k)}</button>`).join('') + '<button type="button" class="btn tiny" data-k="">None</button>';
        $('ideaList').innerHTML = [{ id: 'whole', name: 'Whole song layer (floods, faces)' }, ...song.sections].map(s =>
            `<label class="pick-item"><input type="checkbox" value="${s.id}" ${ideaPicked(s.id) ? 'checked' : ''}> <span>${esc(s.name)}</span>${s.s != null ? ` <em>${fmt(s.s)}</em>` : ''}</label>`).join('');
        const set = ids => {
            S.ideaSel = ids === null ? null : new Set(ids);
            saveIdeaSel();
            renderIdeaFor();
            markIdeaCards();
        };
        $('ideaQuick').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.k;
            if (k === '*') set(null);
            else if (k === '') set([]);
            else set(song.sections.filter(s => Sequencer.kindOf(s.name) === k).map(s => s.id));
        }));
        $('ideaList').querySelectorAll('input').forEach(cb => cb.addEventListener('change', () => {
            const ids = [...$('ideaList').querySelectorAll('input:checked')].map(x => x.value);
            set(ids.length === song.sections.length + 1 ? null : ids);
        }));
        const sel = ideaSelection();
        const n = sel ? song.sections.filter(s => sel.has(s.id)).length : song.sections.length;
        $('ideaForLabel').textContent = !sel ? 'every section'
            : n === 0 ? (sel.has('whole') ? 'whole-song layer only' : 'nothing chosen')
            : n === 1 ? song.sections.find(s => sel.has(s.id)).name + (sel.has('whole') ? ' + whole song' : '')
            : `${n} sections${sel.has('whole') ? ' + whole song' : ''}`;
    }

    const TRIES = 4;
    let suggesting = false;
    async function suggestPlan(all = false) {
        const song = XLWeb.song();
        if (!song || !S.show || suggesting) return;
        const sections = all === true ? song.sections.slice() : song.sections.filter(s => ideaPicked(s.id));
        const whole = all === true || ideaPicked('whole');
        if (!sections.length && !whole) { setPlanStatus('Choose at least one section under "For:" first.'); return; }
        const pools = {};
        for (const [id, c] of Object.entries(S.plan.sections)) if (c.pool && c.pool.length) pools[id] = c.pool;
        const louds = {};
        for (const [id, c] of Object.entries(S.plan.sections)) if (c.loud != null) louds[id] = c.loud / 100;
        // redoing every part draws the song a new set of effects; some parts keep its set
        const fresh = sections.length === song.sections.length || !S.plan.vocab || S.plan.vocab.variety !== ideaVariety();
        const recent = recentVocab(song);
        const make = () => Ideas.planIdea(song, S.show, { seed: Math.floor(Math.random() * 2 ** 31), scheme: ideaScheme(), alike: $('ideaAlike').checked, pools, sections, whole, schemes: partSchemes(), louds, ...ideaMood(), variety: ideaVariety(), recent, vocab: ideaVariety() === 'familiar' ? null : fresh ? undefined : S.plan.vocab });
        // only the chosen parts change; everything else keeps its lights
        const merged = idea => {
            const p = { ...S.plan, whole: whole ? { ...S.plan.whole, ...idea.whole, rows: withKept(S.plan.whole.rows, idea.whole.rows) } : S.plan.whole, sections: { ...S.plan.sections } };
            for (const s of sections) {
                const old = S.plan.sections[s.id] || {};
                p.sections[s.id] = { ...idea.sections[s.id], rows: withKept(old.rows, idea.sections[s.id].rows) };
                // a part's own colours stay with it
                if (old.scheme) p.sections[s.id].scheme = old.scheme;
                if (old.colors) p.sections[s.id].colors = old.colors;
                // and so do its brightness and loudness
                if (old.bright != null) p.sections[s.id].bright = old.bright;
                if (old.loud != null) p.sections[s.id].loud = old.loud;
            }
            return p;
        };
        Ideas.takeSkipped();
        let idea = make(), best = null;
        if ($('ideaBest').checked) {
            suggesting = true;
            const btn = $('suggestPlan');
            btn.disabled = true;
            try {
                for (let i = 0; i < TRIES; i++) {
                    setPlanStatus(`Trying idea ${i + 1} of ${TRIES} against the music…`);
                    const cand = i ? make() : idea;
                    const r = await Fit.measure(merged(cand), song, S.show);
                    if (r && (!best || r.score > best.r.score)) best = { idea: cand, r };
                }
            } finally {
                suggesting = false;
                btn.disabled = false;
            }
            if (best) idea = best.idea;
        }
        const next = merged(idea);
        commit(() => {
            if (whole) S.plan.whole = next.whole;
            for (const s of sections) S.plan.sections[s.id] = next.sections[s.id];
            if (fresh) S.plan.vocab = idea.vocab;
        });
        if (fresh) rememberVocab(song, idea.vocab);
        drawVocab();
        $('suggestPlan').textContent = '🎲 Another idea';
        const what = sections.length === song.sections.length ? 'the whole song' : sections.length ? sections.map(s => s.name).join(', ') : 'the whole-song layer';
        setPlanStatus(`New idea for ${what}${best ? ` (best fit of ${TRIES} tried: ${best.r.score})` : ''}. Press 🎲 Another idea to keep trying, Undo to go back, or change any section by hand.${skippedNote()}`);
    }
    $('suggestPlan').addEventListener('click', () => suggestPlan(false));
    $('randAll').addEventListener('click', () => suggestPlan(true));
    // close the chooser on a click elsewhere (composedPath: the list re-renders under the click)
    document.addEventListener('click', e => { const d = $('ideaFor'); if (d.open && !e.composedPath().includes(d)) d.open = false; });

    // ---------- change only the colours ----------
    //
    // Pick a scheme and where it goes; the preview shows it straight away
    // (applied to a copy of the plan), Apply keeps it as one undo step,
    // Cancel puts the old colours back.

    const rcDlg = $('recolourDlg');
    let rc = null;    // { before: snapshot, scheme, ids: Set }

    // ---------- moving heads ----------

    function hasHeads() { return !!(S.show && [...S.show.models.values()].some(m => m.mh)); }
    function headParts() {
        const song = XLWeb.song();
        const p = S.plan.mh && Array.isArray(S.plan.mh.parts) ? S.plan.mh.parts : null;
        return new Set(p || (song ? song.sections.map(s => s.id) : []));
    }
    function setHeadParts(set) {
        const song = XLWeb.song();
        S.plan.mh = S.plan.mh || {};
        S.plan.mh.parts = set.size === song.sections.length ? null : [...set];
        savePlan();
        document.dispatchEvent(new CustomEvent('xl:changed'));
    }
    const isHeadRow = r => r.effect === 'moving';
    function drawHeadsBox() {
        const box = $('headsBox');
        const song = XLWeb.song();
        if (!hasHeads() || !song || !S.plan) { box.hidden = true; return; }
        box.hidden = false;
        const heads = [...S.show.models.values()].filter(m => m.mh);
        $('headsList').textContent = heads.map(m => `${m.name} (MH${m.mh.fixture})`).join(', ');
        const parts = headParts();
        const kinds = [...new Set(song.sections.map(s => Sequencer.kindOf(s.name)))];
        $('headsQuick').innerHTML = '<button type="button" class="btn tiny" data-k="*">Every part</button>' + kinds.map(k => `<button type="button" class="btn tiny" data-k="${esc(k)}">Only ${esc(k)}</button>`).join('') + '<button type="button" class="btn tiny" data-k="">None</button>';
        $('headsParts').innerHTML = song.sections.map(s => {
            const has = (S.plan.sections[s.id] || { rows: [] }).rows.some(isHeadRow);
            return `<label class="pick-item"><input type="checkbox" value="${s.id}" ${parts.has(s.id) ? 'checked' : ''}> <span>${esc(s.name)}</span>${has ? ' <em>has heads</em>' : ''}</label>`;
        }).join('');
        $('headsQuick').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.k;
            setHeadParts(new Set(k === '*' ? song.sections.map(s => s.id) : k === '' ? [] : song.sections.filter(s => Sequencer.kindOf(s.name) === k).map(s => s.id)));
            drawHeadsBox();
        }));
        $('headsParts').querySelectorAll('input').forEach(cb => cb.addEventListener('change', () => {
            const set = headParts();
            if (cb.checked) set.add(cb.value); else set.delete(cb.value);
            setHeadParts(set);
        }));
        const v = headView();
        $('headsSize').value = v.size;
        $('headsBeam').value = v.beam;
    }
    for (const [id, key] of [['headsSize', 'size'], ['headsBeam', 'beam']]) {
        $(id).addEventListener('input', e => {
            headView()[key] = parseFloat(e.target.value);
            try { localStorage.setItem('xlweb-headview', JSON.stringify(headView())); } catch (err) { /* storage blocked */ }
            S.dirty = true;
        });
    }
    // new moving-head rows for some parts; everything else untouched
    function headIdeasFor(ids, replace) {
        const song = XLWeb.song();
        let n = 0;
        commit(() => {
            for (const s of song.sections) {
                const c = container(s.id);
                const has = c.rows.some(isHeadRow);
                if (!ids.has(s.id)) { if (replace === 'sync' && has) { c.rows = c.rows.filter(r => !isHeadRow(r)); n++; } continue; }
                if (has && replace === 'sync') continue;
                const rows = Ideas.movingHeadIdea(s, song, S.show, { seed: Math.floor(Math.random() * 2 ** 31), scheme: ideaScheme(), ...ideaMood() });
                if (!rows.length) continue;
                c.rows = c.rows.filter(r => !isHeadRow(r)).concat(rows);
                n++;
            }
        });
        return n;
    }
    $('headsApply').addEventListener('click', () => {
        const n = headIdeasFor(headParts(), 'sync');
        setPlanStatus(n ? `Moving heads updated in ${n} part${n > 1 ? 's' : ''}; nothing else changed.` : 'The moving heads already match the ticked parts.');
    });
    $('headsNew').addEventListener('click', () => {
        const n = headIdeasFor(headParts(), 'new');
        setPlanStatus(`New moving-head ideas in ${n} part${n === 1 ? '' : 's'}; nothing else changed.`);
    });
    window.addHeadsTo = id => {
        const set = headParts(); set.add(id); setHeadParts(set);
        headIdeasFor(new Set([id]), 'new');
        const sec = XLWeb.song().sections.find(s => s.id === id);
        setPlanStatus(`Moving heads added to ${sec ? sec.name : 'that part'}; nothing else changed.`);
    };

    // ---------- words on the matrix ----------
    //
    // Adds a Text row (each sung line) on a matrix to the chosen parts, without
    // touching anything else; the matrix's other rows there can be dimmed so the
    // words read.

    const LIFT_NAME = /chorus|refrain|drop|hook/i;
    const wd = { ids: new Set() };
    function matrixChoices() {
        const sh = S.show;
        return [...sh.models.values()]
            .filter(m => Ideas.inUse(m, sh) && (Ideas.classify(sh, m.name) === 'matrix' || /Matrix$/.test(m.type)))
            .sort((a, b) => b.nodes.length - a.nodes.length);
    }
    function wordsRowsIn(c, target) { return c.rows.filter(r => r.effect === 'lyrictext' && r.targets.includes(target)); }
    function openWords() {
        const song = XLWeb.song();
        if (!song || !S.show || !S.plan) return;
        const mats = matrixChoices();
        $('wdMatrix').innerHTML = mats.length ? mats.map(m => `<option value="${esc(m.name)}">${esc(m.name)} (${m.bufW}×${m.bufH})</option>`).join('')
            : '<option value="">No matrix found in your show</option>';
        const lifts = song.sections.filter(s => LIFT_NAME.test(s.name));
        wd.ids = new Set(lifts.length ? lifts.map(s => s.id) : []);
        // parts that already show the words stay ticked
        if (mats.length) for (const s of song.sections) if (wordsRowsIn(S.plan.sections[s.id] || { rows: [] }, mats[0].name).length) wd.ids.add(s.id);
        setWordsSize();
        $('wdNoWords').hidden = !!song.lyr;
        drawWords();
        $('wordsDlg').showModal();
    }
    function setWordsSize() {
        const m = S.show.models.get($('wdMatrix').value);
        $('wdSize').value = m ? Math.max(8, Math.round((m.bufH || 20) * 0.6)) : 20;
    }
    function drawWords() {
        const song = XLWeb.song();
        const kinds = [...new Set(song.sections.map(s => Sequencer.kindOf(s.name)))];
        $('wdQuick').innerHTML = kinds.map(k => `<button type="button" class="btn tiny" data-k="${esc(k)}">All ${esc(k)}</button>`).join('') + '<button type="button" class="btn tiny" data-k="*">Every part</button><button type="button" class="btn tiny" data-k="">None</button>';
        const target = $('wdMatrix').value;
        $('wdList').innerHTML = song.sections.map(s => {
            const has = target && wordsRowsIn(S.plan.sections[s.id] || { rows: [] }, target).length;
            const sung = song.lyr ? song.lyr.lines.filter(l => l.s < s.e && l.e > s.s).length : 0;
            return `<label class="pick-item"><input type="checkbox" value="${s.id}" ${wd.ids.has(s.id) ? 'checked' : ''}> <span>${esc(s.name)}</span> <em>${song.lyr ? `${sung} sung line${sung === 1 ? '' : 's'}` : ''}${has ? ' · words on' : ''}</em></label>`;
        }).join('');
        $('wdQuick').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.k;
            wd.ids = new Set(k === '*' ? song.sections.map(s => s.id) : k === '' ? [] : song.sections.filter(s => Sequencer.kindOf(s.name) === k).map(s => s.id));
            drawWords();
        }));
        $('wdList').querySelectorAll('input').forEach(cb => cb.addEventListener('change', () => { if (cb.checked) wd.ids.add(cb.value); else wd.ids.delete(cb.value); countWords(); }));
        countWords();
    }
    function countWords() {
        const n = wd.ids.size;
        $('wdCount').textContent = n ? `${n} part${n > 1 ? 's' : ''}` : 'no parts ticked';
        $('wdApply').disabled = !n || !$('wdMatrix').value || !XLWeb.song().lyr;
        $('wdRemove').disabled = !n || !$('wdMatrix').value;
    }
    $('wdMatrix').addEventListener('change', () => { setWordsSize(); drawWords(); });
    $('wordsBtn').addEventListener('click', openWords);
    $('wdCancel').addEventListener('click', () => $('wordsDlg').close());
    $('wdApply').addEventListener('click', () => {
        const target = $('wdMatrix').value, size = Math.max(4, parseInt($('wdSize').value, 10) || 20);
        const color = $('wdColor').value.toUpperCase(), dim = $('wdDim').checked;
        const song = XLWeb.song();
        const ids = song.sections.filter(s => wd.ids.has(s.id)).map(s => s.id);
        commit(() => {
            for (const id of ids) {
                const c = container(id);
                c.rows = c.rows.filter(r => !(r.effect === 'lyrictext' && r.targets.includes(target)));
                if (dim) for (const r of c.rows) if (r.trigger === 'span' && r.targets.includes(target) && r.effect !== 'faces') r.level = Math.min(r.level ?? 100, 25);
                c.rows.push({ id: Sequencer.newId(), trigger: 'lines', targets: [target], effect: 'lyrictext', options: { size }, colors: [color], scheme: 'custom' });
            }
        });
        $('wordsDlg').close();
        setPlanStatus(`Words on ${target} in ${ids.map(id => song.sections.find(s => s.id === id).name).join(', ')}. Undo takes it back.`);
    });
    $('wdRemove').addEventListener('click', () => {
        const target = $('wdMatrix').value;
        let n = 0;
        commit(() => {
            for (const id of wd.ids) {
                const c = S.plan.sections[id];
                if (!c) continue;
                const before = c.rows.length;
                c.rows = c.rows.filter(r => !(r.effect === 'lyrictext' && r.targets.includes(target)));
                n += before - c.rows.length;
            }
        });
        $('wordsDlg').close();
        setPlanStatus(n ? `Took the words off ${target} in ${n} part${n > 1 ? 's' : ''}.` : `There were no words on ${target} in those parts.`);
    });

    function openRecolour(ids) {
        const song = XLWeb.song();
        if (!song || !S.plan) return;
        const chosen = ids || ['whole', ...song.sections.map(s => s.id)];
        // start on the scheme these parts were last given, when they share one
        const applied = [...new Set(chosen.filter(id => id !== 'whole').map(id => (S.plan.sections[id] || {}).scheme).filter(Boolean))];
        const start = applied.length === 1 && Effects.SCHEMES.some(s => s.id === applied[0]) ? applied[0] : S.plan.ideaScheme;
        rc = {
            before: snapshot(),
            scheme: (Effects.SCHEMES.find(s => s.id === start) || Effects.SCHEMES[0]).id,
            ids: new Set(chosen),
            applied: false,
        };
        drawRecolour();
        rcDlg.showModal();
        previewRecolour();
    }

    function drawRecolour() {
        const song = XLWeb.song();
        $('rcSchemes').innerHTML = Effects.SCHEMES.map(s => `<label class="rc-scheme${s.id === rc.scheme ? ' on' : ''}"><input type="radio" name="rcScheme" value="${s.id}" ${s.id === rc.scheme ? 'checked' : ''}> <span>${esc(s.label)}</span> <span class="rl-sw">${s.colors.map(c => `<i style="background:${c}"></i>`).join('')}</span></label>`).join('');
        const kinds = [...new Set(song.sections.map(s => Sequencer.kindOf(s.name)))];
        $('rcQuick').innerHTML = '<button type="button" class="btn tiny" data-k="*">Everything</button>' + kinds.map(k => `<button type="button" class="btn tiny" data-k="${esc(k)}">Only ${esc(k)}</button>`).join('') + '<button type="button" class="btn tiny" data-k="">None</button>';
        const count = id => ((id === 'whole' ? S.plan.whole : S.plan.sections[id]) || { rows: [] }).rows.length;
        $('rcList').innerHTML = [{ id: 'whole', name: 'Whole song layer' }, ...song.sections].map(s =>
            `<label class="pick-item"><input type="checkbox" value="${s.id}" ${rc.ids.has(s.id) ? 'checked' : ''}> <span>${esc(s.name)}</span> <em>${count(s.id)} light rows</em></label>`).join('');
        $('rcSchemes').querySelectorAll('input').forEach(i => i.addEventListener('change', () => { rc.scheme = i.value; drawRecolour(); previewRecolour(); }));
        $('rcQuick').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.k;
            rc.ids = new Set(k === '*' ? ['whole', ...song.sections.map(s => s.id)] : k === '' ? [] : song.sections.filter(s => Sequencer.kindOf(s.name) === k).map(s => s.id));
            drawRecolour(); previewRecolour();
        }));
        $('rcList').querySelectorAll('input').forEach(cb => cb.addEventListener('change', () => {
            if (cb.checked) rc.ids.add(cb.value); else rc.ids.delete(cb.value);
            previewRecolour();
        }));
    }

    // Colours for row number i: either the whole scheme, or as many colours as
    // the row had, starting at a different place so rows don't all match.
    function recolourRow(r, i, scheme, mode) {
        const cols = scheme.colors;
        if (mode === 'full' || cols.length === 1) { r.colors = cols.slice(); r.scheme = scheme.id; return; }
        const n = Math.max(1, Math.min(r.colors.length || cols.length, cols.length));
        r.colors = Array.from({ length: n }, (_, k) => cols[(i + k) % cols.length]);
        r.scheme = n === cols.length && i % cols.length === 0 ? scheme.id : 'custom';
    }

    function previewRecolour() {
        if (!rc) return;
        const scheme = Effects.SCHEMES.find(s => s.id === rc.scheme) || Effects.SCHEMES[0];
        const mode = rcDlg.querySelector('input[name=rcMode]:checked').value;
        const faces = $('rcFaces').checked;
        S.plan = JSON.parse(rc.before);
        let n = 0;
        for (const id of rc.ids) {
            const c = id === 'whole' ? S.plan.whole : S.plan.sections[id];
            if (!c) continue;
            let i = 0;
            for (const r of c.rows) {
                if (r.effect === 'faces' && !faces) continue;
                recolourRow(r, i++, scheme, mode);
                n++;
            }
        }
        $('rcCount').textContent = n ? `${n} light row${n > 1 ? 's' : ''} get ${scheme.label}` : 'Nothing chosen';
        regenerate();
    }

    rcDlg.querySelectorAll('input[name=rcMode]').forEach(i => i.addEventListener('change', previewRecolour));
    $('rcFaces').addEventListener('change', previewRecolour);
    $('rcApply').addEventListener('click', () => {
        if (!rc) return;
        for (const id of rc.ids) {
            const c = id !== 'whole' && S.plan.sections[id];
            if (c) { c.scheme = rc.scheme; delete c.colors; }
        }
        S.history.push(rc.before);
        S.future = [];
        rc = null;
        rcDlg.close();
        renderPlan();
        regenerate();
        setPlanStatus('Colors changed. Undo puts the old ones back.');
        document.dispatchEvent(new CustomEvent('xl:changed'));
    });
    // Cancel / Esc put the old colours back right away. (The dialog's own
    // "close" event can arrive late, after the dialog was opened again, so it
    // must not be what restores them.)
    function cancelRecolour() {
        if (!rc || rc.applied) return;
        S.plan = JSON.parse(rc.before);
        rc = null;
        renderPlan();
        regenerate();
    }
    $('rcCancel').addEventListener('click', () => { cancelRecolour(); rcDlg.close(); });
    rcDlg.addEventListener('cancel', cancelRecolour);
    $('recolourBtn').addEventListener('click', () => openRecolour(null));

    // ---------- colour schemes: add / edit / remove / random / defaults ----------

    const schemeDlg = $('schemeDlg');
    let schemeWork = null;     // working copy while the dialog is open

    function openSchemes() {
        schemeWork = Effects.SCHEMES.map(s => ({ ...s, colors: s.colors.slice() }));
        drawSchemes();
        schemeDlg.showModal();
    }
    function applySchemes() { Effects.setSchemes(schemeWork); }

    function drawSchemes() {
        const box = $('schemeList');
        box.innerHTML = schemeWork.map((s, i) => `
            <div class="scheme-row" data-i="${i}">
              <input type="text" class="sname" value="${esc(s.label)}" aria-label="Scheme name">
              <span class="swatches">${s.colors.map((c, j) => `<input type="color" value="${c}" data-j="${j}" aria-label="Color ${j + 1}">`).join('')}
                ${s.colors.length < 8 ? '<button type="button" class="btn tiny addc" title="Add a color">+</button>' : ''}${s.colors.length > 1 ? '<button type="button" class="btn tiny delc" title="Remove the last color">−</button>' : ''}</span>
              <button type="button" class="btn tiny reroll" title="New random colors for this scheme">🎲</button>
              <button type="button" class="btn tiny del" title="Delete this scheme" ${schemeWork.length < 2 ? 'disabled' : ''}>Delete</button>
            </div>`).join('');
        box.querySelectorAll('.scheme-row').forEach(rowEl => {
            const s = schemeWork[+rowEl.dataset.i];
            rowEl.querySelector('.sname').addEventListener('change', e => { s.label = e.target.value.trim() || s.label; applySchemes(); });
            rowEl.querySelectorAll('input[type=color]').forEach(inp => inp.addEventListener('change', e => { s.colors[+e.target.dataset.j] = e.target.value.toUpperCase(); applySchemes(); }));
            const add = rowEl.querySelector('.addc');
            if (add) add.addEventListener('click', () => { s.colors.push('#FFFFFF'); applySchemes(); drawSchemes(); });
            const del = rowEl.querySelector('.delc');
            if (del) del.addEventListener('click', () => { s.colors.pop(); applySchemes(); drawSchemes(); });
            rowEl.querySelector('.reroll').addEventListener('click', () => { const r = Effects.randomScheme(); s.colors = r.colors; applySchemes(); drawSchemes(); });
            rowEl.querySelector('.del').addEventListener('click', () => { schemeWork.splice(schemeWork.indexOf(s), 1); applySchemes(); drawSchemes(); });
        });
    }

    $('editSchemes').addEventListener('click', openSchemes);
    $('schemeAdd').addEventListener('click', () => {
        schemeWork.push({ id: 'u' + Math.random().toString(36).slice(2, 8), label: 'My colors', colors: ['#FFFFFF', '#FF0000'] });
        applySchemes(); drawSchemes();
        const rows = $('schemeList').querySelectorAll('.sname');
        rows[rows.length - 1].focus(); rows[rows.length - 1].select();
    });
    $('schemeRandom').addEventListener('click', () => { schemeWork.push(Effects.randomScheme()); applySchemes(); drawSchemes(); $('schemeList').lastElementChild.scrollIntoView({ block: 'nearest' }); });
    $('schemeReset').addEventListener('click', () => {
        if (!confirm('Replace your color schemes with the default ones? Lights you already planned keep their colors.')) return;
        Effects.resetSchemes();
        schemeWork = Effects.SCHEMES.map(s => ({ ...s, colors: s.colors.slice() }));
        drawSchemes();
    });
    // every colour list follows the schemes as they change
    document.addEventListener('xl:schemes', () => {
        clearTimeout(schemeDlg.t);
        schemeDlg.t = setTimeout(renderPlan, 50);
        document.dispatchEvent(new CustomEvent('xl:changed'));
    });

    // ---------- picking lights on the house ----------
    //
    // Click a prop: what lights it right now, and add lights for it. Drag a box:
    // pick every prop inside it.

    function previewPoint(e) {
        const r = canvas.getBoundingClientRect();
        const win = S.win;
        return { cx: e.clientX - r.left, cy: e.clientY - r.top, x: win.x + (e.clientX - r.left) * win.w / r.width, y: win.y + (e.clientY - r.top) * win.h / r.height };
    }

    function modelAt(p) {
        const V = S.view, tol = 14 * S.win.w / canvas.clientWidth;
        let best = -1, bd = tol * tol;
        for (let k = 0; k < V.px.length; k++) {
            const dx = V.px[k] - p.x, dy = V.py[k] - p.y, d = dx * dx + dy * dy;
            if (d < bd) { bd = d; best = k; }
        }
        return best < 0 ? null : V.models[V.pm[best]];
    }

    function modelsInBox(a, b) {
        const V = S.view, x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
        const hit = new Set();
        for (let k = 0; k < V.px.length; k++) if (V.px[k] >= x0 && V.px[k] <= x1 && V.py[k] >= y0 && V.py[k] <= y1) hit.add(V.pm[k]);
        return [...hit].map(i => V.models[i]);
    }

    // model name -> groups that contain it (directly or through other groups)
    function groupsOf() {
        if (S.modelGroups) return S.modelGroups;
        const map = new Map();
        for (const g of S.show.groups.keys()) {
            const names = new Set(Show.resolveTarget(S.show, g).map(n => n.model.name));
            for (const n of names) { if (!map.has(n)) map.set(n, []); map.get(n).push({ name: g, size: names.size }); }
        }
        for (const list of map.values()) list.sort((a, b) => a.size - b.size);
        S.modelGroups = map;
        return map;
    }

    // Rows in the playing section (and the whole-song layer) that touch a model.
    function rowsTouching(modelName, sec) {
        const out = [];
        const touch = r => r.targets.some(t => t === modelName || t.startsWith(modelName + '/') || (S.show.groups.has(t) && (groupsOf().get(modelName) || []).some(g => g.name === t)));
        for (const r of S.plan.whole.rows) if (touch(r)) out.push({ r, where: 'whole', label: 'Whole song' });
        if (sec) for (const r of (S.plan.sections[sec.id] || { rows: [] }).rows) if (touch(r)) out.push({ r, where: sec.id, label: sec.name });
        return out;
    }

    const pop = $('pvPop');
    function closePop() { pop.hidden = true; S.box = null; setHighlight(null); }

    // The box floats over the page, not inside the preview (which clips it), so
    // all of it shows even when the preview is short: below the click if it
    // fits in the window, else above it, else as low as it goes (and it
    // scrolls if still too tall). Scrolling the page closes it.
    function closePopOnScroll() { if (!pop.hidden) closePop(); }
    function showPop(at, html, wire) {
        pop.innerHTML = `<button type="button" class="pop-x" aria-label="Close">×</button>${html}`;
        // on the page itself, so nothing in the preview's column covers it
        // (and in the pop-out window's page when the preview is there)
        if (pop.parentElement !== canvas.ownerDocument.body) canvas.ownerDocument.body.appendChild(pop);
        pop.hidden = false;
        const win = pop.ownerDocument.defaultView;
        const vw = win.innerWidth, vh = win.innerHeight;
        const wrap = canvas.parentElement.getBoundingClientRect();
        const x = wrap.left + at.cx, y = wrap.top + at.cy;
        const w = Math.min(320, vw - 16);
        pop.style.width = w + 'px';
        pop.style.left = Math.max(8, Math.min(x + 12, vw - w - 8)) + 'px';
        pop.style.maxHeight = Math.max(80, vh - 16) + 'px';
        const h = pop.offsetHeight;
        const top = y + 12 + h <= vh - 8 ? y + 12 : y - 12 - h >= 8 ? y - 12 - h : vh - 8 - h;
        pop.style.top = Math.max(8, top) + 'px';
        win.addEventListener('scroll', closePopOnScroll);
        pop.querySelector('.pop-x').addEventListener('click', closePop);
        wire(pop);
    }

    // add a row for these targets to the playing section (or the first one)
    function addRowFor(targets, sec) {
        const r = newRow();
        r.targets = targets.slice();
        S.rowOpen.add(r.id);
        commit(() => { container(sec.id).rows.push(r); S.open.add(sec.id); });
        saveOpen();
        closePop();
        setPlanStatus(`Added ${targets.join(', ')} to "${sec.name}". Pick its effect in the section card.`);
        const card = document.querySelector(`.sec-card[data-id="${sec.id}"]`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function playingSection() {
        const song = XLWeb.song(), t = XLWeb.time();
        return song.sections.find(s => t >= s.s && t < s.e) || song.sections[0];
    }

    function popForModels(at, models) {
        const sec = playingSection();
        const names = models.map(m => m.name);
        setHighlight(names);
        // groups that hold all of them, smallest first
        const gm = groupsOf();
        let common = null;
        for (const m of models) {
            const gs = new Set((gm.get(m.name) || []).map(g => g.name));
            common = common ? new Set([...common].filter(g => gs.has(g))) : gs;
        }
        const groups = [...(common || [])].map(n => ({ n, size: Show.resolveTarget(S.show, n).length })).sort((a, b) => a.size - b.size).slice(0, 4);
        let html = '';
        if (models.length === 1) {
            const m = models[0];
            const rows = rowsTouching(m.name, sec);
            html += `<h4>${esc(m.name)}</h4><p class="muted small">${m.nodes.length} lights${m.faces.length ? ' · singing face' : ''}</p>`;
            html += rows.length ? `<p class="small">Lit in <b>${esc(sec.name)}</b> by:</p><ul class="pop-rows">${rows.map((x, i) => `<li><button type="button" class="link" data-i="${i}">${esc(Effects.get(x.r.effect).label)} · ${esc(x.r.targets.join(', '))}</button> <span class="muted">(${esc(x.label)})</span></li>`).join('')}</ul>`
                : `<p class="small">Nothing lights it in <b>${esc(sec.name)}</b>.</p>`;
        } else {
            html += `<h4>${models.length} props</h4><p class="small muted">${esc(names.slice(0, 8).join(', '))}${names.length > 8 ? '…' : ''}</p>`;
        }
        html += `<p class="small">Add lights to <b>${esc(sec.name)}</b> for:</p><div class="pop-btns">
            <button type="button" class="btn tiny" data-t="models">${models.length === 1 ? esc(models[0].name) : `these ${models.length} props`}</button>
            ${groups.map(g => `<button type="button" class="btn tiny" data-t="g:${esc(g.n)}">group ${esc(g.n)}</button>`).join('')}</div>
            <p class="small"><button type="button" class="link" data-t="pool">Use ${models.length === 1 ? 'it' : 'them'} as the lights to randomize in ${esc(sec.name)}</button></p>
            <p class="small"><button type="button" class="link" data-t="exclude">${names.every(n => (S.plan.ideaExclude || []).includes(n)) ? `Let ideas use ${models.length === 1 ? 'it' : 'them'} again` : `Leave ${models.length === 1 ? 'it' : 'them'} out of ideas`}</button></p>`;
        const rows = models.length === 1 ? rowsTouching(models[0].name, sec) : [];
        showPop(at, html, el => {
            el.querySelectorAll('.pop-rows button').forEach(b => b.addEventListener('click', () => {
                const x = rows[+b.dataset.i];
                S.rowOpen.add(x.r.id);
                S.open.add(x.where);
                saveOpen();
                renderPlan();
                closePop();
                const rowCard = document.querySelector(`.sec-card[data-id="${x.where}"]`);
                if (rowCard) rowCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }));
            el.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => {
                const t = b.dataset.t;
                if (t === 'models') addRowFor(names, sec);
                else if (t === 'exclude') {
                    const ex = S.plan.ideaExclude || [];
                    const allIn = names.every(n => ex.includes(n));
                    commit(() => { S.plan.ideaExclude = allIn ? ex.filter(n => !names.includes(n)) : [...new Set([...ex, ...names])]; });
                    closePop();
                    setPlanStatus(allIn ? `Ideas can use ${names.join(', ')} again.` : `Ideas will leave out ${names.join(', ')}. Lights you already planned are not changed.`);
                }
                else if (t === 'pool') {
                    commit(() => { const c = container(sec.id); c.pool = [...new Set([...(c.pool || []), ...names])]; S.open.add(sec.id); });
                    saveOpen();
                    closePop();
                    setPlanStatus(`"${sec.name}" will randomize with ${names.join(', ')}. Press 🎲 Randomize on its card.`);
                } else addRowFor([t.slice(2)], sec);
            }));
        });
    }

    let pickDrag = null;
    canvas.addEventListener('mousedown', e => {
        if (S.bgAdjusting || !S.show || e.button !== 0) return;
        pickDrag = { a: previewPoint(e), moved: false, ctrl: e.ctrlKey || e.metaKey };
    });
    window.addEventListener('mousemove', e => {
        if (!pickDrag) return;
        const p = previewPoint(e);
        if (!pickDrag.moved && Math.hypot(p.cx - pickDrag.a.cx, p.cy - pickDrag.a.cy) < 5) return;
        pickDrag.moved = true;
        pickDrag.b = p;
        S.box = { x0: pickDrag.a.cx, y0: pickDrag.a.cy, x1: p.cx, y1: p.cy };
        S.dirty = true;
    });
    // Which prop(s) Props only should centre on: whatever was last clicked.
    // A plain click/drag replaces the pick; holding Ctrl/⌘ adds to (or
    // removes from) it instead, for picking several props at once.
    function setSelection(names) {
        const next = new Set(names);
        if (next.size === S.selectedProps.size && [...next].every(n => S.selectedProps.has(n))) return;
        S.selectedProps = next;
        // only reframes (and only matters) while Props only is on; otherwise
        // just remember it for next time, without disturbing the current view
        if (S.propsOnly) updateWindow();
    }
    function toggleSelection(name) {
        const next = new Set(S.selectedProps);
        if (next.has(name)) next.delete(name); else next.add(name);
        S.selectedProps = next;
        if (S.propsOnly) updateWindow();
    }
    window.addEventListener('mouseup', e => {
        if (!pickDrag) return;
        const d = pickDrag;
        pickDrag = null;
        if (d.moved) {
            const models = modelsInBox(d.a, d.b);
            S.box = null;
            S.dirty = true;
            if (models.length) {
                if (d.ctrl) for (const m of models) toggleSelection(m.name);
                else setSelection(models.map(m => m.name));
                popForModels(d.b, models);
            } else closePop();
        } else {
            const m = modelAt(d.a);
            // Clicking empty space (e.g. to dismiss the info popup) only
            // closes the popup; it doesn't clear what's selected, so you
            // can click a prop, close its popup, then flip Props only.
            if (m) {
                if (d.ctrl) toggleSelection(m.name); else setSelection([m.name]);
                popForModels(d.a, [m]);
            } else closePop();
        }
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) closePop(); });

    // keep the pinned preview just under the pinned song bar
    const songbar = document.querySelector('.songbar');
    new ResizeObserver(() => document.documentElement.style.setProperty('--stick-top', (songbar.offsetHeight + 8) + 'px')).observe(songbar);
    // stacked layout: the pinned preview covers the top of the plan, so scrolling
    // to a section must land below it
    const seqLeft = document.querySelector('.seq-left');
    function updatePvH() {
        const stacked = getComputedStyle(document.querySelector('.seq-split')).display !== 'grid';
        document.documentElement.style.setProperty('--pv-h', (stacked ? seqLeft.offsetHeight + 8 : 0) + 'px');
    }
    new ResizeObserver(updatePvH).observe(seqLeft);
    S.updatePvH = updatePvH;

    // ---------- saving ----------

    const songDirKey = 'xlweb-songdir';
    document.addEventListener('xl:song', () => fillMediaPath());
    function fillMediaPath() {
        const song = XLWeb.song();
        if (!song) return;
        let dir = '';
        try { dir = localStorage.getItem(songDirKey) || ''; } catch (e) { /* none */ }
        $('mediaPath').value = dir ? dir.replace(/[\\/]+$/, '') + '\\' + (song.fileFull || song.fileName) : (song.fileFull || song.fileName);
    }
    $('mediaPath').addEventListener('change', e => {
        const v = e.target.value.trim();
        const m = v.match(/^(.*)[\\/][^\\/]+$/);
        if (m) try { localStorage.setItem(songDirKey, m[1]); } catch (err) { /* none */ }
    });

    // a group row's render style: default / across (Per Preview) / each (Per Model) / same (Overlay)
    function groupStyleOf(r, eff) {
        if (r.overlay) return 'same';
        if (r.buffer === 'default') return 'default';
        return (r.perModel ?? eff.perModel) ? 'each' : 'across';
    }

    function buildXsq() {
        const song = XLWeb.song();
        if (!song || !S.show || !S.plan) return null;
        // always the full plan, whatever is soloed or muted in the preview
        const gen = Sequencer.generate(exportPlan(), song, S.show);
        if (!gen.count) { $('xsqStatus').textContent = 'The plan has no effects yet.'; return null; }
        const ver = '2025.09';
        return Sequencer.toXsq(gen, song, S.show, { song: song.fileName, mediaFile: $('mediaPath').value.trim(), version: ver });
    }

    // xLights before 2024.10 has no Moving Head effect: leave it out for them
    function exportPlan() {
        if (!$('exportOld') || !$('exportOld').checked) return S.plan;
        const p = JSON.parse(JSON.stringify(S.plan));
        const strip = c => { if (c) c.rows = c.rows.filter(r => r.effect !== 'moving'); };
        strip(p.whole);
        Object.values(p.sections || {}).forEach(strip);
        return p;
    }

    // ---------- the Export dialog ----------
    function openExport() {
        const noShow = !S.show;
        $('exportNoShow').hidden = !noShow;
        $('saveXsq').disabled = noShow || !S.show.folder;
        $('downloadXsq').disabled = noShow;
        $('saveXsq').title = noShow ? 'Open your show first' : !S.show.folder ? 'Your show was opened from files, not a folder: use Download' : '';
        const song = XLWeb.song();
        $('exportWhere').textContent = noShow ? '' : S.show.folder ? `Saves ${song ? song.fileName : 'the song'}.xsq into "${S.show.folderName}".` : 'Download it, then move it into your show folder.';
        if (!$('xsqStatus').dataset.keep) $('xsqStatus').textContent = '';
        $('exportDlg').showModal();
    }
    $('exportClose').addEventListener('click', () => $('exportDlg').close());

    $('downloadXsq').addEventListener('click', () => {
        const xml = buildXsq();
        if (!xml) return;
        const song = XLWeb.song();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
        a.download = song.fileName + '.xsq';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        $('xsqStatus').textContent = `Downloaded ${song.fileName}.xsq. Move it into your show folder and open it in xLights.`;
        S.xsqSavedAt = Date.now();
        document.dispatchEvent(new CustomEvent('xl:xsq'));
    });

    $('saveXsq').addEventListener('click', async () => {
        const xml = buildXsq();
        if (!xml || !S.show.folder) return;
        const song = XLWeb.song();
        const name = song.fileName + '.xsq';
        try {
            if (!(await Show.permission(S.show.folder, 'readwrite'))) { $('xsqStatus').textContent = 'Saving needs permission to write to the show folder.'; return; }
            let exists = false;
            try { await S.show.folder.getFileHandle(name); exists = true; } catch (e) { exists = false; }
            if (exists && !confirm(`${name} already exists in your show folder. Replace it?`)) return;
            const fh = await S.show.folder.getFileHandle(name, { create: true });
            const w = await fh.createWritable();
            await w.write(xml);
            await w.close();
            $('xsqStatus').textContent = `Saved ${name} in "${S.show.folderName}". Open it in xLights and render.`;
            S.xsqSavedAt = Date.now();
            document.dispatchEvent(new CustomEvent('xl:xsq'));
        } catch (err) {
            console.error(err);
            $('xsqStatus').textContent = 'Could not save: ' + (err.message || err);
        }
    });

    function fmt(t) {
        const m = Math.floor(t / 60), s = t - m * 60;
        return `${m}:${s.toFixed(1).padStart(4, '0')}`;
    }

    // Pictures, videos and shaders in imported effects come from the show folder (or, when testing, the
    // served show folder: the path after "Show").
    const showFile = async path => {
        if (!S.show) return null;
        if (S.show.folder) { const f = await Show.pictureIn(S.show.folder, path); return f ? URL.createObjectURL(f) : null; }
        if (S.showBase) { const tail = String(path).split(/[\\/]show[\\/]/i).pop().replace(/\\/g, '/'); return S.showBase + tail.split('/').map(encodeURIComponent).join('/'); }
        return null;
    };
    Effects.setPictureLoader(showFile);
    if (typeof XLMedia !== 'undefined') XLMedia.setLoader(showFile);

    window.XLSeq = {
        S, regenerate, useShow,
        // Replace the plan with an imported xLights sequence (see Sequencer.importXsq).
        importXsq: text => {
            const song = XLWeb.song();
            const res = Sequencer.importXsq(text, song);
            if (S.plan) { S.history.push(snapshot()); S.future = []; }
            res.plan.ideaScheme = S.plan && S.plan.ideaScheme;
            S.plan = res.plan;
            savePlan();
            setPlan(res.plan, true);
            const props = new Set(), missing = new Set();
            for (const c of Object.values(res.plan.sections)) for (const r of c.rows) for (const t of r.targets) (Show.hasTarget(S.show, t) ? props : missing).add(t);
            document.dispatchEvent(new CustomEvent('xl:changed'));
            return { effects: res.effects, rows: res.rows, props: props.size, missing: [...missing], media: res.media };
        },
        // project files
        getPlan: () => S.plan ? JSON.parse(JSON.stringify(S.plan)) : null,
        setPlan: p => { S.plan = p; savePlan(); if (S.show) setPlan(p); },
        mediaPath: () => $('mediaPath').value.trim(),
        getBgAdj: () => S.bgAdj ? { ...S.bgAdj } : null,
        setBgAdj: a => { if (!a) return; S.bgAdj = { ...BG_DEFAULT, ...a }; if (S.show) { saveBgAdj(); syncBgInputs(); if (!S.bgAdjusting) updateWindow(); S.dirty = true; } else S.pendingBg = S.bgAdj; },
        setMediaPath: v => { if (v) $('mediaPath').value = v; },
        openExport,
        loadShowFromUrl: async (base) => useShow(async () => {
        const rgb = await (await fetch(base + 'xlights_rgbeffects.xml')).text();
        const show = Show.parse(rgb, '');
        show.folderName = 'test';
        S.showBase = base;
        show.backgroundUrl = base + show.backgroundName;
        for (const m of show.models.values()) if (m.image && m.image.path && !/^[a-z]:|^[\\/]/i.test(m.image.path)) m.image.url = base + m.image.path.replace(/\\/g, '/');
        return show;
    }) };
})();
