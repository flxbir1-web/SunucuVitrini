const GAME_META = {
  all: { label: 'Tümü', color: '#3b82f6' },
  gmod: { label: "Garry's Mod", color: '#0ea5e9' },
  minecraft: { label: 'Minecraft', color: '#22c55e' },
  cs2: { label: 'CS2', color: '#f97316' },
  rust: { label: 'Rust', color: '#ef4444' },
  fivem: { label: 'FiveM', color: '#a855f7' },
};

const APPID_TO_SERVER_GAME = {
  4000: 'gmod',
  730: 'cs2',
  252490: 'rust',
  271590: 'fivem',
  3240220: 'fivem',
};

const STORAGE_KEYS = {
  TOKEN: 'sv_auth_token_v1',
  VOTES: 'sv_voted_ids_v1',
  FAVORITES: 'sv_favorite_ids_v1',
  SETTINGS: 'kolaydb_settings_v1',
};

const DEFAULT_SETTINGS = {
  theme: 'dark',
  introSplash: true,
  startView: 'home',
  showFxConversion: true,
  autoRefreshMin: 0,
};

function loadSettings() {
  const saved = loadJson(STORAGE_KEYS.SETTINGS, {});
  const validViews = new Set(['home', 'steamdb', 'epic', 'xbox', 'microsoft', 'playstation', 'servers']);
  const validThemes = new Set(['dark', 'navy', 'light']);
  const validMins = new Set([0, 5, 15, 30]);
  return {
    theme: validThemes.has(saved?.theme) ? saved.theme : DEFAULT_SETTINGS.theme,
    introSplash: typeof saved?.introSplash === 'boolean' ? saved.introSplash : DEFAULT_SETTINGS.introSplash,
    startView: validViews.has(saved?.startView) ? saved.startView : DEFAULT_SETTINGS.startView,
    showFxConversion: typeof saved?.showFxConversion === 'boolean' ? saved.showFxConversion : DEFAULT_SETTINGS.showFxConversion,
    autoRefreshMin: validMins.has(Number(saved?.autoRefreshMin)) ? Number(saved.autoRefreshMin) : DEFAULT_SETTINGS.autoRefreshMin,
  };
}

let userSettings = loadSettings();
let autoRefreshTimer = null;

const state = {
  servers: [],
  activeGame: 'all',
  activeMode: 'all',
  search: '',
  sort: 'players',
  onlyOnline: true,
  notFull: false,
  onlyFavorites: false,
  votedIds: new Set(),
  favoriteIds: new Set(),
  token: localStorage.getItem(STORAGE_KEYS.TOKEN) || '',
  user: null,
  authMode: 'login',
  adminTab: 'users',
};

const sdbState = {
  mainView: 'home',
  tab: 'top_sellers',
  search: '',
  sort: 'rank',
  onlyDiscount: false,
  data: null,
};

const homeState = {
  data: null,
};

const epicState = {
  tab: 'popular',
  search: '',
  sort: 'rank',
  data: null,
};

const STORE_DB_META = {
  xbox: { title: 'Xbox', sub: 'Xbox Store TR (Game Pass & Mağaza)', api: '/api/xbox', refresh: '/api/xbox/refresh', badge: 'Xbox Store TR', color: '#22c55e', extraLabel: 'Game Pass Ücretsiz' },
  microsoft: { title: 'Microsoft', sub: 'Microsoft Store PC TR (Game Pass & Mağaza)', api: '/api/microsoft', refresh: '/api/microsoft/refresh', badge: 'Microsoft Store TR', color: '#38bdf8', extraLabel: 'Game Pass Ücretsiz' },
  playstation: { title: 'PlayStation', sub: 'PlayStation Store TR (Mağaza & PS Plus)', api: '/api/playstation', refresh: '/api/playstation/refresh', badge: 'PlayStation Store TR', color: '#3b82f6', extraLabel: 'PS Plus Ücretsiz' },
};

const storeDbState = {
  activeStore: 'xbox',
  tab: 'all',
  search: '',
  sort: 'rank',
  caches: { xbox: null, microsoft: null, playstation: null },
};

let lastBrowseView = 'home';
let liveUsdTryRate = null;

function formatTryFromUsd(usd) {
  if (!userSettings.showFxConversion) return '';
  if (!liveUsdTryRate || !(usd > 0)) return '';
  const tl = usd * liveUsdTryRate;
  const formatted = tl >= 10
    ? Math.round(tl).toLocaleString('tr-TR')
    : tl.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return ` (₺${formatted})`;
}

