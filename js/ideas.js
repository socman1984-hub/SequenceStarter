'use strict';

// Random-but-sensible light ideas for a section or a whole song.
//
// Which effect a prop gets is weighted by what the owner's own 44 sequences
// actually use on that kind of prop (arches: SingleStrand 51% / Color Wash 38%,
// snowflakes: Shockwave 44%, windows: Marquee 41%, floods: On 56%, ...), then
// nudged by the section's energy: quiet parts lean to washes and twinkles,
// loud parts to chases, pinwheels and hits on the beat.
const Ideas = (() => {
    function rngFrom(seed) {
        let a = seed >>> 0;
        return () => {
            a |= 0; a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }
    const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
    const between = (rng, a, b) => a + rng() * (b - a);
    const ibetween = (rng, a, b) => Math.floor(between(rng, a, b + 1));
    function weighted(rng, w) {
        const entries = Object.entries(w).filter(([, v]) => v > 0);
        let tot = 0;
        for (const [, v] of entries) tot += v;
        let x = rng() * tot;
        for (const [k, v] of entries) { x -= v; if (x <= 0) return k; }
        return entries[entries.length - 1][0];
    }

    // ---------- what kind of prop is this ----------

    const CLASSES = [
        ['face', /sing|face/i],
        // English plus French, Spanish, German and Dutch prop names (matched without accents)
        ['star', /star|etoile|estrella|\bstern|\bster\b/i],
        ['megatree', /mega ?tree|mega ?(sapin|arbre|arbol|baum|boom)|grand (sapin|arbre)|arbol gigante/i],
        ['minitree', /mini ?tree|mini ?(sapin|arbre|arbol|baum|boom)|petits? (sapins|arbres)|arbolito/i],
        ['arch', /arch|\barco|\bbogen|\bboog/i],
        ['cane', /cane|canne|sucre d.?orge|baston|zuckerstange|zuurstok/i],
        ['spinner', /spinner|toupie/i],
        ['snowflake', /snow ?flake|flake|flocon|\bcopo|schneeflocke|sneeuwvlok/i],
        ['matrix', /matrix|pebble|tune ?to|matrice|matriz|\becran|pantalla|leinwand/i],
        ['cross', /cross|croix|\bcruz|kreuz|\bkruis/i],
        ['peace', /peace|\bpaix|\bpaz\b/i],
        ['window', /window|fenetre|ventana|fenster|\braam/i],
        ['flood', /flood|projecteur|\bfoco|strahler/i],
        ['wreath', /wreath|circle|ring|couronne|cercle|corona|kranz|\bkrans|circulo/i],
        ['roof', /roof|outline|house|vertical|horizontal|eave|gutter|icicle|maison|\btoit|\bmur\b|contour|gouttiere|glacon|\bbande|\bcasa\b|techo|tejado|carambano|\bhaus\b|\bdach|eiszapfen|\bhuis\b|\bdak\b|ijspegel/i],
    ];

    function nameClass(name) {
        name = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '');
        for (const [c, re] of CLASSES) if (re.test(name)) return c === 'face' ? null : c;
        return null;
    }

    // show.propTypes: what the user said a prop is (name -> class, or 'skip').
    function classify(show, name) {
        const set = show.propTypes && show.propTypes[name];
        if (set) return set;
        return guessClass(show, name);
    }
    function guessClass(show, name, seen = new Set()) {
        const g = show.groups.get(name);
        if (g && !seen.has(name)) {
            // A group is what most of its members are; its name only breaks a tie
            // ("EVERYTHING BUT STARBURST" is not a group of stars).
            seen.add(name);
            const counts = new Map();
            for (const mem of g.members) {
                const c = show.propTypes && show.propTypes[mem] ? show.propTypes[mem] : guessClass(show, mem, seen);
                counts.set(c, (counts.get(c) || 0) + 1);
            }
            const total = g.members.length;
            const byName = nameClass(name);
            let best = null, bestN = 0;
            for (const [c, n] of counts) if (c !== 'generic' && n > bestN) { best = c; bestN = n; }
            if (byName && (counts.get(byName) || 0) >= total * 0.5) return byName;
            if (best && bestN >= total * 0.6) return best;
            if (byName && !counts.size) return byName;
            return 'generic';
        }
        const m = show.models.get(name);
        if (m && m.mh) return 'movinghead';
        if (m && m.faces.length) return 'face';
        // "Model/SubModel": a part named for a shape ("MiniTree1/Star") is that
        // shape; an outline or segment of a prop is still that prop.
        if (!m && name.includes('/')) {
            const sub = nameClass(name.slice(name.indexOf('/') + 1));
            if (sub && sub !== 'roof') return sub;
            return guessClass(show, name.slice(0, name.indexOf('/')), seen);
        }
        const nc = nameClass(name);
        if (nc) return nc;
        if (m) {
            if (/Matrix$/.test(m.type)) return 'matrix';
            if (/^Tree/.test(m.type)) return m.nodes.length < 400 ? 'minitree' : 'megatree';
            if (m.type === 'Icicles') return 'roof';
            if (m.type === 'Candy Canes') return 'cane';
            if (m.type === 'Spinner') return 'spinner';
            if (m.type === 'Circle' || m.type === 'Wreath') return 'wreath';
            if (m.type === 'Sphere') return 'star';
            // a custom prop packed with pixels (a snow globe, a sign) works like a matrix
            if (m.type === 'Custom' && m.nodes.length >= 150 && m.bufW >= 10 && m.bufH >= 10 && m.nodes.length / (m.bufW * m.bufH) >= 0.45) return 'matrix';
            if (m.type === 'Arches') return 'arch';
            if (m.type === 'Window Frame') return 'window';
            if (m.type === 'Star') return 'star';
            if (m.type === 'Single Line' || m.type === 'Poly Line') return 'roof';
        }
        return 'generic';
    }

    // Which effects each kind of prop gets, and how often, come from the effect
    // choices (EffectPrefs: the "Effects for props" page; its Default is the
    // survey of his 44 sequences). sel: those choices, passed in with the options.
    const selOr = sel => sel || (typeof EffectPrefs !== 'undefined' ? EffectPrefs.current() : null);
    // target: a single prop or group with its own weights in a profile (else its kind's)
    // The prop whose own column (in a profile) a target uses: itself, the prop a part
    // belongs to, or, for a group, the prop with its own column that makes up most of it
    // ("All Mega Tree" uses the MegaTree column).
    let ownShow = null;
    const ownCache = new Map();
    function ownOf(target, sel) {
        const props = sel && sel.props;
        if (!target || !props || !Object.keys(props).length) return target;
        if (props[target]) return target;
        if (target.includes('/') && props[target.slice(0, target.indexOf('/'))]) return target.slice(0, target.indexOf('/'));
        if (!ownShow || !ownShow.groups.has(target)) return target;
        const key = target + '|' + Object.keys(props).join('|');
        if (!ownCache.has(key)) {
            const members = [...modelsOf(ownShow, [target])];
            const mine = members.filter(m => props[m]);
            ownCache.set(key, mine.length && mine.length >= members.length / 2 ? mine[0] : target);
            if (ownCache.size > 500) ownCache.clear();
        }
        return ownCache.get(key);
    }
    const steadyWeights = (cls, sel, target = null) => cls === 'movinghead' ? { moving: 1 } : EffectPrefs.weights('steady', cls, selOr(sel), ownOf(target, selOr(sel)));
    const hitWeights = (cls, sel, target = null) => EffectPrefs.weights('hits', cls, selOr(sel), ownOf(target, selOr(sel)));
    // A profile's own settings for an effect on this prop, most of the time, so ideas
    // reuse looks from the user's sequences rather than made-up ones.
    const learned = (effect, rng, ctx, cls, target) => {
        const lk = EffectPrefs.looksFor(cls, ownOf(target, selOr(ctx.fx)), effect, selOr(ctx.fx));
        return lk && rng() < 0.75 ? { ...lk[Math.floor(rng() * lk.length)] } : null;
    };
    const okFor = (part, cls, id, sel) => EffectPrefs.allowed(part, cls, id, selOr(sel));
    // the same for one prop or group, by its own column if it has one
    const okOn = (show, part, t, id, sel = null) => EffectPrefs.allowed(part, classify(show, t), id, selOr(sel), ownOf(t, selOr(sel)));
    // weights with the effects this kind of prop may not use taken out
    const onlyAllowed = (w, cls, sel, part = 'steady') => { const o = {}; for (const [k, v] of Object.entries(w)) if (v > 0 && okFor(part, cls, k, sel)) o[k] = v; return o; };
    const anyOf = w => Object.values(w).some(v => v > 0);
    // a layer tool row (Warp, Kaleidoscope): it reshapes the row under it
    const isTool = r => !!(Effects.get(r.effect) && Effects.get(r.effect).canvas);
    // an effect that needs the sung notes (Piano, Guitar) only when the song has them
    const usable = (id, ctx) => { const e = Effects.get(id); return !!e && (e.needs !== 'notes' || !!(ctx.song && ctx.song.lyr && ctx.song.lyr.notes && ctx.song.lyr.notes.length)); };
    // kinds of prop left out of an idea because no effect is switched on for them
    let skipped = new Set();
    // Round props: in a group, every one of them shows the same picture (Overlay),
    // and in loud parts they carry a fast rhythm of short hits.
    const ROUND = new Set(['spinner', 'snowflake', 'wreath', 'star']);
    // A feeling the user can pick for ideas: which effects it favours, how fast
    // things move, and how much it lifts or lowers the section's own energy.
    const FEELS = {
        auto: { label: 'From the song', mul: {}, speed: 1, shift: 0 },
        peaceful: { label: 'Peaceful', mul: { wash: 2, twinkle: 2, on: 1.5, chase: 0.6, shockwave: 0.3, pinwheel: 0.3, bars: 0.5, spirals: 0.6, fan: 0.5, ripple: 0.6 }, speed: 0.6, shift: -0.25 },
        joyful: { label: 'Joyful', mul: { chase: 1.5, bars: 1.4, twinkle: 1.2, marquee: 1.3, fan: 1.2 }, speed: 1, shift: 0.05 },
        playful: { label: 'Playful', mul: { pinwheel: 2, spirals: 1.8, marquee: 1.5, bars: 1.3, wash: 0.6, fan: 1.6, spirograph: 1.8 }, speed: 1.2, shift: 0.1 },
        powerful: { label: 'Powerful', mul: { shockwave: 2, chase: 1.3, bars: 1.3, wash: 0.5, twinkle: 0.5, on: 0.7, fan: 1.5, ripple: 1.5 }, speed: 1.4, shift: 0.25, beats: true },
        magical: { label: 'Magical / sparkly', mul: { twinkle: 2.2, butterfly: 2, spirals: 1.5, wash: 1.2, shockwave: 0.5, spirograph: 2, ripple: 1.3 }, speed: 0.8, shift: 0 },
    };
    const INTENSITIES = [
        { id: 'auto', label: 'From the song', value: null },
        { id: 'vcalm', label: 'Very calm', value: 0.1 },
        { id: 'calm', label: 'Calm', value: 0.3 },
        { id: 'medium', label: 'Medium', value: 0.5 },
        { id: 'lively', label: 'Lively', value: 0.72 },
        { id: 'full', label: 'Full on', value: 0.92 },
    ];

    // quiet parts lean to calm effects, loud ones to busy ones (effects say which they are)
    const CALM = new Set(['wash', 'twinkle', 'on', ...Effects.LIST.filter(e => e.mood === 'calm').map(e => e.id)]);
    const BUSY = new Set(['shockwave', 'pinwheel', 'bars', 'spirals', 'chase', 'fan', 'ripple', 'meteors', 'morph', 'strobe', 'vumeter', 'curtain', ...Effects.LIST.filter(e => e.mood === 'busy').map(e => e.id)]);

    // ---------- candidates ----------

    // "No Controller" usually means a parked prop; DMX moving heads are often set up
    // with an absolute channel and no controller named, so they always count.
    // Only when most props are on a controller: a layout made before the controllers
    // are set up has "No Controller" on everything, and then it means nothing.
    const parking = new WeakMap();
    const parks = show => {
        if (!parking.has(show)) {
            const ms = [...show.models.values()];
            parking.set(show, ms.filter(m => m.attrs.Controller === 'No Controller').length <= ms.length / 2);
        }
        return parking.get(show);
    };
    const inUse = (m, show) => (m.mh || m.attrs.Controller !== 'No Controller' || !parks(show)) && !/^old|old_/i.test(m.name);

    // One target per kind of prop: the broadest group if there is one
    // ("All Arches" rather than "Arches 1-3"), otherwise its models.
    // The models a list of targets (groups, models, submodels) covers.
    function modelsOf(show, targets) {
        const out = new Set();
        for (const t of targets || []) for (const n of Show.resolveTarget(show, t)) out.add(n.model.name);
        return out;
    }

    // excluded: model names the user wants left out of ideas. A group holding
    // any of them is skipped too, or it would light them anyway.
    function candidates(show, excluded = new Set()) {
        const byClass = new Map();
        const size = name => Show.resolveTarget(show, name).length;
        const clean = name => ![...modelsOf(show, [name])].some(m => excluded.has(m));
        for (const g of show.groups.keys()) {
            if (/\bno\b|only|-\d+$|old|override|^all$|^all \(/i.test(g)) continue;
            if (excluded.size && !clean(g)) continue;
            const c = classify(show, g);
            if (c === 'generic' || c === 'face' || c === 'skip') continue;
            const cur = byClass.get(c);
            const score = (/^all/i.test(g) ? 1e6 : 0) + size(g);
            if (!cur || score > cur.score) byClass.set(c, { score, targets: [g] });
        }
        for (const m of show.models.values()) {
            if (!inUse(m, show) || excluded.has(m.name)) continue;
            const c = classify(show, m.name);
            if (c === 'generic' || c === 'skip') continue;
            if (c === 'face') {
                const cur = byClass.get('face') || { score: 0, targets: [] };
                cur.targets.push(m.name);
                byClass.set('face', cur);
            } else if (!byClass.has(c)) {
                byClass.set(c, { score: 0, targets: [m.name], models: true });
            } else if (byClass.get(c).models) {
                byClass.get(c).targets.push(m.name);
            }
        }
        return byClass;
    }

    // A group holding (nearly) the whole show, whatever it is called ("All",
    // "Everything", "Whole House"): ideas use it for hits and sweeps that should
    // travel across the yard as one picture. At least 80% of the lights in use,
    // three or more kinds of prop, nothing left out by the user, no moving heads.
    function wholeHouse(show, excluded = new Set()) {
        const used = [...show.models.values()].filter(m => inUse(m, show) && !m.mh && !excluded.has(m.name) && !['face', 'skip'].includes(classify(show, m.name)));
        const total = used.reduce((a, m) => a + m.nodes.length, 0);
        if (!total) return null;
        let best = null, bestScore = 0;
        for (const g of show.groups.keys()) {
            if (/no|only|old|override/i.test(g)) continue;
            const ms = modelsOf(show, [g]);
            if ([...ms].some(n => excluded.has(n) || (show.models.get(n) && show.models.get(n).mh))) continue;
            const mine = used.filter(m => ms.has(m.name));
            const covered = mine.reduce((a, m) => a + m.nodes.length, 0);
            if (covered < total * 0.8) continue;
            if (new Set(mine.map(m => classify(show, m.name))).size < 3) continue;
            const score = covered / total + (/^(all|all props|everything|whole house)$/i.test(g) ? 0.1 : /^all|everything|whole/i.test(g) ? 0.05 : 0);
            if (score > bestScore) { best = g; bestScore = score; }
        }
        return best;
    }

    // ---------- each song its own effects (Variety) ----------
    //
    // With the same odds every song, each prop's favourite effect wins nearly every
    // time and every song looks alike. So before planning, a song draws a short set of
    // effects per kind of prop (its vocabulary) from the ones switched on, with the odds
    // flattened, tilted by how driving the song is, and away from the last songs' sets.
    // Inside the song everything picks from that set; across songs the sets differ.
    const VARIETY = [
        { id: 'familiar', label: 'Familiar', pow: 1, note: 'the same odds every song (the effect choices as they are)' },
        { id: 'mixed', label: 'Mixed', pow: 0.5, note: 'each song draws its own few effects per kind of prop' },
        { id: 'adventurous', label: 'Adventurous', pow: 0.25, note: 'own effects per song, rarely used ones come up often' },
    ];
    // screens and big round props carry more looks than simple outlines
    const WIDE = new Set(['megatree', 'matrix', 'spinner', 'snowflake']);
    const clamp01 = x => Math.max(0, Math.min(1, x));
    // How driving a song is, 0 (a soft ballad) .. 1 (a pounding one): mostly how many drum
    // hits it has per second. Loudness is measured relative to each song and tempo is often
    // read at double time on slow songs, so neither tells songs apart.
    function songDrive(song) {
        const o = song.model.onsets || {}, dur = Math.max(1, song.model.duration);
        const per = k => ((o[k] || []).filter(x => x.s >= 0.35).length) / dur;
        const drums = per('kick') + per('snare') + per('hat');
        return Math.round((0.8 * clamp01((drums - 0.5) / 3) + 0.2 * clamp01(per('all') / 1.5)) * 100) / 100;
    }
    // weighted draw of n keys, without repeats
    function drawSome(rng, w, n) {
        const left = { ...w }, out = [];
        while (out.length < n && anyOf(left)) { const k = weighted(rng, left); out.push(k); delete left[k]; }
        return out;
    }
    // recent: vocabularies of the last songs made here ([{ steady, hits }]), drawn away from
    function songVocab(song, show, { seed, variety = 'familiar', fx = null, recent = [] }) {
        const v = VARIETY.find(x => x.id === variety);
        if (!v || v.pow >= 1) return null;
        const sel = selOr(fx), rng = rngFrom(seed ^ 0x6a09e667), drive = songDrive(song);
        const ctx = { song };
        const out = { variety, drive, steady: {}, hits: {} };
        for (const cls of Object.keys(CLASS_LABELS)) {
            if (cls === 'face' || cls === 'skip' || cls === 'movinghead') continue;
            for (const part of ['steady', 'hits']) {
                const w0 = part === 'steady' ? steadyWeights(cls, sel) : hitWeights(cls, sel);
                const w = {};
                for (const [k, x] of Object.entries(w0)) {
                    const e = Effects.get(k);
                    if (!e || e.canvas || !usable(k, ctx)) continue;
                    let y = Math.pow(x, v.pow);
                    if (CALM.has(k)) y *= 0.5 + (1 - drive) * 1.5;
                    if (BUSY.has(k)) y *= 0.5 + drive * 1.5;
                    for (const r of recent) if (r && r[part] && (r[part][cls] || []).includes(k)) y *= 0.6;
                    if (y > 0) w[k] = y;
                }
                const n = part === 'hits' ? 2 : WIDE.has(cls) ? 3 : 2;
                if (Object.keys(w).length <= n) continue;
                let picked = [];
                if (part === 'steady') {
                    // something for the quiet parts and something for the loud ones
                    const calm = Object.fromEntries(Object.entries(w).filter(([k]) => CALM.has(k)));
                    const busy = Object.fromEntries(Object.entries(w).filter(([k]) => BUSY.has(k)));
                    if (anyOf(calm) && anyOf(busy)) picked = [weighted(rng, calm), weighted(rng, busy)];
                }
                const rest = { ...w };
                for (const k of picked) delete rest[k];
                out[part][cls] = picked.concat(drawSome(rng, rest, n - picked.length));
            }
        }
        return out;
    }
    // Weights cut down to the song's set for this kind of prop, at the song's flatter odds.
    // Layer tools (Warp…) stay as they are; if nothing allowed is left in the set (a prop
    // with its own column in a profile), the weights are left alone.
    function inVocab(w, ctx, part, cls) {
        const voc = ctx.vocab, list = voc && voc[part] && voc[part][cls];
        if (!list) return w;
        const pow = (VARIETY.find(x => x.id === voc.variety) || VARIETY[0]).pow;
        const out = {};
        for (const [k, x] of Object.entries(w)) {
            const e = Effects.get(k);
            if (e && e.canvas) out[k] = x;
            else if (list.includes(k) && x > 0) {
                // a soft song leans on its calm effects, a driving one on its busy ones
                let y = Math.pow(x, pow);
                if (CALM.has(k)) y *= 0.5 + (1 - voc.drive) * 1.5;
                if (BUSY.has(k)) y *= 0.5 + voc.drive * 1.5;
                out[k] = y;
            }
        }
        return Object.entries(out).some(([k, x]) => x > 0 && !(Effects.get(k) && Effects.get(k).canvas)) ? out : w;
    }

    // ---------- one row ----------

    function optionsFor(effect, rng, ctx) {
        const { energy, bars } = ctx;
        const fast = (0.5 + energy) * (ctx.speed || 1);
        switch (effect) {
            case 'chase': return {
                direction: pick(rng, ['Left-Right', 'Right-Left', 'From Middle', 'To Middle', 'Bounce from Left']),
                chases: ibetween(rng, 1, energy > 0.6 ? 3 : 2),
                rotations: Math.max(1, Math.round(bars / pick(rng, [1, 2, 4]) * fast)),
                size: ibetween(rng, 20, 50),
            };
            // 3D looks and moving value curves in the proportions his sequences use them
            case 'bars': return { direction: pick(rng, ['up', 'up', 'up', 'down', 'expand', 'compress', 'Left', 'Right']), bars: ibetween(rng, 2, 4), cycles: Math.max(1, Math.round(bars / 2 * fast)), look3d: rng() < 0.8 ? 1 : 0 };
            case 'spirals': return { count: ibetween(rng, 2, 4), rotation: (rng() < 0.5 ? -1 : 1) * ibetween(rng, 10, 30), thickness: ibetween(rng, 30, 60), look3d: rng() < 0.77 ? 1 : 0, twistMove: weighted(rng, { steady: 8, 'twist up': 1, wobble: 1 }) };
            case 'pinwheel': return { arms: ibetween(rng, 2, 6), speed: Math.round((rng() < 0.5 ? -1 : 1) * between(rng, 6, 22) * fast), twist: pick(rng, [0, 0, 100, -100]), look: weighted(rng, { '3D': 5, None: 3, '3D Inverted': 1, Sweep: 1 }), armMove: weighted(rng, { steady: 7, grow: 1, shrink: 1, pulse: 1 }) };
            case 'wave': return { type: rng() < 0.83 ? 'Sine' : 'Triangle', waves: pick(rng, [1, 2, 2.5, 3]), height: ibetween(rng, 40, 80), thickness: ibetween(rng, 10, 40), speed: Math.round(between(rng, 10, 40) * fast), direction: pick(rng, ['Right to Left', 'Left to Right']) };
            case 'meteors': return { direction: weighted(rng, { Down: 6, Up: 2, Left: 1, Right: 1 }), count: ibetween(rng, 15, 40), length: ibetween(rng, 15, 35), speed: Math.max(4, Math.round(between(rng, 6, 16) * fast)) };
            case 'curtain': return { effect: weighted(rng, { open: 6, 'open then close': 2, close: 2 }), edge: pick(rng, ['left', 'right', 'center', 'top', 'bottom']), times: ctx.hit ? 1 : Math.max(1, Math.round(bars / pick(rng, [2, 4]))) };
            case 'morph': return { direction: weighted(rng, { up: 5, down: 2, left: 1, right: 1 }), sweep: ibetween(rng, 15, 40) };
            case 'snowflakes': return { count: ibetween(rng, 8, 20), speed: ibetween(rng, 6, 14) };
            case 'strobe': return { count: ibetween(rng, 2, 6), duration: ibetween(rng, 4, 12) };
            case 'vumeter': return { type: weighted(rng, { sweep: 2, flash: 1 }), track: energy > 0.7 ? 'Beats' : pick(rng, ['Beats', 'Bars']), size: ibetween(rng, 3, 8) };
            case 'twinkle': return { count: Math.round(between(rng, 10, 25) + energy * 25), steps: ibetween(rng, 20, 50) };
            case 'wash': return { cycles: Math.max(1, Math.round(between(rng, 0.5, 2) * Math.max(1, bars / 8))) };
            case 'marquee': return { band: ibetween(rng, 2, 4), skip: ibetween(rng, 1, 3), speed: Math.round(between(rng, 2, 6) * fast) };
            case 'butterfly': return { speed: Math.round(between(rng, 5, 18) * fast) };
            case 'shockwave': return { width: ibetween(rng, 20, 50), move: weighted(rng, { still: 17, rise: 1, fall: 1, bounce: 1 }) };
            case 'fan': return ctx.hit
                ? { blades: ibetween(rng, 2, 5), width: ibetween(rng, 40, 80), turns: pick(rng, [0.5, 1, 1]), twist: pick(rng, [0, 90, -90]), reverse: rng() < 0.5 ? 1 : 0, grow: 40 }
                : { blades: ibetween(rng, 2, 6), width: ibetween(rng, 30, 70), turns: Math.max(1, Math.min(10, Math.round(bars / pick(rng, [2, 4]) * fast))), twist: pick(rng, [0, 0, 90, -90, 180]), reverse: rng() < 0.5 ? 1 : 0, grow: 100 };
            case 'ripple': return {
                shape: ctx.cls === 'snowflake' ? pick(rng, ['Snow Flake', 'Snow Flake', 'Circle']) : ctx.cls === 'star' ? pick(rng, ['Star', 'Star', 'Circle']) : pick(rng, ['Circle', 'Circle', 'Star', 'Square', 'Triangle']),
                movement: pick(rng, ['Explode', 'Explode', 'Implode']),
                thickness: ibetween(rng, 3, 6),
                cycles: ctx.hit ? 1 : Math.max(1, Math.min(30, Math.round(bars * pick(rng, [0.5, 1, 2]) * fast))),
            };
            case 'spirograph': return {
                R: ibetween(rng, 55, 90), r: ibetween(rng, 5, 30), d: ibetween(rng, 30, 90),
                speed: Math.max(1, Math.min(50, Math.round(between(rng, 5, 20) * fast))),
                animate: pick(rng, [0, 0, 5, -5, 10]), length: ibetween(rng, 20, 50), width: ibetween(rng, 1, 3),
            };
            case 'moving': {
                // calm parts: small, slow shapes; loud parts: big, fast ones, heads spread out
                const loud = energy > 0.6;
                return {
                    pattern: pick(rng, loud ? ['Eight', 'Lissajous', 'Diamond', 'Circle', 'Square'] : ['Circle', 'Eight', 'Leaf', 'Line']),
                    width: ibetween(rng, loud ? 50 : 15, loud ? 90 : 40), height: ibetween(rng, loud ? 25 : 8, loud ? 45 : 20),
                    pan: pick(rng, [0, 0, -20, 20]), tilt: pick(rng, [0, 0, 15, -15]),
                    cycles: Math.max(1, Math.round(bars / (loud ? pick(rng, [1, 2]) : pick(rng, [4, 8])) * (ctx.speed || 1))),
                    spread: pick(rng, loud ? [45, 90, 120, 180] : [0, 30, 45]),
                    dimmer: Math.round(loud ? 100 : 55 + energy * 50),
                };
            }
            case 'on': return energy < 0.4 ? { fadeIn: +(between(rng, 0.3, 1.5)).toFixed(1), fadeOut: +(between(rng, 0.3, 1.5)).toFixed(1) } : {};
        }
        // the other effects pick their own settings
        const eff = Effects.get(effect);
        if (eff && eff.rand) return eff.rand({ rng, pick: a => pick(rng, a), between: (a, b) => between(rng, a, b), ibetween: (a, b) => ibetween(rng, a, b), weighted: w => weighted(rng, w), chance: p => rng() < p }, { ...ctx, energy, bars, fast });
        return {};
    }

    // ---------- the colour plan ----------
    //
    // Each part gets one or two colours, not the whole scheme: verses take turns
    // between the scheme's first two colours (red verse, green verse), lifting
    // parts use both and swap them bar by bar on the hits, quiet parts go cool.

    function hsl(hex) {
        const [r, g, b] = Effects.hexToRgb(hex).map(v => v / 255);
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
        if (!d) return { h: 0, s: 0, l };
        const s = d / (1 - Math.abs(2 * l - 1));
        let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h *= 60; if (h < 0) h += 360;
        return { h, s, l };
    }
    function coolOf(cols) {
        const cool = cols.find(c => { const x = hsl(c); return x.s > 0.25 && x.h >= 170 && x.h <= 270; });
        if (cool) return cool;
        const hues = cols.map(hsl).filter(x => x.s > 0.3).map(x => x.h);
        const festive = hues.some(h => h < 20 || h > 340) && hues.some(h => h > 90 && h < 160);
        if (festive) return '#3C78FF';
        return cols.slice().sort((a, b) => hsl(b).l - hsl(a).l)[0];
    }
    function colourPlan(scheme, energy, lift, turn) {
        const cols = scheme.colors.length ? scheme.colors : ['#FFFFFF'];
        const A = cols[0], B = cols[1] || cols[0];
        const accent = cols[2] || cols.slice().sort((a, b) => hsl(b).l - hsl(a).l)[0];
        const odd = turn % 2 === 1;
        if (energy < 0.3) {
            const cool = coolOf(cols);
            return { base: [[cool], [cool, accent]], hit: [accent], house: [cool, accent], bar: false, accent };
        }
        const main = odd ? B : A, other = odd ? A : B;
        if (lift) return { base: [[main], [other], [main, other]], hit: [main, other], house: [main, other], bar: true, accent };
        return { base: [[main], [main, accent]], hit: [other], house: [other, accent], bar: true, accent };
    }
    const schemeTag = (colors, scheme) => colors.join() === scheme.colors.join() ? scheme.id : 'custom';

    // A small change between phrases of a long part: things that move turn round.
    const flipOptions = (effect, o) => Effects.flip(effect, o);

    // The parts a kind of prop is made of, from its submodels: numbered ones
    // ("Spoke 1".."Spoke 8") count as one part. A part must be on most of the
    // props and not be the whole prop. Up to three, biggest first.
    function partsOf(show, target) {
        const models = [...modelsOf(show, [target])].map(n => show.models.get(n)).filter(m => m && m.submodels && m.submodels.length >= 2);
        if (!models.length) return [];
        const base = n => n.replace(/[\s_-]*\d+$/, '').trim() || n;
        const parts = new Map();
        for (const m of models) {
            for (const sm of m.submodels) {
                const lit = sm.lines ? sm.lines.reduce((a, l) => a + l.length, 0) : 0;
                if (!lit || lit >= m.nodes.length * 0.9) continue;
                const b = base(sm.name);
                if (!parts.has(b)) parts.set(b, { name: b, models: new Set(), targets: [], lit: 0 });
                const p = parts.get(b);
                p.models.add(m.name); p.targets.push(m.name + '/' + sm.name); p.lit += lit;
            }
        }
        const need = Math.max(1, Math.ceil(models.length * 0.6));
        return [...parts.values()].filter(p => p.models.size >= need && p.targets.length <= 200)
            .sort((a, b) => b.lit - a.lit).slice(0, 3);
    }

    // A steady row for the part. Hits (shockwaves, flashes) are left to the
    // beat layer, so each part keeps a lit base and one clear rhythm on top.
    function rowFor(show, target, rng, ctx, cls = classify(show, target)) {
        if (cls === 'face') {
            return { id: Sequencer.newId(), trigger: 'singing', targets: [target], effect: 'faces', options: {}, colors: ['#FFFFFF'], scheme: 'white' };
        }
        const w = { ...inVocab(steadyWeights(cls, ctx.fx, target), ctx, 'steady', cls) };
        for (const k of Object.keys(w)) if (!usable(k, ctx)) delete w[k];
        if (!anyOf(w)) { skipped.add(cls); return null; }
        const e = ctx.style;
        for (const k of Object.keys(w)) {
            if (e < 0.25) { if (CALM.has(k)) w[k] *= 3; if (BUSY.has(k)) w[k] *= 0.25; }
            else if (e < 0.35) { if (CALM.has(k)) w[k] *= 1.8; if (BUSY.has(k)) w[k] *= 0.45; }
            else if (e > 0.65) { if (BUSY.has(k)) w[k] *= 1.5; if (k === 'wash' || k === 'on') w[k] *= 0.6; }
            if (ctx.feel && ctx.feel.mul[k]) w[k] *= ctx.feel.mul[k];
        }
        let effect = weighted(rng, w);
        let tool = null;
        if (Effects.get(effect) && Effects.get(effect).canvas) {
            const base = {};
            for (const [k, v] of Object.entries(w)) if (!(Effects.get(k) && Effects.get(k).canvas)) base[k] = v;
            if (!anyOf(base)) return null;
            tool = effect;
            effect = weighted(rng, base);
        }
        const colors = pick(rng, ctx.cp.base).slice();
        let options = learned(effect, rng, ctx, cls, target) || optionsFor(effect, rng, { ...ctx, energy: e, cls });
        if (ctx.flip) options = flipOptions(effect, options);
        const row = {
            id: Sequencer.newId(), trigger: 'span', targets: [target], effect, options,
            colors, scheme: schemeTag(colors, ctx.scheme),
            level: ctx.level,
        };
        if (effect === 'moving') { delete row.level; return row; }
        if (show.groups.has(target) && ROUND.has(cls)) row.overlay = true;
        // soft edges, as pro sequences have on nearly every effect: quiet parts
        // melt in, loud ones land hard; everything lets go gently
        if (ctx.energy < 0.6) row.softIn = Math.round((0.2 + (0.6 - ctx.energy) * 1.2) * 20) / 20;
        row.softOut = Math.round((0.25 + rng() * 0.25) * 20) / 20;
        // Lively parts: like his sequences, the look restarts every beat (or bar),
        // chases turning round and solids changing colour each time.
        const CHOP = { chase: ['beat', 'dir', 0.6], on: ['beat', 'colour', 0.45], wash: ['beat', 'colour', 0.35], bars: ['bar', 'dir', 0.3], pinwheel: ['bar', 'dir', 0.3], morph: ['beat', 'dir', 0.5], curtain: ['beat', 'dir', 0.5], fan: ['bar', 'dir', 0.25] };
        const ch = CHOP[effect];
        if (ch && ctx.style >= 0.55 && rng() < ch[2]) {
            row.chop = ch[0]; row.alt = ch[1];
            if (ch[1] === 'colour' && row.colors.length < 2) { row.colors = [...new Set([row.colors[0], ...(ctx.cp.hit || []), ctx.cp.accent].filter(Boolean))].slice(0, 2); row.scheme = schemeTag(row.colors, ctx.scheme); }
            delete row.softIn; row.softOut = 0.1;
        }
        // sparkles on about one row in seven (more when magical), some following the music
        const sp = ctx.feel && ctx.feel.mul && ctx.feel.mul.twinkle > 2 ? 0.4 : 0.15;
        if (ctx.energy >= 0.3 && rng() < sp) { row.sparkles = pick(rng, [50, 62, 62, 100]); if (rng() < 0.5) row.musicSparkles = true; }
        // the whole picture turning, on big screens
        if (['matrix', 'megatree', 'spinner'].includes(cls) && ['pinwheel', 'spirals', 'bars', 'wave', 'fan', 'butterfly'].includes(effect) && rng() < 0.12) row.spin = pick(rng, [1, 1, 2]);
        if (tool) {
            // the layer tool sits above the look and reshapes it (xLights Canvas mode)
            let topts = optionsFor(tool, rng, { ...ctx, energy: e, cls });
            const tr = { id: Sequencer.newId(), trigger: 'span', targets: row.targets.slice(), effect: tool, options: topts, colors: row.colors.slice(), scheme: row.scheme, level: 100 };
            if (row.chop) { delete row.chop; delete row.alt; }
            return [row, tr];
        }
        return row;
    }

    // Props that read well as a hit: how much his sequences use shockwaves / flashes on them.
    const HIT_PREF = { snowflake: 5, minitree: 4, star: 4, cross: 4, matrix: 3, megatree: 3, spinner: 3, peace: 2, cane: 2, arch: 2, roof: 1, window: 1, generic: 1 };
    // Big props mark the bar; small ones the beat.
    const BIG = new Set(['megatree', 'matrix', 'roof', 'flood']);

    // Options for an effect used as a hit.
    const hitOptions = (effect, rng, ctx, cls, target = null) => effect === 'pulse' ? {} : learned(effect, rng, ctx, cls, target) || (effect === 'shockwave' ? { width: ibetween(rng, 25, 50) } : optionsFor(effect, rng, { ...ctx, hit: true, cls }));

    function hitRow(show, target, rng, ctx) {
        const cls = classify(show, target);
        const w = inVocab(hitWeights(cls, ctx.fx, target), ctx, 'hits', cls);
        if (!anyOf(w)) return null;
        const effect = weighted(rng, w);
        let trigger;
        if (BIG.has(cls) || ctx.energy < 0.5) trigger = 'downbeats';
        else if (ctx.energy > 0.78) trigger = pick(rng, ['beats', 'kick']);
        else trigger = pick(rng, ['beats', 'beats', 'snare']);
        const colors = ctx.cp.hit.slice();
        const row = {
            id: Sequencer.newId(), trigger, targets: [target], effect,
            options: hitOptions(effect, rng, ctx, cls, target),
            colors, scheme: schemeTag(colors, ctx.scheme),
        };
        if (show.groups.has(target) && ROUND.has(cls)) row.overlay = true;
        return row;
    }

    // A new look for one row, from the same choices a part's idea uses: the
    // row keeps its lights and when it plays; the effect, its settings and colors
    // change. Words and faces keep their effect and only get new settings and colors.
    // allowed: the effect ids the row's editor offers for its trigger and lights.
    function rowIdea(row, section, song, show, { seed, scheme, feel = 'auto', intensity = null, fx = null, allowed = null }) {
        ownShow = show;
        const rng = rngFrom(seed);
        const f = FEELS[feel] || FEELS.auto;
        const clampE = x => Math.max(0.05, Math.min(0.95, x));
        let energy = partEnergies(song).get(section.id) ?? section.energy ?? 0.5;
        energy = intensity != null ? intensity : clampE(energy + f.shift);
        const bars = Math.max(1, section.bars || Math.round((section.e - section.s) / (song.grid.T * song.grid.meter)));
        const lift = LIFT.test(section.name) || energy >= 0.75;
        const cp = colourPlan(scheme, energy, lift, Math.max(0, turnOf(song, section)));
        const ctx = { energy, style: energy, bars, scheme, feel: f, speed: f.speed, level: levelFor(energy), cp, fx: selOr(fx), song };
        const target = row.of || row.targets[0];
        const cls = classify(show, target);
        const steady = row.trigger === 'span';
        const cur = Effects.get(row.effect);
        let effect = row.effect;
        if (!(cur && (cur.needsFace || row.effect === 'lyrictext'))) {
            const w = { ...(steady ? steadyWeights(cls, ctx.fx, target) : hitWeights(cls, ctx.fx, target)) };
            const tool = !!(cur && cur.canvas);
            for (const k of Object.keys(w)) {
                const e = Effects.get(k);
                if (!(w[k] > 0) || !usable(k, ctx) || (allowed && !allowed.has(k)) || !!(e && e.canvas) !== tool) delete w[k];
                else if (steady && ctx.feel && ctx.feel.mul[k]) w[k] *= ctx.feel.mul[k];
            }
            // the moving shape of a mask stays a shape (blades, spirals, a ring)
            if (row.blend === 'unmask') {
                const shapes = new Set(['fan', 'spirals', 'pinwheel', 'ripple', 'bars', 'spirograph', ...Effects.LIST.filter(x => x.maskShape).map(x => x.id)]);
                if (Object.keys(w).some(k => shapes.has(k))) for (const k of Object.keys(w)) if (!shapes.has(k)) delete w[k];
            }
            // always something different from what it has now, when there is a choice
            if (Object.keys(w).length > 1) delete w[row.effect];
            if (!anyOf(w)) return null;
            effect = weighted(rng, w);
        }
        let options;
        if (effect === 'faces') options = { ...row.options };
        else if (steady) options = learned(effect, rng, ctx, cls, target) || optionsFor(effect, rng, { ...ctx, cls });
        else options = hitOptions(effect, rng, ctx, cls, target);
        if (rng() < 0.5) options = flipOptions(effect, options);
        let colors = row.colors.slice();
        if (effect !== 'faces' && effect !== 'lyrictext') {
            const sets = [...cp.base, cp.hit, cp.house].filter(s => s && s.length && s.join() !== row.colors.join());
            if (sets.length) colors = pick(rng, sets).slice();
        }
        return { effect, options, colors, scheme: schemeTag(colors, scheme) };
    }

    // Mean loudness between two times, and the scale that maps it to 0 (the
    // quietest part of the song) .. 1 (the loudest part).
    function rawLoud(song, t0, t1) {
        const m = song.model, L = m.loudness, step = m.loudStep || 0.05;
        if (!L) return null;
        let sum = 0, n = 0;
        for (let i = Math.floor(t0 / step); i < Math.min(L.length, Math.ceil(t1 / step)); i++) { sum += L[i]; n++; }
        return n ? sum / n : null;
    }
    function energyScale(song) {
        const vals = song.sections.map(s => rawLoud(song, s.s, s.e)).filter(v => v != null);
        const lo = Math.min(...vals), hi = Math.max(...vals);
        const ok = vals.length && hi - lo > 0.02;
        return { ok, norm: v => (v == null || !ok ? null : (v - lo) / (hi - lo)) };
    }

    // How loud each part is against the rest of the song, 0 (quietest) .. 1 (loudest),
    // measured from the audio so split or renamed parts get their own value.
    function partEnergies(song) {
        const sc = energyScale(song);
        const out = new Map();
        for (const s of song.sections) out.set(s.id, sc.norm(rawLoud(song, s.s, s.e)) ?? s.energy ?? 0.5);
        return out;
    }

    const barsOf = (song, sec) => song.grid.bars.filter(b => b.s >= sec.s - 0.05 && b.s < sec.e - 0.05);

    // Where a long part changes gear: bar boundaries where the next 4 bars are
    // clearly louder or quieter than the 4 before. Returns phrases
    // [{ b0, b1, energy }] (bar indexes within the part; b1 exclusive).
    const PHRASE_MIN = 4, PHRASE_STEP = 0.15;
    function phrases(song, sec) {
        const bars = barsOf(song, sec), n = bars.length;
        const sc = energyScale(song);
        const whole = [{ b0: 0, b1: n, energy: null }];
        if (n < 2 * PHRASE_MIN || !sc.ok) return whole;
        const E = bars.map(b => sc.norm(rawLoud(song, b.s, Math.min(b.e, sec.e))) ?? 0);
        const mean = (i, j) => { let t = 0; for (let k = i; k < j; k++) t += E[k]; return t / Math.max(1, j - i); };
        const cand = [];
        for (let b = PHRASE_MIN; b <= n - PHRASE_MIN; b++) {
            const d = Math.abs(mean(b, b + PHRASE_MIN) - mean(b - PHRASE_MIN, b));
            // changes usually land on an even bar of the part
            if (d >= PHRASE_STEP) cand.push({ b, d: d * (b % 2 ? 0.85 : 1) });
        }
        cand.sort((x, y) => y.d - x.d);
        const cuts = [];
        for (const c of cand) {
            if (cuts.length >= 3) break;
            if (cuts.every(k => Math.abs(k - c.b) >= PHRASE_MIN)) cuts.push(c.b);
        }
        if (!cuts.length) return whole;
        cuts.sort((x, y) => x - y);
        const edges = [0, ...cuts, n];
        return edges.slice(0, -1).map((b0, i) => ({ b0, b1: edges[i + 1], energy: mean(b0, edges[i + 1]) }));
    }

    // Brightness of a part's steady lights: quiet parts glow, loud parts blaze.
    const levelFor = energy => Math.round((40 + 60 * energy) / 5) * 5;

    const hashStr = str => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; };

    // ---------- a section ----------

    // feel: a FEELS key; intensity: 0..1 to override the section's measured energy
    // ---------- the prop mix: how much ideas use each prop, per kind of section ----------
    //
    // mix = { extras: [target], levels: { [entryKey]: { '*': level, [kind]: level } } }
    // A section kind's own level wins over '*' (every part). Default: normal.

    const LEVELS = ['never', 'less', 'normal', 'more', 'always'];
    const LEVEL_WEIGHT = { less: 0.3, normal: 1, more: 3.5 };
    const CLASS_LABELS = {
        megatree: 'Mega tree', minitree: 'Mini trees', arch: 'Arches', cane: 'Candy canes', spinner: 'Spinners',
        snowflake: 'Snowflakes', matrix: 'Matrix', cross: 'Crosses', peace: 'Peace stakes', window: 'Windows',
        flood: 'Floods', star: 'Stars', movinghead: 'Moving heads', roof: 'House lines and icicles', wreath: 'Wreaths and circles', generic: 'Other', face: 'Singing face', skip: 'Not a prop (ideas skip it)',
    };

    function level(mix, key, kind) {
        const l = mix && mix.levels && mix.levels[key];
        // moving heads are in every idea unless the prop mix says otherwise
        const def = key === 'class:movinghead' ? 'always' : 'normal';
        if (!l) return def;
        return (kind && l[kind]) || l['*'] || def;
    }

    // The rows of the prop mix: one per prop type found in the show (floods
    // only when asked for), plus any prop or group the user added.
    function mixEntries(show, excluded = new Set(), mix = null) {
        const cands = candidates(show, excluded);
        const out = [];
        for (const [cls, c] of cands) {
            if (cls === 'face') continue;
            out.push({ key: 'class:' + cls, label: CLASS_LABELS[cls] || cls, targets: c.targets.slice(0, c.models ? 6 : 1), hiddenByDefault: cls === 'flood' });
        }
        for (const t of (mix && mix.extras) || []) {
            if ([...modelsOf(show, [t])].some(m => excluded.has(m))) continue;
            out.push({ key: 'target:' + t, label: t, targets: [t], extra: true });
        }
        return out;
    }

    // energy: how loud this part is (0..1, see partEnergies); style: the energy
    // that picks effects (a repeat uses its kind's, so verses share effects and
    // differ only in how many props are lit and how bright).
    const LIFT = /chorus|refrain|drop|hook/i;
    // Which repeat of its kind a part is (Verse 1 = 0, Verse 2 = 1, ...).
    const turnOf = (song, sec) => song.sections.filter(x => Sequencer.kindOf(x.name) === Sequencer.kindOf(sec.name)).findIndex(x => x.id === sec.id);

    // turn: which repeat (colours take turns); flip: turn moving things round
    // (a later phrase of a long part); matrixWords: the matrix shows the lyrics
    // in lifting parts and is a dim bed everywhere else.
    // mhParts: the parts moving heads join (null: every part)
    function sectionIdea(section, song, show, { pool, seed, scheme, feel = 'auto', intensity = null, exclude = [], mix = null, energy = null, style = null, turn = null, flip = false, matrixWords = false, mhParts = null, fx = null, vocab = null }) {
        const excluded = exclude instanceof Set ? exclude : modelsOf(show, exclude);
        ownShow = show;
        if (pool && pool.length && excluded.size) pool = pool.filter(t => ![...modelsOf(show, [t])].some(m => excluded.has(m)));
        const rng = rngFrom(seed);
        const bars = Math.max(1, section.bars || Math.round((section.e - section.s) / (song.grid.T * song.grid.meter)));
        const f = FEELS[feel] || FEELS.auto;
        if (energy == null) energy = partEnergies(song).get(section.id) ?? section.energy ?? 0.5;
        const clampE = x => Math.max(0.05, Math.min(0.95, x));
        energy = intensity != null ? intensity : clampE(energy + f.shift);
        // a quiet break looks like itself, not like its louder namesakes
        style = intensity != null ? intensity : style != null && energy >= 0.25 ? clampE(style + f.shift) : energy;
        const lift = LIFT.test(section.name) || energy >= 0.75;
        if (turn == null) turn = Math.max(0, turnOf(song, section));
        const cp = colourPlan(scheme, energy, lift, turn);
        const ctx = { energy, style, bars, scheme, feel: f, speed: f.speed, level: levelFor(energy), cp, flip, fx: selOr(fx), song, vocab };

        // Every prop type in a fixed order for this seed; the part takes as many
        // from the front as its loudness calls for, so a louder repeat adds props
        // and a quieter one drops them, keeping the rest the same.
        let order;
        const always = [];
        const usePool = !!(pool && pool.length);
        if (usePool) {
            order = pool.map(t => ({ key: 'target:' + t, targets: [t] }));
            // a part ticked in the Moving heads box gets the heads even with its own list
            const heads = mhParts && mhParts.includes(section.id) && candidates(show, excluded).get('movinghead');
            if (heads && !pool.some(t => classify(show, t) === 'movinghead')) order.push({ key: 'class:movinghead', targets: heads.targets });
        } else {
            const kind = Sequencer.kindOf(section.name);
            const entries = mixEntries(show, excluded, mix).filter(e => !e.hiddenByDefault || level(mix, e.key, kind) !== 'normal');
            const rest = [];
            for (const e of entries) {
                const lv = level(mix, e.key, kind);
                if (lv === 'never') continue;
                // a kind of prop with no effect switched on sits this idea out
                const ec = e.key.startsWith('class:') ? e.key.slice(6) : classify(show, e.targets[0]);
                if (!anyOf(steadyWeights(ec, fx, e.targets.length === 1 ? e.targets[0] : null)) && !e.targets.some(t => anyOf(steadyWeights(ec, fx, t)))) { skipped.add(ec); continue; }
                if (e.key === 'class:movinghead' && mhParts && !mhParts.includes(section.id)) continue;
                if (lv === 'always') always.push(e); else rest.push({ e, w: LEVEL_WEIGHT[lv] });
            }
            order = [];
            while (rest.length) {
                let sum = 0;
                for (const x of rest) sum += x.w;
                let r = rng() * sum, k = 0;
                while (k < rest.length - 1 && (r -= rest[k].w) > 0) k++;
                order.push(rest.splice(k, 1)[0].e);
            }
        }
        const total = always.length + order.length;
        const jitter = between(rng, -0.6, 0.6);
        let n = usePool ? total : Math.max(Math.min(3, total), Math.min(total, Math.round(1 + energy * (total - 1) + jitter)));
        n = Math.max(n, always.length);
        const chosen = always.concat(order).slice(0, n);
        const isMatrix = t => classify(show, t) === 'matrix';
        const words = matrixWords && lift && song.lyr && song.lyr.lines.length;
        // the words need the matrix, even in a part that would not otherwise use it
        if (words && !usePool && !chosen.some(e => e.targets.some(isMatrix))) {
            const m = order.find(e => e.targets.some(isMatrix));
            if (m) chosen.push(m);
        }

        // each prop's look comes from its own seed, so it stays put across repeats
        const rows = [];
        const propRng = t => rngFrom(seed ^ hashStr(t));
        for (const e of chosen) for (const t of e.targets) {
            const cls = classify(show, t);
            // Props made of parts (centres, rings, spokes): sometimes each part gets
            // its own look, the same part on every prop of the kind together.
            const pr = propRng('parts:' + t);
            const parts = (ROUND.has(cls) || cls === 'megatree' || cls === 'minitree') && energy >= 0.4 && pr() < 0.5 ? partsOf(show, t) : [];
            if (parts.length >= 2) {
                parts.forEach((pt, i) => {
                    // a part gets its prop's effects, unless it was given a type of its own (Prop types)
                    const own = show.propTypes && show.propTypes[pt.targets[0]];
                    if (own === 'skip') return;
                    for (const r of [].concat(rowFor(show, pt.targets[0], propRng(t + '#' + pt.name), ctx, own || cls) || [])) {
                        r.targets = pt.targets;
                        r.of = t;
                        if (i % 2 === 1) { r.colors = [ctx.cp.accent || r.colors[0]]; r.scheme = schemeTag(r.colors, ctx.scheme); }
                        rows.push(r);
                    }
                });
            } else rows.push(...[].concat(rowFor(show, t, propRng(t), ctx) || []));
        }
        // The matrix as a screen: a dim slow bed (it holds a third of the show's
        // bulbs, so anything bright on it swamps the house), words in the lifts.
        const screen = new Set();
        if (matrixWords) {
            for (const r of rows) if (r.trigger === 'span' && isMatrix(r.targets[0])) {
                // a slow wash, unless washes are switched off for it: then its own look, dimmed
                if (okOn(show, 'steady', r.targets[0], 'wash', ctx.fx)) { r.effect = 'wash'; r.options = { cycles: 1 }; }
                r.level = Math.min(r.level ?? 100, 25);
                screen.add(r.targets[0]);
            }
            if (words && screen.size) {
                const big = [...screen].map(t => show.models.get(t)).filter(Boolean).sort((x, y) => y.nodes.length - x.nodes.length)[0];
                if (big) rows.push({ id: Sequencer.newId(), trigger: 'lines', targets: [big.name], effect: 'lyrictext', options: { size: Math.max(8, Math.round((big.bufH || 20) * 0.6)) }, colors: ['#FFFFFF'], scheme: 'custom' });
            }
        }

        // Big singing props (a snow globe with a face) carry a soft background in
        // every part; the face is drawn on top of it while someone sings.
        const faceCands = candidates(show, excluded).get('face');
        for (const t of (faceCands ? faceCands.targets : [])) {
            const m = show.models.get(t);
            if (!m || m.nodes.length < 300 || (usePool && !pool.includes(t))) continue;
            const fr = propRng('bed:' + t);
            const bedW = {};
            for (const [k, v] of Object.entries(energy < 0.35 ? { wash: 4, twinkle: 3 } : { wash: 3, twinkle: 3, butterfly: 2 })) if (okOn(show, 'steady', t, k, ctx.fx)) bedW[k] = v;
            if (!anyOf(bedW)) continue;
            const effect = weighted(fr, bedW);
            const colors = pick(fr, ctx.cp.base).slice();
            let options = optionsFor(effect, fr, ctx);
            if (ctx.flip) options = flipOptions(effect, options);
            rows.push({ id: Sequencer.newId(), trigger: 'span', targets: [t], effect, options, colors, scheme: schemeTag(colors, ctx.scheme), level: Math.round(ctx.level * 0.5 / 5) * 5 });
        }

        // Screens (matrices, dense props) and mega trees get a layered look, unless
        // the matrix is showing the words. Half the time a mask: a colourful bed
        // seen only through a moving shape (blades, spirals, a growing ring);
        // otherwise a second, lighter effect on top of the base.
        if (energy >= 0.3) {
            for (const r of rows.slice()) {
                if (r.trigger !== 'span' || r.of || screen.has(r.targets[0]) || isTool(r)) continue;
                const cls = classify(show, r.targets[0]);
                if (cls !== 'matrix' && !(cls === 'megatree' && energy >= 0.45)) continue;
                const lr = propRng('layer:' + r.targets[0]);
                if (lr() < 0.5) {
                    const shapes = onlyAllowed({ fan: 3, spirals: 3, pinwheel: 2, ripple: 2, bars: 2, spirograph: cls === 'matrix' ? 2 : 0, ...Object.fromEntries(Effects.LIST.filter(x => x.maskShape).map(x => [x.id, 1])) }, cls, ctx.fx);
                    const beds = onlyAllowed({ butterfly: 2, wash: 1 }, cls, ctx.fx);
                    if (!anyOf(shapes) || !anyOf(beds)) continue;
                    r.effect = weighted(lr, beds);
                    r.options = learned(r.effect, lr, ctx, cls, r.targets[0]) || optionsFor(r.effect, lr, ctx);
                    const bed = ctx.cp.base.reduce((a, b) => (b.length > a.length ? b : a), []).slice();
                    if (bed.length < 2 && ctx.cp.accent && !bed.includes(ctx.cp.accent)) bed.push(ctx.cp.accent);
                    r.colors = bed; r.scheme = schemeTag(bed, ctx.scheme);
                    const shape = weighted(lr, shapes);
                    let options = learned(shape, lr, ctx, cls, r.targets[0]) || optionsFor(shape, lr, { ...ctx, cls });
                    if (ctx.flip) options = flipOptions(shape, options);
                    rows.push({ id: Sequencer.newId(), trigger: 'span', targets: r.targets.slice(), effect: shape, options, colors: ['#FFFFFF'], scheme: 'white', level: r.level ?? 100, blend: 'unmask', softIn: r.softIn, softOut: r.softOut });
                    continue;
                }
                if (cls !== 'matrix') continue;
                const overs = onlyAllowed({ twinkle: 5, spirals: 3, bars: 2, fan: 2, spirograph: 2 }, cls, ctx.fx);
                if (!anyOf(overs)) continue;
                const over = weighted(lr, overs);
                if (over === r.effect) continue;
                const colors = [ctx.cp.accent || r.colors[0]];
                let options = learned(over, lr, ctx, cls, r.targets[0]) || optionsFor(over, lr, ctx);
                if (ctx.flip) options = flipOptions(over, options);
                rows.push({ id: Sequencer.newId(), trigger: 'span', targets: r.targets.slice(), effect: over, options, colors, scheme: schemeTag(colors, ctx.scheme), level: Math.round((r.level ?? 100) * 0.7 / 5) * 5 });
            }
        }

        // The beat layer: one prop type (two when loud) carries the rhythm on top of
        // a dimmer base; everything else stays steady.
        const dimmed = new Set();
        const hitCount = energy < 0.3 ? 0 : energy > 0.7 || f.beats ? 2 : 1;
        if (hitCount) {
            const cand = chosen.filter(e => e.targets.some(t => !['face', 'movinghead'].includes(classify(show, t)) && !screen.has(t) && anyOf(hitWeights(classify(show, t), ctx.fx, t))));
            const picked = [];
            const hr = rngFrom(seed ^ 0x5bd1e995);
            while (picked.length < hitCount && cand.length) {
                const ws = cand.map(e => HIT_PREF[classify(show, e.targets[0])] || 1);
                // with two, prefer one big prop (on the bar) and one small (on the beat)
                if (picked.length === 1) cand.forEach((e, i) => { if (BIG.has(classify(show, e.targets[0])) !== BIG.has(classify(show, picked[0].targets[0]))) ws[i] *= 3; });
                const sum = ws.reduce((x, y) => x + y, 0);
                let r = hr() * sum, k = 0;
                while (k < cand.length - 1 && (r -= ws[k]) > 0) k++;
                picked.push(cand.splice(k, 1)[0]);
            }
            for (const e of picked) {
                const tg = e.targets.filter(t => classify(show, t) !== 'face');
                for (const r of rows) if ((tg.includes(r.targets[0]) || tg.includes(r.of)) && r.level != null && !r.blend && !isTool(r)) { r.level = Math.round(r.level * 0.5 / 5) * 5; dimmed.add(r); }
                // one row for the whole prop type, so its hits land together
                const h = hitRow(show, tg[0], propRng('hit:' + tg[0]), ctx);
                if (!h) continue;
                h.targets = tg;
                rows.push(h);
            }
        }
        // Loud parts: round props carry a fast rhythm of short hits, kick and snare
        // in turn (or every beat), as pro sequences do, over a dimmer base.
        if (energy >= 0.6) {
            const inPart = list => (list || []).filter(o => o.s >= 0.35 && o.t >= section.s && o.t < section.e).length;
            const both = inPart(song.model.onsets.kick) >= bars * 2 && inPart(song.model.onsets.snare) >= bars;
            const round = [...new Set(chosen.flatMap(e => e.targets))].filter(t => ROUND.has(classify(show, t))).slice(0, 2);
            round.forEach((t, i) => {
                const hr = propRng('rhythm:' + t);
                const have = new Set(rows.filter(r => r.trigger !== 'span' && r.targets.includes(t)).map(r => r.trigger));
                const trigs = both ? (i === 0 ? ['kick', 'snare'] : ['snare']) : (i === 0 ? ['beats'] : []);
                for (const trig of trigs) {
                    if (have.has(trig) || (trig !== 'beats' && have.has('beats'))) continue;
                    const hw = inVocab(hitWeights(classify(show, t), ctx.fx, t), ctx, 'hits', classify(show, t));
                    if (!anyOf(hw)) continue;
                    const effect = weighted(hr, hw);
                    const colors = trig === 'snare' ? [ctx.cp.accent || ctx.cp.hit[0]] : ctx.cp.hit.slice();
                    const row = { id: Sequencer.newId(), trigger: trig, targets: [t], effect, options: hitOptions(effect, hr, ctx, classify(show, t), t), colors, scheme: schemeTag(colors, ctx.scheme) };
                    if (show.groups.has(t)) row.overlay = true;
                    rows.push(row);
                }
                for (const r of rows) if (r.trigger === 'span' && (r.targets[0] === t || r.of === t) && r.level != null && !dimmed.has(r) && !r.blend && !isTool(r)) { r.level = Math.round(r.level * 0.6 / 5) * 5; dimmed.add(r); }
            });
        }
        // Melody: a small prop flashes on each sung note while someone sings, or on
        // the music's own hits (note onsets) in instrumental stretches.
        {
            const mr = rngFrom(seed ^ 0x3c6ef372);
            const small = [...new Set(chosen.flatMap(e => e.targets))].filter(t => ['star', 'minitree', 'snowflake', 'peace', 'cross'].includes(classify(show, t)) && !rows.some(r => r.trigger !== 'span' && r.targets.includes(t)));
            const sung = song.lyr && song.lyr.notes && song.lyr.notes.filter(x => x.s >= section.s && x.s < section.e).length >= bars;
            if (small.length && energy >= 0.3 && mr() < 0.35) {
                const t = pick(mr, small);
                const trig = sung ? 'notes' : (song.model.onsets.all || []).length ? 'onsets' : null;
                const mw = inVocab(hitWeights(classify(show, t), ctx.fx, t), ctx, 'hits', classify(show, t));
                const me = mw.pulse ? 'pulse' : anyOf(mw) ? weighted(mr, mw) : null;
                if (trig && me) rows.push({ id: Sequencer.newId(), trigger: trig, targets: [t], effect: me, options: hitOptions(me, mr, ctx, classify(show, t), t), colors: [ctx.cp.accent || ctx.cp.hit[0]], scheme: 'custom', level: 80 });
            }
        }
        // Loud parts: the whole house hits together over a dimmer base. One prop
        // flashing barely moves the show; the same hit on every prop is what reads
        // as punch. Each hit takes the next colour, so red and green alternate.
        if (energy >= 0.45) {
            const lit = rows.filter(r => r.trigger === 'span' && r.effect !== 'faces' && r.effect !== 'moving' && !r.blend && !isTool(r) && !screen.has(r.targets[0]));
            if (lit.length >= 3) {
                for (const r of lit) r.level = Math.round(r.level * (energy >= 0.6 ? 0.6 : 0.8) / 5) * 5;
                const hasKick = (song.model.onsets.kick || []).filter(o => o.s >= 0.35 && o.t >= section.s && o.t < section.e).length >= bars * 2;
                const trigger = energy > 0.85 && hasKick ? 'kick' : energy > 0.7 ? 'beats' : 'downbeats';
                const cols = cp.house.slice();
                const row = { id: Sequencer.newId(), trigger, targets: [...new Set(lit.flatMap(r => r.of ? [r.of] : r.targets))].filter(t => okOn(show, 'hits', t, 'pulse', ctx.fx)), effect: 'pulse', options: {}, colors: cols, scheme: schemeTag(cols, ctx.scheme), level: 70 };
                // with a whole-house group, the hit often travels across the yard
                // instead: a ring from the middle or a chase, on every bar
                const house = wholeHouse(show, excluded);
                const hr = rngFrom(seed ^ 0x5be0cd19);
                if (house && (!pool || !pool.length || pool.includes(house)) && energy >= 0.6 && hr() < 0.5) {
                    const sweep = hr() < 0.5 && ['megatree', 'matrix', 'spinner', 'snowflake', 'star', 'arch'].some(c => okFor('hits', c, 'shockwave', ctx.fx)) ? 'shockwave' : 'chase';
                    Object.assign(row, { trigger: 'downbeats', targets: [house], effect: sweep, perModel: false, level: 80,
                        options: sweep === 'shockwave' ? { width: 25 } : { direction: pick(hr, ['Left-Right', 'Right-Left', 'From Middle', 'To Middle']), chases: 1, rotations: 1, size: 30 } });
                }
                if (cp.bar && cols.length > 1) row.colourBy = 'bar';
                if (row.targets.length) rows.push(row);
            }
        }
        return rows;
    }

    // A part, split into phrases where its energy changes: the same props and
    // effects throughout, but each phrase lights as much as its own loudness asks
    // for, takes the next colour turn, and turns moving things round.
    // phrased: false keeps the part as one block.
    function partIdea(section, song, show, opts) {
        const subs = opts.phrased === false ? [] : phrases(song, section);
        if (subs.length < 2) return sectionIdea(section, song, show, opts);
        const measured = partEnergies(song).get(section.id);
        const bump = opts.energy != null && measured != null ? opts.energy - measured : 0;
        const turn = opts.turn ?? Math.max(0, turnOf(song, section));
        const rows = [];
        subs.forEach((p, i) => {
            const r = sectionIdea(section, song, show, { ...opts, energy: Math.max(0, Math.min(1, p.energy + bump)), turn: turn + i, flip: i % 2 === 1 });
            for (const x of r) x.bars = [p.b0, p.b1];
            rows.push(...r);
        });
        return rows;
    }

    // Just the moving-head row(s) for a part: the same choices sectionIdea would
    // make for them (loudness, colours, speed), without touching anything else.
    function movingHeadIdea(section, song, show, { seed, scheme, feel = 'auto', intensity = null, exclude = [] }) {
        const excluded = exclude instanceof Set ? exclude : modelsOf(show, exclude);
        const c = candidates(show, excluded).get('movinghead');
        if (!c || !c.targets.length) return [];
        const bars = Math.max(1, section.bars || Math.round((section.e - section.s) / (song.grid.T * song.grid.meter)));
        const f = FEELS[feel] || FEELS.auto;
        let energy = partEnergies(song).get(section.id) ?? section.energy ?? 0.5;
        energy = intensity != null ? intensity : Math.max(0.05, Math.min(0.95, energy + f.shift));
        const lift = LIFT.test(section.name) || energy >= 0.75;
        const cp = colourPlan(scheme, energy, lift, Math.max(0, turnOf(song, section)));
        const ctx = { energy, style: energy, bars, scheme, feel: f, speed: f.speed, level: levelFor(energy), cp, flip: false, fx: selOr(null), song };
        return c.targets.flatMap(t => [].concat(rowFor(show, t, rngFrom(seed ^ hashStr(t)), ctx) || []));
    }

    // ---------- the whole song ----------

    // sections: which sections get a new idea (default all); whole: redo the
    // whole-song layer too. Returns only what was asked for.
    // ---------- transitions between parts ----------

    const TRANSITIONS = [
        ['cut', 'Straight cut'],
        ['ramp', 'Ramp up'],
        ['sweep', 'Sweep in'],
        ['burst', 'Burst'],
        ['colourhit', 'Color hit'],
        ['crossfade', 'Crossfade'],
        ['build', 'Build & land (dark, then flash)'],
        ['wipe', 'Wipe in'],
        ['circlein', 'Circle burst in'],
    ];

    // The props transitions use: the big ones for ramps and sweeps, the ones
    // that read as a burst for shockwaves.
    function transitionProps(show, excluded = new Set(), fx = null) {
        const cands = candidates(show, excluded);
        return {
            big: ['roof', 'megatree', 'arch'].filter(c => cands.has(c)).map(c => cands.get(c).targets[0]),
            bursty: ['megatree', 'matrix', 'snowflake', 'star', 'cross'].filter(c => cands.has(c)).map(c => cands.get(c).targets[0]).slice(0, 3),
            house: wholeHouse(show, excluded),
            // ramps brighten with Solid color: only props it is switched on for
            canFlash: t => okOn(show, 'hits', t, 'pulse', fx),
            ramp: ['roof', 'megatree', 'arch'].filter(c => cands.has(c) && okOn(show, 'steady', cands.get(c).targets[0], 'on', fx)).map(c => cands.get(c).targets[0]),
        };
    }

    // How part B comes in after part A. Everything a transition adds is tagged
    // with B's id, so a new choice first takes the old one away.
    function applyTransition(plan, song, A, B, move, { props, scheme, rng = Math.random, doA = true, doB = true }) {
        const ca = plan.sections[A.id], cb = plan.sections[B.id];
        const tag = B.id;
        for (const c of [ca, cb]) if (c) {
            c.rows = c.rows.filter(r => r.tr !== tag);
            for (const r of c.rows) {
                if (r.trOut === tag) { delete r.endFade; delete r.trOut; }
                if (r.trIn === tag) { delete r.startFade; delete r.trIn; delete r.inTr; delete r.inTrTime; }
            }
        }
        if (ca && ca.dipFor === tag) { delete ca.dip; delete ca.dipFor; }
        if (cb) cb.transition = move;
        if (move === 'cut') {
            // a straight cut: no soft edges where the parts meet
            const nb = barsOf(song, A).length;
            if (doA && ca) for (const r of ca.rows) if (r.trigger === 'span' && (!r.bars || r.bars[1] >= nb)) delete r.softOut;
            if (doB && cb) for (const r of cb.rows) if (r.trigger === 'span' && (!r.bars || r.bars[0] === 0)) delete r.softIn;
            return;
        }
        const sa = doA && ca, sb = doB && cb;
        const barLen = song.grid.T * (song.grid.meter || 4);
        const lit = () => [...new Set((cb ? cb.rows : []).filter(r => r.trigger === 'span' && r.effect !== 'faces' && r.effect !== 'moving').flatMap(r => r.targets))];
        const colour = (() => {
            const n = new Map();
            for (const r of (cb ? cb.rows : [])) if (r.trigger === 'span' && r.colors && r.colors[0]) n.set(r.colors[0], (n.get(r.colors[0]) || 0) + 1);
            return [...n].sort((x, y) => y[1] - x[1]).map(x => x[0])[0] || scheme.colors[0];
        })();
        const flashable = () => props.canFlash ? lit().filter(props.canFlash) : lit();
        const add = (c, row) => c.rows.push({ id: Sequencer.newId(), tr: tag, scheme: 'custom', options: {}, ...row });
        switch (move) {
            case 'build':
                // a held breath, then the whole house lands together
                if (sa) {
                    ca.dip = 1.5; ca.dipFor = tag;
                    const ramp = props.ramp || props.big;
                    if (ramp.length) add(ca, { trigger: 'leadin', targets: ramp, effect: 'on', options: { start: 5, end: 100 }, colors: [colour] });
                }
                if (sb && flashable().length) add(cb, { trigger: 'first', targets: flashable(), effect: 'pulse', colors: [scheme.colors[2] || '#FFFFFF'] });
                break;
            case 'ramp':
                // the big props brighten over the last two bars; no gap
                if (sa && (props.ramp || props.big).length) add(ca, { trigger: 'leadin', targets: props.ramp || props.big, effect: 'on', options: { start: 10, end: 100 }, colors: [colour] });
                break;
            case 'sweep':
                // a chase runs across the house in the last bar: through the whole-house
                // group as one picture if there is one, else along each big prop
                if (sa && props.house) add(ca, { trigger: 'lastbar', targets: [props.house], effect: 'chase', perModel: false, options: { direction: pick(rng, ['Left-Right', 'Right-Left', 'From Middle']), chases: 1, rotations: 1, size: 40 }, colors: [colour] });
                else if (sa && props.big.length) add(ca, { trigger: 'lastbar', targets: props.big, effect: 'chase', options: { direction: pick(rng, ['Left-Right', 'Right-Left', 'From Middle']), chases: 1, rotations: 1, size: 40 }, colors: [colour] });
                break;
            case 'burst':
                // a shockwave from the centre props as the part starts
                if (sb && props.bursty.length) add(cb, { trigger: 'first', targets: props.bursty, effect: 'shockwave', options: { width: 40 }, colors: [colour] });
                break;
            case 'colourhit':
                // the new part lands with a flash in its own colour
                if (sb && flashable().length) add(cb, { trigger: 'first', targets: flashable(), effect: 'pulse', colors: [colour], level: 70 });
                break;
            case 'wipe':
            case 'circlein':
                // the new part's lights wipe in from the top, or open out from the centre
                if (sb) for (const r of cb.rows) if (r.trigger === 'span' && r.effect !== 'faces' && r.effect !== 'moving' && (!r.bars || r.bars[0] === 0)) { r.inTr = move === 'wipe' ? 'wipe' : 'circle'; r.inTrTime = Math.min(barLen, (B.e - B.s) / 3); r.trIn = tag; }
                break;
            case 'crossfade': {
                // one look melts into the next over about a bar
                if (sa) {
                    const nb = barsOf(song, A).length, len = Math.min(barLen, (A.e - A.s) / 3);
                    for (const r of ca.rows) if (r.trigger === 'span' && r.effect !== 'faces' && (!r.bars || r.bars[1] >= nb) && !(r.endFade > 0)) { r.endFade = len; r.trOut = tag; }
                }
                if (sb) {
                    const len = Math.min(barLen, (B.e - B.s) / 3);
                    for (const r of cb.rows) if (r.trigger === 'span' && r.effect !== 'faces' && (!r.bars || r.bars[0] === 0)) { r.startFade = len; r.trIn = tag; }
                }
                break;
            }
        }
    }

    // schemes: { [sectionId]: scheme } for parts that have their own colours
    function planIdea(song, show, { seed, scheme, alike, pools, sections, whole = true, feel = 'auto', intensity = null, exclude = [], mix = null, matrixWords = false, phrased = true, mhParts = null, schemes = null, fx = null, louds = null, variety = 'familiar', vocab, recent = [] }) {
        const rng = rngFrom(seed);
        const plan = Sequencer.emptyPlan();
        // the song's own effects: given (only some parts are redone), or drawn now
        if (vocab === undefined) vocab = songVocab(song, show, { seed, variety, fx, recent });
        plan.vocab = vocab;
        const excluded = modelsOf(show, exclude);
        const cands = candidates(show, excluded);
        const all = song.sections;
        const energies = partEnergies(song);
        // the last of the lifting parts is the peak of the song
        const liftParts = all.filter(s => LIFT.test(s.name));
        if (liftParts.length) {
            const last = liftParts[liftParts.length - 1];
            energies.set(last.id, Math.min(1, energies.get(last.id) + 0.1));
        }
        // parts the user set a loudness for (0..1) are that loud, exactly
        if (louds) for (const [id, v] of Object.entries(louds)) if (energies.has(id)) energies.set(id, v);
        const ending = endingFade(song);
        // floods: a slow wash under the whole song, or a solid color if washes are
        // switched off for them, or nothing if both are
        const floodFx = whole && cands.has('flood') && ['wash', 'on'].find(id => okOn(show, 'steady', cands.get('flood').targets[0], id, fx));
        if (floodFx) {
            const row = { id: Sequencer.newId(), trigger: 'span', targets: cands.get('flood').targets, effect: floodFx, options: floodFx === 'wash' ? { cycles: Math.max(1, Math.round(song.model.duration / 30)) } : {}, colors: floodFx === 'wash' ? scheme.colors.slice() : [scheme.colors[0]], scheme: floodFx === 'wash' ? scheme.id : 'custom', level: 60 };
            if (ending) row.endFade = ending;
            plan.whole.rows.push(row);
        }
        if (whole && song.lyr && cands.has('face')) {
            for (const f of cands.get('face').targets) plan.whole.rows.push({ id: Sequencer.newId(), trigger: 'singing', targets: [f], effect: 'faces', options: {}, colors: ['#FFFFFF'], scheme: 'white' });
        }
        // a repeat shares its kind's seed and effect style; its own loudness sets how much is lit
        const kindSeed = new Map(), kindStyle = new Map();
        for (const s of all) {
            const k = Sequencer.kindOf(s.name);
            if (!kindSeed.has(k)) kindSeed.set(k, Math.floor(rng() * 2 ** 31));
            kindStyle.set(k, (kindStyle.get(k) || []).concat(energies.get(s.id)));
        }
        const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
        const todo = sections || all;
        for (const s of todo) {
            const kind = Sequencer.kindOf(s.name);
            const pool = pools && pools[s.id];
            const own = !alike || !!(pool && pool.length);
            const rows = partIdea(s, song, show, {
                pool, seed: own ? Math.floor(rng() * 2 ** 31) : kindSeed.get(kind), scheme: (schemes && schemes[s.id]) || scheme, feel, intensity: louds && louds[s.id] != null ? louds[s.id] : intensity, exclude: excluded, mix,
                energy: energies.get(s.id), style: own ? null : avg(kindStyle.get(kind)), matrixWords, phrased, mhParts, fx, vocab,
            });
            plan.sections[s.id] = { rows, pool: pool || [] };
        }
        // Transitions between parts. A lift (into a chorus, or a big jump in
        // loudness) gets one of several moves, never the same twice running; the
        // dark-then-flash "build and land" is kept for the single biggest lift.
        // A big drop crossfades down.
        if (intensity == null) {
            const doing = new Set(todo.map(s => s.id));
            const trng = rngFrom(seed ^ 0x2545f491);
            const props = transitionProps(show, excluded, fx);
            const pairs = [];
            for (let i = 0; i + 1 < all.length; i++) {
                const A = all[i], B = all[i + 1];
                const ea = energies.get(A.id), eb = energies.get(B.id);
                const lift = eb > 0.5 && (eb - ea > 0.2 || (LIFT.test(B.name) && !LIFT.test(A.name) && eb >= ea));
                if (lift) pairs.push({ A, B, jump: eb - ea, kind: 'lift' });
                else if (ea - eb > 0.35) pairs.push({ A, B, jump: eb - ea, kind: 'drop' });
            }
            const lifts = pairs.filter(p => p.kind === 'lift');
            const biggest = lifts.length ? lifts.reduce((x, y) => (y.jump > x.jump ? y : x)) : null;
            let prev = null;
            for (const p of pairs) {
                if (!doing.has(p.A.id) && !doing.has(p.B.id)) continue;
                let move;
                if (p.kind === 'drop') move = 'crossfade';
                else if (p === biggest && p.jump >= 0.3) move = 'build';
                else {
                    const opts = p.jump >= 0.35 ? ['ramp', 'sweep', 'burst', 'circlein'] : p.jump >= 0.2 ? ['ramp', 'sweep', 'burst', 'colourhit', 'wipe', 'circlein'] : ['crossfade', 'colourhit', 'sweep', 'ramp', 'wipe'];
                    const fresh = opts.filter(o => o !== prev && (o !== 'burst' || props.bursty.length) && (o !== 'ramp' || (props.ramp || props.big).length) && (o !== 'sweep' || props.big.length || props.house));
                    move = pick(trng, fresh.length ? fresh : opts);
                }
                prev = move;
                applyTransition(plan, song, p.A, p.B, move, { props, scheme, rng: trng, doA: doing.has(p.A.id), doB: doing.has(p.B.id) });
            }
        }
        // the ending follows the music: if it fades, the last part's lights fade with it
        const last = all[all.length - 1];
        if (ending && last && plan.sections[last.id]) {
            const nb = barsOf(song, last).length;
            for (const r of plan.sections[last.id].rows) if (r.trigger === 'span' && (!r.bars || r.bars[1] >= nb)) r.endFade = Math.min(ending, last.e - last.s);
        }
        return plan;
    }

    // Seconds the song takes to fade out at the end (0 when it stops dead).
    function endingFade(song) {
        const m = song.model, L = m.loudnessSmooth || m.loudness, step = m.loudStep || 0.05;
        if (!L || !L.length) return 0;
        const n = L.length, look = Math.min(n, Math.round(20 / step));
        let ref = 0;
        for (let i = Math.max(0, n - look); i < n - Math.round(4 / step); i++) ref = Math.max(ref, L[i]);
        if (ref <= 0.05) return 0;
        // the last moment still at 70% of the loud level before the end
        let i = n - 1;
        while (i > n - look && L[i] < ref * 0.7) i--;
        const fade = (n - 1 - i) * step;
        return fade >= 1.5 ? Math.round(fade * 10) / 10 : 0;
    }

    // the kinds of prop the last ideas left out (nothing switched on for them), then forgets them
    const takeSkipped = () => { const s = [...skipped]; skipped = new Set(); return s; };

    return { takeSkipped, rowIdea, movingHeadIdea, TRANSITIONS, applyTransition, transitionProps, wholeHouse, inUse, songVocab, songDrive, VARIETY, guessClass, CLASS_LABELS, sectionIdea, partIdea, planIdea, partEnergies, phrases, classify, candidates, mixEntries, FEELS, INTENSITIES, LEVELS };
})();
