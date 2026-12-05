using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("Dealer")]
[assembly: AssemblyProduct("Dealer")]
[assembly: AssemblyFileVersion("0.16.34.0")]
[assembly: AssemblyVersion("0.16.34.0")]

internal static class Launcher {
  [STAThread] private static int Main(string[] args) {
    try {
      string folder=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
      string home=folder;
      if(folder.Equals(@"D:\Codes\RPA",StringComparison.OrdinalIgnoreCase)||folder.StartsWith(@"D:\Codes\RPA\",StringComparison.OrdinalIgnoreCase))home=@"D:\Codes\RPA";
      if(!home.Equals(@"D:\Codes\RPA",StringComparison.OrdinalIgnoreCase)&&!home.StartsWith(@"E:\",StringComparison.OrdinalIgnoreCase))
        throw new Exception("请将完整程序文件夹放在 D:\\Codes\\RPA 或 E 盘，再打开 Dealer.exe。");
      string exe=Path.Combine(folder,@"app\Dealer.exe");
      if(!File.Exists(exe))exe=Path.Combine(folder,@"release\win-unpacked\Dealer.exe");
      if(!File.Exists(exe))throw new Exception("找不到内置浏览器程序，请完整解压程序包，不能只复制一个 EXE。");
      string data=Path.Combine(home,"data"),runtime=Path.Combine(data,"runtime");
      string temp=Path.Combine(runtime,"temp"),appData=Path.Combine(runtime,"appdata"),localData=Path.Combine(runtime,"localappdata"),logs=Path.Combine(runtime,"logs");
      foreach(string dir in new[]{temp,appData,localData,logs})Directory.CreateDirectory(dir);
      var start=new ProcessStartInfo(exe){UseShellExecute=false,WorkingDirectory=folder,CreateNoWindow=true};
      if(Array.IndexOf(args,"--management")>=0)start.Arguments="--management";
      else if(Array.IndexOf(args,"--web-collection")>=0)start.Arguments="--web-collection";
      start.EnvironmentVariables["RPA_HOME"]=home;
      start.EnvironmentVariables["RPA_DATA_DIR"]=data;
      start.EnvironmentVariables["TEMP"]=temp;start.EnvironmentVariables["TMP"]=temp;start.EnvironmentVariables["TMPDIR"]=temp;
      start.EnvironmentVariables["APPDATA"]=appData;start.EnvironmentVariables["LOCALAPPDATA"]=localData;
      start.EnvironmentVariables["ELECTRON_LOG_FILE"]=Path.Combine(logs,"chromium.log");
      start.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
      Process.Start(start);
      return 0;
    } catch(Exception e){MessageBox.Show(e.Message,"Dealer",MessageBoxButtons.OK,MessageBoxIcon.Information);return 1;}
  }
}
