// Desert Campaign playtest launcher for Windows.
//
// One file to double-click: the game's web build is packed inside this program. It serves the build on a fixed
// local port (only this computer can reach it) and opens it in a window of its own with the browser Windows already
// has (Microsoft Edge, or Chrome), using a profile folder of its own so saved games stay between runs. When that
// window is closed the program ends.
//
// Built with the C# compiler that comes with Windows (see build-launcher.ps1); nothing is installed.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Launcher
{
    const string Title = "Desert Campaign v0.1.0-playtest";
    // Fixed, so the page's address (and with it the saved games) is the same every time.
    const int Port = 47913;

    static readonly Dictionary<string, byte[]> Files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

    [STAThread]
    static int Main()
    {
        try
        {
            LoadFiles();
            TcpListener listener;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, Port);
                listener.Start();
            }
            catch (SocketException)
            {
                // Most likely the game is already open.
                MessageBox.Show("The game seems to be open already (port " + Port + " is in use). Close the other window first.", Title, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 1;
            }
            var server = new Thread(() => Serve(listener)) { IsBackground = true };
            server.Start();

            string browser = FindBrowser();
            string url = "http://127.0.0.1:" + Port + "/index.html";
            if (browser == null)
            {
                Process.Start(url);
                MessageBox.Show("Microsoft Edge or Google Chrome was not found, so the game opened in your usual browser.\n\nKeep this message open while you play; press OK to stop the game.", Title);
                return 0;
            }
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DesertCampaignPlaytest", "Browser");
            Directory.CreateDirectory(profile);
            var args = "--app=" + url + " --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --disable-features=Translate --window-size=1400,900";
            // For automated testing only: lets a test script drive the game window.
            var debugPort = Environment.GetEnvironmentVariable("DESERT_CAMPAIGN_DEBUG_PORT");
            if (!string.IsNullOrEmpty(debugPort)) args += " --remote-debugging-port=" + debugPort;
            var p = Process.Start(new ProcessStartInfo(browser, args) { UseShellExecute = false });
            p.WaitForExit();
            // A browser may hand the window to a process it already runs with that profile; wait for the profile to close.
            WaitForProfile(profile);
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("The game could not start:\n\n" + e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static void LoadFiles()
    {
        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("game.zip"))
        using (var zip = new ZipArchive(s, ZipArchiveMode.Read))
        {
            foreach (var entry in zip.Entries)
            {
                if (entry.Length == 0 && entry.FullName.EndsWith("/")) continue;
                using (var es = entry.Open())
                using (var ms = new MemoryStream())
                {
                    es.CopyTo(ms);
                    Files["/" + entry.FullName.Replace('\\', '/')] = ms.ToArray();
                }
            }
        }
    }

    static string FindBrowser()
    {
        var candidates = new List<string>();
        foreach (var root in new[] { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) })
        {
            if (string.IsNullOrEmpty(root)) continue;
            candidates.Add(Path.Combine(root, @"Microsoft\Edge\Application\msedge.exe"));
            candidates.Add(Path.Combine(root, @"Google\Chrome\Application\chrome.exe"));
        }
        foreach (var c in candidates) if (File.Exists(c)) return c;
        return null;
    }

    static void WaitForProfile(string profile)
    {
        // The browser process that was started may hand the window to another of its processes and return at once,
        // so wait until no browser process using this profile is left (after giving it time to start).
        bool seen = false;
        for (int i = 0; i < 60 * 60 * 24; i++)
        {
            bool running = BrowserRunning(profile);
            if (running) seen = true;
            else if (seen || i > 30) return;
            Thread.Sleep(1000);
        }
    }

    static bool BrowserRunning(string profile)
    {
        using (var search = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE Name = 'msedge.exe' OR Name = 'chrome.exe'"))
        using (var results = search.Get())
        {
            foreach (ManagementObject o in results)
            {
                var cmd = o["CommandLine"] as string;
                if (cmd != null && cmd.IndexOf(profile, StringComparison.OrdinalIgnoreCase) >= 0) return true;
            }
        }
        return false;
    }

    static void Serve(TcpListener listener)
    {
        while (true)
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); } catch { return; }
            ThreadPool.QueueUserWorkItem(_ => Handle(client));
        }
    }

    static void Handle(TcpClient client)
    {
        try
        {
            using (client)
            using (var stream = client.GetStream())
            {
                var reader = new StreamReader(stream, Encoding.ASCII);
                string requestLine = reader.ReadLine();
                if (requestLine == null) return;
                string line;
                while (!string.IsNullOrEmpty(line = reader.ReadLine())) { }
                var parts = requestLine.Split(' ');
                string path = parts.Length > 1 ? Uri.UnescapeDataString(parts[1].Split('?')[0]) : "/";
                if (path == "/") path = "/index.html";
                byte[] body;
                string status = "200 OK";
                if (!Files.TryGetValue(path, out body))
                {
                    status = "404 Not Found";
                    body = Encoding.UTF8.GetBytes("Not found");
                }
                var head = "HTTP/1.1 " + status + "\r\nContent-Type: " + MimeType(path) + "\r\nContent-Length: " + body.Length + "\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n";
                var h = Encoding.ASCII.GetBytes(head);
                stream.Write(h, 0, h.Length);
                if (parts[0] != "HEAD") stream.Write(body, 0, body.Length);
            }
        }
        catch { }
    }

    static string MimeType(string path)
    {
        switch (Path.GetExtension(path).ToLowerInvariant())
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": return "application/json";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".md": return "text/markdown; charset=utf-8";
            default: return "application/octet-stream";
        }
    }
}
