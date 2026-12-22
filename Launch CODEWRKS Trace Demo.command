#!/bin/bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>=20) is required to run CODEWRKS Trace."
  read -r -p "Press Enter to close..."
  exit 1
fi

LOG_FILE="$(mktemp -t codewrks-trace-demo)"
cleanup() {
  rm -f "$LOG_FILE"
}
trap cleanup EXIT

echo "Starting CODEWRKS Trace Demo on 127.0.0.1:4319..."
node ./dist/cli.js demo --capture-payloads --port 4319 2> >(tee "$LOG_FILE" >&2) &
SERVER_PID=$!

# Wait for authenticated URL to appear in stderr
URL=""
for _ in $(seq 1 40); do
  if grep -q "Dashboard (loopback):" "$LOG_FILE" 2>/dev/null; then
    URL="$(grep "Dashboard (loopback):" "$LOG_FILE" | head -n 1 | sed 's/.*Dashboard (loopback): //')"
    break
  fi
  sleep 0.15
done

if [ -n "$URL" ]; then
  echo "Opening $URL in your default browser..."
  open "$URL"
fi

echo "CODEWRKS Trace Demo is running (PID $SERVER_PID). Close this window or press Ctrl+C to stop."
wait "$SERVER_PID"
