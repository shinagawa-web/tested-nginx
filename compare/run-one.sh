#!/bin/bash
set -o pipefail
name=$(basename "$1")
timeout "${FILE_TIMEOUT:-300}" perl "$1" 2> "$TAP_DIR/$name.err" | tee "$TAP_DIR/$name.tap"
status=$?
if [ "$status" -eq 124 ]; then
  echo "timeout" > "$TAP_DIR/$name.timeout"
fi
exit "$status"
