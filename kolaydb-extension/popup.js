'use strict';

const resultBox = document.getElementById('resultBox');
const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const autoBannerToggle = document.getElementById('autoBannerToggle');
const usdToTryToggle = document.getElementById('usdToTryToggle');
const rateLine = document.getElementById('rateLine');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (typeof text === 'string') node.textContent = text;
  return node;
}

function renderResult(res) {
  resultBox.textContent = '';
  resultBox.classList.remove('hidden');

  if (!res || !res.ok || !res.bestOffer) {
    resultBox.appendChild(el('div', 'res-muted', 'Bu oyun için karşılaştırma sonucu bulunamadı.'));
    if (res && res.searchUrl) {
      const sLink = el('a', 'head-link', "KolayDB'de Ara ↗");
      sLink.href = res.searchUrl;
      sLink.target = '_blank';
      sLink.rel = 'noopener noreferrer';
      sLink.style.marginLeft = '0';
      resultBox.appendChild(sLink);
    }
    return;
  }

  resultBox.appendChild(el('div', 'res-title', res.title));
  if (res.status === 'cheaper') {
    resultBox.appendChild(el('div', 'res-status', `${res.bestOffer.storeName} mağazasında ${res.savingsText} daha ucuz!`));
  } else if (res.status === 'best') {
    resultBox.appendChild(el('div', 'res-status', 'Bu mağaza en uygun fiyat.'));
  } else {
    resultBox.appendChild(el('div', 'res-status', `En uygun: ${res.bestOffer.storeName} — ${res.bestOffer.priceText}`));
  }

  (res.offers || []).slice(0, 5).forEach((o, i) => {
    const a = el('a', `offer${i === 0 ? ' is-top' : ''}`);
    a.href = o.storeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.appendChild(el('span', '', o.storeName));
    a.appendChild(el('span', 'offer-price', o.priceText));
    resultBox.appendChild(a);
  });

  const link = el('a', 'head-link', "KolayDB'de tüm geçmişi gör ↗");
  link.href = res.kolaydbUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.marginLeft = '0';
  resultBox.appendChild(link);
}

function lookup(title, storeKey) {
  resultBox.textContent = '';
  resultBox.classList.remove('hidden');
  resultBox.appendChild(el('div', 'res-muted', 'KolayDB kontrol ediliyor...'));
  chrome.runtime.sendMessage({ type: 'KOLAYDB_LOOKUP', title, storeKey: storeKey || 'other' }, (res) => {
    renderResult(res);
  });
}

chrome.storage.sync.get({ autoBanner: true, usdToTry: true }, (cfg) => {
  autoBannerToggle.checked = cfg.autoBanner !== false;
  if (usdToTryToggle) usdToTryToggle.checked = cfg.usdToTry !== false;
});

autoBannerToggle.addEventListener('change', () => {
  chrome.storage.sync.set({ autoBanner: autoBannerToggle.checked });
});

usdToTryToggle?.addEventListener('change', () => {
  chrome.storage.sync.set({ usdToTry: usdToTryToggle.checked });
});

chrome.runtime.sendMessage({ type: 'KOLAYDB_GET_RATE' }, (res) => {
  if (chrome.runtime.lastError || !res || !res.ok || !res.rate || !rateLine) return;
  rateLine.textContent = `Güncel kur (KolayDB): 1 USD ≈ ${Number(res.rate).toFixed(2).replace('.', ',')} TL`;
});

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = searchInput.value.trim();
  if (!q) return;
  lookup(q, 'other');
});

// Check current active tab automatically
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs && tabs[0];
  if (!tab || !tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'KOLAYDB_GET_PAGE_INFO' }, (info) => {
    if (chrome.runtime.lastError || !info || !info.store || !info.title) return;
    searchInput.value = info.title;
    lookup(info.title, info.store);
  });
});
