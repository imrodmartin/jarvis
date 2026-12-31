/**
 * Canvas editor: turn every opacity number field into a 0-100 slider with a
 * live WCAG check — `overlay` (hero, card, the column layouts, Video
 * Background's dimming), `box_opacity` (hero and Video Background text card)
 * and Image Overlay's `overlay_opacity`. The custom-columns width_* props get
 * the slider alone. The badge shows ✓ when text still clears WCAG AA (4.5:1)
 * or ✗ when it doesn't.
 *
 * Hero, Video Background and Image Overlay are scored on their OWN preview:
 * every layer under the text (overlay, text card) is read off the rendered
 * component, colour and all, so a custom overlay or card colour is scored as
 * painted, and composited at the slider values. Hero and Image Overlay sample
 * their photo; Video Background is scored against the worst frame that could
 * exist (pure white and pure black underneath), so its ✓ means "passes on any
 * frame". So is a column section with a video background; one with a photo under
 * a custom overlay color samples that photo. Card and all other column sections
 * keep the page-wide black/white check.
 *
 * Same block model as OverlayAlpha.php in jarvis_canvas, which raises the
 * overlay (or the hero card) on the live site: ✓ here means "your settings
 * already pass on their own", ✗ means the site will raise them for you.
 * Dark overlays are scored against white text, light overlays
 * (.jarvis-bg__overlay--light) against near-black (#212529) text.
 *
 * The tray is React-rendered, so: values are written through the native
 * value setter + input/change events, the number input is hidden via a
 * data attribute (React strips classes but leaves our data-*), and a
 * MutationObserver re-enhances fields after re-renders.
 */
