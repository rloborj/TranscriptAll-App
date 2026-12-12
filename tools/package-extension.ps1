# TranscriptAll — monta a extensão do Chrome em dist/ e gera o ZIP do Release.
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File tools\package-extension.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $pkg.version

$stage = Join-Path $root 'dist\extension'
$zip = Join-Path $root "dist\TranscriptAll-$version.zip"

if (Test-Path (Join-Path $root 'dist')) {
    Remove-Item (Join-Path $root 'dist') -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# Arquivos e pastas que compõem o app (nada de servidor/node_modules/ferramentas)
$items = @(
    'index.html',
    'css',
    'js',
    'vendor',
    'assets',
    'extension\manifest.json',
    'extension\background.js',
    'extension\icons'
)
foreach ($item in $items) {
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) {
        Write-Error "Item ausente: $item"
    }
    Copy-Item $src -Destination $stage -Recurse -Force
}

# O manifesto e o service worker já estão na raiz da extensão (copiados acima)

# Validação rápida
foreach ($needed in @('index.html', 'manifest.json', 'background.js', 'js\main.js', 'vendor\transformers\transformers.web.min.js')) {
    if (-not (Test-Path (Join-Path $stage $needed))) {
        Write-Error "Empacotamento incompleto: falta $needed"
    }
}

# .NET em vez de Compress-Archive: este gera entradas com "/" (spec do ZIP),
# enquanto o Compress-Archive do PowerShell 5.1 usa "\" e quebra em outros sistemas.
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stage,
    $zip,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
)

$zipSize = (Get-Item $zip).Length
$stageSize = (Get-ChildItem $stage -Recurse -File | Measure-Object -Property Length -Sum).Sum
Write-Host ("Extensão pronta: {0} ({1:N1} MB) — versão {2}" -f $zip, ($zipSize / 1MB), $version) -ForegroundColor Green
Write-Host ("Pasta para 'Carregar descompactado': {0} ({1:N1} MB)" -f $stage, ($stageSize / 1MB)) -ForegroundColor Green
