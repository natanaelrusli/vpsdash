#!/bin/sh
# Installs the vpsdash runner for the current user (macOS or Linux). No sudo. The dashboard shows the full command:
#   curl -fsSL https://<dashboard>/cli/install.sh | sh -s -- --url https://<dashboard> --token <registration token>
set -eu

main() {
  url=""; token=""; prev=""
  for a in "$@"; do
    case "$prev" in --url) url=${a%/} ;; --token) token=$a ;; esac
    prev=$a
  done
  [ -n "$url" ] || { echo "error: --url is required (copy the command from the dashboard: Apps, Add runner)" >&2; exit 1; }
  command -v node >/dev/null 2>&1 || { echo "error: Node.js 20 or newer is required. On a Mac: brew install node" >&2; exit 1; }
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" -ge 20 ] || { echo "error: Node.js 20 or newer is required, found $(node -v)" >&2; exit 1; }

  home="$HOME/.vpsdash"; mkdir -p "$home"; chmod 700 "$home"
  curl -fsSL "$url/cli/vpsdash.js" -o "$home/vpsdash.new.js"
  node --check "$home/vpsdash.new.js" 2>/dev/null || { rm -f "$home/vpsdash.new.js"; echo "error: $url did not return the vpsdash CLI" >&2; exit 1; }
  mv "$home/vpsdash.new.js" "$home/vpsdash.js"

  # First writable directory that is already on PATH, else ~/.local/bin.
  bin=""
  for d in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin; do
    case ":$PATH:" in *":$d:"*) if [ -d "$d" ] && [ -w "$d" ]; then bin=$d; break; fi ;; esac
  done
  onpath=1; [ -n "$bin" ] || { bin="$HOME/.local/bin"; onpath=0; mkdir -p "$bin"; }
  rm -f "$bin/vpsdash"
  printf '#!/bin/sh\nexec node "$HOME/.vpsdash/vpsdash.js" "$@"\n' > "$bin/vpsdash"; chmod 755 "$bin/vpsdash"
  echo "Installed $bin/vpsdash"

  if [ -n "$token" ]; then node "$home/vpsdash.js" register "$@"; node "$home/vpsdash.js" install; fi
  if [ "$onpath" = 0 ]; then
    echo
    echo "$bin is not on your PATH. Add it, then open a new terminal:"
    echo "  echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.zshrc"
  fi
  echo
  echo "Next: cd into your web app and run: vpsdash init && vpsdash deploy"
}
main "$@"
