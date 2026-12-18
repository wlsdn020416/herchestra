<#
.SYNOPSIS
  Install the herchestra skills for Claude Code, Codex and OpenCode (Windows).

.EXAMPLE
  .\install.ps1                 # default install
  .\install.ps1 -FullAccess     # skills + Codex/OpenCode run without approval prompts
  .\install.ps1 -SkipPlugin     # do not register the Claude Code plugin
#>
param(
  [switch]$FullAccess,
  [switch]$SkipPlugin,
  [string]$TargetHome = $HOME
)

$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$skills = Join-Path $repo 'skills'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Note($msg) { Write-Host "    $msg" }

function Copy-Skills($dest) {
  New-Item -ItemType Directory -Force $dest | Out-Null
  foreach ($dir in Get-ChildItem $skills -Directory) {
    $target = Join-Path $dest $dir.Name
    New-Item -ItemType Directory -Force $target | Out-Null
    Copy-Item (Join-Path $dir.FullName '*') $target -Recurse -Force
    Write-Note "$($dir.Name) -> $target"
  }
}

function Backup-File($path) {
  if (Test-Path $path) {
    Copy-Item $path "$path.bak-$stamp"
    Write-Note "backup: $path.bak-$stamp"
  }
}

function Copy-HerchestraTheme($destination, $iconFolder) {
  $target = Join-Path $destination $iconFolder
  New-Item -ItemType Directory -Force $target | Out-Null
  Get-ChildItem -LiteralPath (Join-Path $repo 'herdr\icons\herchestra') -File -Filter '*.svg' |
    Copy-Item -Destination $target -Force
  foreach ($kind in 'layouts', 'themes', 'mods') {
    $target = Join-Path $destination $kind
    New-Item -ItemType Directory -Force $target | Out-Null
    if ($kind -eq 'mods') {
      Get-ChildItem -LiteralPath (Join-Path $repo 'herdr\mods') -Directory -Filter 'herchestra-*' |
        Where-Object { $_.Name -clike 'herchestra-*' } |
        Copy-Item -Destination $target -Recurse -Force
    } else {
      Copy-Item -LiteralPath (Join-Path $repo "herdr\$kind\herchestra.json") -Destination $target -Force
    }
  }
}

# 1. Codex and OpenCode skills
Write-Step 'Codex skills'
Copy-Skills (Join-Path $TargetHome '.codex\skills')
Write-Step 'OpenCode skills'
Copy-Skills (Join-Path $TargetHome '.config\opencode\skills')

# 1a. OpenCode status plugin: lets hc see OpenCode as working/done/blocked (only active inside hc)
Write-Step 'OpenCode status plugin'
$ocPlugin = Join-Path $TargetHome '.config\opencode\plugin'
New-Item -ItemType Directory -Force $ocPlugin | Out-Null
Copy-Item (Join-Path $repo 'opencode-plugin\orch-status.js') $ocPlugin -Force
Write-Note "orch-status.js -> $ocPlugin"

