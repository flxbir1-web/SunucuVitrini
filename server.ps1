param(
  [int]$Port = 8765,
  [string]$Root = $PSScriptRoot
)

$ErrorActionPreference = "Stop"
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch { }

$rootFull = [System.IO.Path]::GetFullPath($Root)
$serversFile = Join-Path $Root "servers.json"
$usersFile = Join-Path $Root "users.json"
$sessionsFile = Join-Path $Root "sessions.json"
$steamMetaCacheFile = Join-Path $Root "steam_meta_cache.json"
$steamDbCacheFile = Join-Path $Root "steamdb_cache.json"
$epicCacheFile = Join-Path $Root "epic_cache.json"
$xboxCacheFile = Join-Path $Root "xbox_cache.json"
$msCacheFile = Join-Path $Root "ms_cache.json"
$psCacheFile = Join-Path $Root "ps_cache.json"
$fxCacheFile = Join-Path $Root "fx_cache.json"
$homeCacheFile = Join-Path $Root "home_cache.json"
$newsCacheFile = Join-Path $Root "news_cache.json"

$script:memObjCache = @{}
$script:memJsonCache = @{}
$script:compareCache = @{}
$script:staticFileCache = @{}
$script:currentAcceptEncoding = ""

function Get-LiveUsdTryRate {
  if (Test-Path $fxCacheFile) {
    try {
      $c = [System.IO.File]::ReadAllText($fxCacheFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $age = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]$c.updatedAt
      if ($age -lt 3600 -and $c.rate -gt 1) {
        return [double]$c.rate
      }
    } catch { }
  }

  $rate = $null
  try {
    $fx = Invoke-RestMethod -Uri "https://open.er-api.com/v6/latest/USD" -TimeoutSec 5
    if ($fx -and $fx.rates -and $fx.rates.TRY) {
      $rate = [double]$fx.rates.TRY
    }
  } catch { }

  if (-not $rate) {
    try {
      $ff = Invoke-RestMethod -Uri "https://api.frankfurter.app/latest?from=USD&to=TRY" -TimeoutSec 5
      if ($ff -and $ff.rates -and $ff.rates.TRY) {
        $rate = [double]$ff.rates.TRY
      }
    } catch { }
  }

  if ($rate -and $rate -gt 1) {
    $obj = [PSCustomObject]@{
      rate      = [Math]::Round($rate, 4)
      updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    }
    Write-JsonFile -FilePath $fxCacheFile -Data $obj
    return [double]$obj.rate
  }
  return $null
}

$mimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".ico"  = "image/x-icon"
  ".exe"  = "application/octet-stream"
  ".zip"  = "application/zip"
}

function New-RandomHex {
  param([int]$Bytes = 16)
  $arr = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($arr)
  $rng.Dispose()
  return ([System.BitConverter]::ToString($arr) -replace "-", "").ToLowerInvariant()
}

function Get-SaltedHash {
  param([string]$Password, [string]$Salt)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes("${Salt}:${Password}")
    $hash = $sha.ComputeHash($bytes)
    return ([System.BitConverter]::ToString($hash) -replace "-", "").ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Read-JsonArray {
  param([string]$FilePath)
  if (-not (Test-Path $FilePath)) { return @() }
  $raw = [System.IO.File]::ReadAllText($FilePath, [System.Text.Encoding]::UTF8)
  if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
  $parsed = $raw | ConvertFrom-Json
  if ($null -eq $parsed) { return @() }
  return @($parsed)
}

function Write-JsonFile {
  param([string]$FilePath, $Data)
  $json = ConvertTo-Json -InputObject $Data -Depth 8 -Compress
  [System.IO.File]::WriteAllText($FilePath, $json, [System.Text.Encoding]::UTF8)
}

function Ensure-AuthStore {
  $users = @(Read-JsonArray -FilePath $usersFile)
  $hasAdmin = $false
  foreach ($u in $users) {
    if ($u.username -eq "feymen") {
      $u.role = "admin"
      $hasAdmin = $true
    }
  }
  if (-not $hasAdmin) {
    $salt = New-RandomHex -Bytes 16
    $hash = Get-SaltedHash -Password "admin123" -Salt $salt
    $adminObj = [PSCustomObject]@{
      username  = "feymen"
      role      = "admin"
      salt      = $salt
      hash      = $hash
      createdAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    }
    $users = @($adminObj) + $users
  }
  Write-JsonFile -FilePath $usersFile -Data $users
  if (-not (Test-Path $sessionsFile)) {
    [System.IO.File]::WriteAllText($sessionsFile, "{}", [System.Text.Encoding]::UTF8)
  }
}

function Get-SessionsMap {
  if (-not (Test-Path $sessionsFile)) { return @{} }
  $raw = [System.IO.File]::ReadAllText($sessionsFile, [System.Text.Encoding]::UTF8)
  if ([string]::IsNullOrWhiteSpace($raw)) { return @{} }
  $obj = $raw | ConvertFrom-Json
  $map = @{}
  if ($obj) {
    foreach ($p in $obj.PSObject.Properties) {
      $map[$p.Name] = $p.Value
    }
  }
  return $map
}

function Save-SessionsMap {
  param([hashtable]$Map)
  Write-JsonFile -FilePath $sessionsFile -Data $Map
}

function Get-AuthenticatedUser {
  param([hashtable]$Headers)
  $authHeader = $Headers["authorization"]
  if ([string]::IsNullOrWhiteSpace($authHeader)) { return $null }
  if ($authHeader -notmatch "^Bearer\s+(.+)$") { return $null }
  $token = $Matches[1].Trim()
  $sessions = Get-SessionsMap
  if (-not $sessions.ContainsKey($token)) { return $null }
  $sess = $sessions[$token]
  $users = Read-JsonArray -FilePath $usersFile
  foreach ($u in $users) {
    if ($u.username -eq $sess.username) {
      return [PSCustomObject]@{
        username = $u.username
        role     = $u.role
        token    = $token
      }
    }
  }
  return $null
}

function Query-MinecraftLive {
  param([string]$Address)
  try {
    $clean = $Address.Trim()
    $headers = @{ "User-Agent" = "SunucuVitrini/2.0" }
    $resp = Invoke-RestMethod -Uri "https://api.mcsrvstat.us/3/$clean" -Headers $headers -TimeoutSec 5
    if ($resp -and $resp.online -eq $true) {
      return @{
        ok         = $true
        online     = $true
        players    = [int]($resp.players.online)
        maxPlayers = [Math]::Max(1, [int]($resp.players.max))
        version    = if ($resp.version) { [string]$resp.version } else { "Minecraft" }
      }
    }
  } catch { }
  return @{ ok = $false }
}

function Query-SourceA2S {
  param([string]$Address)
  try {
    $clean = ($Address -replace "^connect\s+", "").Trim()
    $parts = $clean -split ":"
    if ($parts.Count -lt 2) { return @{ ok = $false } }
    $hostName = $parts[0]
    $portNum = [int]$parts[1]
    $udp = New-Object System.Net.Sockets.UdpClient
    $udp.Client.ReceiveTimeout = 1800
    try {
      $udp.Connect($hostName, $portNum)
      $query = [byte[]](0xFF,0xFF,0xFF,0xFF,0x54,0x53,0x6F,0x75,0x72,0x63,0x65,0x20,0x45,0x6E,0x67,0x69,0x6E,0x65,0x20,0x51,0x75,0x65,0x72,0x79,0x00)
      [void]$udp.Send($query, $query.Length)
      $ep = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)
      $sw = [System.Diagnostics.Stopwatch]::StartNew()
      $resp = $udp.Receive([ref]$ep)
      $sw.Stop()
      if ($resp.Length -gt 6 -and $resp[4] -eq 0x41 -and $resp.Length -ge 9) {
        # Challenge response: resend with 4-byte challenge
        $challenge = $resp[5..8]
        $q2 = $query + $challenge
        [void]$udp.Send($q2, $q2.Length)
        $sw.Restart()
        $resp = $udp.Receive([ref]$ep)
        $sw.Stop()
      }
      if ($resp.Length -gt 10 -and $resp[4] -eq 0x49) {
        # Parse null-terminated strings: name, map, folder, game
        $idx = 6
        $strings = @()
        for ($s = 0; $s -lt 4; $s++) {
          $start = $idx
          while ($idx -lt $resp.Length -and $resp[$idx] -ne 0) { $idx++ }
          $strings += [System.Text.Encoding]::UTF8.GetString($resp, $start, $idx - $start)
          $idx++
        }
        # Skip 2-byte Steam AppID
        $idx += 2
        if ($idx + 1 -lt $resp.Length) {
          $players = [int]$resp[$idx]
          $maxPlayers = [int]$resp[$idx + 1]
          return @{
            ok         = $true
            online     = $true
            name       = $strings[0]
            map        = $strings[1]
            players    = $players
            maxPlayers = [Math]::Max(1, $maxPlayers)
            ping       = [Math]::Max(1, [int]$sw.ElapsedMilliseconds)
          }
        }
      }
    } finally {
      $udp.Close()
    }
  } catch { }
  return @{ ok = $false }
}

function Refresh-LiveServers {
  $list = @(Read-JsonArray -FilePath $serversFile)
  $synced = 0
  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()

  foreach ($srv in $list) {
    if ($srv.game -eq "minecraft" -and $srv.ip -notmatch "\.local") {
      $res = Query-MinecraftLive -Address $srv.ip
      if ($res.ok) {
        $srv.online = $true
        $srv.players = $res.players
        $srv.maxPlayers = [Math]::Max($res.players, $res.maxPlayers)
        $srv.version = $res.version
        $srv.map = $res.version
        $srv | Add-Member -NotePropertyName "liveSource" -NotePropertyValue "mcsrvstat" -Force
        $srv | Add-Member -NotePropertyName "lastSynced" -NotePropertyValue $nowTs -Force
        $synced++
      }
    } elseif (($srv.game -eq "gmod" -or $srv.game -eq "cs2" -or $srv.game -eq "rust") -and $srv.ip -match ":\d+$") {
      $res = Query-SourceA2S -Address $srv.ip
      if ($res.ok) {
        $srv.online = $true
        $srv.players = $res.players
        $srv.maxPlayers = [Math]::Max($res.players, $res.maxPlayers)
        if ($res.map) { $srv.map = $res.map }
        if ($res.ping) { $srv.ping = $res.ping }
        $srv | Add-Member -NotePropertyName "liveSource" -NotePropertyValue "a2s" -Force
        $srv | Add-Member -NotePropertyName "lastSynced" -NotePropertyValue $nowTs -Force
        $synced++
      }
    }
  }

  Write-JsonFile -FilePath $serversFile -Data $list
  return @{ servers = $list; syncedCount = $synced; updatedAt = $nowTs }
}

