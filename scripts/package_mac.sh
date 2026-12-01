#!/bin/sh
set -e
dir="${1:-$PWD}"
cd "$dir"
app="Dune Awakening Map.app"
chmod 755 "$app/Contents/MacOS/dune-awakening-map" "Open on phone.command"
xattr -cr "$app" "Open on phone.command"
/usr/bin/codesign --force --deep --sign - "$app"
/usr/bin/codesign --verify --deep --strict "$app"
rm -rf ../stage
mkdir -p "../stage/Dune Awakening Map"
/usr/bin/ditto "$app" "../stage/Dune Awakening Map/$app"
/usr/bin/ditto "Open on phone.command" LICENSE "../stage/Dune Awakening Map/"
rm -f ../Dune-Awakening-Map-macos.zip
/usr/bin/ditto -c -k --keepParent "../stage/Dune Awakening Map" ../Dune-Awakening-Map-macos.zip
ls -l ../Dune-Awakening-Map-macos.zip
