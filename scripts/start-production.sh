#!/bin/sh
set -eu
mkdir -p "$MATCHES_DIR"
chown node:node "$MATCHES_DIR"
# Exec node directly after dropping privileges so PID 1 is the Node process
# itself: SIGTERM reaches the graceful shutdown handler and the container's
# exit code reflects the drained shutdown instead of runuser's wrapper status.
if command -v setpriv >/dev/null 2>&1; then
  exec setpriv --reuid=node --regid=node --init-groups node server.js
fi
exec runuser -u node -- node server.js
