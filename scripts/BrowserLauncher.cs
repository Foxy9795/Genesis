using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;

using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Genesis Browser Launcher")]
[assembly: AssemblyProduct("Genesis Creation Engine")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class BrowserLauncher
{
    private const string Address = "http://127.0.0.1:41735/";

    [STAThread]
    private static int Main(string[] arguments)
    {
        bool serveOnly = Array.IndexOf(arguments, "--serve-only") >= 0;
        try
        {
            string root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Game");
            using (var server = new StaticGameServer(Address, root))
            {
                if (serveOnly)
                {
                    using (var finished = new System.Threading.ManualResetEvent(false))
                        finished.WaitOne();
                }
                else
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    using (var window = new LauncherWindow())
                        Application.Run(window);
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            string detail = "Genesis could not start. Extract the whole archive and close any other Genesis launcher.\n\n"
                + error.GetBaseException().Message;
            if (serveOnly) Console.Error.WriteLine(detail);
            else MessageBox.Show(detail, "Genesis", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private sealed class LauncherWindow : Form
    {
        public LauncherWindow()
        {
            Text = "Genesis";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(425, 178);
            Font = new Font("Segoe UI", 10);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            BackColor = Color.FromArgb(20, 29, 41);
            ForeColor = Color.White;

            var heading = new Label {
                Location = new Point(21, 18), Size = new Size(380, 43),
                Text = "Genesis · Browser Edition", Font = new Font("Segoe UI Semibold", 17)
            };
            var detail = new Label {
                Location = new Point(23, 65), Size = new Size(380, 50),
                Text = "The game runs in your browser. Keep this window open while you play."
            };
            var launch = new Button {
                Location = new Point(23, 126), Size = new Size(177, 34),
                Text = "Open game in browser", FlatStyle = FlatStyle.Flat
            };
            var quit = new Button {
                Location = new Point(216, 126), Size = new Size(180, 34),
                Text = "Close launcher", FlatStyle = FlatStyle.Flat
            };
            launch.Click += delegate { OpenBrowser(); };
            quit.Click += delegate { Close(); };
            Controls.AddRange(new Control[] { heading, detail, launch, quit });
            AcceptButton = launch;
            Shown += delegate { OpenBrowser(); };
        }

        private static void OpenBrowser()
        {
            try { Process.Start(new ProcessStartInfo(Address) { UseShellExecute = true }); }
            catch (Exception)
            {
                MessageBox.Show("Open " + Address + " in a browser.", "Genesis",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }
    }

    private sealed class StaticGameServer : IDisposable
    {
        private readonly HttpListener listener = new HttpListener();
        private readonly Dictionary<string, string> files = new Dictionary<string, string>(StringComparer.Ordinal);

        public StaticGameServer(string address, string root)
        {
            if (!File.Exists(Path.Combine(root, "index.html")))
                throw new FileNotFoundException("Game/index.html is missing.");
            foreach (var file in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories))
                files.Add("/" + file.Substring(root.Length + 1).Replace(Path.DirectorySeparatorChar, '/'), file);
            files.Add("/", files["/index.html"]);
            listener.Prefixes.Add(address);
            listener.Start();
            Listen();
        }

        private async Task Listen()
        {
            while (listener.IsListening)
            {
                HttpListenerContext context;
                try { context = await listener.GetContextAsync().ConfigureAwait(false); }
                catch (ObjectDisposedException) { return; }
                catch (HttpListenerException) { if (!listener.IsListening) return; throw; }
                Reply(context);
            }
        }

        private async Task Reply(HttpListenerContext context)
        {
            using (var response = context.Response)
            {
                try
                {
                    string method = context.Request.HttpMethod;
                    if (method != "GET" && method != "HEAD")
                    {
                        response.StatusCode = 405;
                        response.AppendHeader("Allow", "GET, HEAD");
                        return;
                    }
                    if (context.Request.UserHostName != "127.0.0.1:41735")
                    {
                        response.StatusCode = 400;
                        return;
                    }
                    string path = Uri.UnescapeDataString(context.Request.Url.AbsolutePath);
                    string file;
                    if (!files.TryGetValue(path, out file))
                    {
                        response.StatusCode = 404;
                        return;
                    }
                    response.ContentType = MimeType(Path.GetExtension(file));
                    response.Headers["X-Content-Type-Options"] = "nosniff";
                    response.Headers["Cache-Control"] = path.StartsWith("/assets/", StringComparison.Ordinal)
                        ? "public, max-age=31536000, immutable" : "no-cache";
                    using (var source = File.OpenRead(file))
                    {
                        response.ContentLength64 = source.Length;
                        if (method == "GET") await source.CopyToAsync(response.OutputStream).ConfigureAwait(false);
                    }
                }
                catch (IOException) { }
                catch (HttpListenerException) { }
                catch (ObjectDisposedException) { }
            }
        }

        private static string MimeType(string extension)
        {
            switch (extension)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": return "application/json";
                case ".webp": return "image/webp";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".wav": return "audio/wav";
                default: return "application/octet-stream";
            }
        }

        public void Dispose() { listener.Close(); }
    }
}

