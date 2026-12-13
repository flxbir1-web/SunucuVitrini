using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Threading;
using System.Windows.Forms;

namespace SunucuVitriniApp
{
    internal static class Program
    {
        private const int Port = 8765;

        [STAThread]
        private static void Main()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string serverScript = Path.Combine(baseDir, "server.ps1");
            if (!File.Exists(serverScript))
            {
                string desktopProje = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "proje"
                );
                string altScript = Path.Combine(desktopProje, "server.ps1");
                if (File.Exists(altScript))
                {
                    baseDir = desktopProje;
                    serverScript = altScript;
                }
            }
            string appUrl = string.Format("http://localhost:{0}/", Port);

            Process serverProc = null;
            bool startedServerHere = false;

            if (!IsPortOpen("127.0.0.1", Port, 250))
            {
                if (!File.Exists(serverScript))
                {
                    MessageBox.Show(
                        "server.ps1 bulunamadi:\n" + serverScript,
                        "SunucuVitrini",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

                var psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments = string.Format(
                    "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"{0}\" -Port {1}",
                    serverScript,
                    Port
                );
                psi.WorkingDirectory = baseDir;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;

                try
                {
                    serverProc = Process.Start(psi);
                    startedServerHere = true;
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        "Sunucu baslatilamadi:\n" + ex.Message,
                        "SunucuVitrini",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

                bool ready = false;
                for (int i = 0; i < 40; i++)
                {
                    if (IsPortOpen("127.0.0.1", Port, 200))
                    {
                        ready = true;
                        break;
                    }
                    Thread.Sleep(150);
                }

                if (!ready)
                {
                    CleanupServer(serverProc, startedServerHere);
                    MessageBox.Show(
                        "Yerel sunucu zamaninda yanit vermedi.",
                        "SunucuVitrini",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                    return;
                }
            }

            string browserExe = FindChromiumBrowser();
            if (!string.IsNullOrEmpty(browserExe))
            {
                string profileDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "SunucuVitrini",
                    "AppProfile"
                );
                try { Directory.CreateDirectory(profileDir); } catch { }

                var bPsi = new ProcessStartInfo();
                bPsi.FileName = browserExe;
                bPsi.Arguments = string.Format(
                    "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size=1320,860 --no-first-run --disable-features=msEdgeWelcomePage",
                    appUrl,
                    profileDir
                );
                bPsi.UseShellExecute = false;

                try
                {
                    Process appWin = Process.Start(bPsi);
                    if (appWin != null)
                    {
                        appWin.WaitForExit();
                    }
                }
                catch
                {
                    Process.Start(new ProcessStartInfo(appUrl) { UseShellExecute = true });
                }
            }
            else
            {
                Process.Start(new ProcessStartInfo(appUrl) { UseShellExecute = true });
            }

            CleanupServer(serverProc, startedServerHere);
        }

        private static bool IsPortOpen(string host, int port, int timeoutMs)
        {
            try
            {
                using (var client = new TcpClient())
                {
                    IAsyncResult ar = client.BeginConnect(host, port, null, null);
                    bool ok = ar.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(timeoutMs));
                    if (!ok) return false;
                    client.EndConnect(ar);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string FindChromiumBrowser()
        {
            string[] candidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }
            return null;
        }

        private static void CleanupServer(Process proc, bool startedHere)
        {
            if (!startedHere || proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    proc.Kill();
                }
            }
            catch { }
        }
    }
}