# 1b. Keep the installer inputs alongside the CLI for subsequent herchestra install runs.
Write-Step 'herchestra CLI'
$dest = Join-Path $TargetHome '.herchestra'
$legacy = Join-Path $TargetHome '.herdr-orchestra'
$orchBin = Join-Path $dest 'bin'
New-Item -ItemType Directory -Force $orchBin | Out-Null
# Resolve-Path preserves junctions. Probe directory identity even when Node is absent.
$marker = [IO.Path]::GetRandomFileName()
$probe = Join-Path $orchBin $marker
New-Item -ItemType File -Path $probe | Out-Null
try {
  $sameBin = Test-Path -LiteralPath (Join-Path $repo "bin\$marker")
} finally {
  Remove-Item -LiteralPath $probe -Force
}
if (-not $sameBin) {
  # Recreate lib/ so modules removed in a newer release do not linger.
  $orchLib = Join-Path $orchBin 'lib'
  if (Test-Path -LiteralPath $orchLib) { Remove-Item -LiteralPath $orchLib -Recurse -Force }
  Copy-Item (Join-Path $repo 'bin\*') $orchBin -Recurse -Force
  $destRoles = Join-Path $dest 'roles'
  if (Test-Path -LiteralPath $destRoles) { Remove-Item -LiteralPath $destRoles -Recurse -Force }
  Copy-Item -LiteralPath $PSCommandPath, $skills, (Join-Path $repo 'roles') -Destination $dest -Recurse -Force
  Copy-HerchestraTheme (Join-Path $dest 'herdr') 'icons\herchestra'
  $pluginDir = Join-Path $dest 'opencode-plugin'
  New-Item -ItemType Directory -Force $pluginDir | Out-Null
  Copy-Item (Join-Path $repo 'opencode-plugin\orch-status.js') $pluginDir -Force
}
$oldConfig = Join-Path $legacy 'config.json'
$newConfig = Join-Path $dest 'config.json'
if ((Test-Path -LiteralPath $oldConfig -PathType Leaf) -and !(Test-Path -LiteralPath $newConfig)) {
  Copy-Item -LiteralPath $oldConfig -Destination $newConfig
  Write-Note "Copied $oldConfig to $newConfig"
}
if (Test-Path -LiteralPath $legacy -PathType Container) { Write-Note "$legacy can be removed after you verify the new installation." }
Write-Note "$orchBin (run: node `"$orchBin\herchestra.mjs`" help)"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Note 'warning: node is not on PATH; herchestra needs Node 18+' }

$appHome = $env:HERDR_APP_HOME
if (!$appHome) { $appHome = Join-Path $TargetHome '.config\herdr-app' }
if (Test-Path -LiteralPath $appHome -PathType Container) {
  Copy-HerchestraTheme $appHome 'herchestra-icons'
  Write-Note "Herdr theme installed in $appHome (enable with herchestra theme on)"
} else {
  Write-Note "Herdr theme skipped: no Herdr home at $appHome"
}

# 1c. Codex role profiles (codex -p herchestra-<role>). Only herchestra-* files are written.
if (($TargetHome -eq $HOME) -and $env:CODEX_HOME) { $codexDir = $env:CODEX_HOME } else { $codexDir = Join-Path $TargetHome '.codex' }
if (Get-Command codex -ErrorAction SilentlyContinue) {
  Write-Step 'Codex role profiles'
  New-Item -ItemType Directory -Force $codexDir | Out-Null
  foreach ($profile in Get-ChildItem -LiteralPath (Join-Path $repo 'roles\codex') -File -Filter 'herchestra-*.config.toml' |
      Where-Object { $_.Name -clike 'herchestra-*.config.toml' }) {
    Copy-Item -LiteralPath $profile.FullName -Destination $codexDir -Force
    Write-Note "$($profile.Name) -> $codexDir"
  }
} else {
  Write-Step 'Codex role profiles: skipped (codex not found; run herchestra install again after installing Codex)'
}

# 2. Claude Code plugin
$marketplace = 'wlsdn020416/herchestra'
if ($SkipPlugin -or $TargetHome -ne $HOME) {
  Write-Step 'Claude Code plugin: skipped'
} elseif (Get-Command claude -ErrorAction SilentlyContinue) {
  Write-Step 'Claude Code plugin'
  & claude plugin marketplace add $marketplace
  if ($LASTEXITCODE -ne 0) { Write-Note 'already registered? updating the marketplace instead' }
  & claude plugin marketplace update herchestra
  if ($LASTEXITCODE -ne 0) { Write-Note 'Could not update the herchestra marketplace.' }
  & claude plugin install 'herchestra@herchestra'
  if ($LASTEXITCODE -ne 0) {
    Write-Note 'already installed: updating herchestra@herchestra'
    & claude plugin update 'herchestra@herchestra'
    if ($LASTEXITCODE -ne 0) { Write-Note 'Could not update herchestra@herchestra. Run: claude plugin update herchestra@herchestra' }
  }
  $plugins = & claude plugin list --json
  if ($LASTEXITCODE -eq 0) {
    $flat = ($plugins | Out-String) -replace '\s*\r?\n\s*', ' '
    if ($flat -cmatch '"id"\s*:\s*"herchestra@herchestra"[^}]*"version"\s*:\s*"([^"]*)"') {
      Write-Note "herchestra@herchestra version: $($Matches[1])"
    }
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Note 'Could not check for the legacy Claude Code plugin.'
  } elseif (($plugins -cmatch '"id"\s*:\s*"herchestra@herchestra"') -and
          ($plugins -cmatch '"id"\s*:\s*"herdr-orchestra@herdr-orchestra"')) {
    & claude plugin uninstall 'herdr-orchestra@herdr-orchestra'
    if ($LASTEXITCODE -eq 0) {
      Write-Note 'Uninstalled herdr-orchestra@herdr-orchestra'
      & claude plugin marketplace remove herdr-orchestra
      if ($LASTEXITCODE -eq 0) { Write-Note 'Removed the herdr-orchestra marketplace' }
      else { Write-Note 'Could not remove the herdr-orchestra marketplace.' }
    } else {
      Write-Note 'Could not uninstall herdr-orchestra@herdr-orchestra. Kept its marketplace.'
    }
  }
} else {
  Write-Step 'Claude Code not found: install it, then run'
  Write-Note "claude plugin marketplace add `"$marketplace`""
  Write-Note 'claude plugin install herchestra@herchestra'
}

