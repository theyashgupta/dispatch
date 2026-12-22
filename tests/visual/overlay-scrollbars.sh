#!/bin/sh
target="$DISPATCH_VISUAL_CHROMIUM"
for arg in "$@"; do
  if [ "$arg" = "--headless" ]; then
    target="$DISPATCH_VISUAL_HEADLESS_SHELL"
    break
  fi
done
[ -x "$target" ] || { echo "Browser not found: $target. Run: npx playwright install chromium" >&2; exit 1; }
exec "$target" "$@" -AppleShowScrollBars WhenScrolling
