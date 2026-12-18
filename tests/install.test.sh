#!/bin/sh
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
scratch=$(mktemp -d "$repo/tests/.install-XXXXXX")
trap 'rm -rf "$scratch"' 0
trap 'exit 1' HUP INT TERM

unset HERDR_APP_HOME
mkdir "$scratch/source"
cp -R "$repo/install.sh" "$repo/bin" "$repo/skills" "$repo/roles" "$repo/opencode-plugin" "$scratch/source/"
repo="$scratch/source"
src="$repo/herdr"
mkdir -p "$src/icons/herchestra" "$src/icons/other"
echo violin > "$src/icons/herchestra/violin.svg"
echo unrelated > "$src/icons/other/other.svg"
mkdir -p "$src/layouts" "$src/themes" "$src/mods/herchestra-test" "$src/mods/other" "$src/art"
echo new > "$src/layouts/herchestra.json"
echo new > "$src/themes/herchestra.json"
echo new > "$src/mods/herchestra-test/main.js"
echo unrelated > "$src/layouts/main.json"
echo unrelated > "$src/themes/main.json"
echo unrelated > "$src/mods/other/main.js"
echo unrelated > "$src/preview.png"
echo unrelated > "$src/RECIPE.md"

check_backup() {
  original=$1
  expected=$2
  set -- "$original".bak-*
  test "$#" -eq 1 && cmp "$expected" "$1"
}