function formatUsdFromTryCents(cents) {
  if (!userSettings.showFxConversion) return '';
  if (!liveUsdTryRate || !(cents > 0)) return '';
  const usd = (cents / 100) / liveUsdTryRate;
  return ` ($${usd.toFixed(2)})`;
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function authHeaders(extra = {}) {
  const h = { ...extra };
  if (state.token) {
    h.Authorization = `Bearer ${state.token}`;
  }
  return h;
}

function showToast(message) {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 2600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Kopyalandı: ${text}`);
  } catch {
    const temp = document.createElement('input');
    temp.value = text;
    document.body.appendChild(temp);
    temp.select();
    document.execCommand('copy');
    temp.remove();
    showToast(`Kopyalandı: ${text}`);
  }
}

// ==========================================
// Auth & Admin UI
// ==========================================

function toggleNavMenu(forceOpen) {
  const drawer = document.getElementById('mainNavDrawer');
  const btn = document.getElementById('btnToggleNav');
  if (!drawer || !btn) return;
  const open = typeof forceOpen === 'boolean' ? forceOpen : drawer.classList.contains('hidden');
  drawer.classList.toggle('hidden', !open);
  btn.setAttribute('aria-expanded', String(open));
}

function renderAuthBar() {
  const loginBtn = document.getElementById('btnOpenLogin');
  const userMenu = document.getElementById('userMenu');
  const badge = document.getElementById('userBadge');
  const adminBtn = document.getElementById('btnOpenAdmin');

  const isLoggedIn = Boolean(state.user);
  if (loginBtn) loginBtn.classList.toggle('hidden', isLoggedIn);
  if (userMenu) userMenu.classList.toggle('hidden', !isLoggedIn);

  if (state.user) {
    const isAdmin = state.user.role === 'admin';
    badge.className = `user-badge ${isAdmin ? 'is-admin' : ''}`;
    badge.textContent = state.user.username;
    adminBtn.classList.toggle('hidden', !isAdmin);
  } else {
    adminBtn.classList.add('hidden');
  }
  syncSettingsAccountUI();
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'navy' || theme === 'light') {
    root.setAttribute('data-theme', theme);
  } else {
    root.removeAttribute('data-theme');
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.content = theme === 'light' ? '#f4f6f9' : theme === 'navy' ? '#0b0f1a' : '#0f1115';
  }
}

function saveSettings() {
  saveJson(STORAGE_KEYS.SETTINGS, userSettings);
}

function refreshActiveViewSilent() {
  if (sdbState.mainView === 'home') return loadHome(true);
  if (sdbState.mainView === 'steamdb') return loadSteamDb(true);
  if (sdbState.mainView === 'epic') return loadEpicGames(true);
  if (sdbState.mainView === 'xbox' || sdbState.mainView === 'microsoft' || sdbState.mainView === 'playstation') {
    return loadStoreDb(sdbState.mainView, true);
  }
  if (sdbState.mainView === 'servers') return refreshLiveServers();
  return null;
}

function setupAutoRefresh() {
  if (autoRefreshTimer) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
  if (userSettings.autoRefreshMin > 0) {
    autoRefreshTimer = setInterval(() => {
      if (!document.hidden) refreshActiveViewSilent();
    }, userSettings.autoRefreshMin * 60 * 1000);
  }
}

function rerenderActivePrices() {
  if (sdbState.data) renderSteamdbTable();
  if (epicState.data) renderEpicTable();
  if (sdbState.mainView === 'xbox' || sdbState.mainView === 'microsoft' || sdbState.mainView === 'playstation') {
    if (storeDbState.caches[sdbState.mainView]) renderStoreDbView();
  }
  if (homeState.data) renderHomeSections(homeState.data);
}

function syncSettingsAccountUI() {
  const guestRow = document.getElementById('settingsAccountGuest');
  const pwdForm = document.getElementById('settingsPasswordForm');
  const userTxt = document.getElementById('settingsAccountUser');
  if (!guestRow || !pwdForm) return;
  const loggedIn = Boolean(state.user);
  guestRow.classList.toggle('hidden', loggedIn);
  pwdForm.classList.toggle('hidden', !loggedIn);
  if (loggedIn && userTxt) {
    userTxt.textContent = `${state.user.username} hesabı`;
  }
}

function syncSettingsUI() {
  document.querySelectorAll('#settingsThemeGroup [data-theme-opt]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeOpt === userSettings.theme);
  });
  const introEl = document.getElementById('settingIntroSplash');
  if (introEl) introEl.checked = userSettings.introSplash;
  const startEl = document.getElementById('settingStartView');
  if (startEl) startEl.value = userSettings.startView;
  const fxEl = document.getElementById('settingShowFx');
  if (fxEl) fxEl.checked = userSettings.showFxConversion;
  const arEl = document.getElementById('settingAutoRefresh');
  if (arEl) arEl.value = String(userSettings.autoRefreshMin);
  const favMeta = document.getElementById('settingsFavMeta');
  if (favMeta) favMeta.textContent = `${state.favoriteIds.size} kayıtlı sunucu`;
  const pwdMsg = document.getElementById('settingsPwdMsg');
  if (pwdMsg) pwdMsg.classList.add('hidden');
  syncSettingsAccountUI();
}

function openSettingsModal() {
  syncSettingsUI();
  document.getElementById('settingsModal')?.classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settingsModal')?.classList.add('hidden');
}

function setAuthMode(mode = 'login') {
  state.authMode = mode;
  document.getElementById('authError').classList.add('hidden');
  document.querySelectorAll('#authGateTabs [data-auth-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.authMode === mode);
  });
  const submitBtn = document.getElementById('authSubmitBtn');
  submitBtn.textContent = mode === 'login' ? 'Giriş Yap' : 'Kayıt Ol';
  document.getElementById('authPassword').autocomplete =
    mode === 'login' ? 'current-password' : 'new-password';
}

function openAuthModal(mode = 'login') {
  setAuthMode(mode);
  document.getElementById('authModal')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('authUsername')?.focus(), 40);
}

function closeAuthModal() {
  document.getElementById('authModal')?.classList.add('hidden');
}

async function checkSession() {
  if (!state.token) {
    state.user = null;
    renderAuthBar();
    return;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      state.user = data.user || null;
    } else {
      state.token = '';
      state.user = null;
      localStorage.removeItem(STORAGE_KEYS.TOKEN);
    }
  } catch {
    state.user = null;
  }
  renderAuthBar();
}

async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() });
  } catch {
    // ignore
  }
  state.token = '';
  state.user = null;
  localStorage.removeItem(STORAGE_KEYS.TOKEN);
  document.getElementById('detailModal').classList.add('hidden');
  document.getElementById('addModal').classList.add('hidden');
  document.getElementById('adminModal').classList.add('hidden');
  setAuthMode('login');
  renderAuthBar();
  renderServers();
  showToast('Çıkış yapıldı.');
}

async function openAdminModal(tab = 'users') {
  if (!state.user || state.user.role !== 'admin') return;
  state.adminTab = tab;
  document.querySelectorAll('#adminTabs [data-admin-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.adminTab === tab);
  });
  document.getElementById('adminModal').classList.remove('hidden');
  await renderAdminContent();
}

async function renderAdminContent() {
  const body = document.getElementById('adminBody');
  if (state.adminTab === 'users') {
    body.innerHTML = '<p style="color:var(--text-muted)">Kullanıcılar yükleniyor...</p>';
    try {
      const res = await fetch('/api/admin/users', { headers: authHeaders() });
      const users = await res.json();
      body.innerHTML = `
        <table class="admin-table">
          <thead>
            <tr>
              <th>Kullanıcı</th>
              <th>Rol</th>
              <th style="text-align:right">İşlem</th>
            </tr>
          </thead>
          <tbody>
            ${users
              .map((u) => {
                const isSelf = u.username === state.user.username || u.username === 'feymen';
                const nextRole = u.role === 'admin' ? 'user' : 'admin';
                return `
                  <tr>
                    <td><strong>${escapeHtml(u.username)}</strong></td>
                    <td><span class="role-pill ${u.role === 'admin' ? 'admin' : 'user'}">${u.role === 'admin' ? 'ADMIN' : 'ÜYE'}</span></td>
                    <td style="text-align:right">
                      ${
                        isSelf
                          ? '<span style="color:var(--text-dim);font-size:0.8rem">Ana Admin</span>'
                          : `<button type="button" class="btn btn-ghost btn-sm" data-adm-pwd="${escapeHtml(u.username)}">Şifre</button>
                             <button type="button" class="btn btn-ghost btn-sm" data-adm-role="${escapeHtml(u.username)}" data-next-role="${nextRole}">${nextRole === 'admin' ? 'Admin Yap' : 'Üye Yap'}</button>
                             <button type="button" class="btn btn-danger btn-sm" data-adm-deluser="${escapeHtml(u.username)}">Sil</button>`
                      }
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      `;
    } catch {
      body.innerHTML = '<p class="form-error">Kullanıcı listesi alınamadı.</p>';
    }
    return;
  }

  if (state.adminTab === 'servers') {
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <span style="color:var(--text-muted);font-size:0.86rem">${state.servers.length} sunucu kayıtlı</span>
        <button type="button" class="btn btn-primary btn-sm" id="admRefreshLiveBtn">↻ Canlı Sorgula</button>
      </div>
      <table class="admin-table">
        <thead>
          <tr>
            <th>Sunucu</th>
            <th>Oyun / IP</th>
            <th>Ekleyen</th>
            <th style="text-align:right">Sil</th>
          </tr>
        </thead>
        <tbody>
          ${state.servers
            .map(
              (s) => `
              <tr>
                <td><strong>${escapeHtml(s.name)}</strong></td>
                <td class="mono" style="font-size:0.78rem">${escapeHtml(GAME_META[s.game]?.label || s.game)} • ${escapeHtml(s.ip)}</td>
                <td>${escapeHtml(s.owner || 'feymen')}</td>
                <td style="text-align:right">
                  <button type="button" class="btn btn-danger btn-sm" data-adm-delsrv="${escapeHtml(s.id)}">Sil</button>
                </td>
              </tr>
            `
            )
            .join('')}
        </tbody>
      </table>
    `;
    document.getElementById('admRefreshLiveBtn')?.addEventListener('click', refreshLiveServers);
    return;
  }

  body.innerHTML = `
    <form id="changePwdForm" class="auth-form">
      <div class="form-group">
        <label for="oldPwd">Mevcut Şifre</label>
        <input type="password" id="oldPwd" required minlength="4" />
      </div>
      <div class="form-group">
        <label for="newPwd">Yeni Şifre</label>
        <input type="password" id="newPwd" required minlength="4" />
      </div>
      <p class="form-error hidden" id="pwdError"></p>
      <button type="submit" class="btn btn-primary">Şifreyi Güncelle</button>
    </form>
  `;
  document.getElementById('changePwdForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('pwdError');
    errEl.classList.add('hidden');
    const oldPassword = document.getElementById('oldPwd').value;
    const newPassword = document.getElementById('newPwd').value;
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || 'Hata oluştu.';
        errEl.classList.remove('hidden');
        return;
      }
      e.target.reset();
      showToast('Şifreniz güncellendi.');
    } catch {
      errEl.textContent = 'Sunucuya ulaşılamadı.';
      errEl.classList.remove('hidden');
    }
  });
}

// ==========================================
// Servers Browser
// ==========================================

async function loadServers() {
  state.votedIds = new Set(loadJson(STORAGE_KEYS.VOTES, []));
  state.favoriteIds = new Set(loadJson(STORAGE_KEYS.FAVORITES, []));

  try {
    const res = await fetch('/api/servers', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) state.servers = data;
    }
  } catch {
    state.servers = [];
  }

  updateStats();
  renderGameTabs();
  populateModeSelect();
  renderServers();
}

async function refreshLiveServers() {
  if (!state.user) {
    showToast('Canlı yenileme için giriş yapın.');
    openAuthModal('login');
    return;
  }
  showToast('Canlı sunucular sorgulanıyor...');
  try {
    const res = await fetch('/api/servers/refresh', {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.servers)) {
        state.servers = data.servers;
        updateStats();
        renderGameTabs();
        populateModeSelect();
        renderServers();
        if (!document.getElementById('adminModal').classList.contains('hidden')) {
          renderAdminContent();
        }
        showToast(`${data.syncedCount || 0} sunucu canlı güncellendi.`);
      }
    }
  } catch {
    showToast('Canlı yenileme başarısız.');
  }
}

function updateStats() {
  const totalServers = state.servers.length;
  const onlineServers = state.servers.filter((s) => s.online);
  const onlinePlayers = onlineServers.reduce((sum, s) => sum + (Number(s.players) || 0), 0);
  const liveCount = state.servers.filter((s) => Boolean(s.liveSource)).length;
  const totalVotes = state.servers.reduce((sum, s) => sum + (Number(s.votes) || 0), 0);

  document.getElementById('statTotalServers').textContent = totalServers;
  document.getElementById('statOnlinePlayers').textContent = onlinePlayers.toLocaleString('tr-TR');
  document.getElementById('statLiveCount').textContent = liveCount;
  document.getElementById('statTotalVotes').textContent = totalVotes.toLocaleString('tr-TR');
  document.getElementById('favCount').textContent = state.favoriteIds.size;
}

function renderGameTabs() {
  const container = document.getElementById('gameTabs');
  const counts = { all: state.servers.length };
  for (const s of state.servers) {
    counts[s.game] = (counts[s.game] || 0) + 1;
  }

  container.innerHTML = Object.entries(GAME_META)
    .filter(([key]) => key === 'all' || (counts[key] || 0) > 0)
    .map(([key, meta]) => {
      const count = counts[key] || 0;
      const isActive = state.activeGame === key;
      return `
        <button
          type="button"
          class="game-tab ${isActive ? 'active' : ''}"
          style="--tab-accent: ${meta.color}"
          data-game="${key}"
          role="tab"
          aria-selected="${isActive}"
        >
          <span class="game-dot"></span>
          <span>${escapeHtml(meta.label)}</span>
          <span class="tab-count">${count}</span>
        </button>
      `;
    })
    .join('');

  container.querySelectorAll('.game-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeGame = btn.dataset.game;
      state.activeMode = 'all';
      renderGameTabs();
      populateModeSelect();
      renderServers();
    });
  });
}

function renderModePills(relevant, modes) {
  const pillsEl = document.getElementById('modePills');
  if (!pillsEl) return;

  if (state.activeGame === 'all' || modes.length <= 1) {
    pillsEl.classList.add('hidden');
    pillsEl.innerHTML = '';
    return;
  }

  const modeCounts = {};
  for (const s of relevant) {
    modeCounts[s.mode] = (modeCounts[s.mode] || 0) + 1;
  }

  pillsEl.classList.remove('hidden');
  pillsEl.innerHTML =
    `<button type="button" class="mode-pill ${state.activeMode === 'all' ? 'active' : ''}" data-mode-pill="all">Tümü <span class="tab-count">${relevant.length}</span></button>` +
    modes
      .map(
        (m) =>
          `<button type="button" class="mode-pill ${state.activeMode === m ? 'active' : ''}" data-mode-pill="${escapeHtml(m)}">${escapeHtml(m)} <span class="tab-count">${modeCounts[m] || 0}</span></button>`
      )
      .join('');
}

function populateModeSelect() {
  const select = document.getElementById('modeSelect');
  const relevant =
    state.activeGame === 'all'
      ? state.servers
      : state.servers.filter((s) => s.game === state.activeGame);
  const modes = Array.from(new Set(relevant.map((s) => s.mode))).sort((a, b) =>
    a.localeCompare(b, 'tr')
  );

  select.innerHTML =
    '<option value="all">Tüm Modlar</option>' +
    modes.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');

  if (modes.includes(state.activeMode)) {
    select.value = state.activeMode;
  } else {
    state.activeMode = 'all';
    select.value = 'all';
  }

  renderModePills(relevant, modes);
}

function getFilteredServers() {
  const q = state.search.trim().toLocaleLowerCase('tr');
  const list = state.servers.filter((s) => {
    if (state.activeGame !== 'all' && s.game !== state.activeGame) return false;
    if (state.activeMode !== 'all' && s.mode !== state.activeMode) return false;
    if (state.onlyOnline && !s.online) return false;
    if (state.notFull && s.players >= s.maxPlayers) return false;
    if (state.onlyFavorites && !state.favoriteIds.has(s.id)) return false;

    if (q) {
      const haystack = [
        s.name,
        s.ip,
        s.mode,
        s.map,
        s.desc,
        GAME_META[s.game]?.label || '',
        ...(s.tags || []),
      ]
        .join(' ')
        .toLocaleLowerCase('tr');
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (state.sort === 'votes') return b.votes - a.votes;
    if (state.sort === 'ping') {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.ping - b.ping;
    }
    if (state.sort === 'newest') return (b.createdAt || 0) - (a.createdAt || 0);
    if (a.online !== b.online) return a.online ? -1 : 1;
    return b.players - a.players;
  });

  return list;
}

function getConnectAction(server) {
  if (server.game === 'gmod' || server.game === 'cs2') {
    const cleanIp = server.ip.replace(/^connect\s+/i, '');
    return { label: 'Bağlan', href: `steam://connect/${cleanIp}`, isLink: true };
  }
  if (server.game === 'fivem') {
    return {
      label: 'Bağlan',
      href: `https://${server.ip.replace(/^https?:\/\//, '')}`,
      isLink: true,
    };
  }
  return { label: 'Detay', href: null, isLink: false };
}

function canDeleteServer(srv) {
  if (!state.user) return false;
  return state.user.role === 'admin' || srv.owner === state.user.username;
}

function renderServers() {
  const grid = document.getElementById('serversGrid');
  const emptyState = document.getElementById('emptyState');
  const summary = document.getElementById('resultsSummary');
  const clearBtn = document.getElementById('btnClearFilters');

  const filtered = getFilteredServers();
  const hasFilters =
    state.activeGame !== 'all' ||
    state.activeMode !== 'all' ||
    state.search.trim() !== '' ||
    !state.onlyOnline ||
    state.notFull ||
    state.onlyFavorites;

  clearBtn.classList.toggle('hidden', !hasFilters);
  summary.textContent = `${filtered.length} sunucu`;

  if (filtered.length === 0) {
    grid.innerHTML = '';
    emptyState.classList.remove('hidden');
    return;
  }
  emptyState.classList.add('hidden');

  grid.innerHTML = filtered
    .map((s) => {
      const pct = s.maxPlayers > 0 ? Math.min(100, Math.round((s.players / s.maxPlayers) * 100)) : 0;
      const barClass = !s.online ? 'offline' : pct >= 85 ? 'high' : '';
      const isFav = state.favoriteIds.has(s.id);
      const isVoted = state.votedIds.has(s.id);
      const gameLabelText = GAME_META[s.game]?.label || s.game;
      const connect = getConnectAction(s);
      const showDelete = canDeleteServer(s);

      return `
        <article class="server-card" data-id="${escapeHtml(s.id)}">
          <div>
            <div class="card-top">
              <div class="badge-row">
                <span class="game-badge" data-game="${escapeHtml(s.game)}">${escapeHtml(gameLabelText)}</span>
                <span class="mode-badge">${escapeHtml(s.mode)}</span>
                ${s.liveSource ? '<span class="live-pill">CANLI</span>' : ''}
              </div>
              <button
                type="button"
                class="fav-btn ${isFav ? 'is-fav' : ''}"
                data-action="fav"
                aria-label="Favori"
              >
                ${isFav ? '★' : '☆'}
              </button>
            </div>

            <h3 class="server-title" data-action="detail">${escapeHtml(s.name)}</h3>

            <div class="meta-inline">
              <span class="meta-map" title="${escapeHtml(s.map)}">${escapeHtml(s.map)}</span>
              <span class="status-line">
                <span class="status-dot ${s.online ? 'online' : 'offline'}"></span>
                ${s.online ? `${s.ping} ms` : 'Kapalı'}
              </span>
            </div>

            <div class="player-bar-wrap">
              <div class="player-bar-header">
                <strong class="mono">${Number(s.players).toLocaleString('tr-TR')} / ${Number(s.maxPlayers).toLocaleString('tr-TR')}</strong>
              </div>
              <div class="player-bar">
                <div class="player-bar-fill ${barClass}" style="width: ${pct}%"></div>
              </div>
            </div>
          </div>

          <div>
            <div class="ip-row">
              <span class="ip-text mono" title="${escapeHtml(s.ip)}">${escapeHtml(s.ip)}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-action="copy">Kopyala</button>
            </div>

            <div class="card-actions">
              ${
                connect.isLink
                  ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(connect.href)}" target="_blank" rel="noopener">${escapeHtml(connect.label)}</a>`
                  : `<button type="button" class="btn btn-primary btn-sm" data-action="detail">Detay</button>`
              }
              ${
                connect.isLink
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-action="detail">Detay</button>`
                  : ''
              }
              <button type="button" class="btn btn-ghost btn-sm vote-btn ${isVoted ? 'voted' : ''}" data-action="vote">
                ▲ ${s.votes}
              </button>
              ${
                showDelete
                  ? `<button type="button" class="btn btn-danger btn-sm" style="flex:0 0 auto" data-action="delete" title="Sil">✕</button>`
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function toggleFavorite(id) {
  if (state.favoriteIds.has(id)) {
    state.favoriteIds.delete(id);
    showToast('Favorilerden çıkarıldı.');
  } else {
    state.favoriteIds.add(id);
    showToast('Favorilere eklendi.');
  }
  saveJson(STORAGE_KEYS.FAVORITES, Array.from(state.favoriteIds));
  updateStats();
  renderServers();
}

async function toggleVote(id) {
  if (!state.user) {
    showToast('Oy vermek için giriş yapın.');
    openAuthModal('login');
    return;
  }

  const srv = state.servers.find((s) => s.id === id);
  if (!srv) return;
  const removing = state.votedIds.has(id);
  const delta = removing ? -1 : 1;

  try {
    const res = await fetch('/api/vote', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id, delta }),
    });
    if (res.status === 401) {
      openAuthModal('login');
      return;
    }
    if (res.ok) {
      const data = await res.json();
      srv.votes = data.votes;
      if (removing) {
        state.votedIds.delete(id);
        showToast('Oy geri alındı.');
      } else {
        state.votedIds.add(id);
        showToast(`Oy verildi: ${srv.name}`);
      }
      saveJson(STORAGE_KEYS.VOTES, Array.from(state.votedIds));
      updateStats();
      renderServers();
    }
  } catch {
    showToast('Oy gönderilemedi.');
  }
}

async function deleteServer(id) {
  try {
    const res = await fetch('/api/servers', {
      method: 'DELETE',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      state.servers = state.servers.filter((s) => s.id !== id);
      updateStats();
      renderGameTabs();
      populateModeSelect();
      renderServers();
      if (!document.getElementById('adminModal').classList.contains('hidden')) {
        renderAdminContent();
      }
      showToast('Sunucu silindi.');
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(err.error || 'Silme yetkiniz yok.');
    }
  } catch {
    showToast('Silme başarısız.');
  }
}

function openDetailModal(id) {
  const srv = state.servers.find((s) => s.id === id);
  if (!srv) return;

  const modal = document.getElementById('detailModal');
  const badges = document.getElementById('detailBadges');
  const title = document.getElementById('detailTitle');
  const body = document.getElementById('detailBody');
  const gameLabelText = GAME_META[srv.game]?.label || srv.game;
  const connect = getConnectAction(srv);

  badges.innerHTML = `
    <span class="game-badge" data-game="${escapeHtml(srv.game)}">${escapeHtml(gameLabelText)}</span>
    <span class="mode-badge">${escapeHtml(srv.mode)}</span>
    ${srv.liveSource ? '<span class="live-pill">CANLI</span>' : ''}
  `;
  title.textContent = srv.name;

  body.innerHTML = `
    <p style="margin-top:0;color:var(--text-muted)">${escapeHtml(srv.desc)}</p>

    <div class="ip-row">
      <span class="ip-text mono">${escapeHtml(srv.ip)}</span>
      <button type="button" class="btn btn-primary btn-sm" id="modalCopyIpBtn">Kopyala</button>
    </div>

    <div class="detail-grid">
      <div class="detail-box">
        <div class="meta-label">Oyuncu</div>
        <div class="meta-value">${Number(srv.players).toLocaleString('tr-TR')} / ${Number(srv.maxPlayers).toLocaleString('tr-TR')}</div>
      </div>
      <div class="detail-box">
        <div class="meta-label">Harita / Sürüm</div>
        <div class="meta-value">${escapeHtml(srv.map)}</div>
      </div>
      <div class="detail-box">
        <div class="meta-label">Konum &amp; Ping</div>
        <div class="meta-value">${escapeHtml(srv.location || 'Türkiye')} • ${srv.online ? `${srv.ping} ms` : 'Kapalı'}</div>
      </div>
      <div class="detail-box">
        <div class="meta-label">Ekleyen / Oy</div>
        <div class="meta-value">${escapeHtml(srv.owner || 'feymen')} • ▲ ${srv.votes}</div>
      </div>
    </div>

    <div class="detail-section">
      <h4>Özellikler</h4>
      <ul class="detail-list">
        ${(srv.features && srv.features.length ? srv.features : ['Aktif topluluk sunucusu'])
          .map((f) => `<li>${escapeHtml(f)}</li>`)
          .join('')}
      </ul>
    </div>

    <div class="form-actions" style="margin-top:18px;">
      ${
        connect.isLink
          ? `<a class="btn btn-primary" href="${escapeHtml(connect.href)}" target="_blank" rel="noopener">${escapeHtml(connect.label)}</a>`
          : ''
      }
      <button type="button" class="btn btn-ghost" id="modalVoteBtn">▲ Oy Ver (${srv.votes})</button>
    </div>
  `;

  document.getElementById('modalCopyIpBtn').addEventListener('click', () => copyText(srv.ip));
  document.getElementById('modalVoteBtn').addEventListener('click', async () => {
    await toggleVote(srv.id);
    openDetailModal(srv.id);
  });

  modal.classList.remove('hidden');
}

function resetFilters() {
  state.activeGame = 'all';
  state.activeMode = 'all';
  state.search = '';
  state.sort = 'players';
  state.onlyOnline = true;
  state.notFull = false;
  state.onlyFavorites = false;

  document.getElementById('searchInput').value = '';
  document.getElementById('sortSelect').value = 'players';
  document.getElementById('onlyOnlineToggle').checked = true;
  document.getElementById('notFullToggle').checked = false;
  document.getElementById('btnFavoritesFilter').classList.remove('active');

  renderGameTabs();
  populateModeSelect();
  renderServers();
}

// ==========================================
// SteamDB Real Live Data
// ==========================================

async function loadSteamDb(force = false) {
  if (force && !state.user) {
    showToast('Manuel güncelleme için giriş yapın.');
    openAuthModal('login');
    return;
  }
  const summary = document.getElementById('sdbSummary');
  if (force) showToast('Steam verileri güncelleniyor...');
  summary.textContent = 'Steam verileri yükleniyor...';

  try {
    const res = await fetch(force ? '/api/steamdb/refresh' : '/api/steamdb', {
      method: force ? 'POST' : 'GET',
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Steam API error');
    sdbState.data = await res.json();
    if (sdbState.data?.usdTryRate) liveUsdTryRate = Number(sdbState.data.usdTryRate);
    updateSteamdbStats();
    renderSteamdbTable();
    if (force) showToast('SteamDB canlı güncellendi.');
  } catch {
    summary.textContent = 'Steam verileri alınamadı.';
  }
}

function updateSteamdbStats() {
  const d = sdbState.data;
  if (!d) return;
  const g = d.gameGlobalPlayers || {};
  document.getElementById('sdbStatCs2').textContent = g.cs2 ? Number(g.cs2).toLocaleString('tr-TR') : '—';
  document.getElementById('sdbStatGmod').textContent = g.gmod ? Number(g.gmod).toLocaleString('tr-TR') : '—';
  document.getElementById('sdbStatRust').textContent = g.rust ? Number(g.rust).toLocaleString('tr-TR') : '—';
  document.getElementById('sdbStatDeals').textContent = (d.specials || []).length;

  const ts = d.updatedAt ? new Date(d.updatedAt * 1000).toLocaleTimeString('tr-TR') : '';
  const rateTxt = liveUsdTryRate ? ` • 1 $ = ${liveUsdTryRate.toFixed(2)} ₺` : '';
  document.getElementById('steamSourceSub').textContent = `Steam Resmi Web API • ${ts}${rateTxt}`;
}

function formatSteamPrice(item) {
  if (item.isFree || (item.finalUsd === 0 && item.originalUsd === 0)) {
    return '<span class="sdb-free">Ücretsiz</span>';
  }
  const tlSuffix = `<span style="color:var(--text-muted);font-weight:500">${escapeHtml(formatTryFromUsd(Number(item.finalUsd)))}</span>`;
  if (item.discountPct > 0) {
    return `
      <div class="sdb-price-wrap">
        <span class="sdb-discount">-${item.discountPct}%</span>
        <div class="sdb-price-stack">
          <span class="sdb-old-price">$${Number(item.originalUsd).toFixed(2)}</span>
          <span class="sdb-final-price mono">$${Number(item.finalUsd).toFixed(2)}${tlSuffix}</span>
        </div>
      </div>
    `;
  }
  return `<span class="sdb-final-price mono">$${Number(item.finalUsd).toFixed(2)}${tlSuffix}</span>`;
}

function getActiveSteamList() {
  if (!sdbState.data) return [];
  const q = sdbState.search.trim().toLocaleLowerCase('tr');

  let base =
    sdbState.tab === 'most_played'
      ? sdbState.data.mostPlayed || []
      : sdbState.tab === 'deals'
      ? sdbState.data.specials || []
      : sdbState.tab === 'dlcs'
      ? sdbState.data.dlcs || []
      : sdbState.data.topSellers || [];

  let list = base.filter((item) => {
    if (sdbState.onlyDiscount && !(item.discountPct > 0)) return false;
    if (q && !String(item.name || '').toLocaleLowerCase('tr').includes(q)) return false;
    return true;
  });

  list = [...list];
  list.sort((a, b) => {
    if (sdbState.sort === 'players') {
      const av = a.currentPlayers || a.peakInGame || 0;
      const bv = b.currentPlayers || b.peakInGame || 0;
      return bv - av;
    }
    if (sdbState.sort === 'discount') return (b.discountPct || 0) - (a.discountPct || 0);
    if (sdbState.sort === 'priceAsc') return (a.finalUsd || 0) - (b.finalUsd || 0);
    return (a.rank || 999) - (b.rank || 999);
  });

  return list;
}

function renderSteamdbTable() {
  const tbody = document.getElementById('sdbTableBody');
  const wrap = document.getElementById('sdbTableWrap');
  const empty = document.getElementById('sdbEmpty');
  const summary = document.getElementById('sdbSummary');
  const resetBtn = document.getElementById('btnSdbReset');

  const items = getActiveSteamList();
  const hasFilters =
    sdbState.search.trim() !== '' || sdbState.sort !== 'rank' || sdbState.onlyDiscount;
  resetBtn.classList.toggle('hidden', !hasFilters);

  summary.textContent = `${items.length} oyun (Steam DB Top 100)`;

  if (items.length === 0) {
    tbody.innerHTML = '';
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  tbody.innerHTML = items
    .map((item, idx) => {
      const rank = sdbState.sort === 'rank' ? item.rank || idx + 1 : idx + 1;
      const serverGameKey = APPID_TO_SERVER_GAME[item.appId] || null;
      const playersText = item.currentPlayers
        ? `${Number(item.currentPlayers).toLocaleString('tr-TR')} anlık`
        : item.peakInGame
        ? `${Number(item.peakInGame).toLocaleString('tr-TR')} zirve`
        : '—';

      return `
        <tr data-appid="${item.appId}">
          <td>
            <div class="sdb-rank">
              <span>#${rank}</span>
              ${
                item.trendText
                  ? `<span class="sdb-trend ${escapeHtml(item.trendDir || 'same')}">${escapeHtml(item.trendText)}</span>`
                  : ''
              }
            </div>
          </td>
          <td>
            <div class="sdb-game-cell">
              ${
                item.capsule
                  ? `<img class="sdb-capsule" src="${escapeHtml(item.capsule)}" alt="${escapeHtml(item.name)}" loading="lazy" onerror="this.style.display='none'" />`
                  : `<div class="sdb-thumb" style="background:#1e293b;width:92px;height:35px;font-size:0.75rem">${escapeHtml(String(item.name || '').slice(0, 4).toUpperCase())}</div>`
              }
              <div>
                <div class="sdb-game-title" data-sdb-action="detail">${escapeHtml(item.name)}</div>
                <div class="sdb-sub">${escapeHtml(item.genre || `AppID: ${item.appId}`)}</div>
              </div>
            </div>
          </td>
          <td class="mono" style="color:${item.currentPlayers ? 'var(--emerald)' : 'var(--text-muted)'};font-weight:700">
            ${escapeHtml(playersText)}
          </td>
          <td>${formatSteamPrice(item)}</td>
          <td>
            <div class="sdb-actions-cell">
              <button type="button" class="btn btn-primary btn-sm" data-sdb-action="page">Sayfa</button>
              ${
                serverGameKey
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-sdb-servers="${serverGameKey}">Sunucular</button>`
                  : ''
              }
              <a class="btn btn-ghost btn-sm" href="https://steamdb.info/app/${item.appId}/" target="_blank" rel="noopener">Steam DB ↗</a>
              <a class="btn btn-ghost btn-sm" href="https://store.steampowered.com/app/${item.appId}/" target="_blank" rel="noopener">Mağaza ↗</a>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

// ==========================================
// Epic Games Store TR
// ==========================================

async function loadEpicGames(force = false) {
  if (force && !state.user) {
    showToast('Manuel güncelleme için giriş yapın.');
    openAuthModal('login');
    return;
  }
  const summary = document.getElementById('epicSummary');
  if (force) showToast('Epic Games verileri güncelleniyor...');
  summary.textContent = 'Epic Games verileri yükleniyor...';

  try {
    const res = await fetch(force ? '/api/epic/refresh' : '/api/epic', {
      method: force ? 'POST' : 'GET',
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Epic API error');
    epicState.data = await res.json();
    if (epicState.data?.usdTryRate) liveUsdTryRate = Number(epicState.data.usdTryRate);
    updateEpicStats();
    renderEpicGiveaways();
    renderEpicTable();
    if (force) showToast('Epic Games canlı güncellendi.');
  } catch {
    summary.textContent = 'Epic Games verileri alınamadı.';
  }
}

function formatShortTrDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function renderEpicGiveaways() {
  const strip = document.getElementById('epicGiveawaysStrip');
  const giveaways = epicState.data?.giveaways || [];
  if (giveaways.length === 0) {
    strip.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }

  strip.classList.remove('hidden');
  strip.innerHTML = giveaways
    .map((gw) => {
      const isUpcoming = gw.promoStatus === 'upcoming';
      const timeText = isUpcoming
        ? `${formatShortTrDate(gw.startDate)} tarihinde ücretsiz`
        : gw.endDate
        ? `${formatShortTrDate(gw.endDate)} tarihine kadar ücretsiz`
        : 'Sınırlı süreli ücretsiz';

      return `
        <div class="giveaway-card ${isUpcoming ? 'upcoming' : ''}" data-giveaway-id="${escapeHtml(gw.id)}">
          ${
            gw.image
              ? `<img class="giveaway-img" src="${escapeHtml(gw.image)}" alt="${escapeHtml(gw.title)}" loading="lazy" />`
              : ''
          }
          <div class="giveaway-info">
            <span class="giveaway-badge ${isUpcoming ? 'upcoming' : ''}">
              ${isUpcoming ? 'YAKINDA ÜCRETSİZ' : 'ŞU AN ÜCRETSİZ'}
            </span>
            <div class="giveaway-title" title="${escapeHtml(gw.title)}">${escapeHtml(gw.title)}</div>
            <div class="giveaway-time">${escapeHtml(timeText)}</div>
          </div>
          <a class="btn btn-primary btn-sm" href="${escapeHtml(gw.storeUrl)}" target="_blank" rel="noopener">Al ↗</a>
        </div>
      `;
    })
    .join('');
}

function updateEpicStats() {
  const d = epicState.data;
  if (!d) return;
  document.getElementById('epicStatPop').textContent = (d.popular || []).length;
  document.getElementById('epicStatDeals').textContent = (d.deals || []).length;
  document.getElementById('epicStatFree').textContent = (d.giveaways || []).length;
  document.getElementById('epicStatTrend').textContent = (d.addons || []).length;

  const ts = d.updatedAt ? new Date(d.updatedAt * 1000).toLocaleTimeString('tr-TR') : '';
  const rateTxt = liveUsdTryRate ? ` • 1 $ = ${liveUsdTryRate.toFixed(2)} ₺` : '';
  document.getElementById('epicSourceSub').textContent = `Epic Games • ${ts}${rateTxt}`;
}

function formatEpicPrice(item) {
  if (item.isFree || item.discountPrice === 0) {
    return '<span class="sdb-free">Ücretsiz</span>';
  }
  const usdSuffix = `<span style="color:var(--text-muted);font-weight:500">${escapeHtml(formatUsdFromTryCents(Number(item.discountPrice)))}</span>`;
  if (item.discountPct > 0) {
    return `
      <div class="sdb-price-wrap">
        <span class="sdb-discount">-${item.discountPct}%</span>
        <div class="sdb-price-stack">
          <span class="sdb-old-price">${escapeHtml(item.originalFmt)}</span>
          <span class="sdb-final-price mono">${escapeHtml(item.discountFmt)}${usdSuffix}</span>
        </div>
      </div>
    `;
  }
  return `<span class="sdb-final-price mono">${escapeHtml(item.discountFmt)}${usdSuffix}</span>`;
}

function getActiveEpicList() {
  if (!epicState.data) return [];
  const q = epicState.search.trim().toLocaleLowerCase('tr');

  const base =
    epicState.tab === 'deals'
      ? epicState.data.deals || []
      : epicState.tab === 'giveaways'
      ? epicState.data.giveaways || []
      : epicState.tab === 'free'
      ? epicState.data.freeGames || []
      : epicState.tab === 'addons'
      ? epicState.data.addons || []
      : epicState.data.popular || [];

  let list = base.filter((item) => {
    if (q && !String(item.title || '').toLocaleLowerCase('tr').includes(q)) return false;
    return true;
  });

  list = [...list];
  list.sort((a, b) => {
    if (epicState.sort === 'discount') return (b.discountPct || 0) - (a.discountPct || 0);
    if (epicState.sort === 'priceAsc') return (a.discountPrice || 0) - (b.discountPrice || 0);
    return (a.rank || 999) - (b.rank || 999);
  });

  return list;
}

function renderEpicTable() {
  const tbody = document.getElementById('epicTableBody');
  const wrap = document.getElementById('epicTableWrap');
  const empty = document.getElementById('epicEmpty');
  const summary = document.getElementById('epicSummary');
  const resetBtn = document.getElementById('btnEpicReset');

  const items = getActiveEpicList();
  const hasFilters = epicState.search.trim() !== '' || epicState.sort !== 'rank';
  resetBtn.classList.toggle('hidden', !hasFilters);

  summary.textContent = `${items.length} oyun (Epic Games)`;

  if (items.length === 0) {
    tbody.innerHTML = '';
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  tbody.innerHTML = items
    .map((item, idx) => {
      const rank = epicState.sort === 'rank' ? item.rank || idx + 1 : idx + 1;
      return `
        <tr data-epic-id="${escapeHtml(item.id)}">
          <td>
            <div class="sdb-rank"><span>#${rank}</span></div>
          </td>
          <td>
            <div class="sdb-game-cell">
              ${
                item.image
                  ? `<img class="sdb-capsule" data-epic-action="page" style="cursor:pointer" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" onerror="this.style.display='none'" />`
                  : ''
              }
              <div>
                <div class="sdb-game-title" data-epic-action="page">${escapeHtml(item.title)}</div>
              </div>
            </div>
          </td>
          <td style="color:var(--text-muted)">${escapeHtml(item.seller || 'Epic Games')}</td>
          <td>${formatEpicPrice(item)}</td>
          <td>
            <div class="sdb-actions-cell">
              <button type="button" class="btn btn-primary btn-sm" data-epic-action="page">Sayfa</button>
              <a class="btn btn-ghost btn-sm" href="${escapeHtml(item.storeUrl)}" target="_blank" rel="noopener">Epic ↗</a>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function resetEpicFilters() {
  epicState.search = '';
  epicState.sort = 'rank';
  document.getElementById('epicSearchInput').value = '';
  document.getElementById('epicSortSelect').value = 'rank';
  renderEpicTable();
}

// ==========================================
// Oyun Sayfası (Steam & Epic)
// ==========================================

async function openSteamGamePage(appId) {
  lastBrowseView = sdbState.mainView === 'gamepage' ? lastBrowseView : sdbState.mainView;
  switchMainView('gamepage');
  const box = document.getElementById('gamePageContent');
  box.innerHTML = '<div class="game-page-card" style="padding:28px;color:var(--text-muted)">Oyun sayfası yükleniyor...</div>';

  try {
    const res = await fetch(`/api/steam/game?appid=${appId}`, { headers: authHeaders() });
    if (!res.ok) throw new Error('Not found');
    const g = await res.json();
    if (g.usdTryRate) liveUsdTryRate = Number(g.usdTryRate);
    const serverGameKey = APPID_TO_SERVER_GAME[appId] || null;
    const tlTxt = escapeHtml(formatTryFromUsd(Number(g.finalUsd)));
    const priceHtml = g.isFree || (g.finalUsd === 0 && g.originalUsd === 0)
      ? '<span class="sdb-free">Ücretsiz</span>'
      : g.discountPct > 0
      ? `<span class="sdb-discount">-${g.discountPct}%</span> <span class="mono">$${Number(g.finalUsd).toFixed(2)}${tlTxt}</span> <span class="sdb-old-price">$${Number(g.originalUsd).toFixed(2)}</span>`
      : `<span class="mono">$${Number(g.finalUsd).toFixed(2)}${tlTxt}</span>`;

    box.innerHTML = `
      <div class="game-page-card">
        <div class="game-page-hero">
          <img class="game-page-banner" src="${escapeHtml(g.headerImage)}" alt="${escapeHtml(g.name)}" />
          <div class="game-page-info">
            <div class="badge-row" style="margin-bottom:10px;">
              <span class="game-badge" style="color:#38bdf8;background:rgba(14,165,233,0.14)">Steam App #${g.appId}</span>
              ${(g.genres || []).slice(0, 3).map((x) => `<span class="mode-badge">${escapeHtml(x)}</span>`).join('')}
            </div>
            <h1>${escapeHtml(g.name)}</h1>
            <p class="game-page-desc">${escapeHtml(g.shortDesc || 'Açıklama bulunmuyor.')}</p>

            <div class="game-page-meta">
              <div class="detail-box">
                <div class="meta-label">Anlık Oyuncu</div>
                <div class="meta-value text-emerald mono">${g.currentPlayers ? Number(g.currentPlayers).toLocaleString('tr-TR') : '—'}</div>
              </div>
              <div class="detail-box">
                <div class="meta-label">Fiyat</div>
                <div class="meta-value">${priceHtml}</div>
              </div>
              <div class="detail-box">
                <div class="meta-label">Geliştirici</div>
                <div class="meta-value">${escapeHtml(g.developers || '—')}</div>
              </div>
              <div class="detail-box">
                <div class="meta-label">Çıkış Tarihi</div>
                <div class="meta-value">${escapeHtml(g.releaseDate || '—')}</div>
              </div>
            </div>

            <div class="game-page-actions">
              <a class="btn btn-primary" href="${escapeHtml(g.storeUrl)}" target="_blank" rel="noopener">Steam Mağazasını Aç ↗</a>
              <a class="btn btn-ghost" href="${escapeHtml(g.steamdbUrl)}" target="_blank" rel="noopener">SteamDB ↗</a>
              ${
                serverGameKey
                  ? `<button type="button" class="btn btn-amber" id="gpServersBtn">Sunucularını Gör</button>`
                  : ''
              }
            </div>
          </div>
        </div>

        ${
          g.screenshots && g.screenshots.length
            ? `<div class="game-page-shots">${g.screenshots.map((u) => `<img src="${escapeHtml(u)}" alt="Ekran görüntüsü" loading="lazy" />`).join('')}</div>`
            : ''
        }
      </div>
    `;

    document.getElementById('gpServersBtn')?.addEventListener('click', () => {
      jumpToGameServers(serverGameKey);
    });
  } catch {
    box.innerHTML = `
      <div class="game-page-card" style="padding:28px;">
        <p style="margin:0 0 12px;color:var(--text-muted)">Oyun detayları Steam'den alınamadı.</p>
        <a class="btn btn-primary" href="https://store.steampowered.com/app/${appId}/" target="_blank" rel="noopener">Steam'de Aç ↗</a>
      </div>
    `;
  }
}

function openEpicGamePage(item) {
  lastBrowseView = sdbState.mainView === 'gamepage' ? lastBrowseView : sdbState.mainView;
  switchMainView('gamepage');
  const box = document.getElementById('gamePageContent');
  const isGta = String(item.title || '').toLowerCase().includes('grand theft auto v');

  box.innerHTML = `
    <div class="game-page-card">
      <div class="game-page-hero">
        ${
          item.image
            ? `<img class="game-page-banner" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />`
            : `<div class="game-page-banner" style="height:200px;display:grid;place-items:center;font-weight:800">EPIC GAMES</div>`
        }
        <div class="game-page-info">
          <div class="badge-row" style="margin-bottom:10px;">
            <span class="game-badge" style="color:#c084fc;background:rgba(168,85,247,0.14)">Epic Games Store TR</span>
          </div>
          <h1>${escapeHtml(item.title)}</h1>
          <p class="game-page-desc">${escapeHtml(item.description || 'Epic Games Store TR kataloğundaki güncel oyun.')}</p>

          <div class="game-page-meta">
            <div class="detail-box">
              <div class="meta-label">Fiyat (TR)</div>
              <div class="meta-value">${formatEpicPrice(item)}</div>
            </div>
            <div class="detail-box">
              <div class="meta-label">Yayıncı</div>
              <div class="meta-value">${escapeHtml(item.seller || 'Epic Games')}</div>
            </div>
          </div>

          <div class="game-page-actions">
            <a class="btn btn-primary" href="${escapeHtml(item.storeUrl)}" target="_blank" rel="noopener">Epic Games Sayfasını Aç ↗</a>
            ${
              isGta
                ? `<button type="button" class="btn btn-amber" id="gpEpicServersBtn">FiveM Sunucularını Gör</button>`
                : ''
            }
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('gpEpicServersBtn')?.addEventListener('click', () => {
    jumpToGameServers('fivem');
  });
}

// ==========================================
// Xbox DB, Microsoft DB & PlayStation DB
// ==========================================

function formatTryPriceWithUsd(item) {
  if (item.isFree || item.finalPrice === 0) {
    return '<span class="sdb-free">Ücretsiz</span>';
  }
  const usdSuffix = `<span style="color:var(--text-muted);font-weight:500">${escapeHtml(formatUsdFromTryCents(Math.round(Number(item.finalPrice) * 100)))}</span>`;
  if (item.discountPct > 0) {
    return `
      <div class="sdb-price-wrap">
        <span class="sdb-discount">-${item.discountPct}%</span>
        <div class="sdb-price-stack">
          <span class="sdb-old-price">${escapeHtml(item.originalFmt)}</span>
          <span class="sdb-final-price mono">${escapeHtml(item.finalFmt)}${usdSuffix}</span>
        </div>
      </div>
    `;
  }
  return `<span class="sdb-final-price mono">${escapeHtml(item.finalFmt)}${usdSuffix}</span>`;
}

async function loadStoreDb(storeKey, force = false) {
  if (force && !state.user) {
    showToast('Manuel güncelleme için giriş yapın.');
    openAuthModal('login');
    return;
  }
  const meta = STORE_DB_META[storeKey];
  if (!meta) return;
  storeDbState.activeStore = storeKey;

  document.getElementById('storeDbTitle').textContent = meta.title;
  document.getElementById('storeDbSub').textContent = meta.sub;
  document.getElementById('storeStatExtraLabel').textContent = meta.extraLabel;

  const summary = document.getElementById('storeDbSummary');
  if (force) showToast(`${meta.title} güncelleniyor...`);
  summary.textContent = `${meta.title} yükleniyor...`;

  if (!force && storeDbState.caches[storeKey]) {
    renderStoreDbView();
    return;
  }

  try {
    const res = await fetch(force ? meta.refresh : meta.api, {
      method: force ? 'POST' : 'GET',
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Store API error');
    const data = await res.json();
    if (data.usdTryRate) liveUsdTryRate = Number(data.usdTryRate);
    storeDbState.caches[storeKey] = data;
    renderStoreDbView();
    if (force) showToast(`${meta.title} canlı güncellendi.`);
  } catch {
    summary.textContent = `${meta.title} verileri alınamadı.`;
  }
}

function renderStoreDbTabs(storeKey, data) {
  const tabsEl = document.getElementById('storeDbTabs');
  const gpCount = (data.all || []).filter((x) => x.gamePassFree !== false).length;
  const tabs = [
    { key: 'all', label: `Tümü (${(data.all || []).length})`, color: '#38bdf8' },
    { key: 'deals', label: `İndirimler (${(data.deals || []).length})`, color: '#a3e635' },
    { key: 'free', label: `Ücretsiz (${(data.free || []).length})`, color: '#10b981' },
  ];
  if (storeKey === 'xbox' || storeKey === 'microsoft') {
    tabs.splice(1, 0, { key: 'gamePass', label: `Game Pass (${gpCount})`, color: '#22c55e' });
  } else if (storeKey === 'playstation') {
    tabs.splice(1, 0, { key: 'psPlus', label: `PS Plus (${(data.psPlus || []).length})`, color: '#3b82f6' });
  }
  if (!tabs.some((t) => t.key === storeDbState.tab)) {
    storeDbState.tab = 'all';
  }
  tabsEl.innerHTML = tabs
    .map(
      (t) => `
      <button type="button" class="game-tab ${storeDbState.tab === t.key ? 'active' : ''}" style="--tab-accent:${t.color}" data-storedb-tab="${t.key}">
        <span class="game-dot"></span>
        <span>${escapeHtml(t.label)}</span>
      </button>
    `
    )
    .join('');
}

function getActiveStoreDbList() {
  const storeKey = storeDbState.activeStore;
  const data = storeDbState.caches[storeKey];
  if (!data) return [];
  const q = storeDbState.search.trim().toLocaleLowerCase('tr');
  const base =
    storeDbState.tab === 'gamePass'
      ? (data.all || []).filter((x) => x.gamePassFree !== false)
      : storeDbState.tab === 'deals'
      ? data.deals || []
      : storeDbState.tab === 'free'
      ? data.free || []
      : storeDbState.tab === 'psPlus'
      ? data.psPlus || []
      : data.all || [];

  let list = base.filter((it) => {
    if (q && !String(it.title || '').toLocaleLowerCase('tr').includes(q)) return false;
    return true;
  });
  list = [...list];
  list.sort((a, b) => {
    if (storeDbState.sort === 'discount') return (b.discountPct || 0) - (a.discountPct || 0);
    if (storeDbState.sort === 'priceAsc') return (a.finalPrice || 0) - (b.finalPrice || 0);
    return (a.rank || 999) - (b.rank || 999);
  });
  return list;
}

function renderStoreDbView() {
  const storeKey = storeDbState.activeStore;
  const meta = STORE_DB_META[storeKey];
  const d = storeDbState.caches[storeKey];
  if (!d) return;

  const gpCount = (d.all || []).filter((x) => x.gamePassFree !== false).length;
  document.getElementById('storeStatAll').textContent = (d.all || []).length;
  document.getElementById('storeStatDeals').textContent = (d.deals || []).length;
  document.getElementById('storeStatFree').textContent = (d.free || []).length;
  document.getElementById('storeStatExtra').textContent =
    storeKey === 'playstation' ? (d.psPlus || []).length : gpCount;

  const ts = d.updatedAt ? new Date(d.updatedAt * 1000).toLocaleTimeString('tr-TR') : '';
  const rateTxt = liveUsdTryRate ? ` • 1 $ = ${liveUsdTryRate.toFixed(2)} ₺` : '';
  document.getElementById('storeDbSub').textContent = `${meta.title} • ${ts}${rateTxt}`;

  renderStoreDbTabs(storeKey, d);

  const items = getActiveStoreDbList();
  const hasFilters = storeDbState.search.trim() !== '' || storeDbState.sort !== 'rank';
  document.getElementById('btnStoreDbReset').classList.toggle('hidden', !hasFilters);
  document.getElementById('storeDbSummary').textContent = `${items.length} oyun`;

  const tbody = document.getElementById('storeDbTableBody');
  const wrap = document.getElementById('storeDbTableWrap');
  const empty = document.getElementById('storeDbEmpty');

  if (items.length === 0) {
    tbody.innerHTML = '';
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  empty.classList.add('hidden');

  const psPlusIds = new Set(
    (d.psPlus || []).map((x) => x.id)
  );

  tbody.innerHTML = items
    .map((item, idx) => {
      const rank = storeDbState.sort === 'rank' ? item.rank || idx + 1 : idx + 1;
      const isGp = (storeKey === 'xbox' || storeKey === 'microsoft') && item.gamePassFree !== false;
      const isPsPlus = storeKey === 'playstation' && (storeDbState.tab === 'psPlus' || psPlusIds.has(item.id));
      const subBadge = isGp
        ? `<span class="sub-pill is-gp">Game Pass</span>`
        : isPsPlus
        ? `<span class="sub-pill is-ps">PS Plus</span>`
        : '';

      return `
        <tr data-storedb-id="${escapeHtml(item.id)}">
          <td><div class="sdb-rank"><span>#${rank}</span></div></td>
          <td>
            <div class="sdb-game-cell">
              ${
                item.image
                  ? `<img class="sdb-capsule" style="width:68px;height:42px;cursor:pointer" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" onerror="this.style.display='none'" />`
                  : ''
              }
              <div>
                <div class="sdb-game-title">${escapeHtml(item.title)}</div>
                <div class="badge-row" style="margin-top:3px;gap:6px;">
                  ${item.contentType ? `<span class="sdb-sub">${escapeHtml(item.contentType)}</span>` : ''}
                  ${subBadge}
                </div>
              </div>
            </div>
          </td>
          <td style="color:var(--text-muted)">${escapeHtml(item.publisher || meta.title)}</td>
          <td>${formatTryPriceWithUsd(item)}</td>
          <td>
            <div class="sdb-actions-cell">
              <button type="button" class="btn btn-primary btn-sm" data-storedb-action="page">Sayfa</button>
              <a class="btn btn-ghost btn-sm" href="${escapeHtml(item.storeUrl)}" target="_blank" rel="noopener">Mağaza ↗</a>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

function openStoreGamePage(storeKey, item) {
  const meta = STORE_DB_META[storeKey];
  const isGp = (storeKey === 'xbox' || storeKey === 'microsoft') && item.gamePassFree !== false;
  lastBrowseView = sdbState.mainView === 'gamepage' ? lastBrowseView : sdbState.mainView;
  switchMainView('gamepage');
  const box = document.getElementById('gamePageContent');
  box.innerHTML = `
    <div class="game-page-card">
      <div class="game-page-hero">
        ${
          item.image
            ? `<img class="game-page-banner" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />`
            : `<div class="game-page-banner" style="height:200px;display:grid;place-items:center;font-weight:800">${escapeHtml(meta.title)}</div>`
        }
        <div class="game-page-info">
          <div class="badge-row" style="margin-bottom:10px;">
            <span class="game-badge" style="color:${meta.color};background:rgba(255,255,255,0.08)">${escapeHtml(meta.badge)}</span>
            ${isGp ? '<span class="sub-pill is-gp">Game Pass ile Ücretsiz</span>' : ''}
          </div>
          <h1>${escapeHtml(item.title)}</h1>
          <p class="game-page-desc">${escapeHtml(item.description || `${meta.badge} kataloğundaki güncel oyun.`)}</p>
          <div class="game-page-meta">
            <div class="detail-box">
              <div class="meta-label">Normal Fiyat (TR)</div>
              <div class="meta-value">${formatTryPriceWithUsd(item)}</div>
            </div>
            <div class="detail-box">
              <div class="meta-label">Yayıncı</div>
              <div class="meta-value">${escapeHtml(item.publisher || meta.title)}</div>
            </div>
          </div>
          <div class="game-page-actions">
            <a class="btn btn-primary" href="${escapeHtml(item.storeUrl)}" target="_blank" rel="noopener">${escapeHtml(meta.title)} Sayfasını Aç ↗</a>
          </div>
        </div>
      </div>
    </div>
  `;
}

function resetStoreDbFilters() {
  storeDbState.search = '';
  storeDbState.sort = 'rank';
  document.getElementById('storeDbSearchInput').value = '';
  document.getElementById('storeDbSortSelect').value = 'rank';
  renderStoreDbView();
}

// ==========================================
// Ana Sayfa & Fiyat Karşılaştırma
// ==========================================

function renderCompareCard(cmp) {
  if (!cmp) return '';
  const s = cmp.steam;
  const e = cmp.epic;
  const ps = cmp.playstation;
  const xb = cmp.xbox;
  const ms = cmp.microsoft;

  const storeNames = {
    epic: 'Epic Games',
    steam: 'Steam DB',
    ps: 'PlayStation',
    xbox: 'Xbox',
    ms: 'Microsoft',
  };

  let badgeHtml = '<span class="winner-pill single">Tek mağaza</span>';
  if (storeNames[cmp.cheaper]) {
    badgeHtml = `<span class="winner-pill ${escapeHtml(cmp.cheaper)}">${escapeHtml(storeNames[cmp.cheaper])} -₺${Number(cmp.diffTry).toLocaleString('tr-TR')}</span>`;
  } else if (cmp.cheaper === 'equal') {
    badgeHtml = '<span class="winner-pill equal">Eşit</span>';
  }

  const showFx = userSettings.showFxConversion;
  const boxes = [];
  if (s) {
    boxes.push(`
      <a class="store-box ${cmp.cheaper === 'steam' ? 'is-cheaper' : ''}" href="${escapeHtml(s.storeUrl)}" target="_blank" rel="noopener">
        <span class="store-name">Steam DB ${s.discountPct > 0 ? `(-%${s.discountPct})` : ''}</span>
        <span class="store-price mono">${s.isFree ? 'Ücretsiz' : `$${Number(s.finalUsd).toFixed(2)}`}</span>
        <span class="store-sub">${s.isFree ? 'Steam Mağaza' : showFx ? `≈ ₺${Math.round(s.tryValue).toLocaleString('tr-TR')}` : 'Steam Mağaza'}</span>
      </a>
    `);
  }
  if (e) {
    boxes.push(`
      <a class="store-box ${cmp.cheaper === 'epic' ? 'is-cheaper' : ''}" href="${escapeHtml(e.storeUrl)}" target="_blank" rel="noopener">
        <span class="store-name">Epic Games ${e.discountPct > 0 ? `(-%${e.discountPct})` : ''}</span>
        <span class="store-price mono">${e.isFree ? 'Ücretsiz' : escapeHtml(e.discountFmt)}</span>
        <span class="store-sub">${e.isFree ? 'Epic Store' : showFx ? `≈ $${Number(e.usdValue).toFixed(2)}` : 'Epic Store'}</span>
      </a>
    `);
  }
  if (ps) {
    boxes.push(`
      <a class="store-box ${cmp.cheaper === 'ps' ? 'is-cheaper' : ''}" href="${escapeHtml(ps.storeUrl)}" target="_blank" rel="noopener">
        <span class="store-name">PlayStation ${ps.discountPct > 0 ? `(-%${ps.discountPct})` : ''}</span>
        <span class="store-price mono">${ps.isFree ? 'Ücretsiz' : escapeHtml(ps.discountFmt)}</span>
        <span class="store-sub">${ps.isFree ? 'PS Store TR' : showFx ? `≈ $${Number(ps.usdValue).toFixed(2)}` : 'PS Store TR'}</span>
      </a>
    `);
  }
  if (xb) {
    boxes.push(`
      <a class="store-box ${cmp.cheaper === 'xbox' ? 'is-cheaper' : ''}" href="${escapeHtml(xb.storeUrl)}" target="_blank" rel="noopener">
        <span class="store-name">Xbox ${xb.discountPct > 0 ? `(-%${xb.discountPct})` : ''}</span>
        <span class="store-price mono">${xb.isFree ? 'Ücretsiz' : escapeHtml(xb.discountFmt)}</span>
        <span class="store-sub">${xb.isFree ? 'Xbox Store' : showFx ? `≈ $${Number(xb.usdValue).toFixed(2)}` : 'Xbox Store'}</span>
      </a>
    `);
  }
  if (ms) {
    boxes.push(`
      <a class="store-box ${cmp.cheaper === 'ms' ? 'is-cheaper' : ''}" href="${escapeHtml(ms.storeUrl)}" target="_blank" rel="noopener">
        <span class="store-name">Microsoft ${ms.discountPct > 0 ? `(-%${ms.discountPct})` : ''}</span>
        <span class="store-price mono">${ms.isFree ? 'Ücretsiz' : escapeHtml(ms.discountFmt)}</span>
        <span class="store-sub">${ms.isFree ? 'MS Store PC' : showFx ? `≈ $${Number(ms.usdValue).toFixed(2)}` : 'MS Store PC'}</span>
      </a>
    `);
  }

  return `
    <div class="compare-card">
      <div class="compare-card-head">
        <div class="compare-card-title">${escapeHtml(cmp.title)}</div>
        ${badgeHtml}
      </div>
      <div class="compare-stores">
        ${boxes.join('') || '<div class="store-box"><span class="store-sub">Eşleşme bulunamadı</span></div>'}
      </div>
    </div>
  `;
}

async function runCompare(query) {
  if (!query.trim()) return;
  const box = document.getElementById('compareResultBox');
  box.classList.remove('hidden');
  box.innerHTML = '<div style="color:var(--text-muted);font-size:0.86rem">Aranıyor...</div>';

  try {
    const res = await fetch(`/api/compare?q=${encodeURIComponent(query.trim())}`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Compare failed');
    const cmp = await res.json();
    if (cmp.usdTryRate) liveUsdTryRate = Number(cmp.usdTryRate);
    box.innerHTML = renderCompareCard(cmp);
  } catch {
    box.innerHTML = '<div style="color:#f87171;font-size:0.88rem">Karşılaştırma alınamadı.</div>';
  }
}

function renderHomeGiveaways(giveaways) {
  const strip = document.getElementById('homeGiveawaysStrip');
  if (!giveaways || giveaways.length === 0) {
    strip.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }
  strip.classList.remove('hidden');
  strip.innerHTML = giveaways
    .map((gw) => {
      const isUpcoming = gw.promoStatus === 'upcoming';
      const timeText = isUpcoming
        ? `${formatShortTrDate(gw.startDate)} tarihinde ücretsiz`
        : gw.endDate
        ? `${formatShortTrDate(gw.endDate)} tarihine kadar ücretsiz`
        : 'Sınırlı süreli ücretsiz';
      return `
        <div class="giveaway-card ${isUpcoming ? 'upcoming' : ''}">
          ${gw.image ? `<img class="giveaway-img" src="${escapeHtml(gw.image)}" alt="${escapeHtml(gw.title)}" loading="lazy" />` : ''}
          <div class="giveaway-info">
            <span class="giveaway-badge ${isUpcoming ? 'upcoming' : ''}">
              ${isUpcoming ? 'YAKINDA ÜCRETSİZ' : 'ŞU AN ÜCRETSİZ'}
            </span>
            <div class="giveaway-title">${escapeHtml(gw.title)}</div>
            <div class="giveaway-time">${escapeHtml(timeText)}</div>
          </div>
          <a class="btn btn-primary btn-sm" href="${escapeHtml(gw.storeUrl)}" target="_blank" rel="noopener">Al ↗</a>
        </div>
      `;
    })
    .join('');
}

function renderHomeSubFree(xboxGamePass, psPlusGames) {
  const sec = document.getElementById('homeSubFreeSection');
  const grid = document.getElementById('homeSubFreeGrid');
  if (!sec || !grid) return;

  const psItems = (psPlusGames || []).slice(0, 3).map((x) => ({
    ...x,
    subKind: 'ps',
    subLabel: 'PS Plus',
  }));
  const gpNeed = Math.max(0, 6 - psItems.length);
  const gpItems = (xboxGamePass || []).slice(0, gpNeed).map((x) => ({
    ...x,
    subKind: 'gp',
    subLabel: 'Game Pass',
  }));
  const combined = [...gpItems, ...psItems];

  if (combined.length === 0) {
    sec.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  sec.classList.remove('hidden');
  grid.innerHTML = combined
    .map(
      (it) => `
      <a class="sub-free-card" href="${escapeHtml(it.storeUrl)}" target="_blank" rel="noopener">
        <div class="sub-free-left">
          ${it.image ? `<img class="sub-free-img" src="${escapeHtml(it.image)}" alt="${escapeHtml(it.title)}" loading="lazy" onerror="this.style.display='none'" />` : ''}
          <div class="sub-free-meta">
            <div class="sub-free-title" title="${escapeHtml(it.title)}">${escapeHtml(it.title)}</div>
            <div class="sub-free-sub">${it.finalPrice > 0 ? escapeHtml(it.finalFmt) : 'Ücretsiz'}</div>
          </div>
        </div>
        <span class="sub-pill ${it.subKind === 'gp' ? 'is-gp' : 'is-ps'}">${escapeHtml(it.subLabel)}</span>
      </a>
    `
    )
    .join('');
}

function renderHomeNews(newsItems) {
  const sec = document.getElementById('homeNewsSection');
  const grid = document.getElementById('homeNewsGrid');
  if (!sec || !grid) return;

  const list = Array.isArray(newsItems) ? newsItems.slice(0, 6) : [];
  if (list.length === 0) {
    sec.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  sec.classList.remove('hidden');
  grid.innerHTML = list
    .map(
      (n) => `
      <a class="news-card" href="${escapeHtml(n.link)}" target="_blank" rel="noopener">
        <div class="news-meta">
          <span class="news-cat">${escapeHtml(n.category || 'Oyun')}</span>
          <span class="news-date">${escapeHtml(n.pubDate || n.source || '')}</span>
        </div>
        <div class="news-title">${escapeHtml(n.title)}</div>
      </a>
    `
    )
    .join('');
}

function renderHomeSections(d) {
  if (!d) return;
  const featGrid = document.getElementById('featuredCompareGrid');
  if (featGrid) {
    featGrid.innerHTML = (d.featuredCompare || []).map((c) => renderCompareCard(c)).join('');
  }
  const steamList = document.getElementById('homeSteamDeals');
  if (steamList) {
    steamList.innerHTML = (d.steamDeals || [])
      .map(
        (it) => `
        <div class="home-deal-row" data-home-steam="${it.appId}">
          <div class="home-deal-left">
            ${it.capsule ? `<img class="home-deal-img" src="${escapeHtml(it.capsule)}" alt="${escapeHtml(it.name)}" loading="lazy" onerror="this.style.display='none'" />` : ''}
            <span class="home-deal-title">${escapeHtml(it.name)}</span>
          </div>
          ${formatSteamPrice(it)}
        </div>
      `
      )
      .join('');
  }
  const epicList = document.getElementById('homeEpicDeals');
  if (epicList) {
    epicList.innerHTML = (d.epicDeals || [])
      .map(
        (it) => `
        <div class="home-deal-row" data-home-epic="${escapeHtml(it.id)}">
          <div class="home-deal-left">
            ${it.image ? `<img class="home-deal-img" src="${escapeHtml(it.image)}" alt="${escapeHtml(it.title)}" loading="lazy" onerror="this.style.display='none'" />` : ''}
            <span class="home-deal-title">${escapeHtml(it.title)}</span>
          </div>
          ${formatEpicPrice(it)}
        </div>
      `
      )
      .join('');
  }
}

async function loadHome(force = false) {
  try {
    const res = await fetch(force && state.user ? '/api/home?force=1' : '/api/home', { headers: authHeaders() });
    if (!res.ok) return;
    const d = await res.json();
    homeState.data = d;
    if (d.usdTryRate) liveUsdTryRate = Number(d.usdTryRate);

    document.getElementById('homeStatRate').textContent = liveUsdTryRate ? `${liveUsdTryRate.toFixed(2)} ₺` : '—';
    document.getElementById('homeStatSteamDeals').textContent = (d.steamDeals || []).length;
    document.getElementById('homeStatEpicDeals').textContent = (d.epicDeals || []).length;
    document.getElementById('homeStatFree').textContent = (d.epicGiveaways || []).length;

    renderHomeGiveaways(d.epicGiveaways || []);
    renderHomeSubFree(d.xboxGamePass || [], d.psPlusGames || []);
    renderHomeNews(d.gameNews || []);
    renderHomeSections(d);
  } catch {
    // ignore
  }
}

function switchMainView(view, opts = {}) {
  sdbState.mainView = view;
  const isHome = view === 'home';
  const isSteamdb = view === 'steamdb';
  const isEpic = view === 'epic';
  const isStoreDb = view === 'xbox' || view === 'microsoft' || view === 'playstation';
  const isServers = view === 'servers';
  const isGamePage = view === 'gamepage';

  document.getElementById('homeView').classList.toggle('hidden', !isHome);
  document.getElementById('steamdbView').classList.toggle('hidden', !isSteamdb);
  document.getElementById('epicView').classList.toggle('hidden', !isEpic);
  document.getElementById('storeDbView').classList.toggle('hidden', !isStoreDb);
  document.getElementById('serversView').classList.toggle('hidden', !isServers);
  document.getElementById('gamePageView').classList.toggle('hidden', !isGamePage);

  document.getElementById('navHome').classList.toggle('active', isHome);
  document.getElementById('navSteamdb').classList.toggle('active', isSteamdb);
  document.getElementById('navEpic').classList.toggle('active', isEpic);
  document.getElementById('navXbox').classList.toggle('active', view === 'xbox');
  document.getElementById('navMicrosoft').classList.toggle('active', view === 'microsoft');
  document.getElementById('navPlaystation').classList.toggle('active', view === 'playstation');
  document.getElementById('navServers').classList.toggle('active', isServers);

  if (isHome && !homeState.data) {
    loadHome();
  }
  if (isSteamdb && !sdbState.data) {
    loadSteamDb(false);
  }
  if (isEpic && !epicState.data) {
    loadEpicGames(false);
  }
  if (isStoreDb) {
    storeDbState.tab = opts.storeTab || 'all';
    storeDbState.search = '';
    storeDbState.sort = 'rank';
    document.getElementById('storeDbSearchInput').value = '';
    document.getElementById('storeDbSortSelect').value = 'rank';
    loadStoreDb(view, false);
  }
  if (isServers && state.servers.length === 0) {
    loadServers();
  }
}

function jumpToGameServers(gameKey) {
  switchMainView('servers');
  state.activeGame = gameKey;
  state.activeMode = 'all';
  renderGameTabs();
  populateModeSelect();
  renderServers();
}

function resetSteamdbFilters() {
  sdbState.search = '';
  sdbState.sort = 'rank';
  sdbState.onlyDiscount = false;
  document.getElementById('sdbSearchInput').value = '';
  document.getElementById('sdbSortSelect').value = 'rank';
  document.getElementById('sdbOnlyDiscountToggle').checked = false;
  renderSteamdbTable();
}

// ==========================================
// Event Binding
// ==========================================

function bindEvents() {
  document.getElementById('btnToggleNav').addEventListener('click', () => {
    toggleNavMenu();
  });
  document.getElementById('navHome').addEventListener('click', () => switchMainView('home'));
  document.getElementById('navSteamdb').addEventListener('click', () => switchMainView('steamdb'));
  document.getElementById('navEpic').addEventListener('click', () => switchMainView('epic'));
  document.getElementById('navXbox').addEventListener('click', () => switchMainView('xbox'));
  document.getElementById('navMicrosoft').addEventListener('click', () => switchMainView('microsoft'));
  document.getElementById('navPlaystation').addEventListener('click', () => switchMainView('playstation'));
  document.getElementById('navServers').addEventListener('click', () => switchMainView('servers'));
  document.getElementById('btnGamePageBack').addEventListener('click', () => switchMainView(lastBrowseView || 'home'));
  document.getElementById('resetLogo').addEventListener('click', (e) => {
    e.preventDefault();
    switchMainView('home');
  });

  document.getElementById('btnHomeGoXbox')?.addEventListener('click', () => {
    switchMainView('xbox', { storeTab: 'gamePass' });
  });
  document.getElementById('btnHomeGoPs')?.addEventListener('click', () => {
    switchMainView('playstation', { storeTab: 'psPlus' });
  });

  document.getElementById('compareForm').addEventListener('submit', (e) => {
    e.preventDefault();
    runCompare(document.getElementById('compareInput').value);
  });
  document.getElementById('compareQuickChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmp-q]');
    if (!btn) return;
    document.getElementById('compareInput').value = btn.dataset.cmpQ;
    runCompare(btn.dataset.cmpQ);
  });
  document.getElementById('btnHomeAllSteamDeals').addEventListener('click', () => {
    sdbState.tab = 'deals';
    document.querySelectorAll('#steamdbTabs .game-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.sdbTab === 'deals');
    });
    switchMainView('steamdb');
    if (sdbState.data) renderSteamdbTable();
  });
  document.getElementById('btnHomeAllEpicDeals').addEventListener('click', () => {
    epicState.tab = 'deals';
    document.querySelectorAll('#epicTabs .game-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.epicTab === 'deals');
    });
    switchMainView('epic');
    if (epicState.data) renderEpicTable();
  });
  document.getElementById('homeSteamDeals').addEventListener('click', (e) => {
    const row = e.target.closest('[data-home-steam]');
    if (row) openSteamGamePage(Number(row.dataset.homeSteam));
  });
  document.getElementById('homeEpicDeals').addEventListener('click', (e) => {
    const row = e.target.closest('[data-home-epic]');
    if (!row) return;
    const item = (homeState.data?.epicDeals || []).find((x) => x.id === row.dataset.homeEpic);
    if (item) openEpicGamePage(item);
  });

  document.getElementById('btnRefreshNews')?.addEventListener('click', async () => {
    try {
      showToast('Haberler yenileniyor...');
      const res = await fetch(state.user ? '/api/news?force=1' : '/api/news', { headers: authHeaders() });
      if (!res.ok) return;
      const d = await res.json();
      if (homeState.data) homeState.data.gameNews = d.items || [];
      renderHomeNews(d.items || []);
      showToast('Haberler güncellendi.');
    } catch {
      showToast('Haberler alınamadı.');
    }
  });

  document.getElementById('btnRefreshAll').addEventListener('click', async () => {
    if (sdbState.mainView === 'home') {
      await loadHome(true);
      showToast('Ana sayfa güncellendi.');
    } else if (sdbState.mainView === 'steamdb') {
      await loadSteamDb(true);
    } else if (sdbState.mainView === 'epic') {
      await loadEpicGames(true);
    } else if (sdbState.mainView === 'xbox' || sdbState.mainView === 'microsoft' || sdbState.mainView === 'playstation') {
      await loadStoreDb(sdbState.mainView, true);
    } else {
      await refreshLiveServers();
    }
  });

  document.getElementById('btnRefreshSteam').addEventListener('click', () => loadSteamDb(true));
  document.getElementById('btnRefreshEpic').addEventListener('click', () => loadEpicGames(true));

  // Server Cards Actions
  document.getElementById('serversGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.server-card');
    if (!card) return;
    const id = card.dataset.id;
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.dataset.action;
    if (action === 'copy') {
      const srv = state.servers.find((s) => s.id === id);
      if (srv) copyText(srv.ip);
    } else if (action === 'fav') {
      toggleFavorite(id);
    } else if (action === 'vote') {
      toggleVote(id);
    } else if (action === 'delete') {
      deleteServer(id);
    } else if (action === 'detail') {
      openDetailModal(id);
    }
  });

  document.getElementById('searchInput').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderServers();
  });
  document.getElementById('modeSelect').addEventListener('change', (e) => {
    state.activeMode = e.target.value;
    populateModeSelect();
    renderServers();
  });
  document.getElementById('modePills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode-pill]');
    if (!btn) return;
    state.activeMode = btn.dataset.modePill;
    populateModeSelect();
    renderServers();
  });
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderServers();
  });
  document.getElementById('onlyOnlineToggle').addEventListener('change', (e) => {
    state.onlyOnline = e.target.checked;
    renderServers();
  });
  document.getElementById('notFullToggle').addEventListener('change', (e) => {
    state.notFull = e.target.checked;
    renderServers();
  });
  document.getElementById('btnFavoritesFilter').addEventListener('click', (e) => {
    state.onlyFavorites = !state.onlyFavorites;
    e.currentTarget.classList.toggle('active', state.onlyFavorites);
    renderServers();
  });
  document.getElementById('btnClearFilters').addEventListener('click', resetFilters);
  document.getElementById('btnEmptyReset').addEventListener('click', resetFilters);

  // Detail Modal
  const detailModal = document.getElementById('detailModal');
  document.getElementById('closeDetailModal').addEventListener('click', () => detailModal.classList.add('hidden'));
  detailModal.addEventListener('click', (e) => {
    if (e.target === detailModal) detailModal.classList.add('hidden');
  });

  // Auth Modal (Top-left Login Button)
  const authModal = document.getElementById('authModal');
  document.getElementById('btnOpenLogin')?.addEventListener('click', () => openAuthModal('login'));
  document.getElementById('closeAuthModal')?.addEventListener('click', closeAuthModal);
  authModal?.addEventListener('click', (e) => {
    if (e.target === authModal) closeAuthModal();
  });
  document.getElementById('btnLogout').addEventListener('click', logout);

  document.querySelectorAll('#authGateTabs [data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setAuthMode(btn.dataset.authMode));
  });

  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('authError');
    errEl.classList.add('hidden');
    const username = document.getElementById('authUsername').value.trim();
    const password = document.getElementById('authPassword').value;
    const endpoint = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || 'İşlem başarısız.';
        errEl.classList.remove('hidden');
        return;
      }
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem(STORAGE_KEYS.TOKEN, state.token);
      e.target.reset();
      closeAuthModal();
      renderAuthBar();
      renderServers();
      showToast(`Hoş geldin, ${state.user.username}!`);
    } catch {
      errEl.textContent = 'Sunucuya bağlanılamadı.';
      errEl.classList.remove('hidden');
    }
  });

  // Admin Modal
  const adminModal = document.getElementById('adminModal');
  document.getElementById('btnOpenAdmin').addEventListener('click', () => openAdminModal('users'));
  document.getElementById('closeAdminModal').addEventListener('click', () => adminModal.classList.add('hidden'));
  adminModal.addEventListener('click', (e) => {
    if (e.target === adminModal) adminModal.classList.add('hidden');
  });
  document.querySelectorAll('#adminTabs [data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => openAdminModal(btn.dataset.adminTab));
  });
  document.getElementById('adminBody').addEventListener('click', async (e) => {
    const pwdBtn = e.target.closest('[data-adm-pwd]');
    if (pwdBtn) {
      const username = pwdBtn.dataset.admPwd;
      const newPassword = prompt(`${username} için yeni şifre (en az 4 karakter):`);
      if (!newPassword) return;
      const res = await fetch('/api/admin/password', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ username, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) showToast(`${username} şifresi güncellendi.`);
      else showToast(data.error || 'Şifre güncellenemedi.');
      return;
    }

    const roleBtn = e.target.closest('[data-adm-role]');
    if (roleBtn) {
      const username = roleBtn.dataset.admRole;
      const role = roleBtn.dataset.nextRole;
      await fetch('/api/admin/role', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ username, role }),
      });
      showToast(`${username} rolü güncellendi.`);
      renderAdminContent();
      return;
    }

    const delUserBtn = e.target.closest('[data-adm-deluser]');
    if (delUserBtn) {
      const username = delUserBtn.dataset.admDeluser;
      await fetch('/api/admin/users', {
        method: 'DELETE',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ username }),
      });
      showToast(`${username} silindi.`);
      renderAdminContent();
      return;
    }

    const delSrvBtn = e.target.closest('[data-adm-delsrv]');
    if (delSrvBtn) {
      await deleteServer(delSrvBtn.dataset.admDelsrv);
    }
  });

  // Add Server Modal
  const addModal = document.getElementById('addModal');
  const closeAdd = () => addModal.classList.add('hidden');
  document.getElementById('btnOpenAddModal').addEventListener('click', () => {
    if (!state.user) {
      showToast('Sunucu eklemek için giriş yapın.');
      openAuthModal('login');
      return;
    }
    addModal.classList.remove('hidden');
  });
  document.getElementById('closeAddModal').addEventListener('click', closeAdd);
  document.getElementById('cancelAddModal').addEventListener('click', closeAdd);
  addModal.addEventListener('click', (e) => {
    if (e.target === addModal) closeAdd();
  });

  document.getElementById('addServerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const game = document.getElementById('inputGame').value;
    const mode = document.getElementById('inputMode').value.trim();
    const name = document.getElementById('inputName').value.trim();
    const ip = document.getElementById('inputIp').value.trim();
    const map = document.getElementById('inputMap').value.trim();
    const players = Math.max(0, Number(document.getElementById('inputPlayers').value) || 0);
    const maxPlayers = Math.max(1, Number(document.getElementById('inputMaxPlayers').value) || 32);
    const tagsRaw = document.getElementById('inputTags').value;
    const desc = document.getElementById('inputDesc').value.trim();

    const tags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 3);

    const newServer = {
      id: `srv-${Date.now()}`,
      game,
      mode,
      name,
      ip,
      map,
      players: Math.min(players, maxPlayers),
      maxPlayers,
      ping: 15,
      online: true,
      votes: 1,
      location: 'Türkiye',
      version: map,
      tags: tags.length ? tags : ['Topluluk'],
      desc,
      features: ['Kullanıcı tarafından eklendi'],
      createdAt: Math.floor(Date.now() / 1000),
    };

    try {
      const res = await fetch('/api/servers', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(newServer),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Eklenemedi.');
        return;
      }
      const created = await res.json();
      state.servers.unshift(created);
      state.activeGame = game;
      state.activeMode = 'all';
      e.target.reset();
      closeAdd();
      updateStats();
      renderGameTabs();
      populateModeSelect();
      renderServers();
      showToast(`"${created.name}" eklendi!`);
    } catch {
      showToast('Sunucu eklenemedi.');
    }
  });

  // SteamDB Events
  document.getElementById('steamdbTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sdb-tab]');
    if (!btn) return;
    sdbState.tab = btn.dataset.sdbTab;
    document.querySelectorAll('#steamdbTabs .game-tab').forEach((tab) => {
      const active = tab === btn;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    renderSteamdbTable();
  });

  document.getElementById('sdbSearchInput').addEventListener('input', (e) => {
    sdbState.search = e.target.value;
    renderSteamdbTable();
  });
  document.getElementById('sdbSortSelect').addEventListener('change', (e) => {
    sdbState.sort = e.target.value;
    renderSteamdbTable();
  });
  document.getElementById('sdbOnlyDiscountToggle').addEventListener('change', (e) => {
    sdbState.onlyDiscount = e.target.checked;
    renderSteamdbTable();
  });
  document.getElementById('btnSdbReset').addEventListener('click', resetSteamdbFilters);
  document.getElementById('btnSdbEmptyReset').addEventListener('click', resetSteamdbFilters);

  document.getElementById('sdbTableBody').addEventListener('click', (e) => {
    const srvBtn = e.target.closest('[data-sdb-servers]');
    if (srvBtn) {
      jumpToGameServers(srvBtn.dataset.sdbServers);
      return;
    }
    if (e.target.closest('a')) return;
    const row = e.target.closest('tr[data-appid]');
    if (!row) return;
    if (e.target.closest('[data-sdb-action="page"]') || e.target.closest('.sdb-game-title') || e.target.closest('.sdb-capsule')) {
      openSteamGamePage(Number(row.dataset.appid));
    }
  });

  // Epic Games Events
  document.getElementById('epicTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-epic-tab]');
    if (!btn) return;
    epicState.tab = btn.dataset.epicTab;
    document.querySelectorAll('#epicTabs .game-tab').forEach((tab) => {
      const active = tab === btn;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    renderEpicTable();
  });

  document.getElementById('epicSearchInput').addEventListener('input', (e) => {
    epicState.search = e.target.value;
    renderEpicTable();
  });
  document.getElementById('epicSortSelect').addEventListener('change', (e) => {
    epicState.sort = e.target.value;
    renderEpicTable();
  });
  document.getElementById('btnEpicReset').addEventListener('click', resetEpicFilters);
  document.getElementById('btnEpicEmptyReset').addEventListener('click', resetEpicFilters);

  document.getElementById('epicTableBody').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const row = e.target.closest('tr[data-epic-id]');
    if (!row) return;
    const id = row.dataset.epicId;
    const item = getActiveEpicList().find((x) => x.id === id);
    if (item) openEpicGamePage(item);
  });

  document.getElementById('epicGiveawaysStrip').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const card = e.target.closest('[data-giveaway-id]');
    if (!card) return;
    const gw = (epicState.data?.giveaways || []).find((x) => x.id === card.dataset.giveawayId);
    if (gw) openEpicGamePage(gw);
  });

  // Xbox, Microsoft & PlayStation DB Events
  document.getElementById('storeDbTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-storedb-tab]');
    if (!btn) return;
    storeDbState.tab = btn.dataset.storedbTab;
    renderStoreDbView();
  });
  document.getElementById('storeDbSearchInput').addEventListener('input', (e) => {
    storeDbState.search = e.target.value;
    renderStoreDbView();
  });
  document.getElementById('storeDbSortSelect').addEventListener('change', (e) => {
    storeDbState.sort = e.target.value;
    renderStoreDbView();
  });
  document.getElementById('btnRefreshStoreDb').addEventListener('click', () => loadStoreDb(storeDbState.activeStore, true));
  document.getElementById('btnStoreDbReset').addEventListener('click', resetStoreDbFilters);
  document.getElementById('btnStoreDbEmptyReset').addEventListener('click', resetStoreDbFilters);
  document.getElementById('storeDbTableBody').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const row = e.target.closest('tr[data-storedb-id]');
    if (!row) return;
    const id = row.dataset.storedbId;
    const item = getActiveStoreDbList().find((x) => x.id === id);
    if (item) openStoreGamePage(storeDbState.activeStore, item);
  });

  // Settings Modal
  const settingsModal = document.getElementById('settingsModal');
  document.getElementById('btnOpenSettings')?.addEventListener('click', openSettingsModal);
  document.getElementById('closeSettingsModal')?.addEventListener('click', closeSettingsModal);
  settingsModal?.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeSettingsModal();
  });
  document.getElementById('settingsThemeGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-opt]');
    if (!btn) return;
    userSettings.theme = btn.dataset.themeOpt;
    saveSettings();
    applyTheme(userSettings.theme);
    syncSettingsUI();
    showToast(`Tema: ${btn.textContent}`);
  });
  document.getElementById('settingIntroSplash')?.addEventListener('change', (e) => {
    userSettings.introSplash = e.target.checked;
    saveSettings();
    showToast(userSettings.introSplash ? 'Açılış animasyonu açıldı.' : 'Açılış animasyonu kapatıldı.');
  });
  document.getElementById('settingStartView')?.addEventListener('change', (e) => {
    userSettings.startView = e.target.value;
    saveSettings();
    showToast('Açılış sayfası kaydedildi.');
  });
  document.getElementById('settingShowFx')?.addEventListener('change', (e) => {
    userSettings.showFxConversion = e.target.checked;
    saveSettings();
    rerenderActivePrices();
    showToast(userSettings.showFxConversion ? 'Kur karşılıkları gösteriliyor.' : 'Kur karşılıkları gizlendi.');
  });
  document.getElementById('settingAutoRefresh')?.addEventListener('change', (e) => {
    userSettings.autoRefreshMin = Number(e.target.value) || 0;
    saveSettings();
    setupAutoRefresh();
    showToast(userSettings.autoRefreshMin > 0 ? `Otomatik yenileme: ${userSettings.autoRefreshMin} dk` : 'Otomatik yenileme kapatıldı.');
  });
  document.getElementById('btnSettingsLogin')?.addEventListener('click', () => {
    closeSettingsModal();
    openAuthModal('login');
  });
  document.getElementById('settingsPasswordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPassword = document.getElementById('settingOldPassword').value;
    const newPassword = document.getElementById('settingNewPassword').value;
    const msgEl = document.getElementById('settingsPwdMsg');
    msgEl.classList.add('hidden');
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        msgEl.textContent = data.error || 'Şifre güncellenemedi.';
        msgEl.className = 'settings-msg is-err';
        return;
      }
      e.target.reset();
      msgEl.textContent = 'Şifre güncellendi.';
      msgEl.className = 'settings-msg is-ok';
      showToast('Şifren güncellendi.');
    } catch {
      msgEl.textContent = 'Sunucuya bağlanılamadı.';
      msgEl.className = 'settings-msg is-err';
    }
  });
  document.getElementById('btnSettingsClearFavs')?.addEventListener('click', () => {
    state.favoriteIds.clear();
    saveJson(STORAGE_KEYS.FAVORITES, []);
    state.onlyFavorites = false;
    document.getElementById('btnFavoritesFilter')?.classList.remove('active');
    const favCount = document.getElementById('favCount');
    if (favCount) favCount.textContent = '0';
    renderServers();
    syncSettingsUI();
    showToast('Favoriler temizlendi.');
  });
  document.getElementById('btnSettingsReset')?.addEventListener('click', () => {
    userSettings = { ...DEFAULT_SETTINGS };
    saveSettings();
    applyTheme(userSettings.theme);
    setupAutoRefresh();
    rerenderActivePrices();
    syncSettingsUI();
    showToast('Ayarlar varsayılana sıfırlandı.');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAuthModal();
      closeSettingsModal();
      detailModal.classList.add('hidden');
      addModal.classList.add('hidden');
      adminModal.classList.add('hidden');
      document.getElementById('installModal')?.classList.add('hidden');
    }
  });
}

