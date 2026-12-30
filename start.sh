#!/usr/bin/env bash
# تشغيل البوت على جهازك: ./start.sh
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js مش متسطّب. نزّله من https://nodejs.org (نسخة 20 أو أحدث)"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "❌ ffmpeg مش متسطّب."
  echo "   Ubuntu/Debian: sudo apt install ffmpeg"
  echo "   macOS: brew install ffmpeg"
  echo "   Windows: https://www.gyan.dev/ffmpeg/builds/ وفك الضغط وحط مجلد bin في PATH"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "📦 بنسطّب الحزم أول مرة..."
  npm install --omit=dev
fi

exec node src/index.js
