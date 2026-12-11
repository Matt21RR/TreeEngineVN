# Prepara el entorno de desarrollo de TreeEngineVN en Windows.
#   .\setup.ps1              revisa e instala lo que falte (pregunta antes)
#   .\setup.ps1 --yes        instala sin preguntar
#   .\setup.ps1 --check      solo revisa
# Si PowerShell bloquea el script, usa setup.cmd (mismo uso).
#
# Este script solo garantiza que Go exista; el resto lo hace cmd/devsetup.
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
    if ($args -contains "--check") {
        Write-Host "[FALTA] Go no esta instalado (ejecuta setup sin --check para instalarlo)."
        exit 1
    }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Host "Go no esta instalado y no hay winget. Instala Go desde https://go.dev/dl/ y vuelve a ejecutar."
        exit 1
    }
    Write-Host "Instalando Go con winget..."
    winget install -e --id GoLang.Go --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
    Update-SessionPath
    if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
        $default = Join-Path $env:ProgramFiles "Go\bin"
        if (Test-Path (Join-Path $default "go.exe")) { $env:Path = "$default;$env:Path" }
    }
    if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
        Write-Host "Go se instalo pero no aparece en el PATH. Abre una terminal nueva y vuelve a ejecutar."
        exit 1
    }
}

# Se compila y se ejecuta el binario (go run no siempre propaga el codigo de salida).
$bin = Join-Path ([IO.Path]::GetTempPath()) "treeengine-devsetup-$PID.exe"
go build -o $bin ./cmd/devsetup
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
try {
    & $bin @args
    $code = $LASTEXITCODE
} finally {
    Remove-Item -Force $bin -ErrorAction SilentlyContinue
}
exit $code
