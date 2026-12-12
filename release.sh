#!/bin/sh
# Usage: release.sh <commit-message-file>
set -e
SRC=/home/claude/src/fluxora-leadops
cd "$SRC" && timeout 590 pnpm run build > /tmp/build.log 2>&1; echo "build=$?"
cd /home/claude/tanesco-leads
EX="--exclude=node_modules --exclude=.git --exclude=dist --exclude=.vite --exclude=coverage --exclude=*.log --exclude=.turbo --exclude=.scratch"
diff -rq $EX $SRC . | while read -r line; do
  case "$line" in
    "Only in $SRC"*) p=$(echo "$line" | sed -E "s#Only in $SRC/?([^:]*): (.*)#\1/\2#; s#^/##"); mkdir -p "$(dirname "$p")"; cp -r "$SRC/$p" "$p";;
    "Only in ."*) p=$(echo "$line" | sed -E 's#Only in \./?([^:]*): (.*)#\1/\2#; s#^/##'); rm -rf "$p";;
    Files*) p=$(echo "$line" | sed -E "s#Files $SRC/(.*) and .*#\1#"); cp "$SRC/$p" "$p";;
  esac
done
git add -A
git diff --cached --name-only
echo "secrets=$(git diff --cached | grep -cE 'sk-ant-|xkeysib-|xsmtpsib-|sk-proj-' || true)"
git -c user.name="$(git log -1 --format=%an)" -c user.email="$(git log -1 --format=%ae)" commit -q -F "$1"
git push -q origin main 2>&1 | grep -v "moved\|new location\|Tanesco-Leads.git" || true
FULL=$(git rev-parse HEAD); echo "commit=$FULL"
for i in $(seq 1 55); do
  OUT=$(gh api "repos/{owner}/{repo}/commits/$FULL/status" --jq '[.statuses[] | "\(.context)=\(.state)"] | join(" ")' 2>/dev/null || true)
  if echo "$OUT" | grep -qE "bountiful-warmth[^=]*=success"; then echo "railway=OK after $i"; break; fi
  if echo "$OUT" | grep -qE "bountiful-warmth[^=]*=(failure|error)"; then echo "railway=FAIL $OUT"; break; fi
  sleep 10
done
# Endstand aller Dienste: Der zweite Dienst meldet erst „success“ und kippt Sekunden später auf „failure“ – deshalb kurz warten und dann ablesen
sleep 45; echo "dienste=$(gh api "repos/{owner}/{repo}/commits/$FULL/status" --jq '[.statuses[] | "\(.context)=\(.state)"] | join(" | ")' 2>/dev/null || true)"
ZIP=/mnt/user-data/outputs/Tanesco_Leads_Quellcode_komplett_2026-10-16.zip
rm -f "$ZIP"; git ls-files | zip -q "$ZIP" -@; cd "$SRC" && zip -qr "$ZIP" dist; ls -la "$ZIP" | awk '{print "zip=" $5}'
