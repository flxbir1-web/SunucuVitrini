/* KolayDB — Lightweight Vanilla JS (Zero Dependencies) */
(function () {
  'use strict';

  function applyImageFallback(img) {
    if (!img || img.tagName !== 'IMG') {
      return;
    }
    var fallback = img.getAttribute('data-fallback');
    if (!fallback || img.getAttribute('data-fallback-applied') === '1') {
      return;
    }
    img.setAttribute('data-fallback-applied', '1');
    img.src = fallback;
  }

  // Capture image load errors cleanly without inline onerror attributes (CSP-safe).
  document.addEventListener(
    'error',
    function (event) {
      if (event.target && event.target.tagName === 'IMG') {
        applyImageFallback(event.target);
      }
    },
    true
  );

  document.addEventListener('DOMContentLoaded', function () {
    // Handle images that already failed before DOMContentLoaded.
    var imgs = document.querySelectorAll('img[data-fallback]');
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i].complete && imgs[i].naturalWidth === 0) {
        applyImageFallback(imgs[i]);
      }
    }

    // Mobile navigation toggle.
    var navToggle = document.querySelector('[data-nav-toggle]');
    var navMenu = document.querySelector('[data-nav-menu]');
    if (navToggle && navMenu) {
      navToggle.addEventListener('click', function () {
        var expanded = navToggle.getAttribute('aria-expanded') === 'true';
        navToggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
        navMenu.classList.toggle('is-open', !expanded);
      });
    }

    // Auto-submit filter selects when changed.
    var autoSelects = document.querySelectorAll('select[data-auto-submit]');
    for (var s = 0; s < autoSelects.length; s++) {
      autoSelects[s].addEventListener('change', function () {
        if (this.form) {
          this.form.submit();
        }
      });
    }

    // Dismissible flash alerts.
    var dismissBtns = document.querySelectorAll('[data-dismiss-parent]');
    for (var d = 0; d < dismissBtns.length; d++) {
      dismissBtns[d].addEventListener('click', function () {
        var parent = this.closest('.alert');
        if (parent) {
          parent.remove();
        }
      });
    }

    // Confirm dialogs for sensitive admin forms.
    var confirmForms = document.querySelectorAll('form[data-confirm]');
    for (var f = 0; f < confirmForms.length; f++) {
      confirmForms[f].addEventListener('submit', function (event) {
        var msg = this.getAttribute('data-confirm');
        if (msg && !window.confirm(msg)) {
          event.preventDefault();
        }
      });
    }

    // Immediate visual loading state on search forms.
    var searchForms = document.querySelectorAll('form[role="search"]');
    for (var sf = 0; sf < searchForms.length; sf++) {
      searchForms[sf].addEventListener('submit', function () {
        var btn = this.querySelector('button[type="submit"]');
        if (btn && !btn.disabled) {
          btn.disabled = true;
          btn.textContent = '...';
        }
      });
    }

    // Interactive SVG price history chart: crosshair, nearest-point readout & series toggles.
    var charts = document.querySelectorAll('[data-price-chart]');
    for (var c = 0; c < charts.length; c++) {
      (function (container) {
        var readout = container.querySelector('[data-chart-readout]');
        var svg = container.querySelector('svg.price-chart-svg[data-plot-left]');
        var crosshair = container.querySelector('[data-chart-crosshair]');
        var ring = container.querySelector('[data-chart-ring]');
        var points = container.querySelectorAll('.chart-point');
        var toggles = container.querySelectorAll('[data-series-toggle]');
        if (!readout || !points.length) {
          return;
        }
        var defaultText = readout.textContent;
        var hiddenSeries = {};

        function showPoint(el) {
          var store = el.getAttribute('data-store') || '';
          var date = el.getAttribute('data-date') || '';
          var price = el.getAttribute('data-price') || '';
          var orig = el.getAttribute('data-orig') || '';
          var disc = parseInt(el.getAttribute('data-discount') || '0', 10);
          var text = store + ' • ' + date + ' • ' + price;
          if (orig) {
            text += ' (' + orig + ')';
          }
          if (disc > 0) {
            text += ' • -' + disc + '%';
          }
          readout.textContent = text;
          readout.classList.add('is-active');

          var cx = el.getAttribute('cx');
          var cy = el.getAttribute('cy');
          if (crosshair && cx) {
            crosshair.setAttribute('x1', cx);
            crosshair.setAttribute('x2', cx);
            crosshair.setAttribute('visibility', 'visible');
          }
          if (ring && cx && cy) {
            ring.setAttribute('cx', cx);
            ring.setAttribute('cy', cy);
            ring.setAttribute('visibility', 'visible');
          }
        }

        function resetText() {
          readout.textContent = defaultText;
          readout.classList.remove('is-active');
          if (crosshair) {
            crosshair.setAttribute('visibility', 'hidden');
          }
          if (ring) {
            ring.setAttribute('visibility', 'hidden');
          }
        }

        for (var p = 0; p < points.length; p++) {
          points[p].addEventListener('mouseenter', function () { showPoint(this); });
          points[p].addEventListener('focus', function () { showPoint(this); });
          points[p].addEventListener('mouseleave', resetText);
          points[p].addEventListener('blur', resetText);
        }

        if (svg) {
          var plotLeft = parseFloat(svg.getAttribute('data-plot-left') || '0');
          var plotRight = parseFloat(svg.getAttribute('data-plot-right') || '760');
          svg.addEventListener('mousemove', function (event) {
            var rect = svg.getBoundingClientRect();
            if (!rect.width) {
              return;
            }
            var vb = svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal : null;
            var scaleX = vb && vb.width ? vb.width / rect.width : 1;
            var scaleY = vb && vb.height ? vb.height / rect.height : 1;
            var mx = (event.clientX - rect.left) * scaleX;
            var my = (event.clientY - rect.top) * scaleY;
            if (mx < plotLeft - 12 || mx > plotRight + 12) {
              resetText();
              return;
            }
            var best = null;
            var bestDist = Infinity;
            for (var i = 0; i < points.length; i++) {
              var pt = points[i];
              var sKey = pt.getAttribute('data-series') || '';
              if (hiddenSeries[sKey]) {
                continue;
              }
              var dx = parseFloat(pt.getAttribute('cx') || '0') - mx;
              var dy = parseFloat(pt.getAttribute('cy') || '0') - my;
              var dist = Math.abs(dx) * 1.4 + Math.abs(dy) * 0.4;
              if (dist < bestDist) {
                bestDist = dist;
                best = pt;
              }
            }
            if (best) {
              showPoint(best);
            }
          });
          svg.addEventListener('mouseleave', resetText);
        }

        for (var t = 0; t < toggles.length; t++) {
          toggles[t].addEventListener('click', function () {
            var key = this.getAttribute('data-series-toggle');
            if (!key) {
              return;
            }
            var group = container.querySelector('[data-series-group="' + key + '"]');
            var isNowHidden = !hiddenSeries[key];
            hiddenSeries[key] = isNowHidden;
            this.classList.toggle('is-active', !isNowHidden);
            this.setAttribute('aria-pressed', isNowHidden ? 'false' : 'true');
            if (group) {
              group.classList.toggle('is-hidden', isNowHidden);
            }
            resetText();
          });
        }
      })(charts[c]);
    }

    // 4. Game Detail Compact Gallery Strip & Lightbox
    var galleries = document.querySelectorAll('[data-gallery]');
    for (var g = 0; g < galleries.length; g++) {
      (function (root) {
        var thumbs = root.querySelectorAll('[data-gallery-thumb]');
        var lightbox = root.querySelector('[data-gallery-lightbox]');
        var lbImg = root.querySelector('[data-gallery-lb-img]');
        var lbCounter = root.querySelector('[data-gallery-lb-counter]');
        var lbPrev = root.querySelector('[data-gallery-lb-prev]');
        var lbNext = root.querySelector('[data-gallery-lb-next]');
        var closeBtn = root.querySelector('[data-gallery-close]');

        if (!lightbox || !lbImg || thumbs.length === 0) {
          return;
        }

        var current = 0;
        var total = thumbs.length;

        function setSlide(index) {
          current = ((index % total) + total) % total;
          var activeBtn = thumbs[current];
          var full = activeBtn.getAttribute('data-full') || '';
          var alt = activeBtn.getAttribute('data-alt') || '';
          if (full) {
            lbImg.setAttribute('src', full);
            lbImg.setAttribute('alt', alt);
          }
          if (lbCounter) {
            lbCounter.textContent = (current + 1) + ' / ' + total;
          }
        }

        for (var t = 0; t < thumbs.length; t++) {
          (function (idx) {
            thumbs[idx].addEventListener('click', function () {
              setSlide(idx);
              if (typeof lightbox.showModal === 'function') {
                lightbox.showModal();
              }
            });
          })(t);
        }

        if (lbPrev) {
          lbPrev.addEventListener('click', function () { setSlide(current - 1); });
        }
        if (lbNext) {
          lbNext.addEventListener('click', function () { setSlide(current + 1); });
        }
        if (closeBtn) {
          closeBtn.addEventListener('click', function () {
            if (typeof lightbox.close === 'function') {
              lightbox.close();
            }
          });
        }
        lightbox.addEventListener('click', function (ev) {
          if (ev.target === lightbox && typeof lightbox.close === 'function') {
            lightbox.close();
          }
        });
        lightbox.addEventListener('keydown', function (ev) {
          if (ev.key === 'ArrowLeft') {
            ev.preventDefault();
            setSlide(current - 1);
          } else if (ev.key === 'ArrowRight') {
            ev.preventDefault();
            setSlide(current + 1);
          }
        });
      })(galleries[g]);
    }
  });
})();

