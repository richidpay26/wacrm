#!/usr/bin/env bash
# Build wacrm and assemble an upload-ready folder for Plesk Node.js (Passenger).
#
# Usage:
#   NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co \
#   NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ... \
#   NEXT_PUBLIC_SITE_URL=https://crm.twstudioz.com \
#   bash scripts/package-plesk.sh
#
# Or put those three in deploy/.env.build and just run the script.
# Output: dist-plesk/  — upload its CONTENTS to the application root.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/dist-plesk"
cd "$ROOT"

# Build-time config, loaded from deploy/.env.build when present.
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they must be
# the real production ones before `next build` runs. Getting one wrong means a
# rebuild, not a restart.
if [ -f deploy/.env.build ]; then
  echo "==> Loading deploy/.env.build"
  set -a; . deploy/.env.build; set +a
fi

MISSING=0
for key in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY NEXT_PUBLIC_SITE_URL; do
  if [ -z "${!key:-}" ]; then
    echo "ERROR: $key is not set. It is baked into the client bundle; a placeholder would ship broken." >&2
    MISSING=1
  fi
done
[ "$MISSING" -eq 0 ] || exit 1

export NEXT_PUBLIC_APP_LOCALE="${NEXT_PUBLIC_APP_LOCALE:-en}"

case "${NEXT_PUBLIC_SUPABASE_URL}" in
  *placeholder*|*example*|*localhost*)
    echo "ERROR: NEXT_PUBLIC_SUPABASE_URL looks like a placeholder: $NEXT_PUBLIC_SUPABASE_URL" >&2
    exit 1;;
esac
case "${NEXT_PUBLIC_SITE_URL}" in
  https://*) ;;
  *) echo "ERROR: NEXT_PUBLIC_SITE_URL must be the https:// production URL (got: $NEXT_PUBLIC_SITE_URL)." >&2
     echo "       WhatsApp webhooks and auth callbacks are built from it." >&2
     exit 1;;
esac

echo "==> Supabase URL baked in: $NEXT_PUBLIC_SUPABASE_URL"
echo "==> Site URL baked in:     $NEXT_PUBLIC_SITE_URL"
echo "==> UI locale baked in:    $NEXT_PUBLIC_APP_LOCALE"

echo "==> Clearing any previous bundle"
# dist-plesk may be its own git repo (pushed to Plesk's deploy target), so keep
# .git and .gitignore and wipe only the build output around them.
if [ -d "$OUT/.git" ]; then
  find "$OUT" -mindepth 1 -maxdepth 1 ! -name .git ! -name .gitignore -exec rm -rf {} +
else
  rm -rf "$OUT"
fi

echo "==> Building Next.js (standalone)"
npm run build

if [ ! -d ".next/standalone" ]; then
  echo "ERROR: .next/standalone missing. Is output:'standalone' set in next.config.ts?" >&2
  exit 1
fi

echo "==> Assembling $OUT"
mkdir -p "$OUT"

# 1. The standalone server and its trimmed node_modules
cp -R .next/standalone/. "$OUT/"

# 2. Static assets and public files are NOT included by standalone
mkdir -p "$OUT/.next/static"
cp -R .next/static/. "$OUT/.next/static/"
if [ -d public ]; then
  mkdir -p "$OUT/public"
  cp -R public/. "$OUT/public/"
fi

# 3. Passenger startup wrapper (loads .env, then server.js)
cp deploy/app.js "$OUT/app.js"

# 4. Ship NO package.json. Plesk's Node.js extension runs `npm install` in the
#    application root after every deployment, and acts on whatever it finds:
#    the full dependency list fails to install on a shared host, and an empty
#    one makes npm prune the bundled node_modules as extraneous, deleting
#    `next` itself. Nothing at runtime reads it, so leave npm nothing to do.
rm -f "$OUT/package.json"

# 5. Next's standalone output copies local .env files in. They hold dev values
#    and app.js loads .env first, so they would override production. Remove.
rm -f "$OUT"/.env "$OUT"/.env.local "$OUT"/.env.development \
      "$OUT"/.env.development.local "$OUT"/.env.production.local

# 6. Env template to fill in on the server. Never commit real secrets.
cp deploy/env.production.example "$OUT/.env.example"

# 7. Refuse to hand over a bundle still carrying a real .env
if [ -f "$OUT/.env" ]; then
  echo "ERROR: $OUT/.env still present — it would ship local secrets." >&2
  exit 1
fi

echo
echo "==> Done. Bundle size: $(du -sh "$OUT" | cut -f1)"
echo "    Upload the CONTENTS of dist-plesk/ to the application root."
echo "    Plesk > Node.js: startup file app.js, document root <root>/public, mode production."
echo "    Then set the runtime secrets in the Node.js panel and restart the app."
