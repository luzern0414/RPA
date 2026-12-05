param([switch]$NoBrowser)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path $PSScriptRoot -Parent
$taskService=$taskRoot
$taskNode=Join-Path $taskRoot '.runtime\node\node.exe'
if(!(Test-Path -LiteralPath (Join-Path $taskService 'src\key-service-main.mjs'))){
  $taskResources=Join-Path $taskRoot 'app\resources'
  if(!(Test-Path -LiteralPath $taskResources)){$taskResources=Join-Path $taskRoot 'resources'}
  $taskService=Join-Path $taskResources 'key-service'
  $taskNode=Join-Path $taskResources 'collector\.runtime\node\node.exe'
}
if(!(Test-Path -LiteralPath $taskNode)){$taskNode=(Get-Command node.exe).Source}
$taskConfig=Get-Content -LiteralPath (Join-Path $taskService 'config\key-service.json') -Raw | ConvertFrom-Json
$taskPort=if($env:DEALER_KEY_PORT){$env:DEALER_KEY_PORT}elseif($taskConfig.accountPort){$taskConfig.accountPort}else{$taskConfig.port}
$taskOrigin='http://127.0.0.1:'+$taskPort
$taskData=Join-Path $taskRoot 'data\account-service'
$taskStorage=Join-Path $taskRoot 'luz-storage.ini'
if(Test-Path -LiteralPath $taskStorage){
  $taskDataLine=Get-Content -LiteralPath $taskStorage | Where-Object { $_ -match '^dataDir=' } | Select-Object -First 1
  if($taskDataLine){$taskData=Join-Path $taskDataLine.Substring(8).Trim() 'account-service'}
}
if($env:DEALER_KEY_DATA){$taskData=$env:DEALER_KEY_DATA}
$taskHealthy=$false
try{$taskHealthy=(Invoke-RestMethod -Uri ($taskOrigin+'/health') -TimeoutSec 2).service -eq 'dealer-keys'}catch{}
if(!$taskHealthy){
  New-Item -ItemType Directory -Path $taskData -Force | Out-Null
  if(!$env:DEALER_KEY_DATA){
    $localMarker=Join-Path $taskData 'local-workspace.json'
    if(!(Test-Path -LiteralPath $localMarker)){[IO.File]::WriteAllText($localMarker,'{"version":1}')}
  }
  $env:DEALER_KEY_DATA=$taskData
  $taskEntry=Join-Path $taskService 'src\key-service-main.mjs'
  $taskProcess=Start-Process -FilePath $taskNode -ArgumentList @('"'+$taskEntry+'"') -WorkingDirectory $taskService -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskData 'stdout.log') -RedirectStandardError (Join-Path $taskData 'stderr.log') -PassThru
  for($taskAttempt=0;$taskAttempt -lt 30;$taskAttempt++){
    Start-Sleep -Milliseconds 200
    try{$taskHealthy=(Invoke-RestMethod -Uri ($taskOrigin+'/health') -TimeoutSec 1).service -eq 'dealer-keys';if($taskHealthy){break}}catch{}
    if($taskProcess.HasExited){throw '密钥管理服务未能启动，请检查 data\key-service\stderr.log。'}
  }
  if(!$taskHealthy){throw '密钥管理服务未能就绪。'}
}
if(!$NoBrowser){Start-Process -FilePath (Join-Path $taskRoot 'Dealer.exe') -ArgumentList '--management'}
Write-Output ('Dealer 密钥管理已运行：'+$taskOrigin)
