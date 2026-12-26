#!/bin/sh
# Setzt eine neue Versionskennung, damit Handys und Browser sofort die neue Version laden
V=$(date -u +%Y%m%d%H%M%S)
sed -i -E "s/const APP_VERSION = '[^']*';/const APP_VERSION = '$V';/" app.js
sed -i -E "s/(app\.js|config\.js)\?v=[^\"]*\"/\1?v=$V\"/g" index.html
printf '{"v":"%s"}\n' "$V" > version.json
echo "Version $V"
