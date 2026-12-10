# Inicia la Oficina Pokémon GBA de Agentes Kuota (http://localhost:4321) si el puerto no está escuchando
$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$listening = Get-NetTCPConnection -LocalPort 4321 -State Listen -ErrorAction SilentlyContinue
if ($listening) { exit 0 }
Set-Location $root
$log = Join-Path $root 'Videos_redes\office.log'
Start-Process -FilePath 'node' -ArgumentList 'office\server.mjs' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $log