((Drupal, once, wcag) => {
  // Shared engine — see js/wcag.js, attached via the jarvis/wcag dependency.
  const { NEED, DARK_TEXT: DARK_TEXT_L, lum, contrast, blend } = wcag;
  // Aliased: `blocks` is also used as a callback parameter further down.
  const blockAverages = wcag.blocks;

  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

  // url -> array of per-block [r,g,b] averages (null on sampling failure).
  // 4px blocks of a 64px downsample, the same grid OverlayAlpha.php scores on
  // the server (SAMPLE / BLOCK there). It was 16px with 4px blocks, which made
  // each block a quarter of the photo's width and averaged bright patches
  // away: the badge showed a pass well below the level the site then raised
  // the layer to.
  const SAMPLE = 64;
  const BLOCK = 4;
  const blocksCache = {};
  const sampleBlocks = (url, cb) => {
    if (url in blocksCache) { cb(blocksCache[url]); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = cv.height = SAMPLE;
        const cx = cv.getContext('2d');
        // White first, as the server does: a transparent PNG would otherwise
        // sample as black.
        cx.fillStyle = '#fff';
        cx.fillRect(0, 0, SAMPLE, SAMPLE);
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
        const d = cx.getImageData(0, 0, SAMPLE, SAMPLE).data;
        blocksCache[url] = blockAverages(d, SAMPLE, BLOCK);
      }
      catch (e) {
        blocksCache[url] = null;
      }
      cb(blocksCache[url]);
    };
    img.onerror = () => { blocksCache[url] = null; cb(null); };
    img.src = url;
  };

  // Every overlay-bearing component with a background image in the preview.
  const previewTargets = () => {
    const out = [];
    document.querySelectorAll('iframe').forEach((frame) => {
      let doc;
      try { doc = frame.contentDocument; } catch (e) { return; }
      if (!doc) return;
      doc.querySelectorAll(
        // A hero with a text card is left out of this page-wide sample: its
        // text sits on the card, so the overlay alone does not decide its
        // contrast. Heroes are scored on their own, by componentJob().
        '.jarvis-hero[style*="background-image"]:not(.jarvis-hero--card), .jarvis-card--background[style*="background-image"], .jarvis-columns[style*="background-image"]'
      ).forEach((el) => {
        const m = imageUrl(el);
        if (!m) return;
        const ov = el.querySelector('.jarvis-bg__overlay');
        out.push({ url: m[1], lightText: !(ov && ov.classList.contains('jarvis-bg__overlay--light')) });
      });
    });
    return out;
  };

  const imageUrl = (el) => ((el && el.style.backgroundImage) || '').match(/url\(["']?(.*?)["']?\)/);

  // The component a prop input belongs to, read off its Canvas field name.
  // Each test is a prop only that component has among the overlay-bearing
  // ones: `heading_level` alone would not do, card, hero and image-overlay all
  // carry it.
  const formOf = (input) => {
    const uuid = ((input.name || '').match(/canvas_component_props\[([^\]]+)\]/) || [])[1];
    const sibling = (prop) => (uuid
      ? document.querySelector(`[name*="${uuid}"][name*="${prop}"]`)
      : null);
    const kind = sibling('[overlay_opacity]') ? 'image-overlay'
      : sibling('[title_level]') ? 'video'
        : sibling('[layout]') ? 'card'
          : sibling('[cta_text]') ? 'hero'
            : 'columns';
    return { uuid, sibling, kind, isCard: kind === 'card' };
  };

  // One component's root element in the preview. Canvas tags it with
  // data-canvas-uuid in the live frame; the second frame it keeps for swapping
  // only carries the canvas-start comment, so that is the fallback.
  const componentRoot = (uuid) => {
    const docs = [];
    document.querySelectorAll('iframe').forEach((frame) => {
      try { if (frame.contentDocument && frame.contentDocument.body) docs.push(frame.contentDocument); } catch (e) { /* cross-origin frame */ }
    });
    for (const doc of docs) {
      const el = doc.querySelector(`[data-canvas-uuid="${uuid}"]`);
      if (el) return el;
    }
    for (const doc of docs) {
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
      while (walker.nextNode()) {
        if (walker.currentNode.nodeValue.trim() === `canvas-start-${uuid}`) {
          return walker.currentNode.nextElementSibling;
        }
      }
    }
    return null;
  };

  // [r, g, b] of an element's computed colour property, or null.
  const rgbOf = (el, prop) => {
    const m = el && el.ownerDocument.defaultView.getComputedStyle(el)[prop].match(/[\d.]+/g);
    return m && m.length >= 3 ? m.slice(0, 3).map(Number) : null;
  };
  // The text colour as the solvers model it: white, or #212529 for anything
  // dark (hero renders #000, which only scores better).
  const textLOf = (el) => {
    const c = rgbOf(el, 'color');
    return c && lum(...c) > 0.5 ? 1 : DARK_TEXT_L;
  };
  // A slider's current value, 0..1; an empty field is the template's default.
  const level = (form, prop, empty) => {
    const el = form.sibling(`[${prop}]`);
    return (el && el.value !== '' ? Number(el.value) : empty) / 100;
  };
  const layer = (el, a) => {
    const rgb = rgbOf(el, 'backgroundColor');
    return el && rgb ? [{ rgb, a }] : [];
  };
  // Pure black and pure white: contrast against a fixed text colour moves one
  // way per channel, so passing over both means passing over any frame.
  const ANY_FRAME = [[0, 0, 0], [255, 255, 255]];

  const MSG = {
    hero: {
      pass: Drupal.t('Text clears WCAG AA (4.5:1) on this photo with these colors and opacities.'),
      fail: Drupal.t('Below WCAG AA (4.5:1) on this photo at these levels — raise the opacity or pick a darker or lighter color (the live site will auto-raise it, but then the design won’t match what you set here).'),
    },
    video: {
      pass: Drupal.t('Text clears WCAG AA (4.5:1) on any frame of any video with these colors and opacities.'),
      fail: Drupal.t('Text can drop below WCAG AA (4.5:1) on a bright (or dark) frame — raise the dimming or the text card opacity, or pick a different color. The live site does not raise these for you.'),
    },
    'image-overlay': {
      pass: Drupal.t('Text clears WCAG AA (4.5:1) on this image with this overlay color and opacity.'),
      fail: Drupal.t('Text can drop below WCAG AA (4.5:1) where this image shows through — raise the overlay opacity or pick a different color. The live site does not raise this for you.'),
    },
  };

  // What one hero / video / image-overlay is scored on, read off its own
  // preview: the text colour it renders, every layer under that text in
  // paint order at the slider values, and the photo (or any frame). The
  // preview re-renders after a colour pick, so colours come from there; the
  // opacities come from the sliders, which move before the preview does.
  const componentJob = (form) => {
    if (!MSG[form.kind]) return null;
    const root = componentRoot(form.uuid);
    if (!root) return null;
    const q = (sel) => root.querySelector(sel);
    let target;
    if (form.kind === 'hero') {
      const m = imageUrl(root);
      // No photo, no badge: the text is then on the hero's own solid colour.
      if (!m) return null;
      target = {
        url: m[1],
        layers: [...layer(q('.jarvis-bg__overlay'), level(form, 'overlay', 40)),
          ...layer(q('.jarvis-hero__card-bg'), level(form, 'box_opacity', 85))],
        textL: textLOf(q('.jarvis-hero__inner')),
      };
    }
    else if (form.kind === 'video') {
      target = {
        blocks: ANY_FRAME,
        layers: [...layer(q('.jarvis-video-bg__dim'), level(form, 'overlay', 30)),
          ...layer(q('.jarvis-video-bg__card-bg'), level(form, 'box_opacity', 85))],
        textL: textLOf(q('.jarvis-video-bg__content')),
      };
    }
    else {
      const img = q('img.jarvis-image-overlay__img');
      const caption = q('.jarvis-image-overlay__caption');
      if (!img || !caption) return null;
      target = {
        url: img.currentSrc || img.src,
        layers: layer(q('.jarvis-image-overlay__bg'), level(form, 'overlay_opacity', 100)),
        textL: textLOf(caption),
      };
    }
    return { targets: [target], ...MSG[form.kind] };
  };

  // A column section the page-wide check can't score: a video background, or a
  // photo under a custom overlay colour (on its own layer, see
  // jarvis-columns-shell.html.twig). Null for every other section.
  const SECTION_VIDEO_FAIL = Drupal.t('Text can drop below WCAG AA (4.5:1) on a bright (or dark) frame — raise the overlay opacity or pick a different color. The live site does not raise this for you.');
  const sectionJob = (form, a) => {
    const root = form.kind === 'columns' ? componentRoot(form.uuid) : null;
    if (!root) return null;
    const isVideo = root.matches('.jarvis-bg--video');
    const photo = imageUrl(root.querySelector(':scope > .jarvis-bg__photo'));
    if (!isVideo && !photo) return null;
    return {
      targets: [{
        ...(isVideo ? { blocks: ANY_FRAME } : { url: photo[1] }),
        layers: layer(root.querySelector(':scope > .jarvis-bg__overlay'), a),
        textL: textLOf(root),
      }],
      ...(isVideo ? { pass: MSG.video.pass, fail: SECTION_VIDEO_FAIL } : MSG.hero),
    };
  };

  // Contrast of the text over one block once every layer is painted on it.
  const ratioOver = (avg, t) => contrast(t.textL,
    lum(...t.layers.reduce((c, l) => blend(c, l.rgb, l.a), avg)));

  // The page-wide check for card and the column layouts: a black overlay
  // under white text, or a white one (.jarvis-bg__overlay--light) under
  // #212529.
  const pageTarget = (t, a) => ({
    url: t.url,
    layers: [{ rgb: t.lightText ? [0, 0, 0] : [255, 255, 255], a }],
    textL: t.lightText ? 1 : DARK_TEXT_L,
  });

  const PAGE_PASS = Drupal.t('Text clears WCAG AA (4.5:1) at this overlay level on every background image on the page.');
  const PAGE_FAIL = Drupal.t('Below WCAG AA (4.5:1) on at least one background image — raise the overlay (the live site will auto-raise it, but then the design won’t match what you set here).');

  // job is what to score: { targets, pass, fail }, or null for no badge. Each
  // target is { url | blocks, layers: [{ rgb, a }], textL }.
  // Sampling is async, so each call takes a ticket and a result that lands
  // after a newer call has started is dropped.
  const tickets = new WeakMap();
  const updateBadge = (badge, job) => {
    const ticket = (tickets.get(badge) || 0) + 1;
    tickets.set(badge, ticket);
    if (!job || !job.targets.length) { badge.hidden = true; return; }
    const { targets } = job;
    let pending = targets.length;
    let worst = Infinity;
    const blocksOf = (t, cb) => (t.blocks ? cb(t.blocks) : sampleBlocks(t.url, cb));
    targets.forEach((t) => blocksOf(t, (blocks) => {
      if (blocks) {
        blocks.forEach((avg) => {
          worst = Math.min(worst, ratioOver(avg, t));
        });
      }
      if (--pending === 0) {
        if (tickets.get(badge) !== ticket) return;
        if (!Number.isFinite(worst)) { badge.hidden = true; return; }
        const pass = worst >= NEED;
        const text = `${pass ? '✓' : '✗'} ${worst.toFixed(2)}:1`;
        // Only touch the DOM on real change — scan() re-runs updates on every
        // mutation, and writing identical content would re-trigger the
        // observer in a feedback loop.
        if (badge.hidden === false && badge.textContent === text) return;
        badge.hidden = false;
        badge.textContent = text;
        badge.classList.toggle('pass', pass);
        badge.classList.toggle('fail', !pass);
        badge.title = pass ? job.pass : job.fail;
      }
    }));
  };

  // Live badge refreshers, re-run on DOM changes so a badge appears once the
  // preview (and its images) finish loading, not only on slider input.
  const refreshers = new Set();
  const refreshAll = () => refreshers.forEach((refresh) => refresh());

  // A badge that re-scores itself: whenever anything on the page might have
  // changed its answer, until it leaves the DOM.
  const liveBadge = (wrap, job) => {
    const badge = document.createElement('span');
    badge.className = 'jarvis-overlay-badge';
    badge.hidden = true;
    wrap.append(badge);
    const refresh = () => {
      if (!badge.isConnected) { refreshers.delete(refresh); return; }
      updateBadge(badge, job());
    };
    refreshers.add(refresh);
    refresh();
  };

  // Canvas names prop inputs canvas_component_props[<uuid>][overlay][0][value].
  const isOverlayField = (input) =>
    input.type === 'number'
    && (input.name === 'overlay' || /\[overlay\]($|\[)/.test(input.name || ''));

  // Text card opacity: hero's and Video Background's.
  const isBoxOpacityField = (input) =>
    input.type === 'number'
    && (input.name === 'box_opacity' || /\[box_opacity\]($|\[)/.test(input.name || ''));

  // Image Overlay's caption opacity.
  const isOverlayOpacityField = (input) =>
    input.type === 'number'
    && (input.name === 'overlay_opacity' || /\[overlay_opacity\]($|\[)/.test(input.name || ''));

  // 3 Columns (custom widths): width_first/second/third, empty = Twig default.
  // Snaps to 5% steps: exact values like 33 are fiddly to hit, and the Twig
  // scales the three to 100% anyway.
  const COLUMN_WIDTHS = { width_first: 25, width_second: 50, width_third: 25 };
  const columnWidthProp = (input) => input.type === 'number'
    && Object.keys(COLUMN_WIDTHS).find((p) =>
      input.name === p || new RegExp(`\\[${p}\\]($|\\[)`).test(input.name || ''));

  // onChange(value) fires after every slider move and every external update.
  const plainSlider = (num, emptyDefault, label, step = 1, onChange = () => {}) => {
    num.setAttribute('data-jarvis-overlay-hidden', '');
    const wrap = document.createElement('div');
    wrap.className = 'jarvis-overlay-slider';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = 0;
    range.max = 100;
    range.step = step;
    range.value = num.value === '' ? emptyDefault : num.value;
    range.setAttribute('aria-label', label);
    const readout = document.createElement('span');
    readout.className = 'jarvis-overlay-readout';
    readout.textContent = `${range.value}%`;
    wrap.append(range, readout);
    num.insertAdjacentElement('afterend', wrap);
    range.addEventListener('input', () => {
      readout.textContent = `${range.value}%`;
      setValue.call(num, range.value);
      num.dispatchEvent(new Event('input', { bubbles: true }));
      num.dispatchEvent(new Event('change', { bubbles: true }));
      onChange(Number(range.value));
    });
    // External updates (undo, server round-trip) flow back to the slider.
    num.addEventListener('input', () => {
      if (num.value !== '' && num.value !== range.value) {
        range.value = num.value;
        readout.textContent = `${range.value}%`;
        onChange(Number(range.value));
      }
    });
    return { wrap, range };
  };

  const enhance = (num) => {
    const form = formOf(num);

    // Hero, Video Background and Image Overlay: scored on their own preview.
    // refreshAll, not just this badge: a component's sliders share one
    // answer, so moving either must update both.
    if (MSG[form.kind]) {
      // Templates' own defaults for an empty field: hero 40, video 30.
      const { wrap } = plainSlider(num, form.kind === 'video' ? 30 : 40,
        form.kind === 'video' ? Drupal.t('Background dimming (%)') : Drupal.t('Overlay opacity (%)'), 1, refreshAll);
      liveBadge(wrap, () => componentJob(form));
      return;
    }

    // An empty field means the SDC's own |default() applies at render time:
    // card.twig defaults to 40, the column layouts to 45 — seeding a flat 40
    // made the slider and the WCAG badge disagree with what a column renders.
    const { wrap, range } = plainSlider(num, form.isCard ? 40 : 45, Drupal.t('Overlay opacity (%)'), 1, refreshAll);
    liveBadge(wrap, () => sectionJob(form, Number(range.value) / 100) || ({
      targets: previewTargets().map((t) => pageTarget(t, Number(range.value) / 100)),
      pass: PAGE_PASS,
      fail: PAGE_FAIL,
    }));
  };

  const scan = () => {
    document.querySelectorAll('input[type="number"]').forEach((input) => {
      if (isOverlayField(input) && once('jarvis-overlay', input).length) enhance(input);
      // video-background.twig and hero.twig both default an empty box_opacity
      // to 85; image-overlay.twig an empty overlay_opacity to 100. Each badge
      // scores the whole stack, so a card's badge and its overlay's agree.
      if (isBoxOpacityField(input) && once('jarvis-overlay', input).length) {
        const form = formOf(input);
        const { wrap } = plainSlider(input, 85, Drupal.t('Text card opacity (%)'), 1, refreshAll);
        // Only while the card is on: off, this slider changes nothing.
        liveBadge(wrap, () => {
          const root = componentRoot(form.uuid);
          return root && root.querySelector('.jarvis-hero__card-bg, .jarvis-video-bg__card-bg') ? componentJob(form) : null;
        });
      }
      if (isOverlayOpacityField(input) && once('jarvis-overlay', input).length) {
        const form = formOf(input);
        const { wrap } = plainSlider(input, 100, Drupal.t('Overlay opacity (%)'), 1, refreshAll);
        liveBadge(wrap, () => componentJob(form));
      }
      const widthProp = columnWidthProp(input);
      if (widthProp && once('jarvis-overlay', input).length) {
        plainSlider(input, COLUMN_WIDTHS[widthProp], Drupal.t('Column @n width (%)', {
          '@n': Object.keys(COLUMN_WIDTHS).indexOf(widthProp) + 1,
        }), 5);
      }
    });
    refreshAll();
  };

  // Only mutations that could introduce or remove an overlay field are worth a
  // scan. Observing all of <body> meant every keystroke in a CKEditor field
  // inside the tray re-ran scan() at the 50ms ceiling for the life of the page,
  // and each run walked every iframe looking for preview targets.
  const RELEVANT = (records) => records.some((r) =>
    [...r.addedNodes, ...r.removedNodes].some((n) =>
      n.nodeType === 1
      && (n.matches?.('input[type="number"], form, [data-testid]')
        || n.querySelector?.('input[type="number"]'))));

  Drupal.behaviors.jarvisCanvasOverlay = {
    attach() {
      once('jarvis-overlay-observer', 'body').forEach(() => {
        // Switching a text card on or off, or picking a colour, changes what
        // the badges score — but only once the preview has re-rendered, which
        // fires no event in this document. So re-score on a timer.
        // ponytail: 1s poll; cheap (sampling is cached, the DOM is only
        // touched on a changed result). Swap for an observer on the preview
        // iframe if it ever shows up in a profile.
        setInterval(() => { if (refreshers.size) refreshAll(); }, 1000);

        // The settings tray is where prop forms live. Fall back to body only if
        // the tray is not in the DOM yet, and re-target once it appears.
        const target = () =>
          document.querySelector('[data-testid="canvas-contextual-panel"]')
          || document.querySelector('.canvas-settings-tray')
          || document.body;

        // setTimeout, not requestAnimationFrame — rAF stalls in background
        // tabs and the debounce flag would jam permanently.
        let queued = false;
        const observer = new MutationObserver((records) => {
          if (queued || !RELEVANT(records)) return;
          queued = true;
          setTimeout(() => { queued = false; scan(); }, 50);
        });
        let observed = target();
        observer.observe(observed, { childList: true, subtree: true });

        // React can replace the tray wholesale; if that happens, move the
        // observer onto the new node rather than watching a detached one.
        if (observed === document.body) {
          const retarget = setInterval(() => {
            const next = target();
            if (next !== document.body && next !== observed) {
              observer.disconnect();
              observed = next;
              observer.observe(observed, { childList: true, subtree: true });
              clearInterval(retarget);
              scan();
            }
          }, 1000);
        }
        scan();
      });
    },
  };
})(Drupal, once, window.jarvisWcag);
