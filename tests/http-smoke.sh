#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${HTTP_TEST_PORT:-18089}"
MOCK_PORT="${MOCK_SUPABASE_PORT:-18090}"
ADMIN_PASSWORD="php-smoke-test-password-12345"
LOG="$(mktemp)"
COOKIE="$(mktemp)"
CAPTURE="$(mktemp)"
RATE_DIR="$(mktemp -d)"
HEADERS="$(mktemp)"
SERVER_PID=""
MOCK_PID=""
cleanup() {
  [[ -z "$SERVER_PID" ]] || kill "$SERVER_PID" 2>/dev/null || true
  [[ -z "$MOCK_PID" ]] || kill "$MOCK_PID" 2>/dev/null || true
  rm -f "$LOG" "$COOKIE" "$CAPTURE" "$HEADERS"
  rm -rf "$RATE_DIR"
}
trap cleanup EXIT
MOCK_SUPABASE_PORT="$MOCK_PORT" MOCK_SUPABASE_CAPTURE="$CAPTURE" python3 "$ROOT/tests/mock-supabase.py" > /dev/null 2>&1 &
MOCK_PID=$!
for _ in $(seq 1 40); do
  if curl -sS -o /dev/null "http://127.0.0.1:${MOCK_PORT}/" 2>/dev/null; then break; fi
  sleep 0.1
done
SUPABASE_URL="http://127.0.0.1:${MOCK_PORT}" \
SUPABASE_ANON_KEY="test-anon-key" \
ADMIN_PASSWORD="$ADMIN_PASSWORD" \
APP_ENV=development \
FRONTEND_ORIGIN=https://allowed.example \
RATE_LIMIT_DIRECTORY="$RATE_DIR" \
php -S "127.0.0.1:${PORT}" -t "$ROOT/public" "$ROOT/dev-router.php" >"$LOG" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
BASE="http://127.0.0.1:${PORT}"

home="$(curl -fsS "$BASE/")"
[[ "$home" == *'UNKNOWN TEAM — Licensing &amp; Authentication'* ]]
[[ "$home" == *'/assets/css/style_1.css?v=drive-exact-20261208'* && "$home" == *'/assets/css/style_2.css?v=drive-exact-20261208'* ]]
[[ "$home" == *'/styles.css?v=drive-exact-20261208'* && "$home" == *'/responsive.css?v=drive-exact-20261208'* ]]
[[ "$home" == *'<section id="login-screen" class="max-w-7xl mx-auto px-6 py-12'*'<section id="dashboard" class="hidden'* ]]
[[ "$home" == *'id="form-login"'* && "$home" == *'id="login-password"'* && "$home" == *'id="login-error"'* ]]
! grep -Eiq 'id="login-screen"[^>]*hidden' <<<"$home"
[[ "$home" == *'id="dashboard" class="hidden'* && "$home" == *'id="versions-table-body"'* && "$home" == *'id="stat-total-keys"'* && "$home" == *'id="stat-expiring-soon"'* ]]
! grep -Eiq 'id="verifier"|verifier-form|id="verify-input-key"|id="verify-product"|id="verify-input-hwid"|id="btn-run-verify"|href="#verifier"|LIVE VERIFIER|Interactive License Verifier' <<<"$home"
! grep -Eiq 'id="overview"|id="features"|SECURE YOUR SOFTWARE|WITH ABSOLUTE POWER|WHY CHOOSE UNKNOWN TEAM|ENTER DASHBOARD|TEST KEY VERIFIER' <<<"$home"
! grep -Eiq 'EXTRIME|admin123|hex_sec_|/api/licenses|localStorage|onclick=|onsubmit=|oninput=' <<<"$home"
! grep -Eiq 'id="docs"|href="#docs"|DEVELOPER DOCUMENTATION|Integrate UNKNOWN TEAM into Your Software|data-sdk-tab|sdk-cpp|https://key-admin-console.onrender.com/api/validate' <<<"$home"
curl -sS -D "$HEADERS" -o /dev/null "$BASE/"
[[ "$(grep -ic '^Content-Security-Policy:' "$HEADERS")" == 1 ]]
grep -qi 'https://allowed.example' "$HEADERS"
app_js="$(curl -fsS "$BASE/app.js?v=drive-exact-20261208")"
[[ "$app_js" == *'const state = { dashboard'* && "$app_js" == *'function setAuthenticated'* && "$app_js" == *'unknown_admin_session'* ]]
[[ "$app_js" == *'byId("login-screen")?.classList.toggle("hidden", isAuthenticated);'* && "$app_js" == *'"/api/auth/login"'* ]]
! grep -q 'modal-login' <<<"$app_js"
for route in '/api/auth/session' '/api/auth/login' '/api/auth/logout' '/api/dashboard' '/api/keys' '/api/events?limit=100' '/api/versions'; do
  [[ "$app_js" == *"$route"* ]] || { echo "Missing frontend API connection: $route" >&2; exit 1; }
