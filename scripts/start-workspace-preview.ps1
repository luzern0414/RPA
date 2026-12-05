param([string]$IsolatedTestDirectory)
$ErrorActionPreference='Stop'
$root=(Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
$env:RPA_HOME=$root
$env:RPA_DATA_DIR=Join-Path $root 'data'
if($IsolatedTestDirectory){
  $target=Get-Item -LiteralPath $IsolatedTestDirectory
  if(!$target.PSIsContainer -or $target.Parent.FullName -ne (Join-Path $root '.cache') -or
    $target.Name -notmatch '^preview-test-[a-f0-9]{32}$' -or
    $target.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
    (Get-ChildItem -LiteralPath $target.FullName -Force | Select-Object -First 1)){throw 'Expected an empty test directory under .cache.'}
  $env:RPA_DATA_DIR=$target.FullName
  $env:RPA_PORT='0'
}else{
  # Never close the active window. The main process also holds the Electron
  # single-instance lock for this exact browser/data directory.
  $connection=Join-Path $env:RPA_DATA_DIR 'connection.json'
  if(Test-Path -LiteralPath $connection){
    $healthy=$null
    try{
      $url=[uri]((Get-Content -Raw -Encoding UTF8 -LiteralPath $connection|ConvertFrom-Json).url)
      if($url.Scheme -eq 'http' -and $url.Host -eq '127.0.0.1'){
        $healthy=Invoke-RestMethod -Uri ($url.GetLeftPart([UriPartial]::Authority)+'/health') -TimeoutSec 2
      }
    }catch{}
    if($healthy.ok){Write-Host ('Dealer '+$healthy.version+' 正在运行。先保存工作并正常关闭窗口，再打开预览版。');exit 2}
  }
}
$env:RPA_TEST_MODE=$null
$env:ELECTRON_RUN_AS_NODE=$null
$exe=Join-Path $root 'node_modules/electron/dist/electron.exe'
if(!(Test-Path -LiteralPath $exe)){throw 'Missing local Electron runtime.'}
$runtime=Join-Path $env:RPA_DATA_DIR 'runtime'
foreach($name in @('temp','appdata','localappdata','logs')){[IO.Directory]::CreateDirectory((Join-Path $runtime $name))|Out-Null}
$env:TEMP=Join-Path $runtime 'temp'
$env:TMP=$env:TEMP
$env:TMPDIR=$env:TEMP
$env:APPDATA=Join-Path $runtime 'appdata'
$env:LOCALAPPDATA=Join-Path $runtime 'localappdata'
$env:ELECTRON_LOG_FILE=Join-Path $runtime 'logs/chromium.log'
# This process is the interactive Dealer window, with no console helper.
Start-Process -FilePath $exe -ArgumentList @('"'+$root+'"') -WorkingDirectory $root -WindowStyle Normal
