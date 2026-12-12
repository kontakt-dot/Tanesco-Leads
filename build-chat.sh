cd /home/claude/src/fluxora-leadops || exit 1
python3 scripts/build-light-theme.py && pnpm exec vite build -c vite.demo.config.ts > /tmp/vite-demo.log 2>&1; echo "vite exit $?"; python3 scripts/build-demo.py
