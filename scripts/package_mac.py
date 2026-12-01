import os, shutil, stat, sys, json, plistlib
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'release', 'mac')
NAME = 'Dune Awakening Map'
BIN = 'dune-awakening-map'
VERSION = json.load(open(os.path.join(ROOT, 'app', 'package.json')))['version']

PHONE = f"""#!/bin/sh
here="$(cd "$(dirname "$0")" && pwd)"
for a in "$here/{NAME}.app" "/Applications/{NAME}.app" "$HOME/Applications/{NAME}.app"; do
  [ -x "$a/Contents/MacOS/{BIN}" ] && exec "$a/Contents/MacOS/{BIN}" --lan
done
/usr/bin/osascript -e 'display dialog "{NAME}.app was not found next to this file or in Applications." with title "{NAME}" buttons {{"OK"}} default button "OK" with icon stop'
"""


def icon(dst):
    S, inset, radius = 1024, 100, 185
    side = S - 2 * inset
    src = Image.open(os.path.join(ROOT, 'app', 'public', 'tiles', '0', '0_0.webp')).convert('RGB').resize((side, side), Image.LANCZOS)
    mask = Image.new('L', (side, side), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, side - 1, side - 1), radius=radius, fill=255)
    shadow = Image.new('L', (S, S), 0)
    ImageDraw.Draw(shadow).rounded_rectangle((inset, inset + 10, inset + side - 1, inset + side + 9), radius=radius, fill=70)
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    canvas = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    canvas.paste((0, 0, 0, 255), (0, 0), shadow)
    tile = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    tile.paste(src, (0, 0), mask)
    edge = Image.new('L', (side, side), 0)
    ImageDraw.Draw(edge).rounded_rectangle((0, 0, side - 1, side - 1), radius=radius, outline=60, width=2)
    tile.paste((30, 22, 16, 255), (0, 0), edge)
    canvas.alpha_composite(tile, (inset, inset))
    canvas.save(dst, sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])


def main():
    app = os.path.join(OUT, f'{NAME}.app')
    if os.path.exists(OUT): shutil.rmtree(OUT)
    macos, res = os.path.join(app, 'Contents', 'MacOS'), os.path.join(app, 'Contents', 'Resources')
    os.makedirs(macos); os.makedirs(res)
    shutil.copy2(os.path.join(ROOT, 'launcher', 'target', 'universal2-apple-darwin', 'release', BIN), os.path.join(macos, BIN))
    shutil.copytree(os.path.join(ROOT, 'app', 'dist'), os.path.join(res, 'app'), ignore=shutil.ignore_patterns('page.html'))
    icon(os.path.join(res, 'AppIcon.icns'))
    plistlib.dump({
        'CFBundleName': NAME, 'CFBundleDisplayName': NAME, 'CFBundleIdentifier': 'io.github.adriandittmann.dune-awakening-map',
        'CFBundleVersion': VERSION, 'CFBundleShortVersionString': VERSION, 'CFBundleExecutable': BIN, 'CFBundlePackageType': 'APPL',
        'CFBundleIconFile': 'AppIcon', 'CFBundleInfoDictionaryVersion': '6.0', 'LSMinimumSystemVersion': '11.0', 'LSUIElement': True,
        'NSHighResolutionCapable': True, 'NSHumanReadableCopyright': 'Unofficial fan project. Game content belongs to its owners.',
    }, open(os.path.join(app, 'Contents', 'Info.plist'), 'wb'))
    with open(os.path.join(OUT, 'Open on phone.command'), 'w', newline='\n') as f: f.write(PHONE)
    shutil.copy2(os.path.join(ROOT, 'LICENSE'), os.path.join(OUT, 'LICENSE'))
    n = sum(len(fs) for _, _, fs in os.walk(OUT))
    print('staged', OUT, 'files', n, 'version', VERSION)


if __name__ == '__main__':
    main()
