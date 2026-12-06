#!/usr/bin/env bash
# Cyber Squad CST — starts the website AND a public link (made for Termux on Android).
# Run:  bash start.sh      Stop: press Ctrl+C
set -u
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-3000}"
mkdir -p data
need() { command -v "$1" >/dev/null 2>&1; }

need node || { echo "❌ Node.js is missing. Run:  pkg install -y nodejs"; exit 1; }
if need cloudflared; then TUNNEL=cloudflared
elif need ssh; then TUNNEL=ssh
else echo "❌ No tunnel tool found. Run:  pkg install -y cloudflared"; exit 1; fi

# First run only: choose the admin password (it is stored hashed, never in plain text)
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"
if [ ! -f data/admin.json ] && [ -z "$ADMIN_PASSWORD" ]; then
  echo "First run — choose your ADMIN password (at least 10 characters)."
  while :; do
    read -rsp "Password: " p1; echo
    read -rsp "Repeat:   " p2; echo
    if [ "${#p1}" -ge 10 ] && [ "$p1" = "$p2" ]; then break; fi
    echo "Too short (min 10) or the two did not match. Try again."
  done
  ADMIN_PASSWORD="$p1"
fi

NPID=""; TPID=""
cleanup() {
  echo; echo "Stopping…"
  [ -n "$TPID" ] && kill "$TPID" 2>/dev/null
  [ -n "$NPID" ] && kill "$NPID" 2>/dev/null
  need termux-wake-unlock && termux-wake-unlock
  exit 0
}
trap cleanup INT TERM

# Keep the phone's CPU awake while the site is live
need termux-wake-lock && termux-wake-lock

# 1) website server
ADMIN_PASSWORD="$ADMIN_PASSWORD" TRUST_PROXY=1 PORT="$PORT" node server.js > data/server.log 2>&1 &
NPID=$!
for _ in $(seq 1 20); do
  grep -q "running" data/server.log 2>/dev/null && break
  kill -0 "$NPID" 2>/dev/null || break
  sleep 0.5
done
if ! kill -0 "$NPID" 2>/dev/null; then
  echo "❌ Server did not start:"; tail -n 15 data/server.log
  echo "   (If the port is busy, try:  PORT=3001 bash start.sh)"
  need termux-wake-unlock && termux-wake-unlock
  exit 1
fi
echo "✅ Server running on this phone (port $PORT)"

# 2) public link
: > data/tunnel.log
if [ "$TUNNEL" = cloudflared ]; then
  cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" > data/tunnel.log 2>&1 &
  RE='https://[a-z0-9-]+\.trycloudflare\.com'
else
  echo "(cloudflared not found, using localhost.run instead)"
  ssh -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -R "80:localhost:$PORT" nokey@localhost.run > data/tunnel.log 2>&1 &
  RE='https://[a-z0-9]+\.lhr\.life'
fi
TPID=$!

echo "⏳ Creating your public link…"
URL=""
for _ in $(seq 1 60); do
  URL="$(grep -Eo "$RE" data/tunnel.log | grep -v '//api\.' | head -n 1)"
  [ -n "$URL" ] && break
  kill -0 "$TPID" 2>/dev/null || break
  sleep 1
done

if [ -z "$URL" ]; then
  echo "❌ Could not create the public link. Last lines of the tunnel log:"
  tail -n 15 data/tunnel.log
  cleanup
fi

echo
echo "🌍 Your website is LIVE for everyone:"
echo "   $URL"
echo "🔐 Admin (only you, password needed):"
echo "   $URL/admin"
echo
echo "   • Keep Termux open. Press Ctrl+C here to stop the site."
echo "   • This link changes every time you start. Share the new one each time."
echo

# Stay running; stop if either process dies
while kill -0 "$NPID" 2>/dev/null && kill -0 "$TPID" 2>/dev/null; do sleep 2; done
echo "⚠️  The server or the public link stopped unexpectedly. Last lines:"
tail -n 8 data/server.log; tail -n 8 data/tunnel.log
cleanup
