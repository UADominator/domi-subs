using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.VisualBasic.FileIO;
using Microsoft.Win32;

/// The exe that the user gets, with the Electron app as a zip inside.
/// Outside an installed folder it updates the installed copy, or installs itself when there is none. Inside one it unpacks the app once per build and starts it: an update only replaces this exe.
///
///   <folder>\domi-subs.exe   this file
///   <folder>\app\<build>\    the unpacked app
///   <folder>\data\           all data of the user
static class Launcher
{
    public const string Name = "Domi subs";
    /// The "name" in package.json, for files and folders.
    public const string FileName = "domi-subs";
    const string InstalledFrom = "--installed-from", UninstallSwitch = "--uninstall", UpdateSwitch = "--update";
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Name;

    static readonly string Self = Assembly.GetExecutingAssembly().Location;
    static readonly string Here = Path.GetDirectoryName(Self);
    static readonly string AppDir = Path.Combine(Here, "app");
    static readonly string DataDir = Path.Combine(Here, "data");
    /// Made by the installer in "app". Other programs have folders named "app" and "data" too.
    const string Marker = FileName + ".txt";
    /// "1.0.0-1a2b3c4d", see Build.Id. An unfinished or an old build has an ending.
    static readonly Regex BuildName = new Regex(@"-[0-9a-f]{8}(\.part)?(\.old)?$");

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            if (!IsInstalled(Here))
            {
                string previous = PreviousFolder();
                if (previous != null && IsInstalled(previous))
                {
                    // The app starts its update at the end of its own exit.
                    if (args.Contains(UpdateSwitch))
                        for (int i = 0; i < 100 && IsRunning(previous); i++) Thread.Sleep(100);
                    Update(previous, false, false);
                }
                else Application.Run(new InstallForm());
                return;
            }
            if (args.Length == 1 && args[0] == UninstallSwitch) { Application.Run(new UninstallForm()); return; }
            bool installed = args.Length == 2 && args[0] == InstalledFrom;
            Start(installed ? new string[0] : args);
            if (installed) DeleteInstaller(args[1]);
        }
        catch (Exception e) { ShowError(e.Message); }
    }

    /// Versions without the marker file are known by the folders of their builds.
    public static bool IsInstalled(string folder)
    {
        string app = Path.Combine(folder, "app");
        return Directory.Exists(app) && (File.Exists(Path.Combine(app, Marker)) || Builds(app).Any());
    }

    static void WriteMarker(string app)
    {
        File.WriteAllText(Path.Combine(app, Marker), "Installed by " + Name);
    }

    static IEnumerable<string> Builds(string app)
    {
        return Directory.GetDirectories(app).Where(dir => BuildName.IsMatch(Path.GetFileName(dir)));
    }

    public static void ShowError(string text)
    {
        MessageBox.Show(text, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    static void Start(string[] files)
    {
        string runtime = Path.Combine(AppDir, Build.Id);
        // Two quick double clicks must not unpack into the same folder.
        using (var mutex = new Mutex(false, "DomiSubsLauncher"))
        {
            try { mutex.WaitOne(); } catch (AbandonedMutexException) { }
            try
            {
                if (!Directory.Exists(runtime)) Application.Run(new UnpackForm(runtime));
                if (!Directory.Exists(runtime)) return;
                Register();
                string arguments = string.Join(" ", new[] { "--user-data-dir=" + DataDir }.Concat(files).Select(a => "\"" + a + "\""));
                var info = new ProcessStartInfo(Path.Combine(runtime, FileName + ".exe"), arguments);
                info.UseShellExecute = false;
                info.WorkingDirectory = Here;
                info.EnvironmentVariables["DOMI_LAUNCHER"] = Self;
                Process.Start(info);
                foreach (string dir in Builds(AppDir))
                    if (dir != runtime) TryDeleteUnused(dir);
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    /// Windows refuses to rename a folder with a running program, so an old version that still runs stays whole.
    static bool TryDeleteUnused(string dir)
    {
        string old = dir.EndsWith(".old") ? dir : dir + ".old";
        try
        {
            if (old != dir) Directory.Move(dir, old);
            Directory.Delete(old, true);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return !Directory.Exists(dir);
    }

    public static void Unpack(string runtime, Action<int> onProgress)
    {
        string part = runtime + ".part";
        if (Directory.Exists(part)) Directory.Delete(part, true);
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
        using (var zip = new ZipArchive(payload))
        {
            long total = zip.Entries.Sum(e => e.Length), done = 0;
            foreach (ZipArchiveEntry entry in zip.Entries)
            {
                string path = Path.GetFullPath(Path.Combine(part, entry.FullName));
                if (entry.FullName.EndsWith("/")) { Directory.CreateDirectory(path); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                entry.ExtractToFile(path);
                done += entry.Length;
                onProgress((int)(done * 100 / total));
            }
        }
        Directory.Move(part, runtime);
    }

    public static string PreviousFolder()
    {
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(UninstallKey))
            return key == null ? null : key.GetValue("InstallLocation") as string;
    }

    /// A folder with files of other programs gets a subfolder, because uninstall deletes "app" and "data".
    public static string OwnFolder(string folder)
    {
        folder = Path.GetFullPath(folder.Trim());
        // This exe can be the installer itself.
        bool free = !Directory.Exists(folder) || Directory.EnumerateFileSystemEntries(folder)
            .All(path => string.Equals(Path.GetFileName(path), FileName + ".exe", StringComparison.OrdinalIgnoreCase));
        // An uninstall can leave the data.
        bool hasOnlyData = File.Exists(Path.Combine(folder, "data", "Local State")) && !Directory.Exists(Path.Combine(folder, "app"));
        bool ours = IsInstalled(folder) || hasOnlyData;
        return free || ours ? folder : Path.Combine(folder, FileName);
    }

    public static void Install(string folder, bool desktop, bool startMenu)
    {
        Directory.CreateDirectory(Path.Combine(folder, "app"));
        WriteMarker(Path.Combine(folder, "app"));
        Directory.CreateDirectory(Path.Combine(folder, "data"));
        string target = Path.Combine(folder, FileName + ".exe");
        bool inPlace = string.Equals(target, Self, StringComparison.OrdinalIgnoreCase);
        if (!inPlace) File.Copy(Self, target, true);
        if (desktop) CreateShortcut(Environment.SpecialFolder.DesktopDirectory, target);
        if (startMenu) CreateShortcut(Environment.SpecialFolder.Programs, target);
        Process.Start(new ProcessStartInfo(target, inPlace ? "" : InstalledFrom + " \"" + Self + "\"") { UseShellExecute = false });
    }

    /// Only a newer version replaces the installed one.
    public static void Update(string folder, bool desktop, bool startMenu)
    {
        string target = Path.Combine(folder, FileName + ".exe");
        if (File.Exists(target))
        {
            Version installed = AssemblyName.GetAssemblyName(target).Version, own = Assembly.GetExecutingAssembly().GetName().Version;
            if (own <= installed)
            {
                string text = own == installed
                    ? "Версію " + own.ToString(3) + " уже встановлено."
                    : "Уже встановлено новішу версію " + installed.ToString(3) + ". Цей файл має версію " + own.ToString(3) + ".";
                text += " Зараз відкриється встановлена програма.";
                MessageBox.Show(text, Name, MessageBoxButtons.OK, MessageBoxIcon.Information);
                Process.Start(new ProcessStartInfo(target) { UseShellExecute = false });
                return;
            }
        }
        // While the old version runs, the new one would only bring its window to the front and exit.
        while (IsRunning(folder))
        {
            string text = Name + " зараз працює. Щоб оновити програму, закрийте її й спробуйте ще раз.";
            if (MessageBox.Show(text, Name, MessageBoxButtons.RetryCancel, MessageBoxIcon.Information) != DialogResult.Retry) return;
        }
        Install(folder, desktop, startMenu);
    }

    /// Windows refuses to open the exe of a running program for writing.
    static bool IsRunning(string folder)
    {
        foreach (string exe in Builds(Path.Combine(folder, "app")).Select(dir => Path.Combine(dir, FileName + ".exe")).Where(File.Exists))
        {
            try { File.Open(exe, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite).Dispose(); }
            catch (IOException) { return true; }
        }
        return false;
    }

    /// Windows locks the file until the installer exits.
    static void DeleteInstaller(string path)
    {
        if (string.Equals(path, Self, StringComparison.OrdinalIgnoreCase)) return;
        for (int i = 0; i < 50; i++)
        {
            try { File.Delete(path); return; }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            Thread.Sleep(200);
        }
    }

    static string ShortcutPath(Environment.SpecialFolder place)
    {
        return Path.Combine(Environment.GetFolderPath(place), Name + ".lnk");
    }

    static void CreateShortcut(Environment.SpecialFolder place, string target)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(ShortcutPath(place));
        link.TargetPath = target;
        link.WorkingDirectory = Path.GetDirectoryName(target);
        link.Save();
    }

    /// At every start: the exe can be replaced and the folder can be moved.
    static void Register()
    {
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            key.SetValue("DisplayName", Name);
            key.SetValue("DisplayVersion", Build.Version);
            key.SetValue("Publisher", "Dominator");
            key.SetValue("DisplayIcon", Self);
            key.SetValue("InstallLocation", Here);
            key.SetValue("UninstallString", "\"" + Self + "\" " + UninstallSwitch);
            key.SetValue("NoModify", 1);
            key.SetValue("NoRepair", 1);
        }
    }

    /// False when the app is still running.
    public static bool Uninstall(bool withData)
    {
        // An old install is known only by its builds, and they go first.
        WriteMarker(AppDir);
        if (!Builds(AppDir).All(TryDeleteUnused)) return false;
        // "app" goes last: while it is there, a failed uninstall can start again.
        if (withData && Directory.Exists(DataDir)) FileSystem.DeleteDirectory(DataDir, UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
        Directory.Delete(AppDir, true);
        File.Delete(ShortcutPath(Environment.SpecialFolder.DesktopDirectory));
        File.Delete(ShortcutPath(Environment.SpecialFolder.Programs));
        Registry.CurrentUser.DeleteSubKey(UninstallKey, false);
        // A running exe cannot delete itself. "rmdir" without switches removes the folder only when it is empty.
        Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & del \"" + Self + "\" & rmdir \"" + Here + "\"")
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath()
        });
        return true;
    }
}

abstract class DarkForm : Form
{
    protected static readonly Color Control = Color.FromArgb(0x2a, 0x2d, 0x35), Accent = Color.FromArgb(0x4f, 0x8c, 0xff);

    protected DarkForm(string title, int width, int height)
    {
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(width, height);
        Text = title;
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        Font = new Font("Segoe UI", 10);
        BackColor = Color.FromArgb(0x17, 0x18, 0x1c);
        ForeColor = Color.FromArgb(0xe6, 0xe8, 0xee);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
    }

    protected T Add<T>(T control, int x, int y, int width, int height) where T : Control
    {
        control.SetBounds(x, y, width, height);
        Controls.Add(control);
        return control;
    }

    protected Button AddButton(string text, Color color, int x, int y, int width)
    {
        var button = Add(new Button { Text = text, BackColor = color, FlatStyle = FlatStyle.Flat }, x, y, width, 32);
        button.FlatAppearance.BorderSize = 0;
        return button;
    }
}

class InstallForm : DarkForm
{
    readonly TextBox folder;
    readonly CheckBox desktop, startMenu;

    public InstallForm() : base("Встановлення " + Launcher.Name, 480, 210)
    {
        Add(new Label { Text = "Папка для встановлення:" }, 20, 18, 440, 24);
        folder = Add(new TextBox { BackColor = Control, ForeColor = ForeColor, BorderStyle = BorderStyle.FixedSingle }, 20, 48, 330, 28);
        folder.Text = Launcher.PreviousFolder() ?? Path.Combine(Path.GetPathRoot(Application.ExecutablePath), Launcher.FileName);
        AddButton("Огляд…", Control, 360, 45, 100).Click += (s, e) => Browse();
        desktop = Add(new CheckBox { Text = "Створити ярлик на робочому столі", Checked = true }, 20, 88, 440, 26);
        startMenu = Add(new CheckBox { Text = "Додати до меню «Пуск»", Checked = true }, 20, 116, 440, 26);
        Button install = AddButton("Встановити", Accent, 330, 160, 130);
        install.Click += (s, e) => Install();
        AcceptButton = install;
        ResumeLayout();
    }

    void Browse()
    {
        using (var dialog = new FolderBrowserDialog { Description = "Виберіть папку для встановлення " + Launcher.Name + "." })
            if (dialog.ShowDialog(this) == DialogResult.OK) folder.Text = Launcher.OwnFolder(dialog.SelectedPath);
    }

    void Install()
    {
        UseWaitCursor = true;
        try
        {
            folder.Text = Launcher.OwnFolder(folder.Text);
            if (Launcher.IsInstalled(folder.Text)) Launcher.Update(folder.Text, desktop.Checked, startMenu.Checked);
            else Launcher.Install(folder.Text, desktop.Checked, startMenu.Checked);
            Close();
        }
        catch (UnauthorizedAccessException) { Launcher.ShowError("Немає дозволу на запис у цю папку. Виберіть іншу."); }
        catch (Exception e) { Launcher.ShowError(e.Message); }
        finally { UseWaitCursor = false; }
    }
}

class UninstallForm : DarkForm
{
    public UninstallForm() : base("Видалення " + Launcher.Name, 480, 170)
    {
        Add(new Label { Text = "Видалити " + Launcher.Name + " з цього комп’ютера?" }, 20, 18, 440, 24);
        var withData = Add(new CheckBox { Text = "Також видалити налаштування, чати, фрагменти й резервні копії" }, 20, 48, 440, 26);
        Add(new Label { Text = "Файли субтитрів поруч із відео не видаляються.", ForeColor = Color.FromArgb(0x9a, 0xa1, 0xb0) }, 20, 80, 440, 24);
        Button uninstall = AddButton("Видалити", Accent, 220, 120, 115), cancel = AddButton("Скасувати", Control, 345, 120, 115);
        uninstall.Click += (s, e) =>
        {
            try
            {
                if (Launcher.Uninstall(withData.Checked)) Close();
                else Launcher.ShowError(Launcher.Name + " зараз працює. Закрийте програму й спробуйте ще раз.");
            }
            catch (Exception ex) { Launcher.ShowError(ex.Message); }
        };
        cancel.Click += (s, e) => Close();
        CancelButton = cancel;
        ResumeLayout();
    }
}

class UnpackForm : DarkForm
{
    bool busy = true;

    public UnpackForm(string runtime) : base(Launcher.Name, 380, 90)
    {
        Add(new Label { Text = "Підготовка до запуску…" }, 20, 16, 340, 24);
        var bar = Add(new ProgressBar(), 20, 48, 340, 18);
        ResumeLayout();
        FormClosing += (s, e) => e.Cancel = busy;
        Shown += (s, e) => new Thread(() =>
        {
            string error = null;
            try { Launcher.Unpack(runtime, percent => { if (percent != bar.Value) Invoke((Action)(() => bar.Value = percent)); }); }
            catch (Exception ex) { error = ex.Message; }
            Invoke((Action)(() =>
            {
                busy = false;
                if (error != null) Launcher.ShowError(error);
                Close();
            }));
        }).Start();
    }
}
