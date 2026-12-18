using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Downstream")]
[assembly: System.Reflection.AssemblyProduct("Downstream")]
[assembly: System.Reflection.AssemblyVersion("0.9.1.0")]

internal sealed class Tray : ApplicationContext
{
    const string Address = "http://127.0.0.1:8770/";
    const string EventName = @"Local\Downstream.Portable.Open.8770";
    readonly EventWaitHandle reopen;
    readonly Process server = new Process();
    readonly NotifyIcon icon = new NotifyIcon();
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Action<string> openUrl;
    readonly ToolStripItem status, open, quit;
    volatile string message;
    volatile bool portBusy;
    bool started, ready, stopping, disposed;

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            bool first;
            using (var handle = new EventWaitHandle(false, EventResetMode.AutoReset, EventName, out first)) {
                if (!first) { handle.Set(); return; }
                using (var tray = new Tray(handle, url => Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }))) {
                    tray.Start();
                    Application.Run(tray);
                }
            }
        } catch (Exception ex) { Error("Could not start Downstream.\n\n" + ex.Message); }
    }

    internal Tray(EventWaitHandle handle, Action<string> openUrl)
    {
        this.openUrl = openUrl;
        reopen = handle;
        status = menu.Items.Add("Starting local server...");
        status.Enabled = false;
        menu.Items.Add(new ToolStripSeparator());
        open = menu.Items.Add("Open Downstream", null, (s,e) => Open());
        open.Enabled = false;
        menu.Items.Add(new ToolStripSeparator());
        quit = menu.Items.Add("Quit Downstream", null, (s,e) => Quit());
        icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        icon.Text = "Downstream | Starting";
        icon.ContextMenuStrip = menu;
        icon.MouseDoubleClick += (s,e) => { if (e.Button == MouseButtons.Left) Open(); };
        timer.Interval = 200;
        timer.Tick += Tick;
    }

    internal void Start()
    {
        string folder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
        string node = Path.Combine(folder, "node.exe");
        if (!File.Exists(node) || !File.Exists(Path.Combine(folder,"tray-server.cjs")))
            throw new FileNotFoundException("Extract the entire ZIP and keep the app folder beside Downstream.exe.");
        var args = new ProcessStartInfo(node, "tray-server.cjs") {
            WorkingDirectory = folder, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        args.EnvironmentVariables.Remove("NODE_OPTIONS");
        args.EnvironmentVariables.Remove("NODE_PATH");
        server.StartInfo = args;
        server.OutputDataReceived += (s,e) => { if (e.Data != null) message = e.Data; };
        server.ErrorDataReceived += (s,e) => { if (e.Data == "PORT_BUSY") portBusy = true; };
        started = server.Start();
        server.BeginErrorReadLine();
        server.BeginOutputReadLine();
        icon.Visible = true;
        timer.Start();
    }

    static void Error(string text)
    {
        MessageBox.Show(text, "Downstream", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    void Open()
    {
        if (!ready || stopping || server.HasExited) return;
        try { openUrl(Address); }
        catch { Error("Could not open the default browser. Open " + Address + " manually."); }
    }

    void Quit()
    {
        if (stopping) return;
        stopping = true;
        quit.Enabled = open.Enabled = false;
        status.Text = "Stopping local server...";
        icon.Text = "Downstream | Stopping";
        clock.Restart();
        try { server.StandardInput.Close(); } catch (IOException) { }
    }

    void Tick(object sender, EventArgs e)
    {
        if (server.HasExited) {
            timer.Stop();
            server.WaitForExit();
            if (!stopping) Error(portBusy ?
                "Port 8770 is already in use. Close the other copy before starting Downstream." :
                "The local server stopped unexpectedly. Check that you extracted the full ZIP and that your firewall allows loopback access.");
            ExitThread();
            return;
        }
        if (stopping) {
            if (clock.ElapsedMilliseconds > 10000) ExitThread();
            return;
        }
        if (!ready) {
            if (message == "READY") {
                ready = open.Enabled = true;
                status.Text = "Server running  |  127.0.0.1:8770";
                icon.Text = "Downstream | Double-click to open";
                reopen.WaitOne(0);
                Open();
            } else if (clock.ElapsedMilliseconds > 20000) {
                Quit();
                Error("Downstream took too long to start. Check your firewall and try again.");
            }
        } else if (reopen.WaitOne(0)) Open();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !disposed) {
            disposed = true;
            timer.Dispose();
            icon.Visible = false;
            icon.Dispose();
            menu.Dispose();
            if (started && !server.HasExited) {
                try {
                    server.StandardInput.Close();
                    if (!server.WaitForExit(1500)) server.Kill();
                } catch (InvalidOperationException) { }
            }
            server.Dispose();
        }
        base.Dispose(disposing);
    }
}
