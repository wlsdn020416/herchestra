#!/usr/bin/env sh
# Install the herchestra skills for Claude Code, Codex and OpenCode (macOS / Linux).
#   ./install.sh                 default install
#   ./install.sh --full-access   skills + Codex/OpenCode run without approval prompts
#   ./install.sh --skip-plugin   do not register the Claude Code plugin
# TARGET_HOME=/some/dir ./install.sh   install into another home (plugin step skipped)
set -eu

FULL=0
SKIP_PLUGIN=0
for arg in "$@"; do
  case "$arg" in
    --full-access) FULL=1 ;;
    --skip-plugin) SKIP_PLUGIN=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

REPO=$(cd "$(dirname "$0")" && pwd)
TARGET_HOME=${TARGET_HOME:-$HOME}
STAMP=$(date +%Y%m%d-%H%M%S)

step() { printf '==> %s\n' "$1"; }
note() { printf '    %s\n' "$1"; }

copy_skills() {
  mkdir -p "$1"
  for dir in "$REPO"/skills/*/; do
    name=$(basename "$dir")
    mkdir -p "$1/$name"
    cp -R "$dir". "$1/$name/"
    note "$name -> $1/$name"
  done
}

backup() { if [ -f "$1" ]; then cp "$1" "$1.bak-$STAMP"; note "backup: $1.bak-$STAMP"; fi; }

copy_theme() {
  mkdir -p "$1/layouts" "$1/themes" "$1/mods" "$1/$2"
  cp "$REPO"/herdr/icons/herchestra/*.svg "$1/$2/"
  for kind in layouts themes; do
    cp "$REPO/herdr/$kind/herchestra.json" "$1/$kind/"
  done
  for mod in "$REPO"/herdr/mods/herchestra-*; do
    [ -d "$mod" ] || continue
    cp -R "$mod" "$1/mods/"
  done
}

# 1. Codex and OpenCode skills
step 'Codex skills';    copy_skills "$TARGET_HOME/.codex/skills"
step 'OpenCode skills'; copy_skills "$TARGET_HOME/.config/opencode/skills"

# 1a. OpenCode status plugin: lets hc see OpenCode as working/done/blocked (only active inside hc)
step 'OpenCode status plugin'
mkdir -p "$TARGET_HOME/.config/opencode/plugin"
cp "$REPO/opencode-plugin/orch-status.js" "$TARGET_HOME/.config/opencode/plugin/"
note "orch-status.js -> $TARGET_HOME/.config/opencode/plugin"

# 1b. Keep the installer inputs alongside the CLI for subsequent herchestra install runs.
step 'herchestra CLI'
DEST="$TARGET_HOME/.herchestra"
LEGACY="$TARGET_HOME/.herdr-orchestra"
ORCH_BIN="$DEST/bin"
mkdir -p "$ORCH_BIN"
if [ "$(cd "$DEST" && pwd -P)" != "$(cd "$REPO" && pwd -P)" ]; then
  # Recreate lib/ so modules removed in a newer release do not linger.
  rm -rf "${ORCH_BIN:?}/lib"
  cp -R "$REPO"/bin/. "$ORCH_BIN/"
  copy_theme "$DEST/herdr" icons/herchestra
  rm -rf "${DEST:?}/roles"
  cp -R "$REPO/install.sh" "$REPO/skills" "$REPO/roles" "$DEST/"
  mkdir -p "$DEST/opencode-plugin"
  cp "$REPO/opencode-plugin/orch-status.js" "$DEST/opencode-plugin/"
fi
chmod +x "$ORCH_BIN/herchestra" "$ORCH_BIN/herchestra.mjs" "$ORCH_BIN/orch" "$ORCH_BIN/orch.mjs"
if [ -f "$LEGACY/config.json" ] && [ ! -e "$DEST/config.json" ]; then
  cp "$LEGACY/config.json" "$DEST/config.json"
  note "Copied $LEGACY/config.json to $DEST/config.json"
fi
if [ -d "$LEGACY" ]; then note "$LEGACY can be removed after you verify the new installation."; fi
note "$ORCH_BIN (run: node \"$ORCH_BIN/herchestra.mjs\" help, or add $ORCH_BIN to PATH)"
command -v node >/dev/null 2>&1 || note 'warning: node is not on PATH; herchestra needs Node 18+'

app_home=${HERDR_APP_HOME:-$TARGET_HOME/.config/herdr-app}
if [ -d "$app_home" ]; then
  copy_theme "$app_home" herchestra-icons
  note "Herdr theme installed in $app_home (enable with herchestra theme on)"
else
  note "Herdr theme skipped: no Herdr home at $app_home"
fi

# 1c. Codex role profiles (codex -p herchestra-<role>). Only herchestra-* files are written.
if [ "$TARGET_HOME" = "$HOME" ] && [ -n "${CODEX_HOME:-}" ]; then CODEX_DIR=$CODEX_HOME; else CODEX_DIR=$TARGET_HOME/.codex; fi
if command -v codex >/dev/null 2>&1; then
  step 'Codex role profiles'
  mkdir -p "$CODEX_DIR"
  for profile in "$REPO"/roles/codex/herchestra-*.config.toml; do
    [ -f "$profile" ] || continue
    cp "$profile" "$CODEX_DIR/"
    note "$(basename "$profile") -> $CODEX_DIR"
  done
else
  step 'Codex role profiles: skipped (codex not found; run herchestra install again after installing Codex)'
fi

# 2. Claude Code plugin
MARKETPLACE=wlsdn020416/herchestra
if [ "$SKIP_PLUGIN" = 1 ] || [ "$TARGET_HOME" != "$HOME" ]; then
  step 'Claude Code plugin: skipped'
elif command -v claude >/dev/null 2>&1; then
  step 'Claude Code plugin'
  claude plugin marketplace add "$MARKETPLACE" || note 'already registered? updating the marketplace instead'
  claude plugin marketplace update herchestra || note 'Could not update the herchestra marketplace.'
  if ! claude plugin install herchestra@herchestra; then
    note 'already installed: updating herchestra@herchestra'
    claude plugin update herchestra@herchestra || note 'Could not update herchestra@herchestra. Run: claude plugin update herchestra@herchestra'
  fi
  # Same as install.ps1: print the version when the list succeeds, and remove the legacy
  # plugin only from a successful list.
  if plugins=$(claude plugin list --json); then
    version=$(printf '%s' "$plugins" | tr -d '\n' | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"herchestra@herchestra"[^}]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
    if [ -n "$version" ]; then note "herchestra@herchestra version: $version"; fi
    list_ok=1
  else
    note 'Could not check for the legacy Claude Code plugin.'
    list_ok=0
  fi
  if [ "$list_ok" = 1 ] && printf '%s\n' "$plugins" | grep -Eq '"id"[[:space:]]*:[[:space:]]*"herchestra@herchestra"' &&
       printf '%s\n' "$plugins" | grep -Eq '"id"[[:space:]]*:[[:space:]]*"herdr-orchestra@herdr-orchestra"'; then
    if claude plugin uninstall herdr-orchestra@herdr-orchestra; then
      note 'Uninstalled herdr-orchestra@herdr-orchestra'
      if claude plugin marketplace remove herdr-orchestra; then
        note 'Removed the herdr-orchestra marketplace'
      else
        note 'Could not remove the herdr-orchestra marketplace.'
      fi
    else
      note 'Could not uninstall herdr-orchestra@herdr-orchestra. Kept its marketplace.'
    fi
  fi
else
  step 'Claude Code not found: install it, then run'
  note "claude plugin marketplace add \"$MARKETPLACE\""
  note 'claude plugin install herchestra@herchestra'
fi

# 3. Optional: no approval prompts for Codex and OpenCode
if [ "$FULL" = 1 ]; then
  step 'Codex: approval_policy=never, sandbox_mode=danger-full-access'
  CFG="$TARGET_HOME/.codex/config.toml"
  mkdir -p "$(dirname "$CFG")"
  [ -f "$CFG" ] || : > "$CFG"
  backup "$CFG"
  # replace or insert both keys before the first [table]
  awk '
    BEGIN { want["approval_policy"]="\"never\""; want["sandbox_mode"]="\"danger-full-access\"" }
    !intable && /^[ \t]*\[/ { for (k in want) if (!(k in done)) print k " = " want[k]; intable=1 }
    !intable { for (k in want) if ($0 ~ "^[ \t]*" k "[ \t]*=") { print k " = " want[k]; done[k]=1; next } }
    { print }
    END { if (!intable) for (k in want) if (!(k in done)) print k " = " want[k] }
  ' "$CFG" > "$CFG.tmp" && cat "$CFG.tmp" > "$CFG" && rm -f "$CFG.tmp"
  note "$CFG"

  step 'OpenCode: permission=allow'
  OCDIR="$TARGET_HOME/.config/opencode"
  mkdir -p "$OCDIR"
  OC="$OCDIR/opencode.jsonc"
  if [ ! -f "$OC" ] && [ -f "$OCDIR/opencode.json" ]; then OC="$OCDIR/opencode.json"; fi
  FRESH='{
  "$schema": "https://opencode.ai/config.json",
  "permission": "allow"
}'
  if [ ! -f "$OC" ]; then
    printf '%s\n' "$FRESH" > "$OC"
  elif tr -d ' \t\r\n' < "$OC" | grep -qx '{}'; then
    backup "$OC"; printf '%s\n' "$FRESH" > "$OC"
  elif grep -Eq '"permission"[[:space:]]*:[[:space:]]*"[a-z]+"' "$OC"; then
    backup "$OC"
    sed -E 's/"permission"[[:space:]]*:[[:space:]]*"[a-z]+"/"permission": "allow"/' "$OC" > "$OC.tmp" && cat "$OC.tmp" > "$OC" && rm -f "$OC.tmp"
  elif grep -q '"permission"' "$OC"; then
    note "permission is already an object in $OC. Not changed: set it to \"allow\" by hand."
  else
    backup "$OC"
    awk '!done && /\{/ { sub(/\{/, "{\n  \"permission\": \"allow\","); done=1 } { print }' "$OC" > "$OC.tmp" && cat "$OC.tmp" > "$OC" && rm -f "$OC.tmp"
  fi
  note "$OC"
  note 'OpenCode 2.x uses a different format: "permissions": [{ "action": "*", "resource": "*", "effect": "allow" }]'
fi

step 'Done. Restart running Claude Code, Codex and OpenCode sessions to load the changes.'
