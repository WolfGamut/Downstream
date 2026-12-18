// Compile into a disposable copy of the extracted ZIP. Substitute only the browser open callback.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

class TraySmoke
{
    [STAThread]
    static void Main()
    {
        bool first;
        using (var handle = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Downstream.Portable.Open.8770", out first)) {
            if (!first) throw new Exception("A portable instance is already open.");
            string exe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Downstream.exe");
            var type = Assembly.LoadFrom(exe).GetType("Tray",true);
            const BindingFlags flags = BindingFlags.NonPublic | BindingFlags.Instance;
            int opened = 0;
            string failure = null;
            var watch = Stopwatch.StartNew();
            Action<string> callback = url => {
                using (var http = new WebClient()) {
                    http.Proxy = null;
                    if (url != "http://127.0.0.1:8770/" ||
                        !http.DownloadString(url).Contains("BETA 0.9.1") ||
                        !http.DownloadString(url+"app.js").Contains("app/tools/") ||
                        !http.DownloadString(url+"api/encoder").Contains("\"missing\":true"))
                        failure = "Incorrect localhost response";
                }
                Console.WriteLine("Open request " + (++opened) + " verified " + url);
            };
            var args = new object[] {handle,callback};
            using (var tray = (ApplicationContext)Activator.CreateInstance(type,flags,null,args,null))
            using (var timer = new System.Windows.Forms.Timer()) {
                type.GetMethod("Start",flags).Invoke(tray,null);
                var server = (Process)type.GetField("server",flags).GetValue(tray);
                var icon = (NotifyIcon)type.GetField("icon",flags).GetValue(tray);
                if (!icon.Visible || icon.Icon == null || server.StartInfo.CreateNoWindow == false ||
                    !server.MainModule.FileName.Equals(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"app","node.exe"),StringComparison.OrdinalIgnoreCase))
                    throw new Exception("Wrong runtime or tray configuration");
                var menu = icon.ContextMenuStrip.Items;
                int stage = 0;
                timer.Interval = 150;
                timer.Tick += (s,e) => {
                    if (watch.ElapsedMilliseconds > 12000) {
                        failure = "Tray timed out at stage " + stage;
                        tray.ExitThread();
                    } else if (stage == 0 && opened == 1) {
                        stage++;
                        Console.WriteLine(menu[0].Text);
                        menu[2].PerformClick();
                    } else if (stage == 1 && opened == 2) {
                        stage++;
                        using (var second = Process.Start(new ProcessStartInfo(exe) {UseShellExecute=false,CreateNoWindow=true})) {
                            if (!second.WaitForExit(4000) || second.ExitCode != 0) failure = "Second launch failed";
                        }
                    } else if (stage == 2 && opened == 3) {
                        stage++;
                        Console.WriteLine(menu[4].Text);
                        menu[4].PerformClick();
                    }
                };
                timer.Start();
                Application.Run(tray);
                if (failure != null || stage != 3) throw new Exception(failure ?? "Missing open request");
            }
            var listener = new TcpListener(IPAddress.Loopback,8770);
            listener.Start();
            listener.Stop();
            Console.WriteLine("Quit released port 8770.");
        }
    }
}