done
! grep -q '/api/validate' <<<"$app_js"
[[ "$app_js" == *'/reset-device'* && "$app_js" == *'encodeURIComponent(id)'* ]]
! grep -q 'localStorage' <<<"$app_js"
styles="$(curl -fsS "$BASE/styles.css?v=drive-exact-20261208")"
[[ "$styles" == *'.brand-banner'* && "$styles" == *'aspect-ratio: 3.2 / 1'* ]]
curl -fsS "$BASE/assets/css/style_2.css?v=drive-exact-20261208" | grep -q '@layer properties'
curl -fsS "$BASE/assets/css/style_1.css?v=drive-exact-20261208" | grep -q '@font-face'
curl -fsS "$BASE/assets/fonts/asset_1164527008.woff2" -o /dev/null
curl -fsS "$BASE/unknown-team.jpg" -o /dev/null
health="$(curl -fsS "$BASE/api/health")"
[[ "$health" == *'"ok":true'* ]]

origin_status="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Origin: https://not-allowed.example' "$BASE/api/health")"
[[ "$origin_status" == 403 ]]
allowed_origin="$(curl -fsS -D "$HEADERS" -H 'Origin: https://allowed.example' "$BASE/api/health")"
[[ "$allowed_origin" == *'"ok":true'* ]]
grep -qi 'Access-Control-Allow-Origin: https://allowed.example' "$HEADERS"

login="$(curl -fsS -c "$COOKIE" -H 'Content-Type: application/json' -d "{\"password\":\"$ADMIN_PASSWORD\"}" "$BASE/api/auth/login")"
session_token="$(php -r '$d=json_decode(stream_get_contents(STDIN),true); echo $d["sessionToken"]??"";' <<<"$login")"
csrf_token="$(php -r '$d=json_decode(stream_get_contents(STDIN),true); echo $d["csrfToken"]??"";' <<<"$login")"
[[ -n "$session_token" && -n "$csrf_token" ]]

session="$(curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" "$BASE/api/auth/session")"
[[ "$session" == *"$csrf_token"* ]]
bad_bearer_status="$(curl -sS -o /dev/null -w '%{http_code}' -b "$COOKIE" -H 'Authorization: Bearer invalid-bearer-token-0000' -H 'Content-Type: application/json' -d '{"product":"PROXY","durationDays":7}' "$BASE/api/keys")"
[[ "$bad_bearer_status" == 401 ]]

dashboard="$(curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" "$BASE/api/dashboard")"
[[ "$dashboard" == *'"total_keys":3'* ]]
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" "$BASE/api/keys" >/dev/null
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" "$BASE/api/events?limit=10" >/dev/null
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" "$BASE/api/versions" >/dev/null

csrf_status="$(curl -sS -o /dev/null -w '%{http_code}' -b "$COOKIE" -H 'Content-Type: application/json' -d '{"product":"PROXY","durationDays":7}' "$BASE/api/keys")"
[[ "$csrf_status" == 403 ]]
csrf_create_status="$(curl -sS -o /dev/null -w '%{http_code}' -b "$COOKIE" -H "X-CSRF-Token: $csrf_token" -H 'Content-Type: application/json' -d '{"product":"PROXY","durationDays":7}' "$BASE/api/keys")"
[[ "$csrf_create_status" == 201 ]]

