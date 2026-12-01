# Stages everything the installer ships besides the Electron app itself:
#   gateway\  - FreeLLMAPI server (compiled), dashboard, and only the server's
#               production dependencies, copied from the tested dev install
#   node\     - the Node runtime the gateway (and its native SQLite module) runs on
#   freebuff\ - the Freebuff CLI package
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File build\stage.ps1
$ErrorActionPreference = 'Stop'
$root  = Split-Path $PSScriptRoot -Parent
$src   = Join-Path $root 'freellmapi'
$stage = Join-Path $PSScriptRoot 'stage'

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$gw = New-Item -ItemType Directory -Force (Join-Path $stage 'gateway')

Write-Host 'Building FreeLLMAPI…'
Push-Location $src
npm run build -w server | Out-Null
npm run build -w client | Out-Null
Pop-Location

Write-Host 'Copying server and dashboard…'
Copy-Item (Join-Path $src 'package.json') $gw
Copy-Item (Join-Path $src 'LICENSE') (Join-Path $gw 'LICENSE-FreeLLMAPI.txt')   # MIT: keep the notice
New-Item -ItemType Directory -Force "$gw\server", "$gw\client" | Out-Null
Copy-Item (Join-Path $src 'server\package.json') "$gw\server"
Copy-Item (Join-Path $src 'server\dist') "$gw\server\dist" -Recurse
Copy-Item (Join-Path $src 'client\dist') "$gw\client\dist" -Recurse
# Type declarations and source maps aren't needed at runtime.
Get-ChildItem "$gw\server\dist" -Recurse -Include *.d.ts, *.map | Remove-Item -Force

Write-Host 'Collecting production dependencies…'
Push-Location $src
$paths = npm ls --omit=dev -w server --parseable --all 2>$null | Sort-Object -Unique
Pop-Location
$count = 0
foreach ($p in $paths) {
  # Keep anything inside a node_modules folder (root-level or nested, e.g.
  # server\node_modules\zod); skip the workspace roots themselves.
  if (-not $p.StartsWith($src, [StringComparison]::OrdinalIgnoreCase) -or $p -notmatch '\\node_modules\\') { continue }
  $item = Get-Item -LiteralPath $p -Force
  if ($item.LinkType) { continue }                                                      # workspace symlinks
  $rel = $p.Substring($src.Length + 1)
  $dest = Join-Path $gw $rel
  if (Test-Path $dest) { continue }
  New-Item -ItemType Directory -Force (Split-Path $dest -Parent) | Out-Null
  # Copy the package without its nested node_modules (those are listed separately).
  robocopy $p $dest /E /XD node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
  $count++
}
Write-Host "  $count packages"

Write-Host 'Bundling Node runtime…'
New-Item -ItemType Directory -Force "$stage\node" | Out-Null
Copy-Item (Get-Command node).Source "$stage\node\node.exe"

Write-Host 'Bundling Freebuff…'
$fb = Join-Path $env:APPDATA 'npm\node_modules\freebuff'
if (-not (Test-Path $fb)) { npm install -g freebuff | Out-Null }
robocopy $fb "$stage\freebuff" /E /NFL /NDL /NJH /NJS /NP | Out-Null

Write-Host 'Smoke test: starting staged gateway…'
$tmp = Join-Path $env:TEMP ("fls-smoke-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $tmp | Out-Null
"ENCRYPTION_KEY=$(-join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Max 16) }))`nPORT=3099`nHOST=127.0.0.1" | Out-File -Encoding ascii "$tmp\.env"
$env:FREEAPI_ENV_PATH = "$tmp\.env"; $env:FREEAPI_DB_PATH = "$tmp\freeapi.db"; $env:CLIENT_DIST = "$gw\client\dist"; $env:NODE_ENV = 'production'
$env:PORT = '3099'; $env:HOST = '127.0.0.1'
$p = Start-Process "$stage\node\node.exe" -ArgumentList "`"$gw\server\dist\index.js`"" -WorkingDirectory "$gw\server" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$tmp\out.log" -RedirectStandardError "$tmp\err.log"
$ok = $false
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 500
  try { Invoke-WebRequest http://127.0.0.1:3099/ -UseBasicParsing -TimeoutSec 2 | Out-Null; $ok = $true; break } catch { if ($_.Exception.Response) { $ok = $true; break } }
}
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
if (-not $ok) { Get-Content "$tmp\err.log" -Tail 30; throw 'Staged gateway failed to start.' }
Write-Host '  staged gateway OK'

$size = (Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("Staged {0:N0} MB at {1}" -f $size, $stage)
