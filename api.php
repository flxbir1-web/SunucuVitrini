<?php
declare(strict_types=1);

error_reporting(0);
ini_set('display_errors', '0');
@set_time_limit(60);

const ROOT_DIR = __DIR__;
const SERVERS_FILE = ROOT_DIR . '/servers.json';
const USERS_FILE = ROOT_DIR . '/users.json';
const SESSIONS_FILE = ROOT_DIR . '/sessions.json';
const STEAMDB_CACHE_FILE = ROOT_DIR . '/steamdb_cache.json';
const EPIC_CACHE_FILE = ROOT_DIR . '/epic_cache.json';
const XBOX_CACHE_FILE = ROOT_DIR . '/xbox_cache.json';
const MS_CACHE_FILE = ROOT_DIR . '/ms_cache.json';
const PS_CACHE_FILE = ROOT_DIR . '/ps_cache.json';
const FX_CACHE_FILE = ROOT_DIR . '/fx_cache.json';
const NEWS_CACHE_FILE = ROOT_DIR . '/news_cache.json';
const HOME_CACHE_FILE = ROOT_DIR . '/home_cache.json';
const CACHE_TTL = 900;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-cache');

function send_json(int $status, $data): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function read_json_file(string $path, $default = []) {
    if (!is_file($path)) {
        return $default;
    }
    $raw = @file_get_contents($path);
    if ($raw === false || trim($raw) === '') {
        return $default;
    }
    $raw = preg_replace('/^\xEF\xBB\xBF/', '', $raw);
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : $default;
}

function write_json_file(string $path, $data): bool {
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) {
        return false;
    }
    return @file_put_contents($path, $json, LOCK_EX) !== false;
}

function http_get(string $url, int $timeout = 8, array $extraHeaders = []): ?string {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        $headers = array_merge([
            'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Accept-Language: tr-TR,tr;q=0.9,en;q=0.8',
        ], $extraHeaders);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => min(5, $timeout),
            CURLOPT_ENCODING => '',
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $res = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($res !== false && $code >= 200 && $code < 400) {
            return $res;
        }
        return null;
    }

    $ctx = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => $timeout,
            'header' => "User-Agent: Mozilla/5.0\r\n",
        ],
    ]);
    $res = @file_get_contents($url, false, $ctx);
    return $res !== false ? $res : null;
}