function Get-SteamMetaCache {
  if (-not (Test-Path $steamMetaCacheFile)) { return @{} }
  $raw = [System.IO.File]::ReadAllText($steamMetaCacheFile, [System.Text.Encoding]::UTF8)
  if ([string]::IsNullOrWhiteSpace($raw)) { return @{} }
  $obj = $raw | ConvertFrom-Json
  $map = @{}
  if ($obj) {
    foreach ($p in $obj.PSObject.Properties) {
      $map[$p.Name] = $p.Value
    }
  }
  return $map
}

function Get-LiveCurrentPlayers {
  param([int]$AppId)
  try {
    $r = Invoke-RestMethod -Uri "https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=$AppId" -TimeoutSec 4
    if ($r -and $r.response -and $r.response.result -eq 1) {
      return [int]$r.response.player_count
    }
  } catch { }
  return $null
}

function Fetch-RealSteamDb {
  param([switch]$Force)

  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $Force -and $script:memObjCache.ContainsKey("steamdb")) {
    $mc = $script:memObjCache["steamdb"]
    if (($nowTs - [long]$mc.updatedAt) -lt 900) { return $mc }
  }

  if (-not $Force -and (Test-Path $steamDbCacheFile)) {
    try {
      $cached = [System.IO.File]::ReadAllText($steamDbCacheFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $age = $nowTs - [long]$cached.updatedAt
      if ($age -lt 900 -and $cached.topSellers -and $cached.topSellers.Count -ge 50 -and $cached.mostPlayed -and $cached.mostPlayed.Count -ge 50 -and $cached.dlcs -and $cached.dlcs.Count -ge 50) {
        $cached | Add-Member -NotePropertyName "usdTryRate" -NotePropertyValue (Get-LiveUsdTryRate) -Force
        $script:memObjCache["steamdb"] = $cached
        return $cached
      }
    } catch { }
  }

  function Get-SteamBatchDetails {
    param([int[]]$AppIds)
    $map = @{}
    if (-not $AppIds -or $AppIds.Count -eq 0) { return $map }
    $unique = @($AppIds | Select-Object -Unique)
    for ($offset = 0; $offset -lt $unique.Count; $offset += 80) {
      $end = [Math]::Min($unique.Count - 1, $offset + 79)
      $chunk = $unique[$offset..$end]
      $idObjs = ($chunk | ForEach-Object { "{`"appid`":$_}" }) -join ","
      $inp = "{`"ids`":[$idObjs],`"context`":{`"language`":`"turkish`",`"country_code`":`"TR`"},`"data_request`":{`"include_assets`":true,`"include_basic_info`":true}}"
      $enc = [System.Uri]::EscapeDataString($inp)
      try {
        $res = Invoke-RestMethod -Uri "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=$enc" -TimeoutSec 10
        foreach ($st in $res.response.store_items) {
          if (-not $st.appid) { continue }
          $aid = [string]$st.appid
          $bpo = $st.best_purchase_option
          $origStr = if ($bpo -and $bpo.formatted_original_price) { [string]$bpo.formatted_original_price } else { "" }
          $finalStr = if ($bpo -and $bpo.formatted_final_price) { [string]$bpo.formatted_final_price } else { "" }
          $origNum = if ($origStr -match "([0-9]+(\.[0-9]+)?)") { [double]$Matches[1] } else { 0 }
          $finalNum = if ($finalStr -match "([0-9]+(\.[0-9]+)?)") { [double]$Matches[1] } else { 0 }
          if ($origNum -eq 0 -and $finalNum -gt 0) { $origNum = $finalNum }
          $disc = if ($bpo -and $bpo.discount_pct) { [int]$bpo.discount_pct } else { 0 }
          $cap = ""
          if ($st.assets -and $st.assets.asset_url_format -and $st.assets.small_capsule) {
            $cap = "https://shared.fastly.steamstatic.com/store_item_assets/" + ($st.assets.asset_url_format -replace '\$\{FILENAME\}', [string]$st.assets.small_capsule)
          }
          $map[$aid] = [PSCustomObject]@{
            name        = [string]$st.name
            capsule     = $cap
            isFree      = [bool]$st.is_free -or ($finalNum -eq 0 -and $origNum -eq 0 -and $st.is_free -ne $false)
            originalUsd = $origNum
            finalUsd    = $finalNum
            discountPct = $disc
          }
        }
      } catch { }
    }
    return $map
  }

  # 1. Real Steam Most Played + Concurrent Top 100
  $concurrent = @()
  try {
    $concurrent = (Invoke-RestMethod -Uri "https://api.steampowered.com/ISteamChartsService/GetGamesByConcurrentPlayers/v1/" -TimeoutSec 8).response.ranks
  } catch { }

  $weeklyMap = @{}
  try {
    $charts = (Invoke-RestMethod -Uri "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/" -TimeoutSec 8).response.ranks
    foreach ($w in $charts) { $weeklyMap[[string]$w.appid] = $w }
  } catch { }

  # 2. Real Steam Top 100 Top Sellers & Top 100 Specials
  $tsIds = @()
  $tsLogos = @{}
  $tsNames = @{}
  try {
    $tsResp = Invoke-RestMethod -Uri "https://store.steampowered.com/search/results/?filter=topsellers&start=0&count=100&cc=TR&l=turkish&json=1" -TimeoutSec 8
    foreach ($it in $tsResp.items) {
      if ($it.logo -match "/steam/apps/(\d+)/") {
        $aid = [int]$Matches[1]
        if (-not $tsNames.ContainsKey([string]$aid)) {
          $tsIds += $aid
          $tsNames[[string]$aid] = [string]$it.name
          $tsLogos[[string]$aid] = [string]$it.logo
        }
      }
    }
  } catch { }

  $spIds = @()
  $spLogos = @{}
  $spNames = @{}
  try {
    $spResp = Invoke-RestMethod -Uri "https://store.steampowered.com/search/results/?specials=1&start=0&count=100&cc=TR&l=turkish&json=1" -TimeoutSec 8
    foreach ($it in $spResp.items) {
      if ($it.logo -match "/steam/apps/(\d+)/") {
        $aid = [int]$Matches[1]
        if (-not $spNames.ContainsKey([string]$aid)) {
          $spIds += $aid
          $spNames[[string]$aid] = [string]$it.name
          $spLogos[[string]$aid] = [string]$it.logo
        }
      }
    }
  } catch { }

  $dlcIds = @()
  $dlcLogos = @{}
  $dlcNames = @{}
  try {
    $dlcResp = Invoke-RestMethod -Uri "https://store.steampowered.com/search/results/?category1=21&filter=topsellers&start=0&count=100&cc=TR&l=turkish&json=1" -TimeoutSec 8
    foreach ($it in $dlcResp.items) {
      if ($it.logo -match "/steam/apps/(\d+)/") {
        $aid = [int]$Matches[1]
        if (-not $dlcNames.ContainsKey([string]$aid)) {
          $dlcIds += $aid
          $dlcNames[[string]$aid] = [string]$it.name
          $dlcLogos[[string]$aid] = [string]$it.logo
        }
      }
    }
  } catch { }

  # Collect all AppIDs for fast batch enrichment
  $allIds = @()
  foreach ($c in $concurrent) { $allIds += [int]$c.appid }
  $allIds += $tsIds
  $allIds += $spIds
  $allIds += $dlcIds
  $allIds += @(4000, 730, 252490, 271590)
  $detailsMap = Get-SteamBatchDetails -AppIds $allIds

  # Build Top 100 Most Played
  $mostPlayed = @()
  foreach ($entry in ($concurrent | Select-Object -First 100)) {
    $appId = [int]$entry.appid
    $idStr = [string]$appId
    $d = $detailsMap[$idStr]
    $w = $weeklyMap[$idStr]

    $trendDir = "same"
    $trendText = "—"
    if ($w) {
      $lastRank = [int]$w.last_week_rank
      $curRank = [int]$entry.rank
      if ($lastRank -eq 0 -or $lastRank -gt 100) {
        $trendDir = "new"
        $trendText = "YENİ"
      } elseif ($lastRank -gt $curRank) {
        $trendDir = "up"
        $trendText = "▲ $($lastRank - $curRank)"
      } elseif ($lastRank -lt $curRank) {
        $trendDir = "down"
        $trendText = "▼ $($curRank - $lastRank)"
      }
    }

    $mostPlayed += [PSCustomObject]@{
      appId          = $appId
      rank           = [int]$entry.rank
      trendDir       = $trendDir
      trendText      = $trendText
      name           = if ($d -and $d.name) { $d.name } else { "Steam App #$appId" }
      genre          = "Steam"
      capsule        = if ($d -and $d.capsule) { $d.capsule } else { "" }
      peakInGame     = [int]$entry.peak_in_game
      currentPlayers = [int]$entry.concurrent_in_game
      isFree         = if ($d) { [bool]$d.isFree } else { $false }
      originalUsd    = if ($d) { $d.originalUsd } else { 0 }
      finalUsd       = if ($d) { $d.finalUsd } else { 0 }
      discountPct    = if ($d) { [int]$d.discountPct } else { 0 }
    }
  }

  # Build Top 100 Top Sellers
  $topSellers = @()
  $mpById = @{}
  foreach ($m in $mostPlayed) { $mpById[[string]$m.appId] = $m }

  $rank = 1
  foreach ($appId in ($tsIds | Select-Object -First 100)) {
    $idStr = [string]$appId
    $d = $detailsMap[$idStr]
    $mpItem = $mpById[$idStr]
    $topSellers += [PSCustomObject]@{
      appId          = $appId
      rank           = $rank
      name           = if ($d -and $d.name) { $d.name } else { $tsNames[$idStr] }
      genre          = "Çok Satan"
      capsule        = if ($d -and $d.capsule) { $d.capsule } else { $tsLogos[$idStr] }
      discountPct    = if ($d) { [int]$d.discountPct } else { 0 }
      originalUsd    = if ($d) { $d.originalUsd } else { 0 }
      finalUsd       = if ($d) { $d.finalUsd } else { 0 }
      isFree         = if ($d) { [bool]$d.isFree } else { $false }
      currentPlayers = if ($mpItem) { $mpItem.currentPlayers } else { $null }
      peakInGame     = if ($mpItem) { $mpItem.peakInGame } else { $null }
    }
    $rank++
  }

  # Build Top 100 Specials / Deals
  $specials = @()
  $sRank = 1
  foreach ($appId in ($spIds | Select-Object -First 100)) {
    $idStr = [string]$appId
    $d = $detailsMap[$idStr]
    $mpItem = $mpById[$idStr]
    $specials += [PSCustomObject]@{
      appId          = $appId
      rank           = $sRank
      name           = if ($d -and $d.name) { $d.name } else { $spNames[$idStr] }
      genre          = "İndirim"
      capsule        = if ($d -and $d.capsule) { $d.capsule } else { $spLogos[$idStr] }
      discountPct    = if ($d) { [int]$d.discountPct } else { 0 }
      originalUsd    = if ($d) { $d.originalUsd } else { 0 }
      finalUsd       = if ($d) { $d.finalUsd } else { 0 }
      isFree         = $false
      currentPlayers = if ($mpItem) { $mpItem.currentPlayers } else { $null }
      peakInGame     = if ($mpItem) { $mpItem.peakInGame } else { $null }
    }
    $sRank++
  }

  # Build Top 100 DLCs
  $dlcs = @()
  $dRank = 1
  foreach ($appId in ($dlcIds | Select-Object -First 100)) {
    $idStr = [string]$appId
    $d = $detailsMap[$idStr]
    $dlcs += [PSCustomObject]@{
      appId          = $appId
      rank           = $dRank
      name           = if ($d -and $d.name) { $d.name } else { $dlcNames[$idStr] }
      genre          = "DLC / Ek Paket"
      capsule        = if ($d -and $d.capsule) { $d.capsule } else { $dlcLogos[$idStr] }
      discountPct    = if ($d) { [int]$d.discountPct } else { 0 }
      originalUsd    = if ($d) { $d.originalUsd } else { 0 }
      finalUsd       = if ($d) { $d.finalUsd } else { 0 }
      isFree         = if ($d) { [bool]$d.isFree } else { $false }
      currentPlayers = $null
      peakInGame     = $null
    }
    $dRank++
  }

  # Live concurrent player counts for our server-browser games
  $gameGlobal = [PSCustomObject]@{
    gmod  = if ($mpById["4000"]) { $mpById["4000"].currentPlayers } else { Get-LiveCurrentPlayers -AppId 4000 }
    cs2   = if ($mpById["730"]) { $mpById["730"].currentPlayers } else { Get-LiveCurrentPlayers -AppId 730 }
    rust  = if ($mpById["252490"]) { $mpById["252490"].currentPlayers } else { Get-LiveCurrentPlayers -AppId 252490 }
    fivem = if ($mpById["271590"]) { $mpById["271590"].currentPlayers } else { Get-LiveCurrentPlayers -AppId 271590 }
  }

  $payload = [PSCustomObject]@{
    source            = "Steam Official Web API (Top 100 Canlı)"
    updatedAt         = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    usdTryRate        = (Get-LiveUsdTryRate)
    topSellers        = $topSellers
    specials          = $specials
    mostPlayed        = $mostPlayed
    dlcs              = $dlcs
    gameGlobalPlayers = $gameGlobal
  }
  Write-JsonFile -FilePath $steamDbCacheFile -Data $payload
  $script:memObjCache["steamdb"] = $payload
  return $payload
}

function Fetch-RealSteamGameDetail {
  param([int]$AppId)
  $idStr = [string]$AppId
  $det = Invoke-RestMethod -Uri "https://store.steampowered.com/api/appdetails?appids=$AppId&cc=TR&l=turkish" -TimeoutSec 6
  $entry = $det.$idStr
  if (-not $entry -or -not $entry.success -or -not $entry.data) {
    return $null
  }
  $d = $entry.data
  $livePlayers = Get-LiveCurrentPlayers -AppId $AppId
  $genres = @()
  if ($d.genres) {
    $genres = @($d.genres | ForEach-Object { [string]$_.description })
  }
  $shots = @()
  if ($d.screenshots) {
    $shots = @($d.screenshots | Select-Object -First 4 | ForEach-Object { [string]$_.path_thumbnail })
  }
  $pOrig = if ($d.price_overview) { [Math]::Round($d.price_overview.initial / 100.0, 2) } else { 0 }
  $pFinal = if ($d.price_overview) { [Math]::Round($d.price_overview.final / 100.0, 2) } else { 0 }
  $pDisc = if ($d.price_overview) { [int]$d.price_overview.discount_percent } else { 0 }

  return [PSCustomObject]@{
    appId          = $AppId
    name           = [string]$d.name
    headerImage    = [string]$d.header_image
    shortDesc      = [string]$d.short_description
    developers     = if ($d.developers) { ($d.developers -join ", ") } else { "" }
    publishers     = if ($d.publishers) { ($d.publishers -join ", ") } else { "" }
    releaseDate    = if ($d.release_date -and $d.release_date.date) { [string]$d.release_date.date } else { "" }
    genres         = $genres
    screenshots    = $shots
    isFree         = [bool]$d.is_free
    originalUsd    = $pOrig
    finalUsd       = $pFinal
    discountPct    = $pDisc
    usdTryRate     = (Get-LiveUsdTryRate)
    currentPlayers = $livePlayers
    storeUrl       = "https://store.steampowered.com/app/$AppId/"
    steamdbUrl     = "https://steamdb.info/app/$AppId/"
  }
}

function Convert-EpicOffer {
  param($Offer, [string]$Category, [int]$Rank)
  if (-not $Offer -or -not $Offer.title) { return $null }

  $slug = ""
  if ($Offer.catalogNs -and $Offer.catalogNs.mappings -and $Offer.catalogNs.mappings.Count -gt 0) {
    $slug = [string]$Offer.catalogNs.mappings[0].pageSlug
  } elseif ($Offer.productSlug -and $Offer.productSlug -ne "[]") {
    $slug = ([string]$Offer.productSlug) -replace "/home$", ""
  } elseif ($Offer.urlSlug -and $Offer.urlSlug -ne "[]") {
    $slug = [string]$Offer.urlSlug
  }

  $img = ""
  if ($Offer.keyImages) {
    $picked = $Offer.keyImages | Where-Object { $_.type -in @("OfferImageWide", "DieselStoreFrontWide", "Thumbnail") } | Select-Object -First 1
    if (-not $picked) { $picked = $Offer.keyImages | Select-Object -First 1 }
    if ($picked) { $img = [string]$picked.url }
  }

  $tp = $Offer.price.totalPrice
  $origNum = if ($tp -and $tp.originalPrice) { [double]$tp.originalPrice } else { 0 }
  $discNum = if ($tp -and $tp.discountPrice) { [double]$tp.discountPrice } else { 0 }
  $discPct = 0
  if ($origNum -gt 0 -and $discNum -lt $origNum) {
    $discPct = [Math]::Round((($origNum - $discNum) / $origNum) * 100)
  }

  $origFmt = if ($tp -and $tp.fmtPrice -and $tp.fmtPrice.originalPrice) { [string]$tp.fmtPrice.originalPrice } else { "0" }
  $discFmt = if ($tp -and $tp.fmtPrice -and $tp.fmtPrice.discountPrice) { [string]$tp.fmtPrice.discountPrice } else { "0" }

  return [PSCustomObject]@{
    id            = [string]$Offer.id
    rank          = $Rank
    title         = [string]$Offer.title
    description   = if ($Offer.description) { [string]$Offer.description } else { "" }
    seller        = if ($Offer.seller -and $Offer.seller.name) { [string]$Offer.seller.name } else { "Epic Games" }
    slug          = $slug
    storeUrl      = if ($slug) { "https://store.epicgames.com/tr/p/$slug" } else { "https://store.epicgames.com/tr/" }
    image         = $img
    originalPrice = $origNum
    discountPrice = $discNum
    originalFmt   = $origFmt
    discountFmt   = $discFmt
    discountPct   = [int]$discPct
    isFree        = ($discNum -eq 0)
    category      = $Category
  }
}

function Fetch-RealEpicGames {
  param([switch]$Force)

  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $Force -and $script:memObjCache.ContainsKey("epic")) {
    $mc = $script:memObjCache["epic"]
    if (($nowTs - [long]$mc.updatedAt) -lt 900) { return $mc }
  }

  if (-not $Force -and (Test-Path $epicCacheFile)) {
    try {
      $cached = [System.IO.File]::ReadAllText($epicCacheFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $age = $nowTs - [long]$cached.updatedAt
      if ($age -lt 900 -and $cached.popular -and $cached.popular.Count -ge 50 -and $null -ne $cached.giveaways -and $null -ne $cached.addons -and $null -ne $cached.allOffers) {
        $cached | Add-Member -NotePropertyName "usdTryRate" -NotePropertyValue (Get-LiveUsdTryRate) -Force
        $script:memObjCache["epic"] = $cached
        return $cached
      }
    } catch { }
  }

  $giveaways = @()
  $freeItems = @()
  $seenFree = @{}
  try {
    $fp = Invoke-RestMethod -Uri "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=tr&country=TR&allowCountries=TR" -TimeoutSec 8
    $r = 1
    foreach ($el in $fp.data.Catalog.searchStore.elements) {
      $conv = Convert-EpicOffer -Offer $el -Category "free" -Rank $r
      if ($conv) {
        $curPromo = $null
        $upcPromo = $null
        if ($el.promotions) {
          if ($el.promotions.promotionalOffers) {
            $curPromo = $el.promotions.promotionalOffers | ForEach-Object { $_.promotionalOffers } | Select-Object -First 1
          }
          if ($el.promotions.upcomingPromotionalOffers) {
            $upcPromo = $el.promotions.upcomingPromotionalOffers | ForEach-Object { $_.promotionalOffers } | Select-Object -First 1
          }
        }
        $pStatus = if ($curPromo) { "active" } elseif ($upcPromo) { "upcoming" } else { "active" }
        $sDate = if ($curPromo -and $curPromo.startDate) { [string]$curPromo.startDate } elseif ($upcPromo -and $upcPromo.startDate) { [string]$upcPromo.startDate } else { "" }
        $eDate = if ($curPromo -and $curPromo.endDate) { [string]$curPromo.endDate } elseif ($upcPromo -and $upcPromo.endDate) { [string]$upcPromo.endDate } else { "" }

        $gw = [PSCustomObject]@{
          id            = $conv.id
          rank          = $giveaways.Count + 1
          title         = $conv.title
          description   = $conv.description
          seller        = $conv.seller
          slug          = $conv.slug
          storeUrl      = $conv.storeUrl
          image         = $conv.image
          originalPrice = $conv.originalPrice
          discountPrice = $conv.discountPrice
          originalFmt   = $conv.originalFmt
          discountFmt   = $conv.discountFmt
          discountPct   = $conv.discountPct
          isFree        = $true
          promoStatus   = $pStatus
          startDate     = $sDate
          endDate       = $eDate
          category      = "giveaway"
        }
        $giveaways += $gw

        if (-not $seenFree.ContainsKey($conv.id)) {
          $seenFree[$conv.id] = $true
          $freeItems += $conv
          $r++
        }
      }
    }
  } catch { }

  $popular = @()
  $seenPop = @{}
  $deals = @()
  $seenDeal = @{}
  $addons = @()
  $seenAddon = @{}
  $allOffers = @()
  $seenAll = @{}
  $trending = @()

  try {
    $sf = Invoke-RestMethod -Uri "https://store-site-backend-static-ipv4.ak.epicgames.com/storefrontLayout?locale=tr&country=TR&start=0&count=100" -TimeoutSec 10
    $mods = $sf.data.Storefront.storefrontModulesPaginated.modules

    # Prioritize popular/trending modules first, then fill up to 100 across catalog modules
    $priorityOrder = @(
      "most-popular",
      "blade-trending",
      "games-on-sale",
      "branded-discover-something-new",
      "branded-list-new-releases",
      "branded-list-as-seen-in-fortnite",
      "blade-epic-first-run",
      "recently-updated"
    )

    $orderedMods = @()
    foreach ($pidKey in $priorityOrder) {
      $m = $mods | Where-Object { $_.id -eq $pidKey } | Select-Object -First 1
      if ($m) { $orderedMods += $m }
    }
    foreach ($m in $mods) {
      if ($m.offers -and ($priorityOrder -notcontains $m.id)) {
        $orderedMods += $m
      }
    }

    foreach ($m in $orderedMods) {
      if (-not $m.offers) { continue }
      foreach ($item in $m.offers) {
        $o = $item.offer
        if (-not $o -or -not $o.id) { continue }

        if ($popular.Count -lt 100 -and -not $seenPop.ContainsKey([string]$o.id)) {
          $convPop = Convert-EpicOffer -Offer $o -Category "popular" -Rank ($popular.Count + 1)
          if ($convPop) {
            $seenPop[[string]$o.id] = $true
            $popular += $convPop
          }
        }

        $convAny = Convert-EpicOffer -Offer $o -Category "deals" -Rank ($deals.Count + 1)
        if ($convAny) {
          if (-not $seenAll.ContainsKey($convAny.id)) {
            $seenAll[$convAny.id] = $true
            $allOffers += $convAny
          }
          if ($convAny.discountPct -gt 0 -and $deals.Count -lt 100 -and -not $seenDeal.ContainsKey($convAny.id)) {
            $seenDeal[$convAny.id] = $true
            $deals += $convAny
          }
          if ($convAny.isFree -and $freeItems.Count -lt 100 -and -not $seenFree.ContainsKey($convAny.id)) {
            $convAny.category = "free"
            $convAny.rank = $freeItems.Count + 1
            $seenFree[$convAny.id] = $true
            $freeItems += $convAny
          }
          $isAddonType = ($o.offerType -in @("DLC", "ADD_ON", "EDITION", "BUNDLE", "DYNAMIC_BUNDLE")) -or ($o.title -match "DLC|Edition|Sürüm|Paketi|Bundle|Pack|Expansion|Season Pass|Upgrade")
          if ($isAddonType -and $addons.Count -lt 100 -and -not $seenAddon.ContainsKey($convAny.id)) {
            $convAddon = Convert-EpicOffer -Offer $o -Category "addons" -Rank ($addons.Count + 1)
            if ($convAddon) {
              $seenAddon[$convAddon.id] = $true
              $addons += $convAddon
            }
          }
        }

        if ($m.id -eq "blade-trending") {
          $convTr = Convert-EpicOffer -Offer $o -Category "trending" -Rank ($trending.Count + 1)
          if ($convTr) { $trending += $convTr }
        }
      }
    }
  } catch { }

  $payload = [PSCustomObject]@{
    source     = "Epic Games Store TR (Top 100 Canlı)"
    updatedAt  = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    usdTryRate = (Get-LiveUsdTryRate)
    popular    = $popular
    deals      = $deals
    freeGames  = $freeItems
    giveaways  = $giveaways
    addons     = $addons
    allOffers  = $allOffers
    trending   = $trending
  }
  Write-JsonFile -FilePath $epicCacheFile -Data $payload
  $script:memObjCache["epic"] = $payload
  return $payload
}

function Expand-GameQueryAlias {
  param([string]$Raw)
  $q = $Raw.Trim().ToLowerInvariant()
  $q = $q -replace "\s+", " "
  if ($q -in @("rdr2", "rdr 2", "red dead 2")) { return "red dead redemption 2" }
  if ($q -in @("gta5", "gta 5", "gtav", "gta v")) { return "grand theft auto v" }
  if ($q -in @("cp2077", "cp 2077", "cyberpunk")) { return "cyberpunk 2077" }
  if ($q -in @("fc27", "fc 27")) { return "ea sports fc 27" }
  if ($q -in @("witcher 3", "witcher3")) { return "the witcher 3" }
  return $q
}

function Compare-GamePrice {
  param([string]$Query, $EpicData, [double]$Rate)
  $norm = Expand-GameQueryAlias -Raw $Query
  if ([string]::IsNullOrWhiteSpace($norm)) { return $null }

  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if ($script:compareCache.ContainsKey($norm)) {
    $cc = $script:compareCache[$norm]
    if (($nowTs - $cc.ts) -lt 600) {
      return $cc.data
    }
  }

  $tokens = @($norm -split "\s+" | Where-Object { $_.Length -gt 0 })

  # 1. Search Steam live
  $steamMatch = $null
  try {
    $encTerm = [System.Uri]::EscapeDataString($norm)
    $ss = Invoke-RestMethod -Uri "https://store.steampowered.com/api/storesearch/?term=$encTerm&l=turkish&cc=TR" -TimeoutSec 6
    if ($ss -and $ss.items -and $ss.items.Count -gt 0) {
      # Prefer exact/prefix match excluding soundtrack/dlc noise if possible
      $picked = $ss.items | Where-Object { $_.name -notmatch "Soundtrack|OST|Artbook" } | Select-Object -First 1
      if (-not $picked) { $picked = $ss.items[0] }
      if ($picked) {
        $origUsd = if ($picked.price -and $picked.price.initial) { [Math]::Round($picked.price.initial / 100.0, 2) } else { 0 }
        $finalUsd = if ($picked.price -and $picked.price.final) { [Math]::Round($picked.price.final / 100.0, 2) } else { 0 }
        $discPct = if ($picked.price -and $picked.price.discount_percent) { [int]$picked.price.discount_percent } else { 0 }
        $isFree = ($null -eq $picked.price)
        $tryVal = if ($isFree) { 0 } elseif ($Rate -gt 0) { [Math]::Round($finalUsd * $Rate, 2) } else { 0 }

        $steamMatch = [PSCustomObject]@{
          appId       = [int]$picked.id
          name        = [string]$picked.name
          image       = [string]$picked.tiny_image
          isFree      = $isFree
          originalUsd = $origUsd
          finalUsd    = $finalUsd
          discountPct = $discPct
          tryValue    = $tryVal
          storeUrl    = "https://store.steampowered.com/app/$($picked.id)/"
        }
      }
    }
  } catch { }

  # 2. Search Epic catalog
  $epicPool = @()
  if ($EpicData) {
    if ($EpicData.allOffers) { $epicPool += @($EpicData.allOffers) }
    if ($EpicData.popular) { $epicPool += @($EpicData.popular) }
    if ($EpicData.deals) { $epicPool += @($EpicData.deals) }
    if ($EpicData.freeGames) { $epicPool += @($EpicData.freeGames) }
  }

  $epicMatch = $null
  $bestScore = -1
  foreach ($ep in $epicPool) {
    $tLow = ([string]$ep.title).ToLowerInvariant()
    $allTokensHit = $true
    foreach ($tk in $tokens) {
      if (-not $tLow.Contains($tk)) { $allTokensHit = $false; break }
    }
    if (-not $allTokensHit) { continue }

    $sc = 100
    if ($tLow -eq $norm) { $sc += 50 }
    if ($tLow -notmatch "deluxe|ultimate|bundle|edition|sürüm|paketi") { $sc += 20 }
    if ($tLow -match "soundtrack|ost") { $sc -= 40 }
    if ($sc -gt $bestScore) {
      $bestScore = $sc
      $epTry = [Math]::Round(([double]$ep.discountPrice) / 100.0, 2)
      $epUsd = if ($Rate -gt 0 -and $epTry -gt 0) { [Math]::Round($epTry / $Rate, 2) } else { 0 }
      $epicMatch = [PSCustomObject]@{
        id          = [string]$ep.id
        name        = [string]$ep.title
        image       = [string]$ep.image
        isFree      = [bool]$ep.isFree
        originalFmt = [string]$ep.originalFmt
        discountFmt = [string]$ep.discountFmt
        discountPct = [int]$ep.discountPct
        tryValue    = $epTry
        usdValue    = $epUsd
        storeUrl    = [string]$ep.storeUrl
      }
    }
  }

  $cheaper = "none"
  $diffTry = 0
  if ($steamMatch -and $epicMatch) {
    if ([Math]::Abs($steamMatch.tryValue - $epicMatch.tryValue) -lt 5) {
      $cheaper = "equal"
    } elseif ($epicMatch.tryValue -lt $steamMatch.tryValue) {
      $cheaper = "epic"
      $diffTry = [Math]::Round($steamMatch.tryValue - $epicMatch.tryValue)
    } else {
      $cheaper = "steam"
      $diffTry = [Math]::Round($epicMatch.tryValue - $steamMatch.tryValue)
    }
  } elseif ($steamMatch) {
    $cheaper = "only_steam"
  } elseif ($epicMatch) {
    $cheaper = "only_epic"
  }

  $displayTitle = if ($steamMatch) { $steamMatch.name } elseif ($epicMatch) { $epicMatch.name } else { $Query }

  # 3. Search PlayStation Store TR live via tumbler
  $psMatch = $null
  try {
    $psNorm = ($norm -replace "\s+enhanced$", "").Trim()
    $psTokens = @($psNorm -split "\s+" | Where-Object { $_.Length -gt 0 })
    $encPs = [System.Uri]::EscapeDataString($psNorm)
    $pt = Invoke-RestMethod -Uri "https://store.playstation.com/store/api/chihiro/00_09_000/tumbler/TR/tr/19/$encPs" -TimeoutSec 5 -Headers @{ "User-Agent" = "Mozilla/5.0" }
    if ($pt -and $pt.links -and $pt.links.Count -gt 0) {
      $gameLinks = @($pt.links | Where-Object {
        $_.bucket -eq "games" -and
        $_.default_sku -and
        $_.top_category -eq "downloadable_game"
      })
      $isPaidElsewhere = ($steamMatch -and -not $steamMatch.isFree) -or ($epicMatch -and -not $epicMatch.isFree)

      $matchingLinks = @($gameLinks | Where-Object {
        $nLow = ([string]$_.name).ToLowerInvariant()
        $ok = ($nLow -notmatch "soundtrack|ost|dil paketi|trial|deneme|avatar")
        foreach ($tk in $psTokens) { if (-not $nLow.Contains($tk)) { $ok = $false; break } }
        $ok
      })

      $candPs = $null
      if ($isPaidElsewhere) {
        $candPs = $matchingLinks | Where-Object {
          ([string]$_.name).ToLowerInvariant() -eq $psNorm -and ([double]$_.default_sku.price) -gt 0
        } | Select-Object -First 1
        if (-not $candPs) {
          $candPs = $matchingLinks | Where-Object {
            ([string]$_.name -notmatch "Ultimate|Deluxe|Paketi|Bundle|birlikte|Celebration|Edition") -and ([double]$_.default_sku.price) -gt 0
          } | Select-Object -First 1
        }
        if (-not $candPs) {
          $candPs = $matchingLinks | Where-Object { ([double]$_.default_sku.price) -gt 0 } | Select-Object -First 1
        }
      }
      if (-not $candPs) {
        $candPs = $matchingLinks | Where-Object { ([string]$_.name).ToLowerInvariant() -eq $psNorm } | Select-Object -First 1
      }
      if (-not $candPs) {
        $candPs = $matchingLinks | Where-Object { [string]$_.name -notmatch "Ultimate|Deluxe|Paketi|Bundle|birlikte" } | Select-Object -First 1
      }
      if (-not $candPs) {
        $candPs = $matchingLinks | Select-Object -First 1
      }
      if ($candPs) {
        $psCents = if ($candPs.default_sku.price) { [double]$candPs.default_sku.price } else { 0 }
        $psTry = [Math]::Round($psCents / 100.0, 2)
        $psDiscPct = 0
        $psDisp = [string]$candPs.default_sku.display_price
        if ($candPs.default_sku.rewards -and $candPs.default_sku.rewards.Count -gt 0) {
          $rw = $candPs.default_sku.rewards[0]
          if ($rw.discount) { $psDiscPct = [int]$rw.discount }
          if ($rw.display_price) { $psDisp = [string]$rw.display_price }
          if ($null -ne $rw.price) { $psTry = [Math]::Round(([double]$rw.price) / 100.0, 2) }
        }
        $psUsd = if ($Rate -gt 0 -and $psTry -gt 0) { [Math]::Round($psTry / $Rate, 2) } else { 0 }
        $psImg = if ($candPs.images -and $candPs.images.Count -gt 0) { [string]$candPs.images[0].url } else { "" }
        $psMatch = [PSCustomObject]@{
          id          = [string]$candPs.id
          name        = [string]$candPs.name
          image       = $psImg
          isFree      = ($psTry -eq 0)
          discountFmt = if ($psTry -eq 0) { "Ücretsiz" } else { $psDisp }
          discountPct = $psDiscPct
          tryValue    = $psTry
          usdValue    = $psUsd
          storeUrl    = "https://store.playstation.com/tr-tr/product/$($candPs.id)"
        }
      }
    }
  } catch { }

  # 4. Search Xbox & Microsoft PC caches (in-memory first)
  $xboxMatch = $null
  $msMatch = $null
  foreach ($storeInfo in @(
    @{ file = $xboxCacheFile; kind = "xbox"; key = "ms_xbox" },
    @{ file = $msCacheFile; kind = "ms"; key = "ms_microsoft" }
  )) {
    $stData = $null
    if ($script:memObjCache.ContainsKey($storeInfo.key)) {
      $stData = $script:memObjCache[$storeInfo.key]
    } elseif (Test-Path $storeInfo.file) {
      try {
        $stData = [System.IO.File]::ReadAllText($storeInfo.file, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
        $script:memObjCache[$storeInfo.key] = $stData
      } catch { }
    }
    if ($stData -and $stData.all) {
      foreach ($it in @($stData.all)) {
        $tLow = ([string]$it.title).ToLowerInvariant()
        $hit = $true
        foreach ($tk in $tokens) { if (-not $tLow.Contains($tk)) { $hit = $false; break } }
        if ($hit) {
          $mObj = [PSCustomObject]@{
            id          = [string]$it.id
            name        = [string]$it.title
            image       = [string]$it.image
            isFree      = [bool]$it.isFree
            discountFmt = [string]$it.finalFmt
            discountPct = [int]$it.discountPct
            tryValue    = [double]$it.finalPrice
            usdValue    = if ($Rate -gt 0 -and $it.finalPrice -gt 0) { [Math]::Round(([double]$it.finalPrice) / $Rate, 2) } else { 0 }
            storeUrl    = [string]$it.storeUrl
          }
          if ($storeInfo.kind -eq "xbox") { $xboxMatch = $mObj } else { $msMatch = $mObj }
          break
        }
      }
    }
  }

  # Find cheapest among all matched stores
  $candidates = @()
  if ($steamMatch) { $candidates += @{ store = "steam"; val = $steamMatch.tryValue } }
  if ($epicMatch) { $candidates += @{ store = "epic"; val = $epicMatch.tryValue } }
  if ($psMatch) { $candidates += @{ store = "ps"; val = $psMatch.tryValue } }
  if ($xboxMatch) { $candidates += @{ store = "xbox"; val = $xboxMatch.tryValue } }
  if ($msMatch) { $candidates += @{ store = "ms"; val = $msMatch.tryValue } }

  if ($candidates.Count -ge 2) {
    $sortedC = @($candidates | Sort-Object { $_.val })
    $minC = $sortedC[0]
    $secondC = $sortedC[1]
    if ([Math]::Abs($secondC.val - $minC.val) -lt 5) {
      $cheaper = "equal"
      $diffTry = 0
    } else {
      $cheaper = $minC.store
      $diffTry = [Math]::Round($secondC.val - $minC.val)
    }
  } elseif ($candidates.Count -eq 1) {
    $cheaper = "only_" + $candidates[0].store
    $diffTry = 0
  }

  $resObj = [PSCustomObject]@{
    query       = $Query
    title       = $displayTitle
    usdTryRate  = $Rate
    steam       = $steamMatch
    epic        = $epicMatch
    playstation = $psMatch
    xbox        = $xboxMatch
    microsoft   = $msMatch
    cheaper     = $cheaper
    diffTry     = $diffTry
  }
  $script:compareCache[$norm] = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); data = $resObj }
  return $resObj
}

function Fetch-RealMsStore {
  param([string]$StoreType = "xbox", [switch]$Force)

  $isXbox = ($StoreType -eq "xbox")
  $cachePath = if ($isXbox) { $xboxCacheFile } else { $msCacheFile }
  $memKey = if ($isXbox) { "ms_xbox" } else { "ms_microsoft" }
  $siglId = if ($isXbox) { "f6f1f99f-9b49-4ccd-b3bf-4d9767a77f5e" } else { "fdd9e2a7-0fee-49f6-ad69-4354098401ff" }

  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $Force -and $script:memObjCache.ContainsKey($memKey)) {
    $mc = $script:memObjCache[$memKey]
    if (($nowTs - [long]$mc.updatedAt) -lt 900) { return $mc }
  }

  if (-not $Force -and (Test-Path $cachePath)) {
    try {
      $cached = [System.IO.File]::ReadAllText($cachePath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $age = $nowTs - [long]$cached.updatedAt
      if ($age -lt 900 -and $cached.all -and $cached.all.Count -ge 50) {
        $cached | Add-Member -NotePropertyName "usdTryRate" -NotePropertyValue (Get-LiveUsdTryRate) -Force
        $script:memObjCache[$memKey] = $cached
        return $cached
      }
    } catch { }
  }

  $allIds = @()
  try {
    $sigl = Invoke-RestMethod -Uri "https://catalog.gamepass.com/sigls/v2?id=$siglId&language=tr-tr&market=TR" -TimeoutSec 8
    $allIds = @($sigl | Where-Object { $_.id } | Select-Object -First 100 | ForEach-Object { [string]$_.id })
  } catch { }

  $allItems = @()
  $rank = 1
  for ($offset = 0; $offset -lt $allIds.Count; $offset += 50) {
    $end = [Math]::Min($allIds.Count - 1, $offset + 49)
    $chunk = ($allIds[$offset..$end]) -join ","
    try {
      $dc = Invoke-RestMethod -Uri "https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=$chunk&market=TR&languages=tr-TR" -TimeoutSec 10
      foreach ($p in $dc.Products) {
        $lp = $p.LocalizedProperties | Select-Object -First 1
        if (-not $lp -or -not $lp.ProductTitle) { continue }
        $pr = $null
        if ($p.DisplaySkuAvailabilities -and $p.DisplaySkuAvailabilities.Count -gt 0) {
          $av = $p.DisplaySkuAvailabilities[0].Availabilities | Select-Object -First 1
          if ($av -and $av.OrderManagementData) { $pr = $av.OrderManagementData.Price }
        }
        $listPrice = if ($pr -and $null -ne $pr.ListPrice) { [double]$pr.ListPrice } else { 0 }
        $msrp = if ($pr -and $null -ne $pr.MSRP) { [double]$pr.MSRP } else { $listPrice }
        $discPct = 0
        if ($msrp -gt 0 -and $listPrice -lt $msrp) {
          $discPct = [Math]::Round((($msrp - $listPrice) / $msrp) * 100)
        }
        $imgObj = $lp.Images | Where-Object { $_.ImagePurpose -in @("BoxArt", "Poster", "TitledHeroArt", "SuperHeroArt") } | Select-Object -First 1
        if (-not $imgObj) { $imgObj = $lp.Images | Select-Object -First 1 }
        $imgUrl = if ($imgObj -and $imgObj.Uri) {
          $u = [string]$imgObj.Uri
          if ($u.StartsWith("//")) { "https:$u" } else { $u }
        } else { "" }

        $pidStr = [string]$p.ProductId
        $storeUrl = if ($isXbox) { "https://www.xbox.com/tr-TR/games/store/-/$pidStr" } else { "https://apps.microsoft.com/detail/$pidStr" }

        $allItems += [PSCustomObject]@{
          id            = $pidStr
          rank          = $rank
          title         = [string]$lp.ProductTitle
          publisher     = if ($lp.PublisherName) { [string]$lp.PublisherName } else { "Microsoft" }
          description   = if ($lp.ShortDescription) { [string]$lp.ShortDescription } elseif ($lp.ProductDescription) { ([string]$lp.ProductDescription).Substring(0, [Math]::Min(240, ([string]$lp.ProductDescription).Length)) } else { "" }
          image         = $imgUrl
          originalPrice = $msrp
          finalPrice    = $listPrice
          originalFmt   = "₺" + $msrp.ToString("N2", [System.Globalization.CultureInfo]::GetCultureInfo("tr-TR"))
          finalFmt      = if ($listPrice -eq 0) { "Ücretsiz" } else { "₺" + $listPrice.ToString("N2", [System.Globalization.CultureInfo]::GetCultureInfo("tr-TR")) }
          discountPct   = [int]$discPct
          isFree        = ($listPrice -eq 0)
          gamePassFree  = $true
          storeUrl      = $storeUrl
        }
        $rank++
      }
    } catch { }
  }

  $deals = @($allItems | Where-Object { $_.discountPct -gt 0 })
  $free = @($allItems | Where-Object { $_.isFree })

  $payload = [PSCustomObject]@{
    source     = if ($isXbox) { "Xbox Store TR (Top 100 Canlı)" } else { "Microsoft Store PC TR (Top 100 Canlı)" }
    updatedAt  = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    usdTryRate = (Get-LiveUsdTryRate)
    all        = $allItems
    deals      = $deals
    free       = $free
  }
  Write-JsonFile -FilePath $cachePath -Data $payload
  $script:memObjCache[$memKey] = $payload
  return $payload
}

function Fetch-RealPlayStationDb {
  param([switch]$Force)

  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $Force -and $script:memObjCache.ContainsKey("ps")) {
    $mc = $script:memObjCache["ps"]
    if (($nowTs - [long]$mc.updatedAt) -lt 900) { return $mc }
  }

  if (-not $Force -and (Test-Path $psCacheFile)) {
    try {
      $cached = [System.IO.File]::ReadAllText($psCacheFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $age = $nowTs - [long]$cached.updatedAt
      if ($age -lt 900 -and $cached.all -and $cached.all.Count -ge 50) {
        $cached | Add-Member -NotePropertyName "usdTryRate" -NotePropertyValue (Get-LiveUsdTryRate) -Force
        $script:memObjCache["ps"] = $cached
        return $cached
      }
    } catch { }
  }

  $headers = @{ "User-Agent" = "Mozilla/5.0" }
  function Convert-PsItem {
    param($Link, [int]$Rank)
    $sku = $Link.default_sku
    $origCents = if ($sku -and $sku.price) { [double]$sku.price } else { 0 }
    $finalCents = $origCents
    $discPct = 0
    $origDisp = if ($sku -and $sku.display_price) { [string]$sku.display_price } else { "Ücretsiz" }
    $finalDisp = $origDisp
    if ($sku -and $sku.rewards -and $sku.rewards.Count -gt 0) {
      $rw = $sku.rewards[0]
      if ($rw.discount) { $discPct = [int]$rw.discount }
      if ($null -ne $rw.price) { $finalCents = [double]$rw.price }
      if ($rw.display_price) { $finalDisp = [string]$rw.display_price }
    }
    $img = if ($Link.images -and $Link.images.Count -gt 0) { [string]$Link.images[0].url } else { "" }
    $pidStr = [string]$Link.id
    return [PSCustomObject]@{
      id            = $pidStr
      rank          = $Rank
      title         = [string]$Link.name
      publisher     = if ($Link.provider_name) { [string]$Link.provider_name } else { "PlayStation" }
      contentType   = if ($Link.game_contentType) { [string]$Link.game_contentType } else { "Oyun" }
      image         = $img
      originalPrice = [Math]::Round($origCents / 100.0, 2)
      finalPrice    = [Math]::Round($finalCents / 100.0, 2)
      originalFmt   = $origDisp
      finalFmt      = if ($finalCents -eq 0) { "Ücretsiz" } else { $finalDisp }
      discountPct   = $discPct
      isFree        = ($finalCents -eq 0)
      storeUrl      = "https://store.playstation.com/tr-tr/product/$pidStr"
    }
  }

  $allItems = @()
  try {
    $ps = Invoke-RestMethod -Uri "https://store.playstation.com/store/api/chihiro/00_09_000/container/TR/tr/999/STORE-MSF75508-FULLGAMES?size=100" -TimeoutSec 10 -Headers $headers
    $r = 1
    foreach ($lnk in $ps.links) {
      if (-not $lnk.id -or -not $lnk.name) { continue }
      $allItems += Convert-PsItem -Link $lnk -Rank $r
      $r++
    }
  } catch { }

  $psPlus = @()
  try {
    $pp = Invoke-RestMethod -Uri "https://store.playstation.com/store/api/chihiro/00_09_000/container/TR/tr/999/STORE-MSF75508-PLUSINSTANTGAME" -TimeoutSec 6 -Headers $headers
    $r = 1
    foreach ($lnk in $pp.links) {
      if (-not $lnk.id -or -not $lnk.name) { continue }
      $psPlus += Convert-PsItem -Link $lnk -Rank $r
      $r++
    }
  } catch { }

  $deals = @($allItems | Where-Object { $_.discountPct -gt 0 })
  $free = @($allItems | Where-Object { $_.isFree })

  $payload = [PSCustomObject]@{
    source     = "PlayStation Store TR (Top 100 Canlı)"
    updatedAt  = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    usdTryRate = (Get-LiveUsdTryRate)
    all        = $allItems
    psPlus     = $psPlus
    deals      = $deals
    free       = $free
  }
  Write-JsonFile -FilePath $psCacheFile -Data $payload
  $script:memObjCache["ps"] = $payload
  return $payload
}

function Fetch-RealGameNews {
  param([switch]$Force)

  $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $Force -and $script:memObjCache.ContainsKey("news")) {
    $mc = $script:memObjCache["news"]
    if (($nowTs - [long]$mc.updatedAt) -lt 900 -and $mc.items -and $mc.items.Count -gt 0) {
      return $mc
    }
  }

  if (-not $Force -and (Test-Path $newsCacheFile)) {
    try {
      $cached = [System.IO.File]::ReadAllText($newsCacheFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      $age = $nowTs - [long]$cached.updatedAt
      if ($age -lt 900 -and $cached.items -and $cached.items.Count -gt 0) {
        $script:memObjCache["news"] = $cached
        return $cached
      }
    } catch { }
  }

  $newsItems = @()
  try {
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
    $rssRaw = $wc.DownloadString("https://www.merlininkazani.com/rss")
    $wc.Dispose()
    $xml = [xml]$rssRaw
    foreach ($it in @($xml.rss.channel.item)) {
      $cat = [string]$it.category
      $link = [string]$it.link
      if ($cat -match "Sinema|Dizi|Teknoloji" -or $link -match "-sinema-") { continue }
      if ($cat -notmatch "Oyun|İnceleme|Espor|Rehber" -and $link -notmatch "-haber-") { continue }

      $title = [System.Net.WebUtility]::HtmlDecode([string]$it.title).Trim()
      $descRaw = if ($it.description -is [string]) { $it.description } elseif ($it.description.'#cdata-section') { [string]$it.description.'#cdata-section' } else { "" }
      $summary = [System.Net.WebUtility]::HtmlDecode(($descRaw -replace "<[^>]+>", " " -replace "\s+", " ")).Trim()
      if ($summary.Length -gt 160) { $summary = $summary.Substring(0, 157).TrimEnd() + "..." }

      $pubStr = [string]$it.pubDate
      $pubShort = ""
      try {
        $dt = [DateTimeOffset]::Parse($pubStr).ToLocalTime()
        $pubShort = $dt.ToString("dd.MM HH:mm")
      } catch {
        $pubShort = $pubStr
      }

      $newsItems += [PSCustomObject]@{
        title    = $title
        link     = $link
        summary  = $summary
        category = if ($cat) { $cat } else { "Oyun Haber" }
        pubDate  = $pubShort
        source   = "Merlin'in Kazanı"
      }
      if ($newsItems.Count -ge 10) { break }
    }
  } catch { }

  if ($newsItems.Count -eq 0 -and (Test-Path $newsCacheFile)) {
    try {
      return ([System.IO.File]::ReadAllText($newsCacheFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json)
    } catch { }
  }

  $payload = [PSCustomObject]@{
    source    = "Merlin'in Kazanı RSS (Canlı)"
    updatedAt = $nowTs
    items     = $newsItems
  }
  if ($newsItems.Count -gt 0) {
    Write-JsonFile -FilePath $newsCacheFile -Data $payload
    $script:memObjCache["news"] = $payload
  }
  return $payload
}

function Send-HttpResponse {
  param(
    [System.Net.Sockets.NetworkStream]$Stream,
    [int]$StatusCode,
    [string]$StatusText,
    [string]$ContentType,
    [byte[]]$BodyBytes,
    [string]$CacheControl = "no-cache",
    [string]$ExtraHeaders = ""
  )
  $outBytes = $BodyBytes
  $encodingHeader = ""
  $isTextLike = ($ContentType -match "^(text/|application/(json|javascript)|image/svg)")
  if ($isTextLike -and $BodyBytes.Length -ge 512 -and "$($script:currentAcceptEncoding)" -match "gzip") {
    $msOut = New-Object System.IO.MemoryStream
    $gz = New-Object System.IO.Compression.GzipStream($msOut, [System.IO.Compression.CompressionLevel]::Fastest, $true)
    $gz.Write($BodyBytes, 0, $BodyBytes.Length)
    $gz.Dispose()
    $compressed = $msOut.ToArray()
    $msOut.Dispose()
    if ($compressed.Length -lt $BodyBytes.Length) {
      $outBytes = $compressed
      $encodingHeader = "Content-Encoding: gzip`r`nVary: Accept-Encoding`r`n"
    }
  }

  $header = "HTTP/1.1 $StatusCode $StatusText`r`n" +
            "Content-Type: $ContentType`r`n" +
            $encodingHeader +
            $ExtraHeaders +
            "Content-Length: $($outBytes.Length)`r`n" +
            "Cache-Control: $CacheControl`r`n" +
            "Connection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($outBytes.Length -gt 0) {
    $Stream.Write($outBytes, 0, $outBytes.Length)
  }
  $Stream.Flush()
}

function Send-Json {
  param(
    [System.Net.Sockets.NetworkStream]$Stream,
    [int]$StatusCode,
    [string]$StatusText,
    [string]$JsonText
  )
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($JsonText)
  Send-HttpResponse -Stream $Stream -StatusCode $StatusCode -StatusText $StatusText -ContentType "application/json; charset=utf-8" -BodyBytes $bytes
}

function Read-HttpRequest {
  param([System.Net.Sockets.NetworkStream]$Stream)

  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 4096
  $headerEnd = -1

  while ($headerEnd -lt 0) {
    $read = $Stream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { return $null }
    $ms.Write($buf, 0, $read)
    $arr = $ms.ToArray()
    $text = [System.Text.Encoding]::ASCII.GetString($arr)
    $headerEnd = $text.IndexOf("`r`n`r`n")
    if ($arr.Length -gt 65536) { break }
  }

  if ($headerEnd -lt 0) { return $null }

  $allBytes = $ms.ToArray()
  $headerText = [System.Text.Encoding]::ASCII.GetString($allBytes, 0, $headerEnd)
  $lines = $headerText -split "`r`n"
  if ($lines.Count -eq 0) { return $null }

  $parts = $lines[0] -split " "
  if ($parts.Count -lt 2) { return $null }

  $method = $parts[0].ToUpperInvariant()
  $rawUrl = $parts[1]
  $urlParts = $rawUrl -split "\?", 2
  $pathOnly = $urlParts[0]
  $queryStr = if ($urlParts.Count -gt 1) { $urlParts[1] } else { "" }

  $headers = @{}
  $contentLength = 0
  for ($i = 1; $i -lt $lines.Count; $i++) {
    $colonIdx = $lines[$i].IndexOf(":")
    if ($colonIdx -gt 0) {
      $k = $lines[$i].Substring(0, $colonIdx).Trim().ToLowerInvariant()
      $v = $lines[$i].Substring($colonIdx + 1).Trim()
      $headers[$k] = $v
      if ($k -eq "content-length") {
        $contentLength = [int]$v
      }
    }
  }

  $bodyStart = $headerEnd + 4
  $alreadyBody = $allBytes.Length - $bodyStart
  while ($alreadyBody -lt $contentLength) {
    $read = $Stream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { break }
    $ms.Write($buf, 0, $read)
    $alreadyBody += $read
  }

  $finalBytes = $ms.ToArray()
  $bodyText = ""
  if ($contentLength -gt 0 -and $finalBytes.Length -ge ($bodyStart + $contentLength)) {
    $bodyText = [System.Text.Encoding]::UTF8.GetString($finalBytes, $bodyStart, $contentLength)
  }

  return @{
    Method  = $method
    Path    = $pathOnly
    Query   = $queryStr
    Headers = $headers
    Body    = $bodyText
  }
}

Ensure-AuthStore
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Port)
$listener.Start()
Write-Host "Server listening on http://0.0.0.0:$Port/ (Local: http://localhost:$Port/)"

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 6000
      $client.SendTimeout = 6000
      $stream = $client.GetStream()
      $req = Read-HttpRequest -Stream $stream
      if ($null -eq $req) { continue }

      $method = $req.Method
      $path = $req.Path
      $script:currentAcceptEncoding = if ($req.Headers.ContainsKey("accept-encoding")) { [string]$req.Headers["accept-encoding"] } else { "" }

      # --- AUTH ROUTES ---
      if ($method -eq "POST" -and $path -eq "/api/auth/register") {
        $p = $req.Body | ConvertFrom-Json
        $uname = ([string]$p.username).Trim().ToLowerInvariant()
        $pwd = [string]$p.password

        if ($uname -notmatch "^[a-z0-9_]{3,24}$") {
          Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"Kullanıcı adı 3-24 karakter (harf, rakam, _) olmalı."}'
          continue
        }
        if ($pwd.Length -lt 4) {
          Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"Şifre en az 4 karakter olmalı."}'
          continue
        }

        $users = @(Read-JsonArray -FilePath $usersFile)
        if ($users | Where-Object { $_.username -eq $uname }) {
          Send-Json -Stream $stream -StatusCode 409 -StatusText "Conflict" -JsonText '{"error":"Bu kullanıcı adı zaten kayıtlı."}'
          continue
        }

        $salt = New-RandomHex -Bytes 16
        $hash = Get-SaltedHash -Password $pwd -Salt $salt
        $newUser = [PSCustomObject]@{
          username  = $uname
          role      = "user"
          salt      = $salt
          hash      = $hash
          createdAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        }
        $users = @($users) + @($newUser)
        Write-JsonFile -FilePath $usersFile -Data $users

        $token = New-RandomHex -Bytes 24
        $sessions = Get-SessionsMap
        $sessions[$token] = @{ username = $uname; createdAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
        Save-SessionsMap -Map $sessions

        $respObj = @{ token = $token; user = @{ username = $uname; role = "user" } } | ConvertTo-Json -Compress
        Send-Json -Stream $stream -StatusCode 201 -StatusText "Created" -JsonText $respObj
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/auth/login") {
        $p = $req.Body | ConvertFrom-Json
        $uname = ([string]$p.username).Trim().ToLowerInvariant()
        $pwd = [string]$p.password

        $users = Read-JsonArray -FilePath $usersFile
        $found = $users | Where-Object { $_.username -eq $uname } | Select-Object -First 1
        if (-not $found) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Kullanıcı adı veya şifre hatalı."}'
          continue
        }

        $checkHash = Get-SaltedHash -Password $pwd -Salt $found.salt
        if ($checkHash -ne $found.hash) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Kullanıcı adı veya şifre hatalı."}'
          continue
        }

        $token = New-RandomHex -Bytes 24
        $sessions = Get-SessionsMap
        $sessions[$token] = @{ username = $found.username; createdAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
        Save-SessionsMap -Map $sessions

        $respObj = @{ token = $token; user = @{ username = $found.username; role = $found.role } } | ConvertTo-Json -Compress
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $respObj
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/auth/me") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Oturum açık değil."}'
          continue
        }
        $respObj = @{ user = @{ username = $me.username; role = $me.role } } | ConvertTo-Json -Compress
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $respObj
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/auth/logout") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if ($me) {
          $sessions = Get-SessionsMap
          $sessions.Remove($me.token)
          Save-SessionsMap -Map $sessions
        }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText '{"ok":true}'
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/auth/password") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $p = $req.Body | ConvertFrom-Json
        $oldPwd = [string]$p.oldPassword
        $newPwd = [string]$p.newPassword
        if ($newPwd.Length -lt 4) {
          Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"Yeni şifre en az 4 karakter olmalı."}'
          continue
        }
        $users = Read-JsonArray -FilePath $usersFile
        $updated = $false
        foreach ($u in $users) {
          if ($u.username -eq $me.username) {
            if ((Get-SaltedHash -Password $oldPwd -Salt $u.salt) -ne $u.hash) {
              Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"Mevcut şifre yanlış."}'
              $updated = $null
              break
            }
            $u.salt = New-RandomHex -Bytes 16
            $u.hash = Get-SaltedHash -Password $newPwd -Salt $u.salt
            $updated = $true
            break
          }
        }
        if ($updated -eq $true) {
          Write-JsonFile -FilePath $usersFile -Data $users
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText '{"ok":true}'
        }
        continue
      }

      # --- ADMIN ROUTES ---
      if ($method -eq "GET" -and $path -eq "/api/admin/users") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me -or $me.role -ne "admin") {
          Send-Json -Stream $stream -StatusCode 403 -StatusText "Forbidden" -JsonText '{"error":"Admin yetkisi gerekli."}'
          continue
        }
        $users = Read-JsonArray -FilePath $usersFile
        $safeUsers = @($users | ForEach-Object {
          [PSCustomObject]@{
            username  = $_.username
            role      = $_.role
            createdAt = $_.createdAt
          }
        })
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (ConvertTo-Json -InputObject $safeUsers -Depth 4)
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/admin/role") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me -or $me.role -ne "admin") {
          Send-Json -Stream $stream -StatusCode 403 -StatusText "Forbidden" -JsonText '{"error":"Admin yetkisi gerekli."}'
          continue
        }
        $p = $req.Body | ConvertFrom-Json
        $target = ([string]$p.username).Trim().ToLowerInvariant()
        $newRole = if ($p.role -eq "admin") { "admin" } else { "user" }
        if ($target -eq "feymen" -or $target -eq $me.username) {
          Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"Ana admin rolü değiştirilemez."}'
          continue
        }
        $users = Read-JsonArray -FilePath $usersFile
        foreach ($u in $users) {
          if ($u.username -eq $target) { $u.role = $newRole }
        }
        Write-JsonFile -FilePath $usersFile -Data $users
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText '{"ok":true}'
        continue
      }

      if ($method -eq "DELETE" -and $path -eq "/api/admin/users") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me -or $me.role -ne "admin") {
          Send-Json -Stream $stream -StatusCode 403 -StatusText "Forbidden" -JsonText '{"error":"Admin yetkisi gerekli."}'
          continue
        }
        $p = $req.Body | ConvertFrom-Json
        $target = ([string]$p.username).Trim().ToLowerInvariant()
        if ($target -eq "feymen" -or $target -eq $me.username) {
          Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"Admin hesabı silinemez."}'
          continue
        }
        $users = @(Read-JsonArray -FilePath $usersFile)
        $filtered = @($users | Where-Object { $_.username -ne $target })
        Write-JsonFile -FilePath $usersFile -Data $filtered
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText '{"ok":true}'
        continue
      }

      # --- STEAMDB REAL API (Auth required) ---
      if ($method -eq "GET" -and $path -eq "/api/steamdb") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($script:memJsonCache.ContainsKey("steamdb") -and ($nowTs - $script:memJsonCache["steamdb"].ts) -lt 900) {
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $script:memJsonCache["steamdb"].json
          continue
        }
        $sdb = Fetch-RealSteamDb
        $jsonStr = ConvertTo-Json -InputObject $sdb -Depth 6 -Compress
        $script:memJsonCache["steamdb"] = @{ ts = $nowTs; json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/steamdb/refresh") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $script:memJsonCache.Remove("steamdb")
        $script:memJsonCache.Remove("home")
        $sdb = Fetch-RealSteamDb -Force
        $jsonStr = ConvertTo-Json -InputObject $sdb -Depth 6 -Compress
        $script:memJsonCache["steamdb"] = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/steam/game") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        if ($req.Query -match "appid=(\d+)") {
          $aid = [int]$Matches[1]
          $detail = Fetch-RealSteamGameDetail -AppId $aid
          if ($detail) {
            Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (ConvertTo-Json -InputObject $detail -Depth 6 -Compress)
          } else {
            Send-Json -Stream $stream -StatusCode 404 -StatusText "Not Found" -JsonText '{"error":"Oyun bulunamadı."}'
          }
        } else {
          Send-Json -Stream $stream -StatusCode 400 -StatusText "Bad Request" -JsonText '{"error":"appid gerekli."}'
        }
        continue
      }

      # --- EPIC GAMES REAL API (Auth required) ---
      if ($method -eq "GET" -and $path -eq "/api/epic") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($script:memJsonCache.ContainsKey("epic") -and ($nowTs - $script:memJsonCache["epic"].ts) -lt 900) {
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $script:memJsonCache["epic"].json
          continue
        }
        $epData = Fetch-RealEpicGames
        $jsonStr = ConvertTo-Json -InputObject $epData -Depth 6 -Compress
        $script:memJsonCache["epic"] = @{ ts = $nowTs; json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/epic/refresh") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $script:memJsonCache.Remove("epic")
        $script:memJsonCache.Remove("home")
        $script:compareCache.Clear()
        $epData = Fetch-RealEpicGames -Force
        $jsonStr = ConvertTo-Json -InputObject $epData -Depth 6 -Compress
        $script:memJsonCache["epic"] = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      # --- XBOX, MICROSOFT & PLAYSTATION REAL APIS ---
      if ($method -eq "GET" -and $path -eq "/api/xbox") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($script:memJsonCache.ContainsKey("xbox") -and ($nowTs - $script:memJsonCache["xbox"].ts) -lt 900) {
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $script:memJsonCache["xbox"].json
          continue
        }
        $xb = Fetch-RealMsStore -StoreType "xbox"
        $jsonStr = ConvertTo-Json -InputObject $xb -Depth 6 -Compress
        $script:memJsonCache["xbox"] = @{ ts = $nowTs; json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/xbox/refresh") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $script:memJsonCache.Remove("xbox")
        $script:memJsonCache.Remove("home")
        $xb = Fetch-RealMsStore -StoreType "xbox" -Force
        $jsonStr = ConvertTo-Json -InputObject $xb -Depth 6 -Compress
        $script:memJsonCache["xbox"] = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/microsoft") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($script:memJsonCache.ContainsKey("microsoft") -and ($nowTs - $script:memJsonCache["microsoft"].ts) -lt 900) {
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $script:memJsonCache["microsoft"].json
          continue
        }
        $ms = Fetch-RealMsStore -StoreType "microsoft"
        $jsonStr = ConvertTo-Json -InputObject $ms -Depth 6 -Compress
        $script:memJsonCache["microsoft"] = @{ ts = $nowTs; json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/microsoft/refresh") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $script:memJsonCache.Remove("microsoft")
        $ms = Fetch-RealMsStore -StoreType "microsoft" -Force
        $jsonStr = ConvertTo-Json -InputObject $ms -Depth 6 -Compress
        $script:memJsonCache["microsoft"] = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/playstation") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        if ($script:memJsonCache.ContainsKey("ps") -and ($nowTs - $script:memJsonCache["ps"].ts) -lt 900) {
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $script:memJsonCache["ps"].json
          continue
        }
        $ps = Fetch-RealPlayStationDb
        $jsonStr = ConvertTo-Json -InputObject $ps -Depth 6 -Compress
        $script:memJsonCache["ps"] = @{ ts = $nowTs; json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/playstation/refresh") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $script:memJsonCache.Remove("ps")
        $script:memJsonCache.Remove("home")
        $ps = Fetch-RealPlayStationDb -Force
        $jsonStr = ConvertTo-Json -InputObject $ps -Depth 6 -Compress
        $script:memJsonCache["ps"] = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); json = $jsonStr }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $jsonStr
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/news") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) { Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'; continue }
        $isForceNews = ($req.Query -match "force=1")
        $news = if ($isForceNews) { Fetch-RealGameNews -Force } else { Fetch-RealGameNews }
        if ($isForceNews) { $script:memJsonCache.Remove("home") }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (ConvertTo-Json -InputObject $news -Depth 6 -Compress)
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/compare") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $qVal = ""
        if ($req.Query -match "q=([^&]+)") {
          $qVal = [System.Uri]::UnescapeDataString(($Matches[1] -replace "\+", " "))
        }
        $epData = Fetch-RealEpicGames
        $rate = Get-LiveUsdTryRate
        $cmp = Compare-GamePrice -Query $qVal -EpicData $epData -Rate $rate
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (ConvertTo-Json -InputObject $cmp -Depth 6 -Compress)
        continue
      }

      if ($method -eq "GET" -and $path -eq "/api/home") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $forceHome = ($req.Query -match "force=1")
        $nowTs = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()

        if (-not $forceHome) {
          if ($script:memJsonCache.ContainsKey("home") -and ($nowTs - $script:memJsonCache["home"].ts) -lt 900) {
            Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $script:memJsonCache["home"].json
            continue
          }
          if (Test-Path $homeCacheFile) {
            try {
              $fi = Get-Item $homeCacheFile
              $ageSec = ([DateTime]::UtcNow - $fi.LastWriteTimeUtc).TotalSeconds
              if ($ageSec -lt 900) {
                $cachedJson = [System.IO.File]::ReadAllText($homeCacheFile, [System.Text.Encoding]::UTF8)
                if (-not [string]::IsNullOrWhiteSpace($cachedJson)) {
                  $script:memJsonCache["home"] = @{ ts = $nowTs; json = $cachedJson }
                  Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $cachedJson
                  continue
                }
              }
            } catch { }
          }
        }

        if ($forceHome) {
          $script:compareCache.Clear()
        }
        $sdb = Fetch-RealSteamDb -Force:$forceHome
        $ep = Fetch-RealEpicGames -Force:$forceHome
        $xb = Fetch-RealMsStore -StoreType "xbox" -Force:$forceHome
        $ps = Fetch-RealPlayStationDb -Force:$forceHome
        $news = Fetch-RealGameNews -Force:$forceHome
        $rate = Get-LiveUsdTryRate

        $featured = @()
        foreach ($fq in @(
          "Red Dead Redemption 2",
          "Cyberpunk 2077",
          "Hogwarts Legacy",
          "Grand Theft Auto V Enhanced",
          "Rise of the Tomb Raider",
          "Dying Light 2 Stay Human"
        )) {
          $c = Compare-GamePrice -Query $fq -EpicData $ep -Rate $rate
          if ($c) { $featured += $c }
        }

        $homePayload = [PSCustomObject]@{
          usdTryRate      = $rate
          featuredCompare = $featured
          steamDeals      = @($sdb.specials | Select-Object -First 8)
          epicDeals       = @($ep.deals | Select-Object -First 8)
          epicGiveaways   = @($ep.giveaways)
          xboxGamePass    = @($xb.all | Select-Object -First 6)
          psPlusGames     = @($ps.psPlus)
          gameNews        = @($news.items | Select-Object -First 8)
          updatedAt       = $nowTs
        }
        $homeJson = ConvertTo-Json -InputObject $homePayload -Depth 6 -Compress
        try { [System.IO.File]::WriteAllText($homeCacheFile, $homeJson, [System.Text.Encoding]::UTF8) } catch { }
        $script:memJsonCache["home"] = @{ ts = $nowTs; json = $homeJson }
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText $homeJson
        continue
      }

      # --- SERVERS API (Auth required) ---
      if ($method -eq "GET" -and $path -eq "/api/servers") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $list = @(Read-JsonArray -FilePath $serversFile)
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (ConvertTo-Json -InputObject $list -Depth 6 -Compress)
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/servers/refresh") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $res = Refresh-LiveServers
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (ConvertTo-Json -InputObject $res -Depth 6)
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/servers") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Sunucu eklemek için giriş yapmalısınız."}'
          continue
        }
        $incoming = $req.Body | ConvertFrom-Json
        $incoming | Add-Member -NotePropertyName "owner" -NotePropertyValue $me.username -Force

        # Query real live status if Minecraft or Source IP:port
        if ($incoming.game -eq "minecraft") {
          $liveMc = Query-MinecraftLive -Address $incoming.ip
          if ($liveMc.ok) {
            $incoming.players = $liveMc.players
            $incoming.maxPlayers = $liveMc.maxPlayers
            $incoming.version = $liveMc.version
            $incoming.map = $liveMc.version
            $incoming.online = $true
            $incoming | Add-Member -NotePropertyName "liveSource" -NotePropertyValue "mcsrvstat" -Force
          }
        } elseif ($incoming.game -eq "gmod" -or $incoming.game -eq "cs2" -or $incoming.game -eq "rust") {
          $liveSrc = Query-SourceA2S -Address $incoming.ip
          if ($liveSrc.ok) {
            $incoming.players = $liveSrc.players
            $incoming.maxPlayers = $liveSrc.maxPlayers
            if ($liveSrc.map) { $incoming.map = $liveSrc.map }
            if ($liveSrc.ping) { $incoming.ping = $liveSrc.ping }
            $incoming.online = $true
            $incoming | Add-Member -NotePropertyName "liveSource" -NotePropertyValue "a2s" -Force
          }
        }

        $list = @(Read-JsonArray -FilePath $serversFile)
        $newList = @($incoming) + @($list)
        Write-JsonFile -FilePath $serversFile -Data $newList
        Send-Json -Stream $stream -StatusCode 201 -StatusText "Created" -JsonText (ConvertTo-Json -InputObject $incoming -Depth 6 -Compress)
        continue
      }

      if ($method -eq "DELETE" -and $path -eq "/api/servers") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Giriş yapmalısınız."}'
          continue
        }
        $p = $req.Body | ConvertFrom-Json
        $targetId = [string]$p.id
        $list = Read-JsonArray -FilePath $serversFile
        $targetSrv = $list | Where-Object { $_.id -eq $targetId } | Select-Object -First 1
        if (-not $targetSrv) {
          Send-Json -Stream $stream -StatusCode 404 -StatusText "Not Found" -JsonText '{"error":"Sunucu bulunamadı."}'
          continue
        }
        if ($me.role -ne "admin" -and $targetSrv.owner -ne $me.username) {
          Send-Json -Stream $stream -StatusCode 403 -StatusText "Forbidden" -JsonText '{"error":"Sadece kendi eklediğiniz sunucuyu silebilirsiniz."}'
          continue
        }
        $filtered = @($list | Where-Object { $_.id -ne $targetId })
        Write-JsonFile -FilePath $serversFile -Data $filtered
        Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText '{"ok":true}'
        continue
      }

      if ($method -eq "POST" -and $path -eq "/api/vote") {
        $me = Get-AuthenticatedUser -Headers $req.Headers
        if (-not $me) {
          Send-Json -Stream $stream -StatusCode 401 -StatusText "Unauthorized" -JsonText '{"error":"Oy vermek için giriş yapmalısınız."}'
          continue
        }
        $payload = $req.Body | ConvertFrom-Json
        $targetId = [string]$payload.id
        $delta = [int]$payload.delta
        if ($delta -ne 1 -and $delta -ne -1) { $delta = 1 }

        $list = Read-JsonArray -FilePath $serversFile
        $updatedVotes = $null
        foreach ($srv in $list) {
          if ($srv.id -eq $targetId) {
            $srv.votes = [Math]::Max(0, ([int]$srv.votes) + $delta)
            $updatedVotes = $srv.votes
            break
          }
        }
        if ($null -ne $updatedVotes) {
          Write-JsonFile -FilePath $serversFile -Data $list
          Send-Json -Stream $stream -StatusCode 200 -StatusText "OK" -JsonText (@{ id = $targetId; votes = $updatedVotes } | ConvertTo-Json -Compress)
        } else {
          Send-Json -Stream $stream -StatusCode 404 -StatusText "Not Found" -JsonText '{"error":"Sunucu bulunamadı."}'
        }
        continue
      }

      # --- STATIC FILES ---
      $relPath = $path.TrimStart("/")
      if ([string]::IsNullOrWhiteSpace($relPath)) { $relPath = "index.html" }

      $safePath = [System.IO.Path]::GetFullPath((Join-Path $rootFull $relPath))
      if (-not $safePath.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $safePath -PathType Leaf)) {
        $notFound = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
        Send-HttpResponse -Stream $stream -StatusCode 404 -StatusText "Not Found" -ContentType "text/plain; charset=utf-8" -BodyBytes $notFound
        continue
      }

      $ext = [System.IO.Path]::GetExtension($safePath).ToLowerInvariant()
      $ctype = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
      $fi = Get-Item $safePath
      $ticks = $fi.LastWriteTimeUtc.Ticks
      $cachedStatic = $script:staticFileCache[$safePath]
      if ($cachedStatic -and $cachedStatic.ticks -eq $ticks) {
        $fileBytes = $cachedStatic.bytes
      } else {
        $fileBytes = [System.IO.File]::ReadAllBytes($safePath)
        $script:staticFileCache[$safePath] = @{ ticks = $ticks; bytes = $fileBytes }
      }
      $cacheHdr = if ($ext -in @(".svg", ".png", ".jpg", ".ico")) { "public, max-age=120" } else { "no-cache" }
      $extraHdr = ""
      if ($ext -in @(".exe", ".zip")) {
        $fname = [System.IO.Path]::GetFileName($safePath)
        $extraHdr = "Content-Disposition: attachment; filename=`"$fname`"`r`n"
      }
      Send-HttpResponse -Stream $stream -StatusCode 200 -StatusText "OK" -ContentType $ctype -BodyBytes $fileBytes -CacheControl $cacheHdr -ExtraHeaders $extraHdr
    } catch {
      Write-Host "Request error: $_"
      try {
        Send-Json -Stream $stream -StatusCode 500 -StatusText "Internal Server Error" -JsonText '{"error":"Sunucu hatası."}'
      } catch { }
    } finally {
      $client.Close()
    }
  }
}
finally {
  $listener.Stop()
}