/* =====================================================================
   KolayDB Native Settings (Ayarlar) Module — 100% CSP-safe
   ===================================================================== */
(function () {
  'use strict';

  var STORAGE_KEY = 'kolaydb_new_settings_v1';
  var SESSION_KEY = 'kolaydb_start_applied_v1';
  var DEFAULTS = {
    theme: 'dark',
    fontSize: 'normal',
    density: 'normal',
    showOrigCurrency: true,
    showOldPrice: true,
    startPage: '/'
  };

  function loadSettings() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return Object.assign({}, DEFAULTS);
      }
      var s = JSON.parse(raw);
      return {
        theme: (s.theme === 'navy' || s.theme === 'light' || s.theme === 'dark') ? s.theme : 'dark',
        fontSize: (s.fontSize === 'large' || s.fontSize === 'normal') ? s.fontSize : 'normal',
        density: (s.density === 'compact' || s.density === 'normal') ? s.density : 'normal',
        showOrigCurrency: typeof s.showOrigCurrency === 'boolean' ? s.showOrigCurrency : true,
        showOldPrice: typeof s.showOldPrice === 'boolean' ? s.showOldPrice : true,
        startPage: (s.startPage === '/' || s.startPage === '/firsatlar' || s.startPage === '/ucretsiz' || s.startPage === '/oyunlar') ? s.startPage : '/'
      };
    } catch (e) {
      return Object.assign({}, DEFAULTS);
    }
  }

  function saveSettings(s) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch (e) {
      // ignore quota / private mode errors
    }
  }

  function applySettings(s) {
    var root = document.documentElement;
    if (s.theme === 'navy' || s.theme === 'light') {
      root.setAttribute('data-kdb-theme', s.theme);
    } else {
      root.removeAttribute('data-kdb-theme');
    }

    if (s.fontSize === 'large') {
      root.setAttribute('data-kdb-size', 'large');
    } else {
      root.removeAttribute('data-kdb-size');
    }

    if (s.density === 'compact') {
      root.setAttribute('data-kdb-density', 'compact');
    } else {
      root.removeAttribute('data-kdb-density');
    }

    if (!s.showOrigCurrency) {
      root.setAttribute('data-kdb-hide-orig', '1');
    } else {
      root.removeAttribute('data-kdb-hide-orig');
    }

    if (!s.showOldPrice) {
      root.setAttribute('data-kdb-hide-old', '1');
    } else {
      root.removeAttribute('data-kdb-hide-old');
    }
  }

  var settings = loadSettings();
  applySettings(settings);

  // Redirect to preferred start page only once per browser session when landing on '/'.
  try {
    if (!window.sessionStorage.getItem(SESSION_KEY)) {
      window.sessionStorage.setItem(SESSION_KEY, '1');
      if (settings.startPage && settings.startPage !== '/' && window.location.pathname === '/' && !window.location.search) {
        window.location.replace(settings.startPage);
        return;
      }
    }
  } catch (e) {
    // ignore
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (typeof text === 'string') {
      node.textContent = text;
    }
    return node;
  }

  function buildGearIcon() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    var circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '3');
    svg.appendChild(circle);

    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z');
    svg.appendChild(path);
    return svg;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var navArea = document.querySelector('.nav-area');
    if (!navArea || document.getElementById('kdbSettingsBtn')) {
      return;
    }

    var btn = el('button', 'kdb-settings-btn');
    btn.type = 'button';
    btn.id = 'kdbSettingsBtn';
    btn.setAttribute('aria-label', 'Ayarlar');
    btn.appendChild(buildGearIcon());
    btn.appendChild(el('span', '', 'Ayarlar'));
    navArea.appendChild(btn);

    var toast = el('div', 'kdb-settings-toast');
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);

    var toastTimer = null;
    function showToast(msg) {
      toast.textContent = msg;
      toast.classList.add('is-visible');
      if (toastTimer) {
        window.clearTimeout(toastTimer);
      }
      toastTimer = window.setTimeout(function () {
        toast.classList.remove('is-visible');
      }, 2200);
    }

    // Build modal
    var backdrop = el('div', 'kdb-settings-backdrop');
    backdrop.id = 'kdbSettingsModal';
    backdrop.hidden = true;
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'kdbSettingsTitle');

    var dialog = el('div', 'kdb-settings-dialog');
    var head = el('div', 'kdb-settings-head');
    var title = el('h2', 'kdb-settings-title', 'Ayarlar');
    title.id = 'kdbSettingsTitle';
    var closeBtn = el('button', 'kdb-settings-close', '\u00d7');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Kapat');
    head.appendChild(title);
    head.appendChild(closeBtn);

    var body = el('div', 'kdb-settings-body');

    function makeRow(labelTitle, labelDesc, control) {
      var row = el('div', 'kdb-settings-row');
      var lbl = el('div', 'kdb-settings-label');
      lbl.appendChild(el('strong', '', labelTitle));
      if (labelDesc) {
        lbl.appendChild(el('span', '', labelDesc));
      }
      row.appendChild(lbl);
      row.appendChild(control);
      return row;
    }

    function makeSegmented(options, getVal, onSelect) {
      var wrap = el('div', 'kdb-seg');
      var buttons = [];
      options.forEach(function (opt) {
        var b = el('button', 'kdb-seg-btn', opt.label);
        b.type = 'button';
        b.setAttribute('data-val', opt.value);
        b.addEventListener('click', function () {
          onSelect(opt.value);
          sync();
        });
        buttons.push(b);
        wrap.appendChild(b);
      });
      return {
        el: wrap,
        sync: function () {
          var cur = getVal();
          buttons.forEach(function (b) {
            b.classList.toggle('is-active', b.getAttribute('data-val') === cur);
          });
        }
      };
    }

    function makeSwitch(getVal, onChange) {
      var lbl = el('label', 'kdb-switch');
      var inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.className = 'kdb-switch-input';
      inp.addEventListener('change', function () {
        onChange(inp.checked);
      });
      var track = el('span', 'kdb-switch-track');
      lbl.appendChild(inp);
      lbl.appendChild(track);
      return {
        el: lbl,
        sync: function () {
          inp.checked = Boolean(getVal());
        }
      };
    }

    var themeSeg = makeSegmented(
      [
        { value: 'dark', label: 'Koyu' },
        { value: 'navy', label: 'Lacivert' },
        { value: 'light', label: 'A\u00e7\u0131k' }
      ],
      function () { return settings.theme; },
      function (v) {
        settings.theme = v;
        saveSettings(settings);
        applySettings(settings);
        showToast('Tema g\u00fcncellendi.');
      }
    );

    var sizeSeg = makeSegmented(
      [
        { value: 'normal', label: 'Normal' },
        { value: 'large', label: 'B\u00fcy\u00fck' }
      ],
      function () { return settings.fontSize; },
      function (v) {
        settings.fontSize = v;
        saveSettings(settings);
        applySettings(settings);
      }
    );

    var densitySeg = makeSegmented(
      [
        { value: 'normal', label: 'Normal' },
        { value: 'compact', label: 'S\u0131k\u0131\u015f\u0131k' }
      ],
      function () { return settings.density; },
      function (v) {
        settings.density = v;
        saveSettings(settings);
        applySettings(settings);
      }
    );

    var gAppear = el('section', 'kdb-settings-group');
    gAppear.appendChild(el('div', 'kdb-settings-group-title', 'G\u00f6r\u00fcn\u00fcm'));
    gAppear.appendChild(makeRow('Tema', 'Aray\u00fcz renk se\u00e7imi', themeSeg.el));
    gAppear.appendChild(makeRow('Yaz\u0131 boyutu', 'Daha rahat okuma i\u00e7in', sizeSeg.el));
    gAppear.appendChild(makeRow('Tablo g\u00f6r\u00fcn\u00fcm\u00fc', 'F\u0131rsat sat\u0131rlar\u0131 y\u00fcksekli\u011fi', densitySeg.el));

    var origSwitch = makeSwitch(
      function () { return settings.showOrigCurrency; },
      function (v) {
        settings.showOrigCurrency = v;
        saveSettings(settings);
        applySettings(settings);
      }
    );

    var oldSwitch = makeSwitch(
      function () { return settings.showOldPrice; },
      function (v) {
        settings.showOldPrice = v;
        saveSettings(settings);
        applySettings(settings);
      }
    );

    var gPrices = el('section', 'kdb-settings-group');
    gPrices.appendChild(el('div', 'kdb-settings-group-title', 'Fiyat G\u00f6sterimi'));
    gPrices.appendChild(makeRow('Orijinal d\u00f6viz notu', 'Fiyat alt\u0131ndaki USD / EUR bilgisi', origSwitch.el));
    gPrices.appendChild(makeRow('\u00dcst\u00fc \u00e7izili eski fiyat', '\u0130ndirim \u00f6ncesi fiyat\u0131 g\u00f6ster', oldSwitch.el));

    var startSelect = document.createElement('select');
    startSelect.className = 'kdb-select';
    [
      { value: '/', label: 'Ana Sayfa' },
      { value: '/firsatlar', label: 'F\u0131rsatlar' },
      { value: '/ucretsiz', label: '\u00dccretsizler' },
      { value: '/oyunlar', label: 'Oyunlar' }
    ].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      startSelect.appendChild(o);
    });
    startSelect.addEventListener('change', function () {
      settings.startPage = startSelect.value;
      saveSettings(settings);
      showToast('A\u00e7\u0131l\u0131\u015f sayfas\u0131 kaydedildi.');
    });

    var resetBtn = el('button', 'btn btn-sm', 'S\u0131f\u0131rla');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', function () {
      settings = Object.assign({}, DEFAULTS);
      saveSettings(settings);
      applySettings(settings);
      sync();
      showToast('Ayarlar s\u0131f\u0131rland\u0131.');
    });

    var gGeneral = el('section', 'kdb-settings-group');
    gGeneral.appendChild(el('div', 'kdb-settings-group-title', 'Genel'));
    gGeneral.appendChild(makeRow('A\u00e7\u0131l\u0131\u015f sayfas\u0131', 'Yeni oturumda ilk a\u00e7\u0131lacak sayfa', startSelect));
    gGeneral.appendChild(makeRow('Varsay\u0131lan ayarlar', 'T\u00fcm tercihleri s\u0131f\u0131rla', resetBtn));

    body.appendChild(gAppear);
    body.appendChild(gPrices);
    body.appendChild(gGeneral);
    dialog.appendChild(head);
    dialog.appendChild(body);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    function sync() {
      themeSeg.sync();
      sizeSeg.sync();
      densitySeg.sync();
      origSwitch.sync();
      oldSwitch.sync();
      startSelect.value = settings.startPage;
    }

    function openModal() {
      sync();
      backdrop.hidden = false;
      closeBtn.focus();
    }

    function closeModal() {
      backdrop.hidden = true;
      btn.focus();
    }

    btn.addEventListener('click', openModal);
    closeBtn.addEventListener('click', closeModal);
    backdrop.addEventListener('click', function (ev) {
      if (ev.target === backdrop) {
        closeModal();
      }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !backdrop.hidden) {
        closeModal();
      }
    });
  });
})();
/* =====================================================================
   KolayDB Game Follow (Takip Et) & Price-Drop Notifications — CSP-safe
   ===================================================================== */