function http_get_json(string $url, int $timeout = 8): ?array {
    $raw = http_get($url, $timeout);
    if ($raw === null) {
        return null;
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : null;
}

function random_hex(int $bytes = 16): string {
    return bin2hex(random_bytes($bytes));
}

function salted_hash(string $password, string $salt): string {
    return hash('sha256', $salt . ':' . $password);
}

function ensure_auth_store(): void {
    $users = read_json_file(USERS_FILE, []);
    $hasAdmin = false;
    foreach ($users as &$u) {
        if (($u['username'] ?? '') === 'feymen') {
            $u['role'] = 'admin';
            $hasAdmin = true;
        }
    }
    unset($u);

    if (!$hasAdmin) {
        $salt1 = random_hex(16);
        $salt2 = random_hex(16);
        array_unshift($users, [
            'username' => 'feymen',
            'role' => 'admin',
            'salt' => $salt1,
            'hash' => salted_hash('admin123', $salt1),
            'createdAt' => time(),
        ], [
            'username' => 'oguler',
            'role' => 'admin',
            'salt' => $salt2,
            'hash' => salted_hash('2312', $salt2),
            'createdAt' => time(),
        ]);
        write_json_file(USERS_FILE, $users);
    } elseif (!is_file(USERS_FILE)) {
        write_json_file(USERS_FILE, $users);
    }

    if (!is_file(SESSIONS_FILE)) {
        write_json_file(SESSIONS_FILE, new stdClass());
    }
}

function get_bearer_token(): ?string {
    $hdr = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($hdr === '' && function_exists('apache_request_headers')) {
        foreach (apache_request_headers() as $k => $v) {
            if (strtolower((string)$k) === 'authorization') {
                $hdr = (string)$v;
                break;
            }
        }
    }
    if (preg_match('/^Bearer\s+(.+)$/i', trim($hdr), $m)) {
        return trim($m[1]);
    }
    return null;
}

function get_authenticated_user(): ?array {
    $token = get_bearer_token();
    if ($token === null) {
        return null;
    }
    $sessions = read_json_file(SESSIONS_FILE, []);
    if (!isset($sessions[$token])) {
        return null;
    }
    $uname = $sessions[$token]['username'] ?? '';
    foreach (read_json_file(USERS_FILE, []) as $u) {
        if (($u['username'] ?? '') === $uname) {
            return [
                'username' => $u['username'],
                'role' => $u['role'] ?? 'user',
                'token' => $token,
            ];
        }
    }
    return null;
}

function get_live_usd_try_rate(): float {
    $now = time();
    $cached = read_json_file(FX_CACHE_FILE, []);
    if (!empty($cached['rate']) && ($now - (int)($cached['updatedAt'] ?? 0)) < 3600) {
        return (float)$cached['rate'];
    }
    $rate = null;
    $fx = http_get_json('https://open.er-api.com/v6/latest/USD', 5);
    if (!empty($fx['rates']['TRY'])) {
        $rate = (float)$fx['rates']['TRY'];
    }
    if (!$rate) {
        $ff = http_get_json('https://api.frankfurter.app/latest?from=USD&to=TRY', 5);
        if (!empty($ff['rates']['TRY'])) {
            $rate = (float)$ff['rates']['TRY'];
        }
    }
    if ($rate && $rate > 1) {
        $r = round($rate, 4);
        write_json_file(FX_CACHE_FILE, ['rate' => $r, 'updatedAt' => $now]);
        return $r;
    }
    return !empty($cached['rate']) ? (float)$cached['rate'] : 36.0;
}

function fmt_try(float $amount): string {
    return '₺' . number_format($amount, 2, ',', '.');
}

function fetch_steam_current_players(int $appId): ?int {
    $r = http_get_json("https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid={$appId}", 4);
    if (!empty($r['response']['result']) && (int)$r['response']['result'] === 1) {
        return (int)$r['response']['player_count'];
    }
    return null;
}

function fetch_steam_batch_details(array $appIds): array {
    $map = [];
    $unique = array_values(array_unique(array_filter(array_map('intval', $appIds))));
    foreach (array_chunk($unique, 80) as $chunk) {
        $idObjs = array_map(fn($id) => ['appid' => $id], $chunk);
        $inp = json_encode([
            'ids' => $idObjs,
            'context' => ['language' => 'turkish', 'country_code' => 'TR'],
            'data_request' => ['include_assets' => true, 'include_basic_info' => true],
        ]);
        $res = http_get_json('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' . rawurlencode($inp), 10);
        if (empty($res['response']['store_items'])) {
            continue;
        }
        foreach ($res['response']['store_items'] as $st) {
            if (empty($st['appid'])) {
                continue;
            }
            $aid = (string)$st['appid'];
            $bpo = $st['best_purchase_option'] ?? [];
            $origNum = 0.0;
            $finalNum = 0.0;
            if (!empty($bpo['formatted_original_price']) && preg_match('/([0-9]+(\.[0-9]+)?)/', $bpo['formatted_original_price'], $m)) {
                $origNum = (float)$m[1];
            }
            if (!empty($bpo['formatted_final_price']) && preg_match('/([0-9]+(\.[0-9]+)?)/', $bpo['formatted_final_price'], $m)) {
                $finalNum = (float)$m[1];
            }
            if ($origNum == 0.0 && $finalNum > 0.0) {
                $origNum = $finalNum;
            }
            $cap = '';
            if (!empty($st['assets']['asset_url_format']) && !empty($st['assets']['small_capsule'])) {
                $cap = 'https://shared.fastly.steamstatic.com/store_item_assets/' .
                    str_replace('${FILENAME}', (string)$st['assets']['small_capsule'], (string)$st['assets']['asset_url_format']);
            }
            $map[$aid] = [
                'name' => (string)($st['name'] ?? ''),
                'capsule' => $cap,
                'isFree' => !empty($st['is_free']) || ($finalNum == 0.0 && $origNum == 0.0 && ($st['is_free'] ?? null) !== false),
                'originalUsd' => $origNum,
                'finalUsd' => $finalNum,
                'discountPct' => (int)($bpo['discount_pct'] ?? 0),
            ];
        }
    }
    return $map;
}

function fetch_real_steamdb(bool $force = false): array {
    $now = time();
    if (!$force) {
        $c = read_json_file(STEAMDB_CACHE_FILE, []);
        if (!empty($c['topSellers']) && ($now - (int)($c['updatedAt'] ?? 0)) < CACHE_TTL) {
            $c['usdTryRate'] = get_live_usd_try_rate();
            return $c;
        }
    }

    $concurrent = http_get_json('https://api.steampowered.com/ISteamChartsService/GetGamesByConcurrentPlayers/v1/', 8)['response']['ranks'] ?? [];
    $charts = http_get_json('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/', 8)['response']['ranks'] ?? [];
    $weeklyMap = [];
    foreach ($charts as $w) {
        $weeklyMap[(string)$w['appid']] = $w;
    }

    $parseSearch = function (string $url): array {
        $resp = http_get_json($url, 8);
        $ids = [];
        $names = [];
        $logos = [];
        foreach (($resp['items'] ?? []) as $it) {
            if (preg_match('#/steam/apps/(\d+)/#', (string)($it['logo'] ?? ''), $m)) {
                $aid = (int)$m[1];
                $k = (string)$aid;
                if (!isset($names[$k])) {
                    $ids[] = $aid;
                    $names[$k] = (string)($it['name'] ?? '');
                    $logos[$k] = (string)($it['logo'] ?? '');
                }
            }
        }
        return [$ids, $names, $logos];
    };

    [$tsIds, $tsNames, $tsLogos] = $parseSearch('https://store.steampowered.com/search/results/?filter=topsellers&start=0&count=100&cc=TR&l=turkish&json=1');
    [$spIds, $spNames, $spLogos] = $parseSearch('https://store.steampowered.com/search/results/?specials=1&start=0&count=100&cc=TR&l=turkish&json=1');
    [$dlcIds, $dlcNames, $dlcLogos] = $parseSearch('https://store.steampowered.com/search/results/?category1=21&filter=topsellers&start=0&count=100&cc=TR&l=turkish&json=1');

    $allIds = array_merge(array_column($concurrent, 'appid'), $tsIds, $spIds, $dlcIds, [4000, 730, 252490, 271590]);
    $detailsMap = fetch_steam_batch_details($allIds);

    $mostPlayed = [];
    $mpById = [];
    foreach (array_slice($concurrent, 0, 100) as $entry) {
        $appId = (int)$entry['appid'];
        $idStr = (string)$appId;
        $d = $detailsMap[$idStr] ?? null;
        $w = $weeklyMap[$idStr] ?? null;
        $trendDir = 'same';
        $trendText = '—';
        if ($w) {
            $lastRank = (int)($w['last_week_rank'] ?? 0);
            $curRank = (int)($entry['rank'] ?? 0);
            if ($lastRank === 0 || $lastRank > 100) {
                $trendDir = 'new';
                $trendText = 'YENİ';
            } elseif ($lastRank > $curRank) {
                $trendDir = 'up';
                $trendText = '▲ ' . ($lastRank - $curRank);
            } elseif ($lastRank < $curRank) {
                $trendDir = 'down';
                $trendText = '▼ ' . ($curRank - $lastRank);
            }
        }
        $obj = [
            'appId' => $appId,
            'rank' => (int)($entry['rank'] ?? count($mostPlayed) + 1),
            'name' => $d['name'] ?? ("App #{$appId}"),
            'capsule' => $d['capsule'] ?? "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{$appId}/capsule_sm_120.jpg",
            'currentPlayers' => (int)($entry['concurrent_in_game'] ?? 0),
            'peakToday' => (int)($entry['peak_in_game'] ?? 0),
            'trendDir' => $trendDir,
            'trendText' => $trendText,
            'isFree' => $d['isFree'] ?? false,
            'originalUsd' => $d['originalUsd'] ?? 0,
            'finalUsd' => $d['finalUsd'] ?? 0,
            'discountPct' => $d['discountPct'] ?? 0,
            'storeUrl' => "https://store.steampowered.com/app/{$appId}/",
            'steamdbUrl' => "https://steamdb.info/app/{$appId}/",
        ];
        $mostPlayed[] = $obj;
        $mpById[$idStr] = $obj;
    }

    $buildList = function (array $ids, array $names, array $logos) use ($detailsMap, $mpById): array {
        $out = [];
        $rank = 1;
        foreach (array_slice($ids, 0, 100) as $aid) {
            $k = (string)$aid;
            $d = $detailsMap[$k] ?? null;
            $mp = $mpById[$k] ?? null;
            $out[] = [
                'appId' => $aid,
                'rank' => $rank++,
                'name' => ($d && $d['name'] !== '') ? $d['name'] : ($names[$k] ?? ''),
                'capsule' => ($d && $d['capsule'] !== '') ? $d['capsule'] : ($logos[$k] ?? ''),
                'currentPlayers' => $mp['currentPlayers'] ?? null,
                'peakToday' => $mp['peakToday'] ?? null,
                'isFree' => $d['isFree'] ?? false,
                'originalUsd' => $d['originalUsd'] ?? 0,
                'finalUsd' => $d['finalUsd'] ?? 0,
                'discountPct' => $d['discountPct'] ?? 0,
                'storeUrl' => "https://store.steampowered.com/app/{$aid}/",
                'steamdbUrl' => "https://steamdb.info/app/{$aid}/",
            ];
        }
        return $out;
    };

    $payload = [
        'source' => 'Steam Official Web API (Top 100 Canlı)',
        'updatedAt' => $now,
        'usdTryRate' => get_live_usd_try_rate(),
        'topSellers' => $buildList($tsIds, $tsNames, $tsLogos),
        'specials' => $buildList($spIds, $spNames, $spLogos),
        'mostPlayed' => $mostPlayed,
        'dlcs' => $buildList($dlcIds, $dlcNames, $dlcLogos),
        'gameGlobalPlayers' => [
            'gmod' => $mpById['4000']['currentPlayers'] ?? fetch_steam_current_players(4000),
            'cs2' => $mpById['730']['currentPlayers'] ?? fetch_steam_current_players(730),
            'rust' => $mpById['252490']['currentPlayers'] ?? fetch_steam_current_players(252490),
            'fivem' => $mpById['271590']['currentPlayers'] ?? fetch_steam_current_players(271590),
        ],
    ];
    write_json_file(STEAMDB_CACHE_FILE, $payload);
    return $payload;
}

function fetch_steam_game_detail(int $appId): ?array {
    $det = http_get_json("https://store.steampowered.com/api/appdetails?appids={$appId}&cc=TR&l=turkish", 8);
    $entry = $det[(string)$appId] ?? null;
    if (empty($entry['success']) || empty($entry['data'])) {
        return null;
    }
    $d = $entry['data'];
    $po = $d['price_overview'] ?? null;
    return [
        'appId' => $appId,
        'name' => (string)($d['name'] ?? ''),
        'headerImage' => (string)($d['header_image'] ?? ''),
        'shortDesc' => (string)($d['short_description'] ?? ''),
        'developers' => !empty($d['developers']) ? implode(', ', $d['developers']) : '',
        'publishers' => !empty($d['publishers']) ? implode(', ', $d['publishers']) : '',
        'releaseDate' => (string)($d['release_date']['date'] ?? ''),
        'genres' => array_map(fn($g) => (string)($g['description'] ?? ''), $d['genres'] ?? []),
        'screenshots' => array_map(fn($s) => (string)($s['path_thumbnail'] ?? ''), array_slice($d['screenshots'] ?? [], 0, 4)),
        'isFree' => !empty($d['is_free']),
        'originalUsd' => $po ? round(((float)$po['initial']) / 100.0, 2) : 0,
        'finalUsd' => $po ? round(((float)$po['final']) / 100.0, 2) : 0,
        'discountPct' => $po ? (int)($po['discount_percent'] ?? 0) : 0,
        'currentPlayers' => fetch_steam_current_players($appId),
        'usdTryRate' => get_live_usd_try_rate(),
        'storeUrl' => "https://store.steampowered.com/app/{$appId}/",
        'steamdbUrl' => "https://steamdb.info/app/{$appId}/",
    ];
}

function convert_epic_offer(array $offer, string $category, int $rank): ?array {
    if (empty($offer['id']) || empty($offer['title'])) {
        return null;
    }
    $slug = '';
    if (!empty($offer['catalogNs']['mappings'])) {
        $slug = (string)($offer['catalogNs']['mappings'][0]['pageSlug'] ?? '');
    } elseif (!empty($offer['productSlug'])) {
        $slug = (string)$offer['productSlug'];
    } elseif (!empty($offer['urlSlug'])) {
        $slug = (string)$offer['urlSlug'];
    }

    $img = '';
    foreach (($offer['keyImages'] ?? []) as $ki) {
        if (in_array($ki['type'] ?? '', ['OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail'], true)) {
            $img = (string)($ki['url'] ?? '');
            break;
        }
    }
    if ($img === '' && !empty($offer['keyImages'][0]['url'])) {
        $img = (string)$offer['keyImages'][0]['url'];
    }

    $tp = $offer['price']['totalPrice'] ?? [];
    $origNum = (float)($tp['originalPrice'] ?? 0);
    $discNum = (float)($tp['discountPrice'] ?? 0);
    $discPct = ($origNum > 0 && $discNum < $origNum) ? (int)round((($origNum - $discNum) / $origNum) * 100) : 0;
    return [
        'id' => (string)$offer['id'],
        'rank' => $rank,
        'title' => (string)$offer['title'],
        'description' => (string)($offer['description'] ?? ''),
        'seller' => (string)($offer['seller']['name'] ?? 'Epic Games'),
        'slug' => $slug,
        'storeUrl' => $slug ? "https://store.epicgames.com/tr/p/{$slug}" : 'https://store.epicgames.com/tr/',
        'image' => $img,
        'originalPrice' => $origNum,
        'discountPrice' => $discNum,
        'originalFmt' => (string)($tp['fmtPrice']['originalPrice'] ?? '0'),
        'discountFmt' => (string)($tp['fmtPrice']['discountPrice'] ?? '0'),
        'discountPct' => $discPct,
        'isFree' => ($discNum == 0.0),
        'category' => $category,
    ];
}

function fetch_real_epic(bool $force = false): array {
    $now = time();
    if (!$force) {
        $c = read_json_file(EPIC_CACHE_FILE, []);
        if (!empty($c['popular']) && ($now - (int)($c['updatedAt'] ?? 0)) < CACHE_TTL) {
            $c['usdTryRate'] = get_live_usd_try_rate();
            return $c;
        }
    }

    $giveaways = [];
    $freeItems = [];
    $seenFree = [];
    $fp = http_get_json('https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=tr&country=TR&allowCountries=TR', 8);
    $r = 1;
    foreach (($fp['data']['Catalog']['searchStore']['elements'] ?? []) as $el) {
        $conv = convert_epic_offer($el, 'free', $r);
        if (!$conv) {
            continue;
        }
        $promos = $el['promotions'] ?? [];
        $curPromo = $promos['promotionalOffers'][0]['promotionalOffers'][0] ?? null;
        $upcPromo = $promos['upcomingPromotionalOffers'][0]['promotionalOffers'][0] ?? null;
        if ($curPromo && (int)($curPromo['discountSetting']['discountPercentage'] ?? -1) === 0 && (float)($conv['discountPrice']) === 0.0) {
            $conv['promoStatus'] = 'active';
            $conv['endDate'] = (string)($curPromo['endDate'] ?? '');
            $giveaways[] = $conv;
        } elseif ($upcPromo && (int)($upcPromo['discountSetting']['discountPercentage'] ?? -1) === 0) {
            $conv['promoStatus'] = 'upcoming';
            $conv['startDate'] = (string)($upcPromo['startDate'] ?? '');
            $conv['endDate'] = (string)($upcPromo['endDate'] ?? '');
            $giveaways[] = $conv;
        }
        if ($conv['isFree'] && !isset($seenFree[$conv['id']])) {
            $seenFree[$conv['id']] = true;
            $freeItems[] = $conv;
        }
        $r++;
    }

    $popular = [];
    $deals = [];
    $addons = [];
    $trending = [];
    $allOffers = [];
    $seenPop = [];
    $seenDeal = [];
    $seenAddon = [];
    $seenAll = [];

    $sf = http_get_json('https://store-site-backend-static-ipv4.ak.epicgames.com/storefrontLayout?locale=tr&country=TR&start=0&count=100', 8);
    $mods = $sf['data']['Storefront']['storefrontModulesPaginated']['modules'] ?? [];
    $priorityOrder = ['most-popular', 'blade-trending', 'games-on-sale', 'branded-discover-something-new', 'branded-list-new-releases', 'branded-list-as-seen-in-fortnite', 'blade-epic-first-run', 'recently-updated'];
    $orderedMods = [];
    foreach ($priorityOrder as $pidKey) {
        foreach ($mods as $m) {
            if (($m['id'] ?? '') === $pidKey) {
                $orderedMods[] = $m;
                break;
            }
        }
    }
    foreach ($mods as $m) {
        if (!empty($m['offers']) && !in_array($m['id'] ?? '', $priorityOrder, true)) {
            $orderedMods[] = $m;
        }
    }

    foreach ($orderedMods as $m) {
        foreach (($m['offers'] ?? []) as $item) {
            $o = $item['offer'] ?? null;
            if (!$o || empty($o['id'])) {
                continue;
            }
            $oid = (string)$o['id'];
            if (count($popular) < 100 && !isset($seenPop[$oid])) {
                $cp = convert_epic_offer($o, 'popular', count($popular) + 1);
                if ($cp) {
                    $seenPop[$oid] = true;
                    $popular[] = $cp;
                }
            }
            $ca = convert_epic_offer($o, 'deals', count($deals) + 1);
            if ($ca) {
                if (!isset($seenAll[$oid])) {
                    $seenAll[$oid] = true;
                    $allOffers[] = $ca;
                }
                if ($ca['discountPct'] > 0 && count($deals) < 100 && !isset($seenDeal[$oid])) {
                    $seenDeal[$oid] = true;
                    $deals[] = $ca;
                }
                if ($ca['isFree'] && count($freeItems) < 100 && !isset($seenFree[$oid])) {
                    $ca['category'] = 'free';
                    $ca['rank'] = count($freeItems) + 1;
                    $seenFree[$oid] = true;
                    $freeItems[] = $ca;
                }
                $isAddon = in_array($o['offerType'] ?? '', ['DLC', 'ADD_ON', 'EDITION', 'BUNDLE', 'DYNAMIC_BUNDLE'], true)
                    || preg_match('/DLC|Edition|Sürüm|Paketi|Bundle|Pack|Expansion|Season Pass|Upgrade/i', (string)($o['title'] ?? ''));
                if ($isAddon && count($addons) < 100 && !isset($seenAddon[$oid])) {
                    $cAdd = convert_epic_offer($o, 'addons', count($addons) + 1);
                    if ($cAdd) {
                        $seenAddon[$oid] = true;
                        $addons[] = $cAdd;
                    }
                }
            }
            if (($m['id'] ?? '') === 'blade-trending') {
                $ct = convert_epic_offer($o, 'trending', count($trending) + 1);
                if ($ct) {
                    $trending[] = $ct;
                }
            }
        }
    }

    $payload = [
        'source' => 'Epic Games Store TR (Top 100 Canlı)',
        'updatedAt' => $now,
        'usdTryRate' => get_live_usd_try_rate(),
        'popular' => $popular,
        'deals' => $deals,
        'freeGames' => $freeItems,
        'giveaways' => $giveaways,
        'addons' => $addons,
        'allOffers' => $allOffers,
        'trending' => $trending,
    ];
    write_json_file(EPIC_CACHE_FILE, $payload);
    return $payload;
}

function fetch_real_ms_store(string $storeType = 'xbox', bool $force = false): array {
    $isXbox = ($storeType === 'xbox');
    $cachePath = $isXbox ? XBOX_CACHE_FILE : MS_CACHE_FILE;
    $siglId = $isXbox ? 'f6f1f99f-9b49-4ccd-b3bf-4d9767a77f5e' : 'fdd9e2a7-0fee-49f6-ad69-4354098401ff';
    $now = time();

    if (!$force) {
        $c = read_json_file($cachePath, []);
        if (!empty($c['all']) && ($now - (int)($c['updatedAt'] ?? 0)) < CACHE_TTL) {
            $c['usdTryRate'] = get_live_usd_try_rate();
            return $c;
        }
    }

    $sigl = http_get_json("https://catalog.gamepass.com/sigls/v2?id={$siglId}&language=tr-tr&market=TR", 8) ?? [];
    $ids = [];
    foreach ($sigl as $entry) {
        if (!empty($entry['id'])) {
            $ids[] = (string)$entry['id'];
        }
        if (count($ids) >= 100) {
            break;
        }
    }

    $allItems = [];
    $rank = 1;
    foreach (array_chunk($ids, 25) as $chunk) {
        $dc = http_get_json('https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=' . implode(',', $chunk) . '&market=TR&languages=tr-TR', 10);
        foreach (($dc['Products'] ?? []) as $p) {
            $lp = $p['LocalizedProperties'][0] ?? null;
            if (!$lp || empty($lp['ProductTitle'])) {
                continue;
            }
            $pr = $p['DisplaySkuAvailabilities'][0]['Availabilities'][0]['OrderManagementData']['Price'] ?? [];
            $listPrice = isset($pr['ListPrice']) ? (float)$pr['ListPrice'] : 0.0;
            $msrp = isset($pr['MSRP']) ? (float)$pr['MSRP'] : $listPrice;
            $discPct = ($msrp > 0 && $listPrice < $msrp) ? (int)round((($msrp - $listPrice) / $msrp) * 100) : 0;

            $imgUrl = '';
            foreach (($lp['Images'] ?? []) as $im) {
                if (in_array($im['ImagePurpose'] ?? '', ['BoxArt', 'Poster', 'TitledHeroArt', 'SuperHeroArt'], true)) {
                    $imgUrl = (string)($im['Uri'] ?? '');
                    break;
                }
            }
            if ($imgUrl === '' && !empty($lp['Images'][0]['Uri'])) {
                $imgUrl = (string)$lp['Images'][0]['Uri'];
            }
            if (strpos($imgUrl, '//') === 0) {
                $imgUrl = 'https:' . $imgUrl;
            }

            $pid = (string)$p['ProductId'];
            $desc = (string)($lp['ShortDescription'] ?? $lp['ProductDescription'] ?? '');
            if (mb_strlen($desc) > 240) {
                $desc = mb_substr($desc, 0, 237) . '...';
            }

            $allItems[] = [
                'id' => $pid,
                'rank' => $rank++,
                'title' => (string)$lp['ProductTitle'],
                'publisher' => (string)($lp['PublisherName'] ?: 'Microsoft'),
                'description' => $desc,
                'image' => $imgUrl,
                'originalPrice' => $msrp,
                'finalPrice' => $listPrice,
                'originalFmt' => fmt_try($msrp),
                'finalFmt' => $listPrice == 0.0 ? 'Ücretsiz' : fmt_try($listPrice),
                'discountPct' => $discPct,
                'isFree' => ($listPrice == 0.0),
                'gamePassFree' => true,
                'storeUrl' => $isXbox ? "https://www.xbox.com/tr-TR/games/store/-/{$pid}" : "https://apps.microsoft.com/detail/{$pid}",
            ];
        }
    }

    $payload = [
        'source' => $isXbox ? 'Xbox Store TR (Top 100 Canlı)' : 'Microsoft Store PC TR (Top 100 Canlı)',
        'updatedAt' => $now,
        'usdTryRate' => get_live_usd_try_rate(),
        'all' => $allItems,
        'deals' => array_values(array_filter($allItems, fn($x) => $x['discountPct'] > 0)),
        'free' => array_values(array_filter($allItems, fn($x) => $x['isFree'])),
    ];
    write_json_file($cachePath, $payload);
    return $payload;
}

function convert_ps_item(array $link, int $rank): array {
    $sku = $link['default_sku'] ?? [];
    $origCents = (float)($sku['price'] ?? 0);
    $finalCents = $origCents;
    $discPct = 0;
    $origDisp = (string)($sku['display_price'] ?? 'Ücretsiz');
    $finalDisp = $origDisp;
    if (!empty($sku['rewards'][0])) {
        $rw = $sku['rewards'][0];
        if (!empty($rw['discount'])) {
            $discPct = (int)$rw['discount'];
        }
        if (isset($rw['price'])) {
            $finalCents = (float)$rw['price'];
        }
        if (!empty($rw['display_price'])) {
            $finalDisp = (string)$rw['display_price'];
        }
    }
    $pid = (string)$link['id'];
    return [
        'id' => $pid,
        'rank' => $rank,
        'title' => (string)$link['name'],
        'publisher' => (string)($link['provider_name'] ?? 'PlayStation'),
        'contentType' => (string)($link['game_contentType'] ?? 'Oyun'),
        'image' => (string)($link['images'][0]['url'] ?? ''),
        'originalPrice' => round($origCents / 100.0, 2),
        'finalPrice' => round($finalCents / 100.0, 2),
        'originalFmt' => $origDisp,
        'finalFmt' => $finalCents == 0.0 ? 'Ücretsiz' : $finalDisp,
        'discountPct' => $discPct,
        'isFree' => ($finalCents == 0.0),
        'storeUrl' => "https://store.playstation.com/tr-tr/product/{$pid}",
    ];
}

function fetch_real_playstation(bool $force = false): array {
    $now = time();
    if (!$force) {
        $c = read_json_file(PS_CACHE_FILE, []);
        if (!empty($c['all']) && ($now - (int)($c['updatedAt'] ?? 0)) < CACHE_TTL) {
            $c['usdTryRate'] = get_live_usd_try_rate();
            return $c;
        }
    }

    $allItems = [];
    $ps = http_get_json('https://store.playstation.com/store/api/chihiro/00_09_000/container/TR/tr/999/STORE-MSF75508-FULLGAMES?size=100', 10);
    $r = 1;
    foreach (($ps['links'] ?? []) as $lnk) {
        if (!empty($lnk['id']) && !empty($lnk['name'])) {
            $allItems[] = convert_ps_item($lnk, $r++);
        }
    }

    $psPlus = [];
    $pp = http_get_json('https://store.playstation.com/store/api/chihiro/00_09_000/container/TR/tr/999/STORE-MSF75508-PLUSINSTANTGAME', 6);
    $r = 1;
    foreach (($pp['links'] ?? []) as $lnk) {
        if (!empty($lnk['id']) && !empty($lnk['name'])) {
            $psPlus[] = convert_ps_item($lnk, $r++);
        }
    }

    $payload = [
        'source' => 'PlayStation Store TR (Top 100 Canlı)',
        'updatedAt' => $now,
        'usdTryRate' => get_live_usd_try_rate(),
        'all' => $allItems,
        'psPlus' => $psPlus,
        'deals' => array_values(array_filter($allItems, fn($x) => $x['discountPct'] > 0)),
        'free' => array_values(array_filter($allItems, fn($x) => $x['isFree'])),
    ];
    write_json_file(PS_CACHE_FILE, $payload);
    return $payload;
}

function fetch_real_game_news(bool $force = false): array {
    $now = time();
    if (!$force) {
        $c = read_json_file(NEWS_CACHE_FILE, []);
        if (!empty($c['items']) && ($now - (int)($c['updatedAt'] ?? 0)) < CACHE_TTL) {
            return $c;
        }
    }

    $items = [];
    $rssRaw = http_get('https://www.merlininkazani.com/rss', 6);
    if ($rssRaw !== null && function_exists('simplexml_load_string')) {
        $xml = @simplexml_load_string($rssRaw, 'SimpleXMLElement', LIBXML_NOCDATA);
        if ($xml && !empty($xml->channel->item)) {
            foreach ($xml->channel->item as $it) {
                $cat = trim((string)($it->category ?? ''));
                $link = trim((string)($it->link ?? ''));
                if (preg_match('/Sinema|Dizi|Teknoloji/i', $cat) || strpos($link, '-sinema-') !== false) {
                    continue;
                }
                if (!preg_match('/Oyun|İnceleme|Espor|Rehber/i', $cat) && strpos($link, '-haber-') === false) {
                    continue;
                }
                $title = html_entity_decode(trim((string)$it->title), ENT_QUOTES | ENT_HTML5, 'UTF-8');
                $desc = html_entity_decode(trim(preg_replace('/\s+/', ' ', strip_tags((string)$it->description))), ENT_QUOTES | ENT_HTML5, 'UTF-8');
                if (mb_strlen($desc) > 160) {
                    $desc = rtrim(mb_substr($desc, 0, 157)) . '...';
                }
                $pubStr = trim((string)($it->pubDate ?? ''));
                $ts = strtotime($pubStr);
                $pubShort = $ts ? date('d.m H:i', $ts) : $pubStr;

                $items[] = [
                    'title' => $title,
                    'link' => $link,
                    'summary' => $desc,
                    'category' => $cat !== '' ? $cat : 'Oyun Haber',
                    'pubDate' => $pubShort,
                    'source' => "Merlin'in Kazanı",
                ];
                if (count($items) >= 10) {
                    break;
                }
            }
        }
    }

    if (empty($items)) {
        $old = read_json_file(NEWS_CACHE_FILE, []);
        if (!empty($old['items'])) {
            return $old;
        }
    }

    $payload = [
        'source' => "Merlin'in Kazanı RSS (Canlı)",
        'updatedAt' => $now,
        'items' => $items,
    ];
    if (!empty($items)) {
        write_json_file(NEWS_CACHE_FILE, $payload);
    }
    return $payload;
}

function expand_game_alias(string $raw): string {
    $q = preg_replace('/\s+/', ' ', mb_strtolower(trim($raw), 'UTF-8'));
    $aliases = [
        'rdr2' => 'red dead redemption 2', 'rdr 2' => 'red dead redemption 2', 'red dead 2' => 'red dead redemption 2',
        'gta5' => 'grand theft auto v', 'gta 5' => 'grand theft auto v', 'gtav' => 'grand theft auto v', 'gta v' => 'grand theft auto v',
        'cp2077' => 'cyberpunk 2077', 'cp 2077' => 'cyberpunk 2077', 'cyberpunk' => 'cyberpunk 2077',
        'fc27' => 'ea sports fc 27', 'fc 27' => 'ea sports fc 27',
        'witcher 3' => 'the witcher 3', 'witcher3' => 'the witcher 3',
    ];
    return $aliases[$q] ?? $q;
}

function compare_game_price(string $query, ?array $epicData, float $rate, ?array $xboxData = null, ?array $msData = null): ?array {
    $norm = expand_game_alias($query);
    if ($norm === '') {
        return null;
    }
    $tokens = array_values(array_filter(explode(' ', $norm), fn($t) => $t !== ''));

    $steamMatch = null;
    $ss = http_get_json('https://store.steampowered.com/api/storesearch/?term=' . rawurlencode($norm) . '&l=turkish&cc=TR', 6);
    if (!empty($ss['items'])) {
        $picked = null;
        foreach ($ss['items'] as $it) {
            if (!preg_match('/Soundtrack|OST|Artbook/i', (string)($it['name'] ?? ''))) {
                $picked = $it;
                break;
            }
        }
        if (!$picked) {
            $picked = $ss['items'][0];
        }
        $pr = $picked['price'] ?? null;
        $origUsd = !empty($pr['initial']) ? round(((float)$pr['initial']) / 100.0, 2) : 0.0;
        $finalUsd = !empty($pr['final']) ? round(((float)$pr['final']) / 100.0, 2) : 0.0;
        $isFree = ($pr === null);
        $steamMatch = [
            'appId' => (int)$picked['id'],
            'name' => (string)$picked['name'],
            'image' => (string)($picked['tiny_image'] ?? ''),
            'isFree' => $isFree,
            'originalUsd' => $origUsd,
            'finalUsd' => $finalUsd,
            'discountPct' => (int)($pr['discount_percent'] ?? 0),
            'tryValue' => ($isFree || $rate <= 0) ? 0.0 : round($finalUsd * $rate, 2),
            'storeUrl' => "https://store.steampowered.com/app/{$picked['id']}/",
        ];
    }

    $epicPool = array_merge(
        $epicData['allOffers'] ?? [],
        $epicData['popular'] ?? [],
        $epicData['deals'] ?? [],
        $epicData['freeGames'] ?? []
    );
    $epicMatch = null;
    $bestScore = -1;
    foreach ($epicPool as $ep) {
        $tLow = mb_strtolower((string)($ep['title'] ?? ''), 'UTF-8');
        $hit = true;
        foreach ($tokens as $tk) {
            if (mb_strpos($tLow, $tk, 0, 'UTF-8') === false) {
                $hit = false;
                break;
            }
        }
        if (!$hit) {
            continue;
        }
        $sc = 100;
        if ($tLow === $norm) $sc += 50;
        if (!preg_match('/deluxe|ultimate|bundle|edition|sürüm|paketi/i', $tLow)) $sc += 20;
        if (preg_match('/soundtrack|ost/i', $tLow)) $sc -= 40;
        if ($sc > $bestScore) {
            $bestScore = $sc;
            $epTry = round(((float)($ep['discountPrice'] ?? 0)) / 100.0, 2);
            $epicMatch = [
                'id' => (string)$ep['id'],
                'name' => (string)$ep['title'],
                'image' => (string)($ep['image'] ?? ''),
                'isFree' => (bool)($ep['isFree'] ?? false),
                'originalFmt' => (string)($ep['originalFmt'] ?? ''),
                'discountFmt' => (string)($ep['discountFmt'] ?? ''),
                'discountPct' => (int)($ep['discountPct'] ?? 0),
                'tryValue' => $epTry,
                'usdValue' => ($rate > 0 && $epTry > 0) ? round($epTry / $rate, 2) : 0.0,
                'storeUrl' => (string)($ep['storeUrl'] ?? ''),
            ];
        }
    }

    $psMatch = null;
    $psNorm = trim(preg_replace('/\s+enhanced$/', '', $norm));
    $psTokens = array_values(array_filter(explode(' ', $psNorm), fn($t) => $t !== ''));
    $pt = http_get_json('https://store.playstation.com/store/api/chihiro/00_09_000/tumbler/TR/tr/19/' . rawurlencode($psNorm), 5);
    if (!empty($pt['links'])) {
        $isPaidElsewhere = ($steamMatch && !$steamMatch['isFree']) || ($epicMatch && !$epicMatch['isFree']);
        $matching = [];
        foreach ($pt['links'] as $lnk) {
            if (($lnk['bucket'] ?? '') !== 'games' || ($lnk['top_category'] ?? '') !== 'downloadable_game' || empty($lnk['default_sku'])) {
                continue;
            }
            $nLow = mb_strtolower((string)($lnk['name'] ?? ''), 'UTF-8');
            if (preg_match('/soundtrack|ost|dil paketi|trial|deneme|avatar/i', $nLow)) {
                continue;
            }
            $ok = true;
            foreach ($psTokens as $tk) {
                if (mb_strpos($nLow, $tk, 0, 'UTF-8') === false) {
                    $ok = false;
                    break;
                }
            }
            if ($ok) {
                $matching[] = $lnk;
            }
        }

        $candPs = null;
        $pickFrom = function (array $list, callable $pred) {
            foreach ($list as $it) {
                if ($pred($it)) return $it;
            }
            return null;
        };

        if ($isPaidElsewhere) {
            $candPs = $pickFrom($matching, fn($x) => mb_strtolower($x['name'], 'UTF-8') === $psNorm && (float)($x['default_sku']['price'] ?? 0) > 0)
                ?? $pickFrom($matching, fn($x) => !preg_match('/Ultimate|Deluxe|Paketi|Bundle|birlikte|Celebration|Edition/i', $x['name']) && (float)($x['default_sku']['price'] ?? 0) > 0)
                ?? $pickFrom($matching, fn($x) => (float)($x['default_sku']['price'] ?? 0) > 0);
        }
        if (!$candPs) {
            $candPs = $pickFrom($matching, fn($x) => mb_strtolower($x['name'], 'UTF-8') === $psNorm)
                ?? $pickFrom($matching, fn($x) => !preg_match('/Ultimate|Deluxe|Paketi|Bundle|birlikte/i', $x['name']))
                ?? ($matching[0] ?? null);
        }

        if ($candPs) {
            $psTry = round(((float)($candPs['default_sku']['price'] ?? 0)) / 100.0, 2);
            $psDiscPct = 0;
            $psDisp = (string)($candPs['default_sku']['display_price'] ?? 'Ücretsiz');
            if (!empty($candPs['default_sku']['rewards'][0])) {
                $rw = $candPs['default_sku']['rewards'][0];
                if (!empty($rw['discount'])) $psDiscPct = (int)$rw['discount'];
                if (!empty($rw['display_price'])) $psDisp = (string)$rw['display_price'];
                if (isset($rw['price'])) $psTry = round(((float)$rw['price']) / 100.0, 2);
            }
            $psMatch = [
                'id' => (string)$candPs['id'],
                'name' => (string)$candPs['name'],
                'image' => (string)($candPs['images'][0]['url'] ?? ''),
                'isFree' => ($psTry == 0.0),
                'discountFmt' => ($psTry == 0.0) ? 'Ücretsiz' : $psDisp,
                'discountPct' => $psDiscPct,
                'tryValue' => $psTry,
                'usdValue' => ($rate > 0 && $psTry > 0) ? round($psTry / $rate, 2) : 0.0,
                'storeUrl' => "https://store.playstation.com/tr-tr/product/{$candPs['id']}",
            ];
        }
    }

    $matchStoreCache = function (?array $stData) use ($tokens, $rate): ?array {
        foreach (($stData['all'] ?? []) as $it) {
            $tLow = mb_strtolower((string)($it['title'] ?? ''), 'UTF-8');
            $hit = true;
            foreach ($tokens as $tk) {
                if (mb_strpos($tLow, $tk, 0, 'UTF-8') === false) {
                    $hit = false;
                    break;
                }
            }
            if ($hit) {
                $fp = (float)($it['finalPrice'] ?? 0);
                return [
                    'id' => (string)$it['id'],
                    'name' => (string)$it['title'],
                    'image' => (string)($it['image'] ?? ''),
                    'isFree' => (bool)($it['isFree'] ?? false),
                    'discountFmt' => (string)($it['finalFmt'] ?? ''),
                    'discountPct' => (int)($it['discountPct'] ?? 0),
                    'tryValue' => $fp,
                    'usdValue' => ($rate > 0 && $fp > 0) ? round($fp / $rate, 2) : 0.0,
                    'storeUrl' => (string)($it['storeUrl'] ?? ''),
                ];
            }
        }
        return null;
    };

    $xboxMatch = $matchStoreCache($xboxData ?? read_json_file(XBOX_CACHE_FILE, []));
    $msMatch = $matchStoreCache($msData ?? read_json_file(MS_CACHE_FILE, []));

    $cands = [];
    if ($steamMatch) $cands[] = ['store' => 'steam', 'val' => $steamMatch['tryValue']];
    if ($epicMatch) $cands[] = ['store' => 'epic', 'val' => $epicMatch['tryValue']];
    if ($psMatch) $cands[] = ['store' => 'ps', 'val' => $psMatch['tryValue']];
    if ($xboxMatch) $cands[] = ['store' => 'xbox', 'val' => $xboxMatch['tryValue']];
    if ($msMatch) $cands[] = ['store' => 'ms', 'val' => $msMatch['tryValue']];

    $cheaper = 'none';
    $diffTry = 0;
    if (count($cands) >= 2) {
        usort($cands, fn($a, $b) => $a['val'] <=> $b['val']);
        if (abs($cands[1]['val'] - $cands[0]['val']) < 5) {
            $cheaper = 'equal';
        } else {
            $cheaper = $cands[0]['store'];
            $diffTry = (int)round($cands[1]['val'] - $cands[0]['val']);
        }
    } elseif (count($cands) === 1) {
        $cheaper = 'only_' . $cands[0]['store'];
    }

    return [
        'query' => $query,
        'title' => $steamMatch['name'] ?? ($epicMatch['name'] ?? $query),
        'usdTryRate' => $rate,
        'steam' => $steamMatch,
        'epic' => $epicMatch,
        'playstation' => $psMatch,
        'xbox' => $xboxMatch,
        'microsoft' => $msMatch,
        'cheaper' => $cheaper,
        'diffTry' => $diffTry,
    ];
}

function query_minecraft_live(string $address): array {
    $resp = http_get_json('https://api.mcsrvstat.us/3/' . rawurlencode(trim($address)), 5);
    if ($resp && !empty($resp['online'])) {
        return [
            'ok' => true,
            'online' => true,
            'players' => (int)($resp['players']['online'] ?? 0),
            'maxPlayers' => max(1, (int)($resp['players']['max'] ?? 100)),
            'version' => (string)($resp['version'] ?? 'Minecraft'),
        ];
    }
    return ['ok' => false, 'online' => false];
}

function query_source_a2s(string $address): array {
    if (!preg_match('/^([^:]+):(\d+)$/', trim($address), $m) || !function_exists('stream_socket_client')) {
        return ['ok' => false];
    }
    $sock = @stream_socket_client("udp://{$m[1]}:{$m[2]}", $errno, $errstr, 1);
    if (!$sock) {
        return ['ok' => false];
    }
    stream_set_timeout($sock, 1);
    $t0 = microtime(true);
    $req = "\xFF\xFF\xFF\xFF\x54Source Engine Query\x00";
    @fwrite($sock, $req);
    $resp = @fread($sock, 1400);
    if ($resp && strlen($resp) >= 9 && ord($resp[4]) === 0x41) {
        @fwrite($sock, $req . substr($resp, 5, 4));
        $resp = @fread($sock, 1400);
    }
    $ping = (int)max(5, round((microtime(true) - $t0) * 1000));
    @fclose($sock);

    if (!$resp || strlen($resp) < 10 || ord($resp[4]) !== 0x49) {
        return ['ok' => false];
    }
    $idx = 6;
    $readStr = function () use ($resp, &$idx): string {
        $start = $idx;
        $len = strlen($resp);
        while ($idx < $len && ord($resp[$idx]) !== 0) $idx++;
        $s = substr($resp, $start, $idx - $start);
        $idx++;
        return $s;
    };
    $name = $readStr();
    $map = $readStr();
    $readStr();
    $readStr();
    $idx += 2;
    if ($idx + 2 >= strlen($resp)) {
        return ['ok' => false];
    }
    return [
        'ok' => true,
        'online' => true,
        'name' => $name,
        'map' => $map,
        'players' => ord($resp[$idx]),
        'maxPlayers' => max(1, ord($resp[$idx + 1])),
        'ping' => $ping,
    ];
}

// ==================================================
// Route Dispatch
// ==================================================
ensure_auth_store();

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$uriPath = (string)(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');
if (preg_match('#(/api(?:/.*)?)$#', $uriPath, $pm)) {
    $path = rtrim($pm[1], '/');
} else {
    $path = rtrim($uriPath, '/');
}
$bodyRaw = (string)file_get_contents('php://input');
$bodyJson = $bodyRaw !== '' ? json_decode($bodyRaw, true) : [];
if (!is_array($bodyJson)) $bodyJson = [];

// --- AUTH ---
if ($method === 'POST' && $path === '/api/auth/register') {
    $uname = strtolower(trim((string)($bodyJson['username'] ?? '')));
    $pwd = (string)($bodyJson['password'] ?? '');
    if (!preg_match('/^[a-z0-9_]{3,24}$/', $uname)) send_json(400, ['error' => 'Kullanıcı adı 3-24 karakter (harf, rakam, _) olmalı.']);
    if (strlen($pwd) < 4) send_json(400, ['error' => 'Şifre en az 4 karakter olmalı.']);
    $users = read_json_file(USERS_FILE, []);
    foreach ($users as $u) {
        if (($u['username'] ?? '') === $uname) send_json(409, ['error' => 'Bu kullanıcı adı zaten kayıtlı.']);
    }
    $salt = random_hex(16);
    $users[] = ['username' => $uname, 'role' => 'user', 'salt' => $salt, 'hash' => salted_hash($pwd, $salt), 'createdAt' => time()];
    write_json_file(USERS_FILE, $users);

    $token = random_hex(24);
    $sessions = read_json_file(SESSIONS_FILE, []);
    $sessions[$token] = ['username' => $uname, 'createdAt' => time()];
    write_json_file(SESSIONS_FILE, $sessions);
    send_json(201, ['token' => $token, 'user' => ['username' => $uname, 'role' => 'user']]);
}

if ($method === 'POST' && $path === '/api/auth/login') {
    $uname = strtolower(trim((string)($bodyJson['username'] ?? '')));
    $pwd = (string)($bodyJson['password'] ?? '');
    foreach (read_json_file(USERS_FILE, []) as $u) {
        if (($u['username'] ?? '') === $uname && salted_hash($pwd, (string)$u['salt']) === ($u['hash'] ?? '')) {
            $token = random_hex(24);
            $sessions = read_json_file(SESSIONS_FILE, []);
            $sessions[$token] = ['username' => $u['username'], 'createdAt' => time()];
            write_json_file(SESSIONS_FILE, $sessions);
            send_json(200, ['token' => $token, 'user' => ['username' => $u['username'], 'role' => $u['role'] ?? 'user']]);
        }
    }
    send_json(401, ['error' => 'Kullanıcı adı veya şifre hatalı.']);
}

if ($method === 'GET' && $path === '/api/auth/me') {
    $me = get_authenticated_user();
    if (!$me) send_json(401, ['error' => 'Oturum açık değil.']);
    send_json(200, ['user' => ['username' => $me['username'], 'role' => $me['role']]]);
}

if ($method === 'POST' && $path === '/api/auth/logout') {
    $me = get_authenticated_user();
    if ($me) {
        $sessions = read_json_file(SESSIONS_FILE, []);
        unset($sessions[$me['token']]);
        write_json_file(SESSIONS_FILE, $sessions);
    }
    send_json(200, ['ok' => true]);
}

if ($method === 'POST' && $path === '/api/auth/password') {
    $me = get_authenticated_user();
    if (!$me) send_json(401, ['error' => 'Giriş yapmalısınız.']);
    $oldPwd = (string)($bodyJson['oldPassword'] ?? '');
    $newPwd = (string)($bodyJson['newPassword'] ?? '');
    if (strlen($newPwd) < 4) send_json(400, ['error' => 'Yeni şifre en az 4 karakter olmalı.']);
    $users = read_json_file(USERS_FILE, []);
    foreach ($users as &$u) {
        if (($u['username'] ?? '') === $me['username']) {
            if (salted_hash($oldPwd, (string)$u['salt']) !== ($u['hash'] ?? '')) {
                send_json(400, ['error' => 'Mevcut şifre yanlış.']);
            }
            $u['salt'] = random_hex(16);
            $u['hash'] = salted_hash($newPwd, $u['salt']);
            write_json_file(USERS_FILE, $users);
            send_json(200, ['ok' => true]);
        }
    }
    send_json(404, ['error' => 'Kullanıcı bulunamadı.']);
}

// --- ADMIN ---
if ($path === '/api/admin/users' || $path === '/api/admin/role' || $path === '/api/admin/password') {
    $me = get_authenticated_user();
    if (!$me || $me['role'] !== 'admin') send_json(403, ['error' => 'Admin yetkisi gerekli.']);
    $users = read_json_file(USERS_FILE, []);

    if ($method === 'GET' && $path === '/api/admin/users') {
        send_json(200, array_map(fn($u) => [
            'username' => $u['username'],
            'role' => $u['role'] ?? 'user',
            'createdAt' => $u['createdAt'] ?? 0,
        ], $users));
    }
    $target = strtolower(trim((string)($bodyJson['username'] ?? '')));
    if ($method === 'POST' && $path === '/api/admin/password') {
        $newPwd = (string)($bodyJson['newPassword'] ?? '');
        if (strlen($newPwd) < 4) send_json(400, ['error' => 'Şifre en az 4 karakter olmalı.']);
        foreach ($users as &$u) {
            if (($u['username'] ?? '') === $target) {
                $u['salt'] = random_hex(16);
                $u['hash'] = salted_hash($newPwd, $u['salt']);
                write_json_file(USERS_FILE, $users);
                send_json(200, ['ok' => true]);
            }
        }
        send_json(404, ['error' => 'Kullanıcı bulunamadı.']);
    }
    if ($target === 'feymen' || $target === $me['username']) {
        send_json(400, ['error' => 'Ana admin hesabı değiştirilemez.']);
    }
    if ($method === 'POST' && $path === '/api/admin/role') {
        $newRole = (($bodyJson['role'] ?? '') === 'admin') ? 'admin' : 'user';
        foreach ($users as &$u) {
            if (($u['username'] ?? '') === $target) $u['role'] = $newRole;
        }
        write_json_file(USERS_FILE, $users);
        send_json(200, ['ok' => true]);
    }
    if ($method === 'DELETE' && $path === '/api/admin/users') {
        $filtered = array_values(array_filter($users, fn($u) => ($u['username'] ?? '') !== $target));
        write_json_file(USERS_FILE, $filtered);
        send_json(200, ['ok' => true]);
    }
}

// --- PUBLIC READ-ONLY ENDPOINTS ---
$me = get_authenticated_user();

if ($method === 'GET' && $path === '/api/steamdb') send_json(200, fetch_real_steamdb(false));
if ($method === 'GET' && $path === '/api/steam/game') {
    $aid = (int)($_GET['appid'] ?? 0);
    if ($aid <= 0) send_json(400, ['error' => 'appid gerekli.']);
    $det = fetch_steam_game_detail($aid);
    if (!$det) send_json(404, ['error' => 'Oyun bulunamadı.']);
    send_json(200, $det);
}

if ($method === 'GET' && $path === '/api/epic') send_json(200, fetch_real_epic(false));

if ($method === 'GET' && $path === '/api/xbox') send_json(200, fetch_real_ms_store('xbox', false));

if ($method === 'GET' && $path === '/api/microsoft') send_json(200, fetch_real_ms_store('microsoft', false));
if ($method === 'POST' && $path === '/api/microsoft/refresh') send_json(200, fetch_real_ms_store('microsoft', true));

if ($method === 'GET' && $path === '/api/playstation') send_json(200, fetch_real_playstation(false));

if ($method === 'GET' && $path === '/api/news') {
    $forceNews = ($me !== null && ($_GET['force'] ?? '') === '1');
    if ($forceNews) @unlink(HOME_CACHE_FILE);
    send_json(200, fetch_real_game_news($forceNews));
}

if ($method === 'GET' && $path === '/api/compare') {
    $qVal = trim((string)($_GET['q'] ?? ''));
    $ep = fetch_real_epic(false);
    $rate = get_live_usd_try_rate();
    send_json(200, compare_game_price($qVal, $ep, $rate));
}

if ($method === 'GET' && $path === '/api/home') {
    $forceHome = ($me !== null && ($_GET['force'] ?? '') === '1');
    $now = time();
    if (!$forceHome && is_file(HOME_CACHE_FILE) && ($now - @filemtime(HOME_CACHE_FILE)) < CACHE_TTL) {
        $rawHome = @file_get_contents(HOME_CACHE_FILE);
        if ($rawHome) {
            http_response_code(200);
            echo $rawHome;
            exit;
        }
    }

    $sdb = fetch_real_steamdb($forceHome);
    $ep = fetch_real_epic($forceHome);
    $xb = fetch_real_ms_store('xbox', $forceHome);
    $ms = fetch_real_ms_store('microsoft', $forceHome);
    $ps = fetch_real_playstation($forceHome);
    $news = fetch_real_game_news($forceHome);
    $rate = get_live_usd_try_rate();

    $featured = [];
    foreach (['Red Dead Redemption 2', 'Cyberpunk 2077', 'Hogwarts Legacy', 'Grand Theft Auto V Enhanced', 'Rise of the Tomb Raider', 'Dying Light 2 Stay Human'] as $fq) {
        $c = compare_game_price($fq, $ep, $rate, $xb, $ms);
        if ($c) $featured[] = $c;
    }

    $payload = [
        'usdTryRate' => $rate,
        'featuredCompare' => $featured,
        'steamDeals' => array_slice($sdb['specials'] ?? [], 0, 8),
        'epicDeals' => array_slice($ep['deals'] ?? [], 0, 8),
        'epicGiveaways' => $ep['giveaways'] ?? [],
        'xboxGamePass' => array_slice($xb['all'] ?? [], 0, 6),
        'psPlusGames' => $ps['psPlus'] ?? [],
        'gameNews' => array_slice($news['items'] ?? [], 0, 8),
        'updatedAt' => $now,
    ];
    write_json_file(HOME_CACHE_FILE, $payload);
    send_json(200, $payload);
}

if ($method === 'GET' && $path === '/api/servers') {
    send_json(200, read_json_file(SERVERS_FILE, []));
}

// All mutating / refresh endpoints require auth
if (!$me) send_json(401, ['error' => 'Giriş yapmalısınız.']);

if ($method === 'POST' && $path === '/api/steamdb/refresh') { @unlink(HOME_CACHE_FILE); send_json(200, fetch_real_steamdb(true)); }
if ($method === 'POST' && $path === '/api/epic/refresh') { @unlink(HOME_CACHE_FILE); send_json(200, fetch_real_epic(true)); }
if ($method === 'POST' && $path === '/api/xbox/refresh') { @unlink(HOME_CACHE_FILE); send_json(200, fetch_real_ms_store('xbox', true)); }
if ($method === 'POST' && $path === '/api/microsoft/refresh') { @unlink(HOME_CACHE_FILE); send_json(200, fetch_real_ms_store('microsoft', true)); }
if ($method === 'POST' && $path === '/api/playstation/refresh') { @unlink(HOME_CACHE_FILE); send_json(200, fetch_real_playstation(true)); }


if ($method === 'POST' && $path === '/api/servers/refresh') {
    $list = read_json_file(SERVERS_FILE, []);
    $updatedCount = 0;
    $now = time();
    foreach ($list as &$srv) {
        $game = $srv['game'] ?? '';
        $ip = (string)($srv['ip'] ?? '');
        if ($game === 'minecraft' && strpos($ip, '.local') === false) {
            $r = query_minecraft_live($ip);
            if ($r['ok']) {
                $srv['players'] = $r['players'];
                $srv['maxPlayers'] = $r['maxPlayers'];
                $srv['version'] = $r['version'];
                $srv['online'] = true;
                $srv['lastSynced'] = $now;
                $updatedCount++;
            }
        } elseif (in_array($game, ['gmod', 'cs2', 'rust'], true) && preg_match('/:\d+$/', $ip)) {
            $r = query_source_a2s($ip);
            if ($r['ok']) {
                $srv['players'] = $r['players'];
                $srv['maxPlayers'] = $r['maxPlayers'];
                if (!empty($r['map'])) $srv['map'] = $r['map'];
                if (!empty($r['ping'])) $srv['ping'] = $r['ping'];
                $srv['online'] = true;
                $srv['lastSynced'] = $now;
                $updatedCount++;
            }
        }
    }
    unset($srv);
    write_json_file(SERVERS_FILE, $list);
    send_json(200, ['updated' => $updatedCount, 'servers' => $list]);
}

if ($method === 'POST' && $path === '/api/servers') {
    $incoming = $bodyJson;
    $incoming['owner'] = $me['username'];
    $game = $incoming['game'] ?? '';
    $ip = (string)($incoming['ip'] ?? '');
    if ($game === 'minecraft') {
        $liveMc = query_minecraft_live($ip);
        if ($liveMc['ok']) {
            $incoming['players'] = $liveMc['players'];
            $incoming['maxPlayers'] = $liveMc['maxPlayers'];
            $incoming['version'] = $liveMc['version'];
            $incoming['map'] = $liveMc['version'];
            $incoming['online'] = true;
            $incoming['liveSource'] = 'mcsrvstat';
        }
    } elseif (in_array($game, ['gmod', 'cs2', 'rust'], true)) {
        $liveSrc = query_source_a2s($ip);
        if ($liveSrc['ok']) {
            $incoming['players'] = $liveSrc['players'];
            $incoming['maxPlayers'] = $liveSrc['maxPlayers'];
            if (!empty($liveSrc['map'])) $incoming['map'] = $liveSrc['map'];
            if (!empty($liveSrc['ping'])) $incoming['ping'] = $liveSrc['ping'];
            $incoming['online'] = true;
            $incoming['liveSource'] = 'a2s';
        }
    }
    $list = read_json_file(SERVERS_FILE, []);
    array_unshift($list, $incoming);
    write_json_file(SERVERS_FILE, $list);
    send_json(201, $incoming);
}

if ($method === 'DELETE' && $path === '/api/servers') {
    $targetId = (string)($bodyJson['id'] ?? '');
    $list = read_json_file(SERVERS_FILE, []);
    $found = null;
    foreach ($list as $s) {
        if (($s['id'] ?? '') === $targetId) { $found = $s; break; }
    }
    if (!$found) send_json(404, ['error' => 'Sunucu bulunamadı.']);
    if ($me['role'] !== 'admin' && ($found['owner'] ?? '') !== $me['username']) {
        send_json(403, ['error' => 'Sadece kendi eklediğiniz sunucuyu silebilirsiniz.']);
    }
    $filtered = array_values(array_filter($list, fn($s) => ($s['id'] ?? '') !== $targetId));
    write_json_file(SERVERS_FILE, $filtered);
    send_json(200, ['ok' => true]);
}

if ($method === 'POST' && $path === '/api/vote') {
    $targetId = (string)($bodyJson['id'] ?? '');
    $delta = ((int)($bodyJson['delta'] ?? 1) === -1) ? -1 : 1;
    $list = read_json_file(SERVERS_FILE, []);
    $updatedVotes = null;
    foreach ($list as &$srv) {
        if (($srv['id'] ?? '') === $targetId) {
            $srv['votes'] = max(0, (int)($srv['votes'] ?? 0) + $delta);
            $updatedVotes = $srv['votes'];
            break;
        }
    }
    unset($srv);
    if ($updatedVotes === null) send_json(404, ['error' => 'Sunucu bulunamadı.']);
    write_json_file(SERVERS_FILE, $list);
    send_json(200, ['id' => $targetId, 'votes' => $updatedVotes]);
}

send_json(404, ['error' => 'Bilinmeyen endpoint.']);
