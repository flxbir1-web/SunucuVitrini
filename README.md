# SunucuVitrini

Steam DB, Epic Games, Xbox Game Pass, Microsoft Store, PlayStation Store (PS Plus), canlı oyun haberleri ve çok oyunculu oyun sunucularını tek arayüzde toplayan web ve masaüstü uygulaması.

## Özellikler
- **Fiyat Karşılaştırma & Mağazalar:** Steam DB (USD + canlı TL), Epic Games (TL + USD, ücretsiz haftalık oyunlar, DLC), Xbox & Microsoft Store (Game Pass ile ücretsiz gelen oyunlar dahil), PlayStation Store TR (PS Plus ücretsiz oyunlar dahil).
- **Canlı Oyun Sunucuları:** Garry's Mod, Minecraft, CS2 ve Rust için `A2S_INFO` / `mcsrvstat` ile doğrulanan canlı sunucu listesi, mod filtreleri ve oylama sistemi.
- **Canlı Oyun Haberleri:** Güncel Türkçe oyun haberleri akışı.
- **PWA & Masaüstü Uygulaması:** `manifest.json` + `sw.js` ile kurulabilir PWA desteği ve `app-launcher.cs` üzerinden tek tıkla açılan Windows başlatıcı.

## Kurulum & Çalıştırma
```powershell
powershell -ExecutionPolicy Bypass -File .\server.ps1 -Port 8765
```
Ardından tarayıcıdan `http://localhost:8765/` adresini açın.

### Windows `.exe` Derleme (İsteğe Bağlı)
```powershell
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize+ /target:winexe /win32icon:icon.ico /out:SunucuVitrini.exe /r:System.Windows.Forms.dll app-launcher.cs
```
