'use strict';

const KOLAYDB_ORIGIN = 'https://kolaydb.info';
const CACHE_TTL_MS = 10 * 60 * 1000;
const RATE_TTL_MS = 30 * 60 * 1000;
const memoryCache = new Map();
let cachedRate = { value: null, ts: 0 };

async function fetchUsdTryRate() {
  if (cachedRate.value && (Date.now() - cachedRate.ts) < RATE_TTL_MS) {
    return cachedRate.value;
  }
  try {
    const res = await fetch(`${KOLAYDB_ORIGIN}/`, { credentials: 'omit' });
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/1\s*USD\s*[≈=~]\s*(\d+(?:[.,]\d+)?)\s*TL/i);
      if (m) {
        const val = parseFloat(m[1].replace(',', '.'));
        if (Number.isFinite(val) && val > 1) {
          cachedRate = { value: val, ts: Date.now() };
          try {
            await chrome.storage.local.set({ kdbUsdTryRate: cachedRate });
          } catch {
            // ignore
          }
          return val;
        }
      }
    }
  } catch {
    // fallback to stored rate
  }
  try {
    const stored = await chrome.storage.local.get({ kdbUsdTryRate: null });
    if (stored.kdbUsdTryRate && stored.kdbUsdTryRate.value) {
      cachedRate = stored.kdbUsdTryRate;
      return stored.kdbUsdTryRate.value;
    }
  } catch {
    // ignore
  }
  return null;
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nearr;/gi, '↗')
    .replace(/&middot;/gi, '·')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[:\-–—_\/|]/g, ' ')
    .replace(/\b(the|edition|standard|pc|windows|steam|epic|games|store|gog|xbox|playstation|ps4|ps5|buy|satin al|satın al)\b/gi, ' ')
    .replace(/[^a-z0-9ğüşıöç]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTlPrice(text) {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  if (lower.includes('ücretsiz') || lower.includes('ucretsiz') || lower.includes('free')) {
    return 0;
  }
  const m = String(text).match(/(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!m) return null;
  let numStr = m[1];
  if (numStr.includes(',')) {
    numStr = numStr.replace(/\./g, '').replace(',', '.');
  } else if (/\.\d{3}$/.test(numStr)) {
    numStr = numStr.replace(/\./g, '');
  }
  const val = parseFloat(numStr);
  return Number.isFinite(val) ? val : null;
}

function formatTl(v) {
  if (v === 0) return 'Ücretsiz';
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
}

function detectStoreKeyFromName(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('steam')) return 'steam';
  if (n.includes('epic')) return 'epic';
  if (n.includes('gog')) return 'gog';
  if (n.includes('xbox') || n.includes('microsoft')) return 'xbox';
  if (n.includes('playstation') || n.includes('ps store')) return 'playstation';
  return 'other';
}

function parseSearchResults(html) {
  const catalog = [];
  const live = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rm;
  while ((rm = rowRe.exec(html)) !== null) {
    const rowHtml = rm[1];
    const linkMatch = rowHtml.match(/<a[^>]*class="[^"]*deal-row-game[^"]*"[^>]*href="(\/(?:oyun|oyun-ac)[^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const href = decodeEntities(linkMatch[1]);
    const inner = linkMatch[2];
    const titleMatch = inner.match(/<span[^>]*class="[^"]*deal-row-title[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const title = stripTags(titleMatch ? titleMatch[1] : inner);
    if (!href || !title) continue;

    if (href.startsWith('/oyun/')) {
      catalog.push({ href, title, norm: normalizeTitle(title), kind: 'catalog' });
      continue;
    }

    // Parse live-offer pills inside "Mağazalardan Canlı Sonuçlar"
    const offers = [];
    const pillRe = /<a[^>]*class="[^"]*live-offer-pill[^"]*"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let pm;
    while ((pm = pillRe.exec(rowHtml)) !== null) {
      const storeUrl = decodeEntities(pm[1]);
      const pHtml = pm[2];
      const storeM = pHtml.match(/<span[^>]*class="[^"]*live-offer-store[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      const priceM = pHtml.match(/<span[^>]*class="[^"]*live-offer-price[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      const discM = pHtml.match(/<span[^>]*class="[^"]*live-offer-disc[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      const storeName = stripTags(storeM ? storeM[1] : '');
      const priceRaw = stripTags(priceM ? priceM[1] : '');
      const price = parseTlPrice(priceRaw);
      const discount = stripTags(discM ? discM[1] : '');
      if (storeName && price !== null && storeUrl) {
        offers.push({
          storeKey: detectStoreKeyFromName(storeName),
          storeName,
          platform: storeName.toLowerCase().includes('playstation') ? 'PlayStation' : 'PC',
          price,
          priceText: formatTl(price),
          oldPriceText: '',
          discount,
          storeUrl,
        });
      }
    }
    if (offers.length > 0) {
      offers.sort((a, b) => a.price - b.price);
      live.push({ href, title, norm: normalizeTitle(title), kind: 'live', offers });
    }
  }
  return { catalog, live };
}

function scoreCandidate(queryNorm, queryRaw, candidate) {
  if (!candidate.norm || !queryNorm) return 0;
  const rawQ = String(queryRaw || '').toLowerCase().replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
  const rawC = String(candidate.title || '').toLowerCase().replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
  if (rawQ && rawC === rawQ) return 1000;
  if (candidate.norm === queryNorm) return 900;

  const qTokens = queryNorm.split(' ').filter(Boolean);
  const cTokens = candidate.norm.split(' ').filter(Boolean);
  if (!qTokens.length || !cTokens.length) return 0;

  const cSet = new Set(cTokens);
  let matched = 0;
  for (const t of qTokens) {
    if (cSet.has(t)) matched += 1;
  }
  if (matched === 0) return 0;

  // Reject partial matches with wildly different token counts (e.g. "Hello Neighbor" vs "Hello Neighbor 2 Hide and Seek Deluxe")
  const coverage = matched / qTokens.length;
  const precision = matched / cTokens.length;
  let score = coverage * 500 + precision * 300;
  if (candidate.norm.startsWith(queryNorm)) score += 60;
  if (queryNorm.startsWith(candidate.norm)) score += 40;
  return score;
}

function parseGameDetailHtml(html, slugUrl) {
  const titleMatch = html.match(/<div[^>]*class="[^"]*detail-info[^"]*"[^>]*>[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = stripTags(titleMatch ? titleMatch[1] : '');

  const offers = [];
  const tableMatch = html.match(/<table[^>]*>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>[\s\S]*?<\/table>/i);
  if (tableMatch) {
    const tbody = tableMatch[1];
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rm;
    while ((rm = rowRe.exec(tbody)) !== null) {
      const rowHtml = rm[1];
      const tds = [];
      const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
      let tm;
      while ((tm = tdRe.exec(rowHtml)) !== null) {
        tds.push(tm[1]);
      }
      if (tds.length < 5) continue;

      const storeNameMatch = tds[0].match(/<span[^>]*class="[^"]*store-name[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      const storeRaw = stripTags(storeNameMatch ? storeNameMatch[1] : tds[0]);
      const storeName = storeRaw.replace(/\b(en ucuz|en uygun)\b/gi, '').replace(/\s+/g, ' ').trim();
      const storeKey = detectStoreKeyFromName(storeName);

      const platform = stripTags(tds[1]) || 'PC';
      const oldPriceText = tds.length >= 7 ? stripTags(tds[2]) : '';
      const currentCell = tds.length >= 7 ? tds[3] : tds[2];
      const strongMatch = currentCell.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
      const priceText = stripTags(strongMatch ? strongMatch[1] : currentCell);
      const price = parseTlPrice(priceText);

      const discountCell = tds.length >= 7 ? tds[4] : tds[3];
      const discountText = stripTags(discountCell);
      const discMatch = discountText.match(/-?\d+%/);
      const discount = discMatch ? discMatch[0] : '';

      const statusText = tds.length >= 7 ? stripTags(tds[5]).toLowerCase() : 'mevcut';
      if (statusText.includes('mevcut değil') || statusText.includes('satışta değil') || statusText.includes('tükendi')) {
        continue;
      }

      const linkCell = tds[tds.length - 1];
      const hrefMatch = linkCell.match(/href="(https?:\/\/[^"]+)"/i);
      const storeUrl = hrefMatch ? decodeEntities(hrefMatch[1]) : '';

      if (price !== null && storeUrl) {
        offers.push({
          storeKey,
          storeName: storeName || storeKey,
          platform,
          price,
          priceText: formatTl(price),
          oldPriceText,
          discount,
          storeUrl,
        });
      }
    }
  }

  offers.sort((a, b) => a.price - b.price);

  return {
    title,
    kolaydbUrl: `${KOLAYDB_ORIGIN}${slugUrl}`,
    offers,
    bestOffer: offers[0] || null,
  };
}

async function lookupGame(queryTitle, currentStoreKey) {
  const cleanQuery = String(queryTitle || '').trim();
  if (!cleanQuery || cleanQuery.length < 2) {
    return { ok: false, reason: 'EMPTY_QUERY' };
  }

  const cacheKey = `${currentStoreKey}::${normalizeTitle(cleanQuery)}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && (Date.now() - cached.ts) < CACHE_TTL_MS) {
    return cached.data;
  }

  const searchUrl = `${KOLAYDB_ORIGIN}/ara?q=${encodeURIComponent(cleanQuery)}`;
  const searchRes = await fetch(searchUrl, { credentials: 'omit' });
  if (!searchRes.ok) {
    return { ok: false, reason: 'SEARCH_FAILED' };
  }
  const searchHtml = await searchRes.text();
  const { catalog, live } = parseSearchResults(searchHtml);
  const queryNorm = normalizeTitle(cleanQuery);

  let parsed = null;
  let bestTitle = cleanQuery;

  if (catalog.length > 0) {
    catalog.sort((a, b) => scoreCandidate(queryNorm, cleanQuery, b) - scoreCandidate(queryNorm, cleanQuery, a));
    const best = catalog[0];
    if (scoreCandidate(queryNorm, cleanQuery, best) >= 420) {
      const detailRes = await fetch(`${KOLAYDB_ORIGIN}${best.href}`, { credentials: 'omit' });
      if (detailRes.ok) {
        const detailHtml = await detailRes.text();
        parsed = parseGameDetailHtml(detailHtml, best.href);
        bestTitle = parsed.title || best.title;
      }
    }
  }

  // Fallback to "Mağazalardan Canlı Sonuçlar" (/oyun-ac?...) for games not yet tracked in catalog
  if ((!parsed || parsed.offers.length === 0) && live.length > 0) {
    live.sort((a, b) => scoreCandidate(queryNorm, cleanQuery, b) - scoreCandidate(queryNorm, cleanQuery, a));
    const bestLive = live[0];
    if (scoreCandidate(queryNorm, cleanQuery, bestLive) >= 600) {
      parsed = {
        title: bestLive.title,
        kolaydbUrl: `${KOLAYDB_ORIGIN}${bestLive.href}`,
        offers: bestLive.offers,
        bestOffer: bestLive.offers[0] || null,
      };
      bestTitle = bestLive.title;
    }
  }

  if (!parsed || parsed.offers.length === 0) {
    const miss = { ok: false, reason: 'NO_CLOSE_MATCH', searchUrl };
    memoryCache.set(cacheKey, { ts: Date.now(), data: miss });
    return miss;
  }

  // If current store is PC (Steam/Epic/GOG), compare against PC offers first so console-only deals don't mislead
  const isPcStore = currentStoreKey === 'steam' || currentStoreKey === 'epic' || currentStoreKey === 'gog';
  const relevantOffers = isPcStore
    ? parsed.offers.filter((o) => /pc|windows/i.test(o.platform))
    : parsed.offers;
  const pool = relevantOffers.length > 0 ? relevantOffers : parsed.offers;

  const currentOffer = pool.find((o) => o.storeKey === currentStoreKey) || null;
  const cheaperOffer = pool.find((o) => o.storeKey !== currentStoreKey && (currentOffer ? o.price < currentOffer.price - 0.5 : true)) || null;
  const bestRelevant = pool[0] || null;

  let status = 'info';
  let savings = 0;
  let savingsPct = 0;
  if (bestRelevant && currentOffer) {
    if (bestRelevant.storeKey !== currentStoreKey && bestRelevant.price < currentOffer.price - 0.5) {
      status = 'cheaper';
      savings = currentOffer.price - bestRelevant.price;
      savingsPct = currentOffer.price > 0 ? Math.round((savings / currentOffer.price) * 100) : 0;
    } else if (bestRelevant.storeKey === currentStoreKey || Math.abs(bestRelevant.price - currentOffer.price) <= 0.5) {
      status = 'best';
    }
  } else if (cheaperOffer && currentStoreKey !== 'other') {
    status = 'info';
  }

  const data = {
    ok: true,
    query: cleanQuery,
    currentStoreKey,
    title: bestTitle,
    kolaydbUrl: parsed.kolaydbUrl,
    status, // 'cheaper' | 'best' | 'info'
    currentOffer,
    bestOffer: bestRelevant,
    cheaperOffer: status === 'cheaper' ? bestRelevant : null,
    savings,
    savingsText: savings > 0 ? formatTl(savings) : '',
    savingsPct,
    offers: pool.slice(0, 6),
    allOffersCount: parsed.offers.length,
  };

  memoryCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'KOLAYDB_LOOKUP') {
    lookupGame(msg.title, msg.storeKey || 'other')
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false, reason: 'NETWORK_ERROR' }));
    return true;
  }

  if (msg.type === 'KOLAYDB_GET_RATE') {
    fetchUsdTryRate()
      .then((rate) => sendResponse({ ok: Boolean(rate), rate }))
      .catch(() => sendResponse({ ok: false, rate: null }));
    return true;
  }

  return false;
});