check_install() {
  home=$scratch/$1-$2
  mkdir "$home"
  # Simulate an older install with a stale module in bin/lib.
  mkdir -p "$home/.herchestra/bin/lib"
  echo 'stale' > "$home/.herchestra/bin/lib/stale-from-previous-install.mjs"
  codex=$home/.codex/config.toml
  opencode=$home/.config/opencode/opencode.jsonc
  if [ "$1" = existing ]; then
    mkdir -p "$home/.herdr-orchestra"
    echo '{"legacy":true}' > "$home/.herdr-orchestra/config.json"
    if [ "$2" = full-access ]; then
      echo '{"keep":true}' > "$home/.herchestra/config.json"
    fi
    mkdir -p "$(dirname "$codex")" "$(dirname "$opencode")"
    cat > "$codex" <<'EOF'
# Keep this comment
model = "example"
approval_policy = "on-request"

[table]
enabled = true
EOF
    cat > "$opencode" <<'EOF'
{
  // Keep this comment
  "model": "example/model",
  "permission": "ask"
}
EOF
    cp "$codex" "$home/codex.before"
    cp "$opencode" "$home/opencode.before"
  fi

  if [ "$2" = full-access ]; then
    TARGET_HOME=$home sh "$repo/install.sh" --skip-plugin --full-access
  else
    TARGET_HOME=$home sh "$repo/install.sh" --skip-plugin
  fi

  diff -r "$repo/skills" "$home/.codex/skills"
  diff -r "$repo/skills" "$home/.config/opencode/skills"
  diff -r "$repo/bin" "$home/.herchestra/bin"
  diff -r "$repo/roles" "$home/.herchestra/roles"
  test ! -e "$home/.herchestra/bin/lib/stale-from-previous-install.mjs"
  if [ "$1" = existing ]; then
    grep -Fx '{"legacy":true}' "$home/.herdr-orchestra/config.json"
    if [ "$2" = full-access ]; then
      grep -Fx '{"keep":true}' "$home/.herchestra/config.json"
    else
      cmp "$home/.herdr-orchestra/config.json" "$home/.herchestra/config.json"
    fi
  else
    test ! -e "$home/.herchestra/config.json"
  fi
  if [ -d "$repo/bin/lib" ]; then
    test -d "$home/.herchestra/bin/lib"
    for module in "$repo"/bin/lib/*.mjs; do
      [ -e "$module" ] || continue
      test -f "$home/.herchestra/bin/lib/$(basename "$module")"
    done
  fi

  if [ "$2" = full-access ]; then
    # Require exactly one of each key, both before the first TOML table.
    awk '
      /^[[:space:]]*\[/ { table = 1 }
      /^[[:space:]]*approval_policy[[:space:]]*=/ {
        if (table || $0 != "approval_policy = \"never\"") exit 1
        approval++
      }
      /^[[:space:]]*sandbox_mode[[:space:]]*=/ {
        if (table || $0 != "sandbox_mode = \"danger-full-access\"") exit 1
        sandbox++
      }
      END { if (approval != 1 || sandbox != 1) exit 1 }
    ' "$codex"
    grep -Fx '  "permission": "allow"' "$opencode"
    if [ "$1" = existing ]; then
      sed '/^approval_policy = /d' "$home/codex.before" > "$home/codex.expected"
      sed '/^approval_policy = /d; /^sandbox_mode = /d' "$codex" > "$home/codex.actual"
      diff "$home/codex.expected" "$home/codex.actual"
      sed '/^  "permission": "ask"$/s/"ask"/"allow"/' "$home/opencode.before" > "$home/opencode.expected"
      diff "$home/opencode.expected" "$opencode"
      check_backup "$codex" "$home/codex.before"
      check_backup "$opencode" "$home/opencode.before"
    fi
  else
    if [ "$1" = existing ]; then
      cmp "$home/codex.before" "$codex"
      cmp "$home/opencode.before" "$opencode"
    else
      test ! -e "$codex"
      test ! -e "$opencode"
    fi
    for backup in "$codex".bak-* "$opencode".bak-*; do
      test ! -e "$backup"
    done
  fi
}

check_marketplace() (
  set -e
  source_dir="$scratch/package with spaces"
  mkdir -p "$source_dir" "$scratch/tools"
  cp -R "$repo/." "$source_dir/"
  # Keep the real claude out of PATH, even on a developer machine.
  for tool in sh dirname basename date mkdir cp rm rmdir chmod grep cat diff cmp sed tr; do
    # Git for Windows copies executables on ln -s, separating them from their DLLs.
    printf '#!/bin/sh\nexec "%s" "$@"\n' "$(command -v "$tool")" > "$scratch/tools/$tool"
    chmod +x "$scratch/tools/$tool"
  done
  export HOME="$scratch/plugin-home" PATH="$scratch/tools"
  export TARGET_HOME="$HOME"
  sh "$source_dir/install.sh" > "$scratch/manual"
  grep -F 'claude plugin marketplace add "wlsdn020416/herchestra"' "$scratch/manual"
  # Without codex on PATH no role profile is written.
  grep -F 'Codex role profiles: skipped' "$scratch/manual"
  set -- "$HOME"/.codex/herchestra-*.config.toml
  test ! -e "$1"
  # With codex, only herchestra-* profiles are written; other files stay.
  printf '#!/bin/sh\nexit 0\n' > "$scratch/tools/codex"
  chmod +x "$scratch/tools/codex"
  echo keep > "$HOME/.codex/mine.config.toml"
  echo keep > "$HOME/.codex/config.toml"
  echo old > "$HOME/.codex/herchestra-worker.config.toml"
  sh "$source_dir/install.sh" --skip-plugin > "$scratch/profiles"
  for profile in "$source_dir"/roles/codex/herchestra-*.config.toml; do
    cmp "$profile" "$HOME/.codex/$(basename "$profile")"
  done
  grep -Fx keep "$HOME/.codex/mine.config.toml"
  grep -Fx keep "$HOME/.codex/config.toml"
  rm "$scratch/tools/codex"
  cat > "$scratch/tools/claude" <<'EOF'
#!/bin/sh
printf '%s\n' "$@" >> "$HOME/calls"
if [ "$2" = install ]; then
  exit "$INSTALL_STATUS"
elif [ "$2" = list ]; then
  printf '[{"id": "%s", "version": "0.0.1"}, {"id": "%s", "version": "9.9.9"}]\n' "$PLUGIN_ID" "$NEW_ID"
  exit "${LIST_STATUS:-0}"
fi
EOF
  chmod +x "$scratch/tools/claude"
  sh "$source_dir/install.sh" --skip-plugin
  TARGET_HOME="$scratch/other" sh "$source_dir/install.sh"
  test ! -e "$HOME/calls"
  for source in npm clone worktree retry missing listfail; do
    export PLUGIN_ID=other@herdr-orchestra NEW_ID=herchestra@herchestra INSTALL_STATUS=0 LIST_STATUS=0
    case "$source" in
      clone) mkdir "$source_dir/.git"; PLUGIN_ID=herdr-orchestra@herdr-orchestra ;;
      retry) PLUGIN_ID=herdr-orchestra@herdr-orchestra; INSTALL_STATUS=1 ;;
      missing) PLUGIN_ID=herdr-orchestra@herdr-orchestra; NEW_ID=other@herchestra; INSTALL_STATUS=1 ;;
      worktree) rmdir "$source_dir/.git"; : > "$source_dir/.git" ;;
      # The list prints both plugins but fails: like install.ps1, keep the legacy plugin.
      listfail) PLUGIN_ID=herdr-orchestra@herdr-orchestra; LIST_STATUS=1 ;;
    esac
    : > "$HOME/calls"
    sh "$source_dir/install.sh" > "$scratch/output"
    printf '%s\n' plugin marketplace add wlsdn020416/herchestra plugin marketplace update herchestra plugin install herchestra@herchestra > "$scratch/expected"
    if [ "$source" = retry ] || [ "$source" = missing ]; then
      # Already installed: install fails, so the plugin is updated.
      printf '%s\n' plugin update herchestra@herchestra >> "$scratch/expected"
      grep -F 'already installed: updating herchestra@herchestra' "$scratch/output"
    fi
    printf '%s\n' plugin list --json >> "$scratch/expected"
    if [ "$source" = missing ] || [ "$source" = listfail ]; then
      ! grep -F 'herchestra@herchestra version:' "$scratch/output"
    else
      grep -F 'herchestra@herchestra version: 9.9.9' "$scratch/output"
    fi
    if [ "$source" = clone ] || [ "$source" = retry ]; then
      printf '%s\n' plugin uninstall herdr-orchestra@herdr-orchestra plugin marketplace remove herdr-orchestra >> "$scratch/expected"
      grep -F 'Uninstalled herdr-orchestra@herdr-orchestra' "$scratch/output"
      grep -F 'Removed the herdr-orchestra marketplace' "$scratch/output"
    fi
    if [ "$source" = listfail ]; then
      grep -F 'Could not check for the legacy Claude Code plugin.' "$scratch/output"
      if grep -F 'Uninstalled herdr-orchestra@herdr-orchestra' "$scratch/output"; then exit 1; fi
    fi
    diff "$scratch/expected" "$HOME/calls"
  done
)

theme_home="$scratch/theme home"
app="$theme_home/.config/herdr-app"
TARGET_HOME="$theme_home" sh "$repo/install.sh" --skip-plugin > "$scratch/theme.log"
grep -F 'Herdr theme skipped' "$scratch/theme.log"
test ! -e "$app"
mkdir -p "$app/layouts"
echo keep > "$app/layouts/main.json"
echo old > "$app/layouts/herchestra.json"
echo keep > "$app/programs.json"
TARGET_HOME="$theme_home" sh "$theme_home/.herchestra/install.sh" --skip-plugin > "$scratch/theme.log"
grep -Fx keep "$app/layouts/main.json"
grep -Fx keep "$app/programs.json"
cmp "$src/icons/herchestra/violin.svg" "$app/herchestra-icons/violin.svg"
for file in layouts/herchestra.json themes/herchestra.json mods/herchestra-test/main.js; do
  cmp "$src/$file" "$app/$file"
done
for file in themes/main.json mods/other icons herchestra-icons/other.svg art preview.png RECIPE.md; do
  test ! -e "$app/$file"
done
printf 'PASS Herdr theme installation\n'

passed=0
failed=0
for fixture in empty existing; do
  for mode in default full-access; do
    log=$scratch/$fixture-$mode.log
    # Run each case with errexit and collect its status in the parent.
    set +e
    (set -e; check_install "$fixture" "$mode") > "$log" 2>&1
    status=$?
    set -e
    if [ "$status" -eq 0 ]; then
      printf 'PASS %s home / %s\n' "$fixture" "$mode"
      passed=$((passed + 1))
    else
      printf 'FAIL %s home / %s\n' "$fixture" "$mode" >&2
      cat "$log" >&2
      failed=$((failed + 1))
    fi
  done
done
set +e
check_marketplace > "$scratch/marketplace.log" 2>&1
status=$?
set -e
if [ "$status" -ne 0 ]; then
  cat "$scratch/marketplace.log" >&2
  exit "$status"
fi
printf 'PASS Claude Code marketplace (npm, clone, worktree and skipped installs)\n'
passed=$((passed + 1))
printf '%s passed, %s failed\n' "$passed" "$failed"
test "$failed" -eq 0
