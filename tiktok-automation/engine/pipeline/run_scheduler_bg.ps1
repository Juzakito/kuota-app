# Ejecuta un ciclo del scheduler desigual de Kuota en segundo plano y registra el resultado en Videos_redes/scheduler.log
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
$log = Join-Path $root 'Videos_redes\scheduler.log'
$ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
Add-Content -Path $log -Value "[$ts] === KuotaGrowthScheduler tick ==="
& node engine\pipeline\scheduler.mjs run --auto *>> $log
Add-Content -Path $log -Value "[$ts] exit=$LASTEXITCODE"
