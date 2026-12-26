<#
.SYNOPSIS
Opens OBS with Stream Light running behind it, or only Stream Light; reuses whatever is already open and never starts a stream, recording or replay buffer.

.PARAMETER AppOnly
Opens Stream Light in the default browser and leaves OBS alone.

.PARAMETER CreateShortcuts
Only creates (or updates) the two desktop shortcuts of this user.

.PARAMETER ObsPath
obs64.exe, when OBS is not in its default folder.

.PARAMETER Console
Prints messages, and the page address instead of opening the browser.
#>
[CmdletBinding()]
param(
    [switch]$AppOnly,
    [switch]$CreateShortcuts,
    [string]$ObsPath = (Join-Path $env:ProgramFiles 'obs-studio\bin\64bit\obs64.exe'),
    [switch]$Console
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Port = 8080
$PageUrl = "http://localhost:$Port/"
$ReadyTimeoutSeconds = 20
$CameraFlag = '--enable-media-stream'
$ServeScript = Join-Path $PSScriptRoot 'serve.py'

function Show-Message {
    param([string]$Text, [ValidateSet('Error', 'Information')][string]$Icon)
    if ($Console) { Write-Host "[$Icon] $Text"; return }
    Add-Type -AssemblyName System.Windows.Forms
    $owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
    [void][System.Windows.Forms.MessageBox]::Show($owner, $Text, 'Stream Light', 'OK', $Icon)
}

function New-DesktopShortcut {
    param([string]$Name, [string]$Description, [string]$Switches, [string]$Icon)
    $path = Join-Path ([Environment]::GetFolderPath('Desktop')) "$Name.lnk"
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
    $shortcut.TargetPath = Join-Path $PSHOME 'powershell.exe'
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" $Switches".TrimEnd()
    $shortcut.WorkingDirectory = $PSScriptRoot
    $shortcut.WindowStyle = 7
    $shortcut.Description = $Description
    if ($Icon) { $shortcut.IconLocation = $Icon }
    $shortcut.Save()
    Write-Host "Acceso directo creado: $path"
}

function Get-PortOwner {
    <# Returns the process listening where http://localhost:8080 would reach it, or nothing. #>
    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Where-Object LocalAddress -In '127.0.0.1', '0.0.0.0', '::1', '::' | Select-Object -First 1
    if ($listener) { Get-Process -Id $listener.OwningProcess }
}

function Get-PageHolder {
    <# Returns the processes with the page open: each page keeps its /events connection for as long as it lives. #>
    Get-NetTCPConnection -RemotePort $Port -State Established -ErrorAction SilentlyContinue |
        Where-Object { $_.RemoteAddress -in '127.0.0.1', '::1' -and $_.OwningProcess -ne $PID } |
        ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue }
}

function Test-AppAnswers {
    try {
        $page = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 3
        return "$($page.Content)".Contains('<title>Stream Light</title>')
    } catch {
        return $false
    }
}

function Find-Python {
    <# Runs each candidate, because Windows ships a python.exe that only opens the Store. #>
    foreach ($command in Get-Command python.exe, py.exe -All -CommandType Application -ErrorAction SilentlyContinue) {
        $probe = Start-Process $command.Source -ArgumentList '-c', 'pass' -WindowStyle Hidden -Wait -PassThru
        if ($probe.ExitCode -eq 0) { return $command.Source }
    }
}

function Confirm-AppRunning {
    <# Returns $true when it had to start serve.py, $false when the app already answered; throws the user's message otherwise. #>
    $owner = Get-PortOwner
    if ($owner) {
        if (Test-AppAnswers) { return $false }
        throw "El puerto $Port lo está usando otro programa ($($owner.ProcessName), PID $($owner.Id)). Ciérralo y vuelve a intentarlo."
    }

    $python = Find-Python
    if (-not $python) { throw 'No se encontró Python. Instala Python 3 para Windows y vuelve a intentarlo.' }
    $server = Start-Process $python -ArgumentList "`"$ServeScript`"" -WorkingDirectory $PSScriptRoot -WindowStyle Minimized -PassThru
    $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $exited = $server.HasExited
        if ((Get-PortOwner) -and (Test-AppAnswers)) { return $true }
        if ($exited) { throw "Stream Light se cerró al arrancar. Para ver el error, ejecuta en PowerShell:`n`npython `"$ServeScript`"" }
        Start-Sleep -Milliseconds 250
    }
    throw "Stream Light no respondió en $ReadyTimeoutSeconds segundos. Cierra su ventana minimizada y vuelve a intentarlo."
}

function Open-Page {
    [void](Confirm-AppRunning)
    if ((Get-PageHolder).ProcessName -contains 'obs64') {
        Show-Message "Stream Light ya está abierto dentro de OBS. No se abre otra vez para no quitarle las teclas ni la cámara.`n`nCierra OBS para verlo en el navegador." Information
        return
    }
    if ($Console) { Write-Host "[Open] $PageUrl" } else { Start-Process $PageUrl }
}

function Open-Obs {
    $obs = Get-CimInstance Win32_Process -Filter "Name='obs64.exe'" | Select-Object -First 1
    if (-not $obs -and -not (Test-Path -LiteralPath $ObsPath)) {
        throw "No se encontró OBS en:`n$ObsPath`n`nInstálalo en su carpeta normal y vuelve a intentarlo."
    }
    $started = Confirm-AppRunning

    $browser = Get-PageHolder | Where-Object ProcessName -NE 'obs64' | Select-Object -First 1
    if ($browser) {
        Show-Message "Stream Light está abierto en el navegador ($($browser.ProcessName)). Cierra esa pestaña: mientras siga abierta, OBS puede quedarse sin cámara." Information
    }

    if (-not $obs) {
        Start-Process $ObsPath -ArgumentList $CameraFlag -WorkingDirectory (Split-Path -Parent $ObsPath)
    } elseif ($obs.CommandLine -and -not $obs.CommandLine.Contains($CameraFlag)) {
        throw 'OBS ya estaba abierto sin permiso para usar la cámara. Ciérralo y vuelve a abrirlo con el acceso directo "OBS con Stream Light".'
    } elseif ($started) {
        Show-Message 'OBS ya estaba abierto antes que Stream Light. Si no ves la imagen, actualiza la fuente "Browser" en OBS.' Information
    }
}

if ($CreateShortcuts) {
    New-DesktopShortcut 'OBS con Stream Light' 'Abre OBS con Stream Light ya encendido' -Icon "$ObsPath,0"
    New-DesktopShortcut 'Stream Light (solo la app)' 'Abre Stream Light en el navegador, sin OBS' '-AppOnly'
    exit 0
}

# A second double click must not race the first one into starting another OBS.
$single = New-Object System.Threading.Mutex($false, 'Local\StreamLightLauncher')
try {
    $owned = $single.WaitOne([TimeSpan]::FromSeconds($ReadyTimeoutSeconds + 10))
} catch [System.Threading.AbandonedMutexException] {
    $owned = $true
}
if (-not $owned) { exit 0 }
try {
    if ($AppOnly) { Open-Page } else { Open-Obs }
} catch {
    Show-Message $_.Exception.Message Error
    exit 1
} finally {
    $single.ReleaseMutex()
}
