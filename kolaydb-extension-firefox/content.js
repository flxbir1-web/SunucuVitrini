'use strict';

(function () {
  const HOST_ID = 'kolaydb-ext-host';
  let lastUrl = '';
  let lastTitleChecked = '';
  let widgetEnabled = true;
  let usdToTryEnabled = true;
  let liveRate = null;
  let tlTimer = null;

  function isSteamSite() {
    return window.location.hostname.toLowerCase().includes('steampowered.com');
  }

  function injectSteamTlStyle() {
    if (document.getElementById('kdb-steam-tl-style')) return;
    const st = document.createElement('style');
    st.id = 'kdb-steam-tl-style';
    st.textContent = `
      .kdb-tl-inline {
        margin-left: 5px;
        font-size: 0.88em;
        font-weight: 600;
        color: #7ee787;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .discount_original_price .kdb-tl-inline,
      .search_price strike .kdb-tl-inline {
        color: #9aa6b2;
        font-weight: 500;
        text-decoration: line-through;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function removeSteamTlLabels() {
    document.querySelectorAll('.kdb-tl-inline').forEach((n) => n.remove());
    document.querySelectorAll('[data-kdb-tl]').forEach((el) => el.removeAttribute('data-kdb-tl'));
  }

  function formatTry(usd, rate) {
    const tl = usd * rate;
    if (!Number.isFinite(tl) || tl < 0) return '';
    return tl >= 100
      ? `≈ ${Math.round(tl).toLocaleString('tr-TR')} TL`
      : `≈ ${tl.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  }

  function parseUsdAmount(text) {
    if (!text) return null;
    const s = String(text).replace(/\s+/g, ' ').trim();
    if (!s.includes('$')) return null;
    // Skip if it already contains TL
    if (s.includes('TL') || s.includes('₺')) return null;
    const m = s.match(/\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
    if (!m) return null;
    let raw = m[1];
    // Handle Turkish decimal comma like "$2,47 USD" or US "$1,299.99"
    if (raw.includes(',') && raw.includes('.')) {
      raw = raw.replace(/,/g, '');
    } else if (raw.includes(',')) {
      raw = raw.replace(',', '.');
    }
    const val = parseFloat(raw);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  function annotateSteamPrices() {
    if (!isSteamSite() || !usdToTryEnabled || !liveRate) return;
    injectSteamTlStyle();

    const selectors = [
      '.game_purchase_price',
      '.discount_final_price',
      '.discount_original_price',
      '.game_area_dlc_price',
      '.search_price',
      '.col.search_price',
      '.price',
      '.salepreviewwidgets_StoreSalePriceBox_Wh0L8',
      '[class*="StoreSalePriceBox"]',
      '[class*="StoreOriginalPrice"]',
      '[class*="CartPrice"]',
      '.package_totals_row .price'
    ];

    const nodes = document.querySelectorAll(selectors.join(','));
    for (const el of nodes) {
      if (el.getAttribute('data-kdb-tl') === '1') continue;
      if (el.querySelector('.kdb-tl-inline')) continue;
      // Avoid annotating parent containers that already hold discount child elements
      if (el.querySelector('.discount_final_price, .discount_original_price, [class*="StoreSalePriceBox"]')) continue;

      const text = el.textContent || '';
      const usd = parseUsdAmount(text);
      if (!usd) continue;

      const tlText = formatTry(usd, liveRate);
      if (!tlText) continue;

      el.setAttribute('data-kdb-tl', '1');
      const span = document.createElement('span');
      span.className = 'kdb-tl-inline';
      span.textContent = `(${tlText})`;
      el.appendChild(span);
    }
  }

  function ensureSteamRateAndAnnotate() {
    if (!isSteamSite() || !usdToTryEnabled) {
      removeSteamTlLabels();
      return;
    }
    if (liveRate) {
      annotateSteamPrices();
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: 'KOLAYDB_GET_RATE' }, (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res.ok && res.rate) {
          liveRate = Number(res.rate);
          annotateSteamPrices();
        }
      });
    } catch {
      // ignore
    }
  }

  function detectStore() {
    const h = window.location.hostname.toLowerCase();
    const p = window.location.pathname.toLowerCase();
    if (h.includes('steampowered.com') && p.startsWith('/app/')) return 'steam';
    if (h.includes('epicgames.com') && (p.includes('/p/') || p.startsWith('/p/') || p.includes('/bundles/'))) return 'epic';
    if (h.includes('gog.com') && p.includes('/game/')) return 'gog';
    if (h.includes('xbox.com') && p.includes('/games/store/')) return 'xbox';
    if (h.includes('apps.microsoft.com') && p.startsWith('/detail/')) return 'xbox';
    if (h.includes('playstation.com') && (p.includes('/product/') || p.includes('/concept/'))) return 'playstation';
    return null;
  }

  function isJunkTitle(t) {
    const n = String(t || '').toLowerCase().trim();
    if (!n || n.length < 2) return true;
    return /^(epic games|epic games store|store|mağaza|magaza|home|ana sayfa|loading|yükleniyor|steam|gog|xbox|playstation|404|error|hata|just a moment|bir dakika)$/.test(n);
  }

  function titleFromSlug(store) {
    const p = window.location.pathname || '';
    if (store === 'epic') {
      const m = p.match(/\/(?:p|bundles)\/([^\/?#]+)/i);
      if (m) {
        let slug = decodeURIComponent(m[1]).replace(/-[0-9a-f]{6}$/i, '').replace(/--/g, ' ').replace(/[-_]+/g, ' ').trim();
        // Convert "hello neighbor" -> "Hello Neighbor"
        if (slug.length >= 2) {
          return slug.replace(/\b\w/g, (c) => c.toUpperCase());
        }
      }
    } else if (store === 'gog') {
      const m = p.match(/\/game\/([^\/?#]+)/i);
      if (m) {
        const slug = decodeURIComponent(m[1]).replace(/[_-]+/g, ' ').trim();
        if (slug.length >= 2) return slug.replace(/\b\w/g, (c) => c.toUpperCase());
      }
    }
    return '';
  }

  function titleFromJsonLd() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const sc of scripts) {
      try {
        const data = JSON.parse(sc.textContent || '{}');
        const list = Array.isArray(data) ? data : [data];
        for (const item of list) {
          if (item && typeof item.name === 'string' && !isJunkTitle(item.name)) {
            const type = String(item['@type'] || '').toLowerCase();
            if (!type || type.includes('product') || type.includes('game') || type.includes('software')) {
              return item.name;
            }
          }
        }
      } catch {
        // ignore invalid JSON-LD
      }
    }
    return '';
  }

  function cleanGameTitle(raw, store) {
    let t = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    t = t.replace(/[™®©]/g, '').trim();

    if (store === 'steam') {
      t = t.replace(/^Save \d+% on\s+/i, '')
           .replace(/\s+on Steam$/i, '')
           .replace(/\s+Steam'de$/i, '')
           .replace(/\s*\|\s*Steam$/i, '');
    } else if (store === 'epic') {
      t = t.replace(/\s*-\s*Epic Games Store$/i, '')
           .replace(/\s*\|\s*Download and Buy Today.*$/i, '')
           .replace(/\s*\|\s*Bugün İndir ve Satın Al.*$/i, '')
           .replace(/\s*\|\s*Epic Games.*$/i, '')
           .replace(/\s*-\s*Epic Games$/i, '')
           .replace(/\s+satın al\s*/i, ' ')
           .replace(/\s+indirin ve oynayın.*$/i, '')
           .replace(/\s+Download and Play.*$/i, '');
    } else if (store === 'gog') {
      t = t.replace(/\s+on GOG\.com$/i, '')
           .replace(/\s*\|\s*GOG\.com$/i, '')
           .replace(/^Buy\s+/i, '');
    } else if (store === 'xbox') {
      t = t.replace(/^Buy\s+/i, '')
           .replace(/\s+satın al\s*/i, ' ')
           .replace(/\s*\|\s*Xbox.*$/i, '')
           .replace(/\s*-\s*Microsoft Store.*$/i, '')
           .replace(/\s*\|\s*Microsoft.*$/i, '');
    } else if (store === 'playstation') {
      t = t.replace(/\s*\|\s*PlayStation.*$/i, '')
           .replace(/\s*-\s*PlayStation.*$/i, '');
    }
    return t.replace(/\s+/g, ' ').trim();
  }

  function extractTitle(store) {
    const selectors = {
      steam: ['#appHubAppName', '.apphub_AppName'],
      epic: [
        'h1[data-testid="pdp-title"]',
        '[data-testid="pdp-title"]',
        '[data-component="PageTitle"]',
        'span[data-testid="pdp-title"]',
        'main h1',
        'h1',
      ],
      gog: ['h1.productcard-basics__title', 'h1'],
      xbox: ['h1[class*="ProductDetailsHeader"]', 'h1'],
      playstation: ['h1[data-qa="mfe-game-title#name"]', 'h1'],
    };
    const list = selectors[store] || ['h1'];
    for (const sel of list) {
      const el = document.querySelector(sel);
      if (el) {
        const cleaned = cleanGameTitle(el.textContent, store);
        if (!isJunkTitle(cleaned)) return cleaned;
        // Epic logo-only headings often put the game name inside img alt
        const img = el.querySelector('img[alt]');
        if (img && img.alt) {
          const fromAlt = cleanGameTitle(img.alt, store);
          if (!isJunkTitle(fromAlt)) return fromAlt;
        }
      }
    }

    const fromLd = cleanGameTitle(titleFromJsonLd(), store);
    if (!isJunkTitle(fromLd)) return fromLd;

    const og = document.querySelector('meta[property="og:title"]');
    if (og && og.content) {
      const cleaned = cleanGameTitle(og.content, store);
      if (!isJunkTitle(cleaned)) return cleaned;
    }

    const tw = document.querySelector('meta[name="twitter:title"]');
    if (tw && tw.content) {
      const cleaned = cleanGameTitle(tw.content, store);
      if (!isJunkTitle(cleaned)) return cleaned;
    }

    const fromDoc = cleanGameTitle(document.title, store);
    if (!isJunkTitle(fromDoc)) return fromDoc;

    return titleFromSlug(store);
  }

  function removeWidget() {
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();
  }

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === 'string') node.textContent = text;
    return node;
  }

  function renderWidget(data) {
    removeWidget();
    if (!widgetEnabled || !data || !data.ok || !data.bestOffer) return;

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all: initial; position: fixed; top: 18px; right: 18px; z-index: 2147483640; font-family: Inter, system-ui, -apple-system, Segoe UI, sans-serif;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      .card {
        width: 320px;
        background: #12141a;
        color: #f3f4f6;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 12px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.52);
        overflow: hidden;
        animation: kdbSlide 0.24s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .card.is-cheaper {
        border-color: rgba(56, 193, 114, 0.55);
      }
      .card.is-best {
        border-color: rgba(79, 134, 247, 0.4);
      }
      @keyframes kdbSlide {
        from { opacity: 0; transform: translateY(-10px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .head {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        background: #0d0f14;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .logo {
        width: 22px;
        height: 22px;
        border-radius: 5px;
        flex-shrink: 0;
      }
      .brand {
        font-size: 13px;
        font-weight: 800;
        color: #ffffff;
        letter-spacing: -0.02em;
      }
      .brand span { color: #518def; }
      .pill {
        margin-left: auto;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.04em;
        padding: 2px 7px;
        border-radius: 999px;
        text-transform: uppercase;
      }
      .pill.cheaper { background: #22c55e; color: #052e16; }
      .pill.best { background: rgba(79, 134, 247, 0.2); color: #93c5fd; border: 1px solid rgba(79, 134, 247, 0.35); }
      .pill.info { background: rgba(255, 255, 255, 0.1); color: #d1d5db; }
      .close {
        margin-left: 6px;
        width: 22px;
        height: 22px;
        display: grid;
        place-items: center;
        border: 0;
        background: transparent;
        color: #9ca3af;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        border-radius: 5px;
      }
      .close:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
      .body { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
      .msg { font-size: 13px; font-weight: 700; color: #f9fafb; line-height: 1.35; }
      .msg strong { color: #4ade80; }
      .price-row {
        display: flex;
        align-items: baseline;
        gap: 8px;
        flex-wrap: wrap;
      }
      .big-price {
        font-size: 20px;
        font-weight: 800;
        color: #4ade80;
        font-variant-numeric: tabular-nums;
      }
      .old-price {
        font-size: 12px;
        color: #9ca3af;
        text-decoration: line-through;
      }
      .save-tag {
        font-size: 11px;
        font-weight: 700;
        color: #86efac;
        background: rgba(34, 197, 94, 0.14);
        border: 1px solid rgba(34, 197, 94, 0.3);
        padding: 1px 6px;
        border-radius: 5px;
      }
      .actions {
        display: flex;
        gap: 7px;
        margin-top: 2px;
      }
      .btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 32px;
        padding: 0 10px;
        border-radius: 7px;
        font-size: 12px;
        font-weight: 700;
        text-decoration: none;
        cursor: pointer;
        border: 1px solid transparent;
        white-space: nowrap;
      }
      .btn-green { background: #22c55e; color: #052e16; }
      .btn-green:hover { background: #4ade80; }
      .btn-ghost { background: #1c202a; color: #e5e7eb; border-color: rgba(255, 255, 255, 0.14); }
      .btn-ghost:hover { background: #252a36; border-color: rgba(255, 255, 255, 0.25); }
      .toggle-list {
        border: 0;
        background: transparent;
        color: #93c5fd;
        font-size: 11.5px;
        font-weight: 600;
        padding: 2px 0;
        cursor: pointer;
        text-align: left;
      }
      .toggle-list:hover { text-decoration: underline; }
      .offers {
        display: none;
        flex-direction: column;
        gap: 5px;
        padding-top: 6px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }
      .offers.is-open { display: flex; }
      .offer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 5px 8px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.04);
        text-decoration: none;
        color: #e5e7eb;
        font-size: 12px;
      }
      .offer:hover { background: rgba(255, 255, 255, 0.09); }
      .offer.is-top { background: rgba(34, 197, 94, 0.11); border: 1px solid rgba(34, 197, 94, 0.28); }
      .offer-price { font-weight: 700; font-variant-numeric: tabular-nums; }
      .offer.is-top .offer-price { color: #4ade80; }
      .disc { font-size: 10px; font-weight: 700; color: #86efac; margin-left: 5px; }
    `;
    shadow.appendChild(style);

    const card = makeEl('div', `card is-${data.status}`);

    // Header
    const head = makeEl('div', 'head');
    const logo = document.createElement('img');
    logo.className = 'logo';
    logo.src = chrome.runtime.getURL('icons/icon48.png');
    logo.alt = 'KolayDB';
    head.appendChild(logo);

    const brand = makeEl('div', 'brand', 'Kolay');
    brand.appendChild(makeEl('span', '', 'DB'));
    head.appendChild(brand);

    const pillLabel = data.status === 'cheaper'
      ? 'Daha Ucuz'
      : data.status === 'best'
        ? 'En Ucuz Burada'
        : 'Karşılaştır';
    head.appendChild(makeEl('span', `pill ${data.status}`, pillLabel));

    const closeBtn = makeEl('button', 'close', '×');
    closeBtn.type = 'button';
    closeBtn.title = 'Kapat';
    closeBtn.addEventListener('click', () => removeWidget());
    head.appendChild(closeBtn);
    card.appendChild(head);

    // Body
    const body = makeEl('div', 'body');
    const best = data.bestOffer;
    const msg = makeEl('div', 'msg');
    if (data.status === 'cheaper') {
      msg.appendChild(makeEl('strong', '', best.storeName));
      msg.appendChild(document.createTextNode(' mağazasında daha ucuz!'));
    } else if (data.status === 'best') {
      msg.textContent = 'Şu an baktığın mağaza en uygun fiyat.';
    } else {
      msg.appendChild(document.createTextNode('En uygun resmi fiyat: '));
      msg.appendChild(makeEl('strong', '', best.storeName));
    }
    body.appendChild(msg);

    const priceRow = makeEl('div', 'price-row');
    priceRow.appendChild(makeEl('span', 'big-price', best.priceText));
    if (data.status === 'cheaper' && data.currentOffer) {
      priceRow.appendChild(makeEl('span', 'old-price', data.currentOffer.priceText));
      if (data.savingsText) {
        const tag = data.savingsPct > 0 ? `-${data.savingsText} (%${data.savingsPct})` : `-${data.savingsText}`;
        priceRow.appendChild(makeEl('span', 'save-tag', tag));
      }
    } else if (best.discount) {
      priceRow.appendChild(makeEl('span', 'save-tag', best.discount));
    }
    body.appendChild(priceRow);

    const actions = makeEl('div', 'actions');
    if (data.status === 'cheaper' && best.storeUrl) {
      const goStore = makeEl('a', 'btn btn-green', `${best.storeName}'e Git ↗`);
      goStore.href = best.storeUrl;
      goStore.target = '_blank';
      goStore.rel = 'noopener noreferrer';
      actions.appendChild(goStore);
    }
    const goKdb = makeEl('a', 'btn btn-ghost', "KolayDB'de Gör");
    goKdb.href = data.kolaydbUrl;
    goKdb.target = '_blank';
    goKdb.rel = 'noopener noreferrer';
    actions.appendChild(goKdb);
    body.appendChild(actions);

    if (Array.isArray(data.offers) && data.offers.length > 1) {
      const toggle = makeEl('button', 'toggle-list', `Tüm mağaza fiyatlarını göster (${data.offers.length})`);
      toggle.type = 'button';
      const offersBox = makeEl('div', 'offers');
      if (data.status === 'cheaper') {
        offersBox.classList.add('is-open');
        toggle.textContent = `Mağaza listesini gizle (${data.offers.length})`;
      }
      data.offers.forEach((o, idx) => {
        const row = makeEl('a', `offer${idx === 0 ? ' is-top' : ''}`);
        row.href = o.storeUrl;
        row.target = '_blank';
        row.rel = 'noopener noreferrer';
        const left = makeEl('span', '', o.storeName);
        if (o.platform && o.platform !== 'PC') {
          left.textContent = `${o.storeName} (${o.platform})`;
        }
        const right = makeEl('span', 'offer-price', o.priceText);
        if (o.discount) {
          right.appendChild(makeEl('span', 'disc', o.discount));
        }
        row.appendChild(left);
        row.appendChild(right);
        offersBox.appendChild(row);
      });
      toggle.addEventListener('click', () => {
        const open = offersBox.classList.toggle('is-open');
        toggle.textContent = open
          ? `Mağaza listesini gizle (${data.offers.length})`
          : `Tüm mağaza fiyatlarını göster (${data.offers.length})`;
      });
      body.appendChild(toggle);
      body.appendChild(offersBox);
    }

    card.appendChild(body);
    shadow.appendChild(card);
    document.documentElement.appendChild(host);
  }

  function runCheck() {
    if (!widgetEnabled) {
      removeWidget();
      return;
    }
    const store = detectStore();
    if (!store) {
      lastUrl = window.location.href;
      lastTitleChecked = '';
      removeWidget();
      return;
    }
    const title = extractTitle(store);
    if (!title || isJunkTitle(title)) return;
    if (window.location.href === lastUrl && title === lastTitleChecked) return;

    lastUrl = window.location.href;
    lastTitleChecked = title;

    try {
      chrome.runtime.sendMessage(
        { type: 'KOLAYDB_LOOKUP', title, storeKey: store },
        (res) => {
          if (chrome.runtime.lastError) return;
          if (res && res.ok) {
            renderWidget(res);
          } else {
            removeWidget();
          }
        }
      );
    } catch {
      // ignore extension context invalidated
    }
  }

  chrome.storage.sync.get({ autoBanner: true, usdToTry: true }, (cfg) => {
    widgetEnabled = cfg.autoBanner !== false;
    usdToTryEnabled = cfg.usdToTry !== false;
    setTimeout(runCheck, 600);
    setTimeout(ensureSteamRateAndAnnotate, 450);
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.autoBanner) {
      widgetEnabled = changes.autoBanner.newValue !== false;
      if (!widgetEnabled) removeWidget();
      else {
        lastTitleChecked = '';
        runCheck();
      }
    }
    if (changes.usdToTry) {
      usdToTryEnabled = changes.usdToTry.newValue !== false;
      if (!usdToTryEnabled) removeSteamTlLabels();
      else ensureSteamRateAndAnnotate();
    }
  });

  // Handle SPA navigation (Epic / Xbox / PlayStation) & dynamic Steam prices
  let navTimer = null;
  const observer = new MutationObserver(() => {
    if (window.location.href !== lastUrl) {
      clearTimeout(navTimer);
      navTimer = setTimeout(runCheck, 850);
    }
    if (isSteamSite() && usdToTryEnabled) {
      clearTimeout(tlTimer);
      tlTimer = setTimeout(ensureSteamRateAndAnnotate, 400);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Allow popup to query active tab game info
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'KOLAYDB_GET_PAGE_INFO') {
      const store = detectStore();
      sendResponse({
        store,
        title: store ? extractTitle(store) : '',
        url: window.location.href,
      });
      return true;
    }
    return false;
  });
})();
