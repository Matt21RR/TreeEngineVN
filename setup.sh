#!/usr/bin/env sh
# Prepara el entorno de desarrollo de TreeEngineVN en Linux/macOS.
#   ./setup.sh            revisa e instala lo que falte (pregunta antes)
#   ./setup.sh --yes      instala sin preguntar
#   ./setup.sh --check    solo revisa
#
# Este script solo garantiza que Go exista (si falta o es anterior a 1.21, lo
# descarga en ~/.local/go, sin root); el resto lo hace cmd/devsetup.
set -eu
cd "$(dirname "$0")"

GO_HOME="$HOME/.local/go"
MARKER="# treeengine-vn (setup)"

find_go() {
  for candidate in "$(command -v go 2>/dev/null || true)" "$GO_HOME/bin/go" /usr/local/go/bin/go; do
    [ -n "$candidate" ] && [ -x "$candidate" ] || continue
    # go >= 1.21 sabe descargar el toolchain que pide go.mod (GOTOOLCHAIN=auto)
    minor=$("$candidate" env GOVERSION 2>/dev/null | sed -n 's/^go1\.\([0-9]*\).*/\1/p')
    if [ -n "$minor" ] && [ "$minor" -ge 21 ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

download() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$1"
  elif command -v wget >/dev/null 2>&1; then wget -qO- "$1"
  else echo "Se necesita curl o wget para descargar Go." >&2; exit 1
  fi
}

install_go() {
  os=$(uname -s | tr '[:upper:]' '[:lower:]')
  case "$(uname -m)" in
    x86_64|amd64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo "Arquitectura no soportada: $(uname -m)" >&2; exit 1 ;;
  esac
  version=$(download "https://go.dev/VERSION?m=text" | head -n 1)
  echo "Descargando $version para $os/$arch en $GO_HOME ..."
  rm -rf "$GO_HOME"
  mkdir -p "$(dirname "$GO_HOME")"
  download "https://go.dev/dl/$version.$os-$arch.tar.gz" | tar -xz -C "$(dirname "$GO_HOME")"
  for profile in "$HOME/.profile" ${ZDOTDIR:+"$ZDOTDIR/.zprofile"}; do
    if ! grep -qs "$GO_HOME/bin" "$profile"; then
      echo "export PATH=\"$GO_HOME/bin:\$HOME/go/bin:\$PATH\" $MARKER" >> "$profile"
      echo "Agregado Go al PATH en $profile (abre una terminal nueva o: . $profile)"
    fi
  done
}

if ! GO=$(find_go); then
  case " $* " in
    *" --check "*) echo "[FALTA] Go >= 1.21 no encontrado (ejecuta ./setup.sh sin --check para instalarlo)."; exit 1 ;;
  esac
  install_go
  GO="$GO_HOME/bin/go"
fi

PATH="$(dirname "$GO"):$PATH"
export PATH
# Se compila y se ejecuta el binario (go run no siempre propaga el codigo de salida).
BIN="${TMPDIR:-/tmp}/treeengine-devsetup-$$"
trap 'rm -f "$BIN"' EXIT
"$GO" build -o "$BIN" ./cmd/devsetup
status=0
"$BIN" "$@" || status=$?
exit "$status"
