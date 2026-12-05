param([switch]$LocalOnly,[switch]$Stage)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path $PSScriptRoot -Parent
if([IO.Path]::GetFullPath($taskRoot).TrimEnd('\') -ne 'D:\Codes\RPA' -and [IO.Path]::GetPathRoot($taskRoot) -ne 'E:\'){throw 'Use D:\Codes\RPA or E drive.'}
$env:TEMP=Join-Path $taskRoot 'data\runtime\temp'
$env:TMP=$env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
Push-Location $taskRoot
try {
  $taskPackage=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $taskRoot 'package.json') | ConvertFrom-Json
  $launcherRoot=$taskRoot
  if($Stage){
    $launcherRoot=Join-Path $taskRoot ('.cache/dealer-stage-'+$taskPackage.version)
    if(Test-Path -LiteralPath $launcherRoot){throw 'Candidate directory already exists. Review it before building again.'}
    node scripts/run.mjs dist --stage
  }else{node scripts/run.mjs dist}
  if($LASTEXITCODE -ne 0){throw 'Application packaging failed'}
  $taskProduct=$taskPackage.build.productName
  $taskExe=Join-Path $launcherRoot ("release\win-unpacked\"+$taskProduct+".exe")
  $taskResourceEditor=Join-Path $taskRoot 'node_modules\electron-winstaller\vendor\rcedit.exe'
  # This bundled resource editor requires ASCII input file names.
  $taskStampDir=Join-Path $env:TEMP ('brand-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $taskStampDir | Out-Null
  Push-Location $taskStampDir
  try {
    Copy-Item -LiteralPath $taskExe -Destination 'workbench.exe'
    Copy-Item -LiteralPath (Join-Path $taskRoot 'ui\brand.ico') -Destination 'brand.ico'
    & $taskResourceEditor 'workbench.exe' --set-icon 'brand.ico' --set-file-version $taskPackage.version --set-product-version $taskPackage.version --set-version-string ProductName $taskProduct --set-version-string FileDescription $taskProduct --set-version-string OriginalFilename ($taskProduct+'.exe')
    if($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath 'workbench.exe').VersionInfo.ProductName -ne $taskProduct){throw 'Windows application branding failed'}
    Copy-Item -LiteralPath 'workbench.exe' -Destination $taskExe -Force
  } finally {
    Pop-Location
    foreach($taskName in @('workbench.exe','brand.ico')){
      $taskFile=Join-Path $taskStampDir $taskName
      if(Test-Path -LiteralPath $taskFile){Remove-Item -LiteralPath $taskFile -Force}
    }
    Remove-Item -LiteralPath $taskStampDir
  }
  $taskCompiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  & $taskCompiler /nologo /target:winexe /codepage:65001 /reference:System.Windows.Forms.dll "/win32icon:$taskRoot\ui\brand.ico" "/out:$launcherRoot\$taskProduct.exe" "$PSScriptRoot\launcher.cs"
  if($LASTEXITCODE -ne 0){throw 'Launcher compilation failed'}
  if(-not $LocalOnly -and -not $Stage){
    python -B -X utf8 "$PSScriptRoot\package-directory.py"
    if($LASTEXITCODE -ne 0){throw 'Distribution archive verification failed'}
  }
  Write-Output "Ready: $launcherRoot\Dealer.exe"
} finally {Pop-Location}