# 3. Optional: no approval prompts for Codex and OpenCode
if ($FullAccess) {
  Write-Step 'Codex: approval_policy=never, sandbox_mode=danger-full-access'
  $codexCfg = Join-Path $TargetHome '.codex\config.toml'
  New-Item -ItemType Directory -Force (Split-Path $codexCfg) | Out-Null
  $want = [ordered]@{ approval_policy = '"never"'; sandbox_mode = '"danger-full-access"' }
  $lines = New-Object System.Collections.Generic.List[string]
  if (Test-Path $codexCfg) {
    Backup-File $codexCfg
    foreach ($l in [IO.File]::ReadAllLines($codexCfg)) { $lines.Add($l) }
  }
  # top-level keys must come before the first [table]
  $firstTable = $lines.Count
  for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '^\s*\[') { $firstTable = $i; break } }
  foreach ($k in $want.Keys) {
    $found = $false
    for ($i = 0; $i -lt $firstTable; $i++) {
      if ($lines[$i] -match "^\s*$k\s*=") { $lines[$i] = "$k = $($want[$k])"; $found = $true }
    }
    if (-not $found) { $lines.Insert($firstTable, "$k = $($want[$k])"); $firstTable++ }
  }
  [IO.File]::WriteAllText($codexCfg, (($lines -join "`n") + "`n"), $utf8)
  Write-Note $codexCfg

  Write-Step 'OpenCode: permission=allow'
  $ocDir = Join-Path $TargetHome '.config\opencode'
  New-Item -ItemType Directory -Force $ocDir | Out-Null
  $ocCfg = Join-Path $ocDir 'opencode.jsonc'
  if (-not (Test-Path $ocCfg) -and (Test-Path (Join-Path $ocDir 'opencode.json'))) { $ocCfg = Join-Path $ocDir 'opencode.json' }
  $fresh = "{`n  `"`$schema`": `"https://opencode.ai/config.json`",`n  `"permission`": `"allow`"`n}`n"
  if (-not (Test-Path $ocCfg)) {
    [IO.File]::WriteAllText($ocCfg, $fresh, $utf8)
  } else {
    $text = [IO.File]::ReadAllText($ocCfg)
    if ($text -match '^\s*\{\s*\}\s*$') {
      Backup-File $ocCfg
      [IO.File]::WriteAllText($ocCfg, $fresh, $utf8)
    } elseif ($text -match '"permission"\s*:\s*"[a-z]+"') {
      Backup-File $ocCfg
      $text = [regex]::Replace($text, '"permission"\s*:\s*"[a-z]+"', '"permission": "allow"')
      [IO.File]::WriteAllText($ocCfg, $text, $utf8)
    } elseif ($text -match '"permission"') {
      Write-Note "permission is already an object in $ocCfg. Not changed: set it to `"allow`" by hand."
    } else {
      Backup-File $ocCfg
      $text = ([regex]'\{').Replace($text, "{`n  `"permission`": `"allow`",", 1)
      [IO.File]::WriteAllText($ocCfg, $text, $utf8)
    }
  }
  Write-Note $ocCfg
  Write-Note 'OpenCode 2.x uses a different format: "permissions": [{ "action": "*", "resource": "*", "effect": "allow" }]'
}

Write-Step 'Done. Restart running Claude Code, Codex and OpenCode sessions to load the changes.'