(function () {
  'use strict';

  var FOLLOW_KEY = 'kolaydb_followed_games_v1';
  var ALERTS_KEY = 'kolaydb_price_alerts_v1';
  var CHECK_INTERVAL_MS = 15 * 60 * 1000;

  function readJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      // ignore storage errors
    }
  }

  function parseTlPrice(text) {
    if (!text) {
      return null;
    }
    var lower = String(text).toLowerCase();
    if (lower.indexOf('\u00fccretsiz') !== -1 || lower.indexOf('free') !== -1) {
      return 0;
    }
    var m = String(text).match(/(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
    if (!m) {
      return null;
    }
    var numStr = m[1];
    if (numStr.indexOf(',') !== -1) {
      numStr = numStr.replace(/\./g, '').replace(',', '.');
    } else if (/\.\d{3}$/.test(numStr)) {
      numStr = numStr.replace(/\./g, '');
    }
    var v = parseFloat(numStr);
    return isNaN(v) ? null : v;
  }

  function formatTl(v) {
    if (v === 0) {
      return '\u00dccretsiz';
    }
    if (typeof v !== 'number' || isNaN(v)) {
      return '\u2014';
    }
    return v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
  }

  function getSlugFromPath(pathname) {
    var m = String(pathname || '').match(/^\/oyun\/([^\/?#]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (typeof text === 'string') {
      node.textContent = text;
    }
    return node;
  }

  function buildBellIcon() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    var p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9');
    svg.appendChild(p1);

    var p2 = document.createElementNS(ns, 'path');
    p2.setAttribute('d', 'M13.73 21a2 2 0 0 1-3.46 0');
    svg.appendChild(p2);
    return svg;
  }

  function showToast(msg) {
    var toast = document.querySelector('.kdb-settings-toast');
    if (!toast) {
      toast = el('div', 'kdb-settings-toast');
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add('is-visible');
    if (toast._kdbTimer) {
      window.clearTimeout(toast._kdbTimer);
    }
    toast._kdbTimer = window.setTimeout(function () {
      toast.classList.remove('is-visible');
    }, 3200);
  }

  function getFollowed() {
    var list = readJson(FOLLOW_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveFollowed(list) {
    writeJson(FOLLOW_KEY, list);
  }

  function getAlerts() {
    var list = readJson(ALERTS_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveAlerts(list) {
    writeJson(ALERTS_KEY, list.slice(0, 30));
  }

  function sendDesktopNotification(title, body, url) {
    if (!('Notification' in window) || window.Notification.permission !== 'granted') {
      return;
    }
    try {
      var n = new window.Notification(title, {
        body: body,
        icon: '/icon-192.png'
      });
      n.onclick = function () {
        window.focus();
        if (url) {
          window.location.href = url;
        }
        n.close();
      };
    } catch (e) {
      // ignore notification errors
    }
  }

  function requestNotifPermission(callback) {
    if (!('Notification' in window)) {
      if (callback) {
        callback('unsupported');
      }
      return;
    }
    if (window.Notification.permission === 'granted' || window.Notification.permission === 'denied') {
      if (callback) {
        callback(window.Notification.permission);
      }
      return;
    }
    try {
      var p = window.Notification.requestPermission();
      if (p && typeof p.then === 'function') {
        p.then(function (res) {
          if (callback) {
            callback(res);
          }
        }).catch(function () {
          if (callback) {
            callback('denied');
          }
        });
      }
    } catch (e) {
      if (callback) {
        callback('denied');
      }
    }
  }

  function extractDetailFromDoc(doc) {
    var titleEl = doc.querySelector('.detail-info h1');
    var priceEl = doc.querySelector('.detail-best-price');
    var subEl = doc.querySelector('.detail-best-sub');
    var imgEl = doc.querySelector('.detail-cover img');
    var priceText = priceEl ? priceEl.textContent.trim().replace(/\s+/g, ' ') : '';
    var storeText = subEl ? subEl.textContent.trim().replace(/\s*ma\u011fazas\u0131nda\s*/i, '').trim() : '';
    return {
      title: titleEl ? titleEl.textContent.trim() : '',
      priceText: priceText,
      price: parseTlPrice(priceText),
      store: storeText,
      cover: imgEl ? (imgEl.getAttribute('src') || '') : ''
    };
  }

  function checkSingleGamePrice(item, force) {
    var now = Date.now();
    if (!force && item.lastCheckedAt && (now - item.lastCheckedAt) < CHECK_INTERVAL_MS) {
      return Promise.resolve({ checked: false, dropped: false });
    }
    return window.fetch(item.url, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) {
          return { checked: false, dropped: false };
        }
        return res.text();
      })
      .then(function (html) {
        if (typeof html !== 'string') {
          return html;
        }
        var parser = new window.DOMParser();
        var doc = parser.parseFromString(html, 'text/html');
        var info = extractDetailFromDoc(doc);
        item.lastCheckedAt = Date.now();
        if (info.cover) {
          item.cover = info.cover;
        }
        if (info.store) {
          item.store = info.store;
        }
        if (info.price === null) {
          return { checked: true, dropped: false };
        }

        var oldPrice = (typeof item.price === 'number') ? item.price : null;
        var hitDrop = oldPrice !== null && info.price < oldPrice;
        var hitTarget = typeof item.targetPrice === 'number' && info.price <= item.targetPrice && item.lastNotifiedPrice !== info.price;

        var dropped = false;
        if (hitDrop || hitTarget) {
          dropped = true;
          var msg = info.price === 0
            ? (item.title + ' \u00fccretsiz oldu!')
            : (oldPrice !== null && info.price < oldPrice)
              ? (item.title + ': ' + formatTl(oldPrice) + ' \u2192 ' + formatTl(info.price) + (info.store ? ' (' + info.store + ')' : ''))
              : (item.title + ' hedef fiyat\u0131na ula\u015ft\u0131: ' + formatTl(info.price));

          var alerts = getAlerts();
          alerts.unshift({
            id: String(Date.now()) + '-' + item.slug,
            slug: item.slug,
            title: item.title,
            url: item.url,
            message: msg,
            oldPrice: oldPrice,
            newPrice: info.price,
            time: Date.now(),
            read: false
          });
          saveAlerts(alerts);
          item.lastNotifiedPrice = info.price;
          sendDesktopNotification('KolayDB \u0130ndirim Bildirimi', msg, item.url);
          showToast('\u0130ndirim! ' + msg);
        }

        item.price = info.price;
        item.priceText = info.priceText || formatTl(info.price);
        return { checked: true, dropped: dropped };
      })
      .catch(function () {
        return { checked: false, dropped: false };
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var navArea = document.querySelector('.nav-area');
    var settingsBtn = document.getElementById('kdbSettingsBtn');
    var followNavBtn = null;
    var followBadge = null;

    // Group Follow + Settings cleanly together in header right corner
    if (navArea && !document.getElementById('kdbFollowNavBtn')) {
      var toolsWrap = el('div', 'kdb-nav-tools');
      followNavBtn = el('button', 'kdb-settings-btn');
      followNavBtn.type = 'button';
      followNavBtn.id = 'kdbFollowNavBtn';
      followNavBtn.setAttribute('aria-label', 'Takip Listesi');
      followNavBtn.appendChild(buildBellIcon());
      followNavBtn.appendChild(el('span', '', 'Takip'));
      followBadge = el('span', 'kdb-nav-badge', '0');
      followBadge.hidden = true;
      followNavBtn.appendChild(followBadge);
      toolsWrap.appendChild(followNavBtn);
      if (settingsBtn) {
        toolsWrap.appendChild(settingsBtn);
      }
      navArea.appendChild(toolsWrap);
    }

    function updateNavBadge() {
      if (!followBadge) {
        return;
      }
      var list = getFollowed();
      var unread = getAlerts().filter(function (a) { return !a.read; }).length;
      if (unread > 0) {
        followBadge.textContent = String(unread);
        followBadge.classList.add('has-alert');
        followBadge.hidden = false;
      } else if (list.length > 0) {
        followBadge.textContent = String(list.length);
        followBadge.classList.remove('has-alert');
        followBadge.hidden = false;
      } else {
        followBadge.hidden = true;
        followBadge.classList.remove('has-alert');
      }
    }

    // Build Follow Modal
    var modalBackdrop = el('div', 'kdb-settings-backdrop');
    modalBackdrop.id = 'kdbFollowModal';
    modalBackdrop.hidden = true;
    modalBackdrop.setAttribute('role', 'dialog');
    modalBackdrop.setAttribute('aria-modal', 'true');
    modalBackdrop.setAttribute('aria-labelledby', 'kdbFollowModalTitle');

    var dialog = el('div', 'kdb-settings-dialog kdb-follow-dialog');
    var head = el('div', 'kdb-settings-head');
    var headTitle = el('h2', 'kdb-settings-title', 'Takip Listem & Bildirimler');
    headTitle.id = 'kdbFollowModalTitle';
    var closeBtn = el('button', 'kdb-settings-close', '\u00d7');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Kapat');
    head.appendChild(headTitle);
    head.appendChild(closeBtn);

    var body = el('div', 'kdb-settings-body');
    var permBox = el('div', 'kdb-follow-perm');
    var alertsWrap = el('div', 'kdb-follow-list');
    var listWrap = el('div', 'kdb-follow-list');
    var actionsBar = el('div', 'kdb-follow-actions-bar');

    var checkNowBtn = el('button', 'btn btn-sm', '\u015eimdi Kontrol Et');
    checkNowBtn.type = 'button';
    var clearAlertsBtn = el('button', 'btn btn-sm', 'Bildirimleri Temizle');
    clearAlertsBtn.type = 'button';
    actionsBar.appendChild(checkNowBtn);
    actionsBar.appendChild(clearAlertsBtn);

    body.appendChild(permBox);
    body.appendChild(alertsWrap);
    body.appendChild(listWrap);
    body.appendChild(actionsBar);
    dialog.appendChild(head);
    dialog.appendChild(body);
    modalBackdrop.appendChild(dialog);
    document.body.appendChild(modalBackdrop);

    function renderPermBox() {
      permBox.textContent = '';
      var left = el('div', '');
      if (!('Notification' in window)) {
        left.textContent = 'Bu taray\u0131c\u0131 masa\u00fcst\u00fc bildirimini desteklemiyor; site i\u00e7i bildirim alırs\u0131n.';
        permBox.appendChild(left);
        return;
      }
      var perm = window.Notification.permission;
      if (perm === 'granted') {
        left.appendChild(el('strong', '', 'Bildirimler a\u00e7\u0131k'));
        left.appendChild(document.createTextNode(' \u2014 indirimde an\u0131nda haber verilir.'));
        permBox.appendChild(left);
      } else if (perm === 'denied') {
        left.appendChild(el('strong', '', 'Taray\u0131c\u0131 bildirimi kapal\u0131'));
        left.appendChild(document.createTextNode(' \u2014 site i\u00e7inde uyar\u0131 g\u00f6sterilir.'));
        permBox.appendChild(left);
      } else {
        left.textContent = '\u0130ndirimlerde bildirim almak i\u00e7in izin ver:';
        var allowBtn = el('button', 'kdb-follow-target-save', '\u0130zin Ver');
        allowBtn.type = 'button';
        allowBtn.addEventListener('click', function () {
          requestNotifPermission(function (res) {
            renderPermBox();
            if (res === 'granted') {
              showToast('Bildirim izni a\u00e7\u0131ld\u0131.');
            }
          });
        });
        permBox.appendChild(left);
        permBox.appendChild(allowBtn);
      }
    }

    function renderFollowModal() {
      renderPermBox();
      alertsWrap.textContent = '';
      listWrap.textContent = '';

      var alerts = getAlerts();
      if (alerts.length > 0) {
        var alertTitle = el('div', 'kdb-settings-group-title', 'Fiyat D\u00fc\u015f\u00fc\u015f\u00fc Bildirimleri');
        alertsWrap.appendChild(alertTitle);
        alerts.slice(0, 6).forEach(function (a) {
          var row = el('div', 'kdb-follow-item is-alert');
          var info = el('div', 'kdb-follow-item-info');
          var link = el('a', 'kdb-follow-item-title', a.message);
          link.href = a.url;
          var meta = el('div', 'kdb-follow-item-meta', new Date(a.time).toLocaleString('tr-TR'));
          info.appendChild(link);
          info.appendChild(meta);
          row.appendChild(info);
          alertsWrap.appendChild(row);
        });
      }
      clearAlertsBtn.hidden = alerts.length === 0;

      var list = getFollowed();
      listWrap.appendChild(el('div', 'kdb-settings-group-title', 'Takip Edilen Oyunlar (' + list.length + ')'));
      if (list.length === 0) {
        listWrap.appendChild(el('div', 'kdb-follow-empty', 'Hen\u00fcz takip etti\u011fin oyun yok. Herhangi bir oyun sayfas\u0131ndan \u201cTakip Et\u201d butonuna bas.'));
        checkNowBtn.disabled = true;
        return;
      }
      checkNowBtn.disabled = false;

      list.forEach(function (item) {
        var row = el('div', 'kdb-follow-item');
        if (item.cover) {
          var img = document.createElement('img');
          img.className = 'kdb-follow-thumb';
          img.src = item.cover;
          img.alt = item.title;
          img.setAttribute('referrerpolicy', 'no-referrer');
          img.setAttribute('data-fallback', '/assets/img/no-cover.svg');
          row.appendChild(img);
        }
        var info = el('div', 'kdb-follow-item-info');
        var titleLink = el('a', 'kdb-follow-item-title', item.title);
        titleLink.href = item.url;
        var metaText = (item.priceText || formatTl(item.price)) + (item.store ? ' \u2022 ' + item.store : '');
        if (typeof item.targetPrice === 'number') {
          metaText += ' \u2022 Hedef: ' + formatTl(item.targetPrice);
        }
        info.appendChild(titleLink);
        info.appendChild(el('div', 'kdb-follow-item-meta', metaText));
        row.appendChild(info);

        var rmBtn = el('button', 'kdb-follow-remove', 'Kald\u0131r');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', function () {
          var next = getFollowed().filter(function (x) { return x.slug !== item.slug; });
          saveFollowed(next);
          updateNavBadge();
          renderFollowModal();
          if (syncDetailFollowBox) {
            syncDetailFollowBox();
          }
          showToast(item.title + ' takipten \u00e7\u0131kar\u0131ld\u0131.');
        });
        row.appendChild(rmBtn);
        listWrap.appendChild(row);
      });
    }

    function runPriceChecks(force) {
      var list = getFollowed();
      if (list.length === 0) {
        return Promise.resolve(0);
      }
      var drops = 0;
      return list.reduce(function (chain, item) {
        return chain.then(function () {
          return checkSingleGamePrice(item, force).then(function (res) {
            if (res && res.dropped) {
              drops += 1;
            }
          });
        });
      }, Promise.resolve()).then(function () {
        saveFollowed(list);
        updateNavBadge();
        return drops;
      });
    }

    if (followNavBtn) {
      followNavBtn.addEventListener('click', function () {
        var alerts = getAlerts();
        var changed = false;
        alerts.forEach(function (a) {
          if (!a.read) {
            a.read = true;
            changed = true;
          }
        });
        if (changed) {
          saveAlerts(alerts);
        }
        updateNavBadge();
        renderFollowModal();
        modalBackdrop.hidden = false;
        closeBtn.focus();
      });
    }

    function closeFollowModal() {
      modalBackdrop.hidden = true;
      if (followNavBtn) {
        followNavBtn.focus();
      }
    }

    closeBtn.addEventListener('click', closeFollowModal);
    modalBackdrop.addEventListener('click', function (ev) {
      if (ev.target === modalBackdrop) {
        closeFollowModal();
      }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !modalBackdrop.hidden) {
        closeFollowModal();
      }
    });

    checkNowBtn.addEventListener('click', function () {
      checkNowBtn.disabled = true;
      checkNowBtn.textContent = 'Kontrol ediliyor...';
      runPriceChecks(true).then(function (drops) {
        checkNowBtn.textContent = '\u015eimdi Kontrol Et';
        checkNowBtn.disabled = false;
        renderFollowModal();
        if (drops === 0) {
          showToast('T\u00fcm takip edilen oyunlar kontrol edildi. Yeni indirim yok.');
        }
      });
    });

    clearAlertsBtn.addEventListener('click', function () {
      saveAlerts([]);
      updateNavBadge();
      renderFollowModal();
    });

    // Inject Follow Box right beside .detail-best-box on game detail pages
    var syncDetailFollowBox = null;
    var slug = getSlugFromPath(window.location.pathname);
    var detailInfo = document.querySelector('.detail-info');
    var bestBox = detailInfo ? detailInfo.querySelector('.detail-best-box') : null;

    if (slug && detailInfo && bestBox && !document.getElementById('kdbFollowBox')) {
      var actionsRow = el('div', 'kdb-detail-actions');
      bestBox.parentNode.insertBefore(actionsRow, bestBox);
      actionsRow.appendChild(bestBox);

      var followBox = el('div', 'kdb-follow-box');
      followBox.id = 'kdbFollowBox';

      var topRow = el('div', 'kdb-follow-top');
      var fLabel = el('div', 'kdb-follow-label', 'Fiyat Takibi');
      var fBtn = el('button', 'kdb-follow-btn');
      fBtn.type = 'button';
      fBtn.id = 'kdbFollowBtn';
      topRow.appendChild(fLabel);
      topRow.appendChild(fBtn);

      var fHint = el('div', 'kdb-follow-hint', '\u0130ndirim veya fiyat d\u00fc\u015f\u00fc\u015f\u00fcnde bildirim al');
      var targetRow = el('div', 'kdb-follow-target-row');
      var targetInp = document.createElement('input');
      targetInp.type = 'number';
      targetInp.min = '0';
      targetInp.step = '0.01';
      targetInp.placeholder = 'Hedef TL';
      targetInp.className = 'kdb-follow-target-input';
      targetInp.setAttribute('aria-label', 'Hedef fiyat (TL)');
      var targetSave = el('button', 'kdb-follow-target-save', 'Hedef Koy');
      targetSave.type = 'button';
      targetRow.appendChild(targetInp);
      targetRow.appendChild(targetSave);

      followBox.appendChild(topRow);
      followBox.appendChild(fHint);
      followBox.appendChild(targetRow);
      actionsRow.appendChild(followBox);

      var curDetail = extractDetailFromDoc(document);

      syncDetailFollowBox = function () {
        var found = getFollowed().find(function (x) { return x.slug === slug; });
        fBtn.textContent = '';
        fBtn.appendChild(buildBellIcon());
        if (found) {
          followBox.classList.add('is-following');
          fBtn.classList.add('is-following');
          fLabel.textContent = 'Takip Ediliyor';
          fBtn.appendChild(el('span', '', 'Takibi B\u0131rak'));
          fHint.textContent = typeof found.targetPrice === 'number'
            ? ('Hedef: ' + formatTl(found.targetPrice) + ' alt\u0131na d\u00fc\u015f\u00fcnce bildir')
            : '\u0130ndirim geldi\u011finde bildirim g\u00f6nderilecek';
          targetRow.hidden = false;
          targetInp.value = typeof found.targetPrice === 'number' ? String(found.targetPrice) : '';
        } else {
          followBox.classList.remove('is-following');
          fBtn.classList.remove('is-following');
          fLabel.textContent = 'Fiyat Takibi';
          fBtn.appendChild(el('span', '', 'Takip Et'));
          fHint.textContent = '\u0130ndirim veya fiyat d\u00fc\u015f\u00fc\u015f\u00fcnde bildirim al';
          targetRow.hidden = true;
        }
      };

      fBtn.addEventListener('click', function () {
        var list = getFollowed();
        var existsIdx = list.findIndex(function (x) { return x.slug === slug; });
        if (existsIdx !== -1) {
          list.splice(existsIdx, 1);
          saveFollowed(list);
          syncDetailFollowBox();
          updateNavBadge();
          showToast((curDetail.title || 'Oyun') + ' takipten \u00e7\u0131kar\u0131ld\u0131.');
          return;
        }

        requestNotifPermission();
        list.unshift({
          slug: slug,
          title: curDetail.title || slug,
          url: window.location.pathname,
          price: curDetail.price,
          priceText: curDetail.priceText || formatTl(curDetail.price),
          store: curDetail.store,
          cover: curDetail.cover,
          targetPrice: null,
          lastNotifiedPrice: null,
          addedAt: Date.now(),
          lastCheckedAt: Date.now()
        });
        saveFollowed(list);
        syncDetailFollowBox();
        updateNavBadge();
        showToast((curDetail.title || 'Oyun') + ' takip ediliyor!');
      });

      targetSave.addEventListener('click', function () {
        var list = getFollowed();
        var found = list.find(function (x) { return x.slug === slug; });
        if (!found) {
          return;
        }
        var raw = targetInp.value.trim().replace(',', '.');
        if (raw === '') {
          found.targetPrice = null;
          saveFollowed(list);
          syncDetailFollowBox();
          showToast('Hedef fiyat kald\u0131r\u0131ld\u0131.');
          return;
        }
        var num = parseFloat(raw);
        if (isNaN(num) || num < 0) {
          showToast('Ge\u00e7erli bir TL fiyat\u0131 gir.');
          return;
        }
        found.targetPrice = num;
        found.lastNotifiedPrice = null;
        saveFollowed(list);
        syncDetailFollowBox();
        showToast('Hedef fiyat kaydedildi: ' + formatTl(num));
      });

      syncDetailFollowBox();
    }

    updateNavBadge();

    // Gently check followed games in background when browsing (throttled per game: 15 min)
    window.setTimeout(function () {
      runPriceChecks(false);
    }, 2500);
  });
})();