created="$(curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" -H 'Content-Type: application/json' -d '{"product":"PROXY","durationDays":7,"quantity":2}' "$BASE/api/keys")"
[[ "$created" == *'"keys"'* && "$created" == *'"product":"PROXY"'* ]]
key_id="019f0d31-8b76-4abc-9def-0123456789ab"
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" -X PATCH -H 'Content-Type: application/json' -d '{"status":"suspended","extraDays":3}' "$BASE/api/keys/$key_id" >/dev/null
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" -X POST "$BASE/api/keys/$key_id/reset-device" >/dev/null
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" -H 'Content-Type: application/json' -d '{"version":"1.2.3","versionCode":10203,"minimumSupportedCode":10000,"downloadUrl":"https://example.com/app.zip","updaterUrl":"https://example.com/update.zip","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","updaterSha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","notes":"smoke"}' "$BASE/api/versions" >/dev/null
curl -fsS -b "$COOKIE" -H "Authorization: Bearer $session_token" -X PATCH -H 'Content-Type: application/json' -d '{"enabled":false}' "$BASE/api/versions/$key_id" >/dev/null
policy="$(curl -fsS "$BASE/api/client/cs2/policy?versionCode=10000")"
[[ "$policy" == *'"allowed":true'* ]]

invalid_status="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"product":"PROXY","keyCode":"bad","deviceFingerprint":"short"}' "$BASE/api/validate")"
[[ "$invalid_status" == 400 ]]
validation="$(curl -fsS -H 'Content-Type: application/json' -d '{"product":"PROXY","keyCode":"PROXY-ABCDEF-ABCDEF-ABCDEF","deviceFingerprint":"device-pubkey-00000001"}' "$BASE/api/validate")"
[[ "$validation" == *'"valid":true'* ]]
remote_validation="$(curl -fsS -H 'Content-Type: application/json' -d '{"product":"REMOTE","keyCode":"UNKNOWN-ABCDEF-ABCDEF-ABCDEF","deviceFingerprint":"ignored-fingerprint"}' "$BASE/api/validate")"
[[ "$remote_validation" == *'"valid":true'* ]]
grep -q 'remote-ip:127.0.0.1' "$CAPTURE"

activation="$(curl -fsS -H 'Content-Type: application/json' -d '{"license_key":"PROXY-ABCDEF-ABCDEF-ABCDEF","fingerprint_inputs":{"android_id":"A1B2"}}' "$BASE/auth/activate")"
[[ "$activation" == *'"access_token"'* && "$activation" == *'"refresh_token"'* ]]
refresh_status="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"refresh_token":"bad","fingerprint_inputs":{}}' "$BASE/auth/refresh")"
[[ "$refresh_status" == 401 ]]

challenge="$(curl -fsS -X POST "$BASE/auth/challenge")"
[[ "$challenge" =~ [a-f0-9]{48} ]]

remote_status="$(curl -fsS -H 'X-Remote-Key: UNKNOWN-ABCDEF-ABCDEF-ABCDEF' -H 'X-Remote-Device: remote-device-1234' "$BASE/api/remote/status")"
[[ "$remote_status" == *'"configured":false'* ]]
remote_pair="$(curl -fsS -H 'X-Remote-Key: UNKNOWN-ABCDEF-ABCDEF-ABCDEF' -H 'X-Remote-Device: remote-device-1234' -H 'Content-Type: application/json' -d '{"host":"localhost","pairingPort":5555,"pairingCode":"123456"}' "$BASE/api/remote/pair")"
[[ "$remote_pair" == *'"configured":false'* ]]

for _ in $(seq 1 9); do
  wrong_status="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"password":"wrong-password"}' "$BASE/api/auth/login")"
  [[ "$wrong_status" == 401 ]]
done
limited_status="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"password":"wrong-password"}' "$BASE/api/auth/login")"
[[ "$limited_status" == 429 ]]

logout="$(curl -fsS -X POST -b "$COOKIE" -H "Authorization: Bearer $session_token" "$BASE/api/auth/logout")"
[[ "$logout" == *'"ok":true'* ]]

echo 'OK: PHP HTTP smoke tests passed'
