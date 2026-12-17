#!/bin/sh
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
scratch=$(mktemp -d "$repo/tests/.install-XXXXXX")
trap 'rm -rf "$scratch"' 0
trap 'exit 1' HUP INT TERM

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
  mkdir -p "$home/.herdr-orchestra/bin/lib"
  echo 'stale' > "$home/.herdr-orchestra/bin/lib/stale-from-previous-install.mjs"
  codex=$home/.codex/config.toml
  opencode=$home/.config/opencode/opencode.jsonc
  if [ "$1" = existing ]; then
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
  diff -r "$repo/bin" "$home/.herdr-orchestra/bin"
  test ! -e "$home/.herdr-orchestra/bin/lib/stale-from-previous-install.mjs"
  if [ -d "$repo/bin/lib" ]; then
    test -d "$home/.herdr-orchestra/bin/lib"
    for module in "$repo"/bin/lib/*.mjs; do
      [ -e "$module" ] || continue
      test -f "$home/.herdr-orchestra/bin/lib/$(basename "$module")"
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
printf '%s passed, %s failed\n' "$passed" "$failed"
test "$failed" -eq 0
