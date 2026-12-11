#!/bin/sh
# Lanzador del paquete tar.gz de TreeEngineVN:   sh ./TreeEngineVN.sh
# (funciona aunque el tar se haya generado en Windows y no traiga permisos).
#
# - Restaura el bit de ejecucion de los binarios si falta.
# - Si el kernel restringe los user namespaces (Ubuntu 23.10+ con AppArmor) y
#   chrome-sandbox no es setuid root, arranca con --no-sandbox, igual que hace
#   el AppImage. Para usar el sandbox de Chromium, configuralo una vez con:
#     sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox
set -eu
DIR=$(cd "$(dirname "$0")" && pwd)

for bin in "$DIR/treeengine" "$DIR/resources/treeengine-backend" "$DIR/chrome_crashpad_handler"; do
  if [ -f "$bin" ] && [ ! -x "$bin" ]; then
    chmod +x "$bin"
  fi
done

restricted=0
[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ] && restricted=1
[ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || echo 1)" = 0 ] && restricted=1

sandbox="$DIR/chrome-sandbox"
if [ "$restricted" = 1 ] && ! { [ -u "$sandbox" ] && [ "$(stat -c %u "$sandbox" 2>/dev/null)" = 0 ]; }; then
  echo "TreeEngineVN: se ejecuta sin el sandbox de Chromium (chrome-sandbox no esta configurado)." >&2
  echo "  Para activarlo: sudo chown root:root \"$sandbox\" && sudo chmod 4755 \"$sandbox\"" >&2
  exec "$DIR/treeengine" --no-sandbox "$@"
fi
exec "$DIR/treeengine" "$@"
