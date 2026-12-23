#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

APP_NAME="CODEWRKS Trace.app"
OUT_DIR="${TRACE_APP_DIR:-$HOME/Desktop}"
DESKTOP_APP="$OUT_DIR/$APP_NAME"
CONTENTS_DIR="$DESKTOP_APP/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RES_DIR="$CONTENTS_DIR/Resources"

LOGO_DARK="$SCRIPT_DIR/assets/monolith-avatar-dark.png"
LOGO_TRANSPARENT="$SCRIPT_DIR/assets/monolith-emblem-transparent.png"

rm -rf "$DESKTOP_APP"
mkdir -p "$MACOS_DIR" "$RES_DIR"

# 1. Build multi-resolution macOS AppIcon.icns from official CODEWRKS Monolith dark mark
TMP_ICON_ROOT="$(mktemp -d)"
ICONSET_DIR="$TMP_ICON_ROOT/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"

sips -z 16 16     "$LOGO_DARK" --out "$ICONSET_DIR/icon_16x16.png" >/dev/null
sips -z 32 32     "$LOGO_DARK" --out "$ICONSET_DIR/icon_16x16@2x.png" >/dev/null
sips -z 32 32     "$LOGO_DARK" --out "$ICONSET_DIR/icon_32x32.png" >/dev/null
sips -z 64 64     "$LOGO_DARK" --out "$ICONSET_DIR/icon_32x32@2x.png" >/dev/null
sips -z 128 128   "$LOGO_DARK" --out "$ICONSET_DIR/icon_128x128.png" >/dev/null
sips -z 256 256   "$LOGO_DARK" --out "$ICONSET_DIR/icon_128x128@2x.png" >/dev/null
sips -z 256 256   "$LOGO_DARK" --out "$ICONSET_DIR/icon_256x256.png" >/dev/null
sips -z 512 512   "$LOGO_DARK" --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
sips -z 512 512   "$LOGO_DARK" --out "$ICONSET_DIR/icon_512x512.png" >/dev/null
sips -z 1024 1024 "$LOGO_DARK" --out "$ICONSET_DIR/icon_512x512@2x.png" >/dev/null

iconutil -c icns "$ICONSET_DIR" -o "$RES_DIR/AppIcon.icns"
cp "$LOGO_TRANSPARENT" "$RES_DIR/Monolith.png"
rm -rf "$TMP_ICON_ROOT"

# 2. Write Info.plist (single-instance enforced via LSMultipleInstancesProhibited)
cat > "$CONTENTS_DIR/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en-GB</string>
  <key>CFBundleDisplayName</key>
  <string>CODEWRKS Trace</string>
  <key>CFBundleExecutable</key>
  <string>CODEWRKS Trace</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>uk.co.codewrks.trace.demo</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>CODEWRKS Trace</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.2.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CWTraceRepoPath</key>
  <string>__REPO_DIR__</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSMultipleInstancesProhibited</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSHumanReadableCopyright</key>
  <string>© 2026 Luke Mawdsley trading as CODEWRKS Technologies</string>
</dict>
</plist>
EOF

sed -i '' "s|__REPO_DIR__|$REPO_DIR|" "$CONTENTS_DIR/Info.plist"

# 3. Compile native Apple Silicon AppKit binary
/usr/bin/swiftc \
  -O \
  -framework Cocoa \
  "$SCRIPT_DIR/TraceDesktopLauncher.swift" \
  -o "$MACOS_DIR/CODEWRKS Trace"

# 4. Ad-hoc codesign bundle cleanly for macOS LaunchServices
/usr/bin/codesign --force --deep --sign - "$DESKTOP_APP" 2>/dev/null || true
touch "$DESKTOP_APP"

echo "Built native macOS app: $DESKTOP_APP"
