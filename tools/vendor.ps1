# TranscriptAll — recria a pasta vendor/ a partir do node_modules.
# Uso: npm install && npm run vendor
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$nm = Join-Path $root 'node_modules'

$needed = @(
    '@huggingface\transformers',
    'onnxruntime-web',
    'onnxruntime-common'
)
foreach ($pkg in $needed) {
    if (-not (Test-Path (Join-Path $nm $pkg))) {
        Write-Error "Dependência ausente: $pkg — execute 'npm install' primeiro."
    }
}

# 1) Transformers.js (build ESM para navegador)
$tf = Join-Path $nm '@huggingface\transformers'
New-Item -ItemType Directory -Force -Path (Join-Path $root 'vendor\transformers') | Out-Null
Copy-Item (Join-Path $tf 'dist\transformers.web.min.js') (Join-Path $root 'vendor\transformers\') -Force
Copy-Item (Join-Path $tf 'LICENSE') (Join-Path $root 'vendor\transformers\LICENSE') -Force

# 1.1) Troca os imports "bare" por caminhos relativos — dispensa o import map,
#      que seria bloqueado pela Content Security Policy da extensão do Chrome
#      (script-src 'self' não permite scripts inline).
$webMin = Join-Path $root 'vendor\transformers\transformers.web.min.js'
$text = [System.IO.File]::ReadAllText($webMin)
$text = $text.Replace('from"onnxruntime-web/webgpu"', 'from"../ort/ort.webgpu.bundle.min.mjs"')
$text = $text.Replace('from"onnxruntime-common"', 'from"../ort-common/index.js"')
[System.IO.File]::WriteAllText($webMin, $text, (New-Object System.Text.UTF8Encoding($false)))

# 2) ONNX Runtime Web (bundle WebGPU + binários WASM asyncify)
$ort = Join-Path $nm 'onnxruntime-web'
New-Item -ItemType Directory -Force -Path (Join-Path $root 'vendor\ort') | Out-Null
Copy-Item (Join-Path $ort 'dist\ort.webgpu.bundle.min.mjs') (Join-Path $root 'vendor\ort\') -Force
Copy-Item (Join-Path $ort 'dist\ort-wasm-simd-threaded.asyncify.mjs') (Join-Path $root 'vendor\ort\') -Force
Copy-Item (Join-Path $ort 'dist\ort-wasm-simd-threaded.asyncify.wasm') (Join-Path $root 'vendor\ort\') -Force

# 3) ONNX Runtime Common (módulos ESM compartilhados; evita duplicidade de classes Tensor)
$orc = Join-Path $nm 'onnxruntime-common'
New-Item -ItemType Directory -Force -Path (Join-Path $root 'vendor\ort-common') | Out-Null
Copy-Item (Join-Path $orc 'dist\esm\*') (Join-Path $root 'vendor\ort-common\') -Recurse -Force

$total = (Get-ChildItem (Join-Path $root 'vendor') -Recurse -File | Measure-Object -Property Length -Sum).Sum
Write-Host ("vendor/ atualizado com sucesso ({0:N1} MB)." -f ($total / 1MB)) -ForegroundColor Green
