using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
internal static class StudioLauncher {
    [STAThread] private static int Main() {
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string runtime = Path.Combine(root, @"runtime\python\pythonw.exe");
            string script = Path.Combine(root, @"app\studio.py");
            if (!File.Exists(runtime) || !File.Exists(script)) throw new Exception("Conservez le programme avec son dossier runtime et ses fichiers app.");
            ProcessStartInfo start = new ProcessStartInfo(runtime, "\"" + script + "\"");
            start.WorkingDirectory = root;
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.EnvironmentVariables.Remove("PYTHONPATH");
            start.EnvironmentVariables.Remove("PYTHONHOME");
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            Process.Start(start);
            return 0;
        } catch (Exception error) {
            MessageBox.Show(error.Message, "Le Dragon Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
