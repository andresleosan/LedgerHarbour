#!/usr/bin/env bash
# LH-082: starts the app in development for a real test with the local reader.
#
#   scripts/dev-reader.sh <file with the token's SHA-256> [port]
#
# next dev on 127.0.0.1 (port 3000 by default), the deterministic test sign-in that the browser specs use (any address
# signs in, no password; scripts/playwright-server.ts), data in memory, uploaded files kept OUTSIDE the
# repository (%LOCALAPPDATA%\LedgerHarbour\dev-storage on Windows, ~/.local/share/LedgerHarbour/dev-storage elsewhere),
# statements and invoices read through the reader's queue, and the hybrid privacy mode allowed. The reader reaches the
# app at 127.0.0.1:<port>.
#
# The reader's token never comes here: only its SHA-256 (64 lowercase hex characters), read from the file given. Nothing
# in this script is a secret. Stop with Ctrl+C.
#
# Why NODE_ENV=test and not development: the platform administrator can approve a business only with a verified
# Firebase sign-in outside LEDGERHARBOUR_TEST_MODE (platform-service.ts). The test sign-in is that, made up on this
# machine, and NODE_ENV=test can never be production, so production keeps its rule untouched.
set -euo pipefail

hash_file="${1:-}"
port="${2:-3000}"
if [[ -z "$hash_file" || ! -f "$hash_file" ]]; then
  echo "usage: scripts/dev-reader.sh <file with the token's SHA-256> [port]" >&2
  exit 2
fi
if [[ ! "$port" =~ ^[0-9]{4,5}$ ]]; then
  echo "the port must be a number between 1024 and 65535" >&2
  exit 2
fi
hash="$(tr -d ' \r\n\t' < "$hash_file" | tr 'A-F' 'a-f')"
# Never print the value: only say whether it has the right form.
if [[ ! "$hash" =~ ^[0-9a-f]{64}$ ]]; then
  echo "the file must hold the token's SHA-256: 64 hexadecimal characters and nothing else" >&2
  exit 2
fi

if [[ -n "${LOCALAPPDATA:-}" ]]; then
  storage="$LOCALAPPDATA/LedgerHarbour/dev-storage"
else
  storage="${XDG_DATA_HOME:-$HOME/.local/share}/LedgerHarbour/dev-storage"
fi
mkdir -p "$storage"

repository="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repository"

export NODE_ENV=test
unset LEDGERHARBOUR_TEST_MODE DEV_SESSION_SECRET
export AUTH_MODE=firebase
# Invented, public-shaped values: with the test adapter the browser never calls Firebase.
export NEXT_PUBLIC_FIREBASE_TEST_ADAPTER=true
export NEXT_PUBLIC_FIREBASE_API_KEY=dev-reader-public-api-key
export NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=dev-reader.firebaseapp.com
export NEXT_PUBLIC_FIREBASE_PROJECT_ID=dev-reader-project
export NEXT_PUBLIC_FIREBASE_APP_ID=1:1234567890:web:devreaderapp
export PERSISTENCE_MODE=memory
export RATE_LIMIT_MODE=memory
export STORAGE_MODE=local
export LOCAL_STORAGE_DIR="$storage"
export STATEMENT_READER=worker
export OCR_PROVIDER=worker
export WORKER_HOST="127.0.0.1:$port"
export WORKER_TOKEN_SHA256="$hash"
export READER_HYBRID_ALLOWED=true
# The platform administrator who approves a new business in this development run (an invented address).
export PLATFORM_ADMIN_EMAILS=admin@ledgerharbour.test

echo "LedgerHarbour (development) on http://127.0.0.1:$port - files in $storage - Ctrl+C to stop."
exec corepack pnpm dev --hostname 127.0.0.1 --port "$port"
