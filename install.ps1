# itharbors/agent-tools installer for Windows PowerShell
# Usage:
#   Install all tools + skills:
#     irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex
#   Install specific tool(s) only:
#     & ([scriptblock]::Create((irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1))) -Tools chrome-ctl
param(
  [ValidateSet("chrome-ctl", "desktop-ctl", "computer-use", "term-ctl", "doc-ctl", "media-ctl", "notify-ctl", "desktop-agent-router")]
  [string[]]$Tools = @("chrome-ctl", "desktop-ctl", "computer-use", "term-ctl", "doc-ctl", "media-ctl", "notify-ctl", "desktop-agent-router"),
  [string]$Version = "latest",
  [string]$Repo = "itharbors/agent-tools",
  [switch]$NoSkills
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js (>= 22.6) is required. Install Node.js from https://nodejs.org first."
}

if ([version](node -p "process.versions.node") -lt [version]"22.6.0") {
  throw "Node.js >= 22.6.0 is required."
}

$InstallRoot = Join-Path $HOME ".agent-tools"
$PkgRoot = Join-Path $InstallRoot "packages"
$BinDir = Join-Path $InstallRoot "bin"
New-Item -ItemType Directory -Force -Path $PkgRoot, $BinDir | Out-Null

if ($Version -eq "latest") {
  $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest"
  $Tag = $rel.tag_name
} else {
  $Tag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
}

$BaseUrl = "https://github.com/$Repo/releases/download/$Tag"
$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) "agent-tools-install-$([Guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null

try {
  Write-Host "Installing from $Repo ($Tag) ..."
  $manifest = Join-Path $TmpDir "checksums.txt"
  Invoke-WebRequest -Uri "$BaseUrl/checksums.txt" -OutFile $manifest
  foreach ($pkg in $Tools) {
    $zipName = "$pkg-$Tag.zip"
    $zipPath = Join-Path $TmpDir $zipName
    Write-Host "  -> Downloading $zipName ..."
    Invoke-WebRequest -Uri "$BaseUrl/$zipName" -OutFile $zipPath

    $pattern = '^([a-fA-F0-9]{64})\s+' + [regex]::Escape($zipName) + '$'
    $entries = @(Get-Content -LiteralPath $manifest | Where-Object { $_ -cmatch $pattern })
    if ($entries.Count -ne 1 -or ($entries[0] -split '\s+')[0] -ne (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash) {
      throw "Missing, duplicate or invalid SHA256 for $zipName"
    }
    $extractTmp = Join-Path $TmpDir "ext-$pkg"
    Expand-Archive -Path $zipPath -DestinationPath $extractTmp -Force
    $inner = Get-ChildItem -Path $extractTmp -Directory | Select-Object -First 1
    $dest = Join-Path $PkgRoot $pkg
    if (!$inner -or !(Test-Path -LiteralPath (Join-Path $inner.FullName "SKILL.md"))) { throw "Invalid package $pkg" }
    $backup = $null
    if (Test-Path -LiteralPath $dest) {
      $backup = "$dest.previous-$([Guid]::NewGuid())"
      Move-Item -LiteralPath $dest -Destination $backup
      Write-Host "Previous package: $backup"
    }
    try {
      Move-Item -LiteralPath $inner.FullName -Destination $dest
    } catch {
      if ($backup) { Move-Item -LiteralPath $backup -Destination $dest }
      throw
    }

    $binScript = Join-Path $dest "bin\$pkg"
    if (Test-Path $binScript) {
      $cmdShim = Join-Path $BinDir "$pkg.cmd"
      "@echo off`r`nnode `"%~dp0..\packages\$pkg\bin\$pkg`" %*`r`n" | Set-Content -Path $cmdShim -Encoding ASCII
      Write-Host "     Installed CLI: $cmdShim"
    }

    if ((-not $NoSkills) -and (Test-Path (Join-Path $dest "SKILL.md"))) {
      foreach ($skillBase in @((Join-Path $HOME ".agents\skills"), (Join-Path $HOME ".gemini\config\skills"))) {
        New-Item -ItemType Directory -Force -Path $skillBase | Out-Null
        $skillTarget = Join-Path $skillBase $pkg
        if (Test-Path -LiteralPath $skillTarget) {
          $backupRoot = Join-Path $InstallRoot "skill-backups"
          New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
          $backup = Join-Path $backupRoot "$pkg-$([Guid]::NewGuid())"
          Move-Item -LiteralPath $skillTarget -Destination $backup
          Write-Host "Previous skill: $backup"
        }
        Copy-Item -Recurse -Force -Path $dest -Destination $skillTarget
      }
      Write-Host "     Installed Skill: $pkg"
    }
  }

  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if ($null -eq $userPath) { $userPath = "" }
  if (($userPath -split ";") -notcontains $BinDir) {
    [Environment]::SetEnvironmentVariable("Path", "$BinDir;$userPath", "User")
    $env:Path = "$BinDir;$env:Path"
    Write-Host "Added $BinDir to your User PATH."
  }
  Write-Host "Installation complete ($Tag)!"
} finally {
  if (Test-Path $TmpDir) { Remove-Item -Recurse -Force $TmpDir }
}