applyTheme(userSettings.theme);
setupAutoRefresh();
bindEvents();
(function initIntroSplash() {
  const splash = document.getElementById('introSplash');
  if (!splash) return;
  if (!userSettings.introSplash) {
    splash.remove();
    return;
  }
  const hide = () => {
    if (splash.classList.contains('is-hidden')) return;
    splash.classList.add('is-hidden');
    setTimeout(() => splash.remove(), 380);
  };
  splash.addEventListener('click', hide);
  setTimeout(hide, 1650);
})();

switchMainView(userSettings.startView || 'home');
checkSession();
setTimeout(() => {
  if (state.servers.length === 0) loadServers();
}, 250);

// ==========================================
// PWA Service Worker & App Install Modal
// ==========================================
(function initPwaApp() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  let deferredPrompt = null;
  const installBtn = document.getElementById('btnInstallApp');
  const authInstallBtn = document.getElementById('btnAuthInstallApp');
  const pwaTriggerBtn = document.getElementById('btnTriggerPwaInstall');
  const installModal = document.getElementById('installModal');
  const closeInstallBtn = document.getElementById('closeInstallModal');

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (isStandalone && installBtn) {
    installBtn.classList.add('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (pwaTriggerBtn) pwaTriggerBtn.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    if (pwaTriggerBtn) pwaTriggerBtn.classList.add('hidden');
    if (installModal) installModal.classList.add('hidden');
    showToast('KolayDB uygulama olarak kuruldu.');
  });

  const openInstallModal = () => {
    if (installModal) installModal.classList.remove('hidden');
  };

  installBtn?.addEventListener('click', openInstallModal);
  authInstallBtn?.addEventListener('click', openInstallModal);
  closeInstallBtn?.addEventListener('click', () => installModal?.classList.add('hidden'));
  installModal?.addEventListener('click', (e) => {
    if (e.target === installModal) installModal.classList.add('hidden');
  });

  pwaTriggerBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    pwaTriggerBtn.classList.add('hidden');
    installModal?.classList.add('hidden');
  });
})();
