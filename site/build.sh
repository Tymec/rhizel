#!/bin/sh
# Assembles site/dist from site/src and the assets that live elsewhere in the repo. Needs `pnpm install`.
set -eu
cd "$(dirname "$0")"
rm -rf dist
mkdir dist
cp src/* dist/
cp ../web/public/icons/favicon.svg ../docs/assets/social-preview.png dist/
cp ../web/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2 dist/manrope.woff2
cp ../docs/assets/screenshots/*.webp ../docs/assets/screenshots/*.gif dist/
for theme in light dark; do
  cp "../docs/assets/preview-$theme.svg" dist/
  # The phone frame of the same drawing, for narrow screens.
  sed '1s/viewBox="[^"]*" width="[^"]*" height="[^"]*"/viewBox="868 24 308 512" width="308" height="512"/' \
    "../docs/assets/preview-$theme.svg" > "dist/phone-$theme.svg"
done
