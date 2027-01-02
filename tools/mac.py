#!/usr/bin/env python3
"""Makes the app icons and the Mac disk image in assets/app. Needs Pillow and xorriso. Run: python3 tools/mac.py
Each Mac app is a small launcher: it opens the live address in its own window with the installed browser, so it never needs an update."""
import base64, io, os, plistlib, shutil, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFont
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); OUT = 'assets/app'; os.makedirs(OUT, exist_ok=True)
logo = Image.open(io.BytesIO(base64.b64decode(open('assets/logo.b64').read()))).convert('RGB')
def icon(admin, full):
    S = 1024; im = Image.new('RGB', (S, S), '#000'); w = 760 if full else 860; im.paste(logo.resize((w, w), Image.LANCZOS), ((S - w) // 2, (S - w) // 2 - (60 if admin else 0)))
    if admin:
        d = ImageDraw.Draw(im); d.rectangle((0, 850, S, S), fill='#a8d80a'); d.text((S / 2, 850 + (150 if not full else 130) / 2), 'ADMIN', font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 100), fill='#141414', anchor='mm')
    if full: return im
    k = Image.new('L', (S, S), 0); ImageDraw.Draw(k).rounded_rectangle((50, 50, S - 50, S - 50), 200, fill=255); o = Image.new('RGBA', (S, S)); o.paste(im.resize((924, 924), Image.LANCZOS), (50, 50)); o.putalpha(k); return o
APPS = [('store', 'Emirates Discounts', 'https://emiratesdiscounts.store/', False), ('admin', 'Emirates Discounts Admin', 'https://admin.emiratesdiscounts.store/', True)]
RUN = '''#!/bin/sh
# Opens the address in its own window. Chrome-family browsers first, then Firefox, then the default browser.
URL="%s"
for B in "Google Chrome" "Microsoft Edge" "Brave Browser" "Chromium" "Chromium Legacy"; do
  for D in /Applications "$HOME/Applications"; do
    if [ -d "$D/$B.app" ]; then exec /usr/bin/open -na "$D/$B.app" --args "--app=$URL"; fi
  done
done
for D in /Applications "$HOME/Applications"; do
  if [ -d "$D/Firefox.app" ]; then exec /usr/bin/open -a "$D/Firefox.app" "$URL"; fi
done
exec /usr/bin/open "$URL"
'''
T = tempfile.mkdtemp()
for k, name, url, admin in APPS:
    icon(admin, True).resize((512, 512), Image.LANCZOS).save(f'{OUT}/{k}-512.png', optimize=True); icon(admin, True).resize((192, 192), Image.LANCZOS).save(f'{OUT}/{k}-192.png', optimize=True)
    c = f'{T}/{name}.app/Contents'; os.makedirs(c + '/MacOS'); os.makedirs(c + '/Resources'); icon(admin, False).save(c + '/Resources/app.icns')
    open(c + '/MacOS/launch', 'w').write(RUN % url); os.chmod(c + '/MacOS/launch', 0o755); open(c + '/PkgInfo', 'w').write('APPL????')
    plistlib.dump({'CFBundleName': name, 'CFBundleDisplayName': name, 'CFBundleIdentifier': 'store.emiratesdiscounts.' + k, 'CFBundleExecutable': 'launch', 'CFBundleIconFile': 'app', 'CFBundlePackageType': 'APPL', 'CFBundleInfoDictionaryVersion': '6.0', 'CFBundleVersion': '1', 'CFBundleShortVersionString': '1.0', 'LSMinimumSystemVersion': '10.13', 'LSArchitecturePriority': ['arm64', 'x86_64'], 'LSUIElement': True, 'NSHighResolutionCapable': True}, open(c + '/Info.plist', 'wb'))
os.symlink('/Applications', T + '/Applications')
open(T + '/Read Me.txt', 'w', encoding='utf-8').write('﻿اسحب التطبيقين إلى مجلد Applications.\n\nأول مرة فقط: اضغط على التطبيق بالزر الأيمن، ثم Open، ثم Open.\nفي macOS 15 والأحدث: افتح التطبيق مرة، ثم System Settings > Privacy & Security > Open Anyway.\n\nيحتاج متصفح Google Chrome ليفتح في نافذة مستقلة.\n')
dmg = OUT + '/Emirates-Discounts-Mac.dmg'
if os.path.exists(dmg): os.remove(dmg)
subprocess.run(['xorriso', '-as', 'mkisofs', '-V', 'Emirates Discounts', '-D', '-l', '-r', '-dir-mode', '0755', '-no-pad', '-o', dmg, T], check=True, capture_output=True); 
z = OUT + '/Emirates-Discounts-Mac.zip'
if os.path.exists(z): os.remove(z)
subprocess.run(['zip', '-qry', os.path.abspath(z), *[a[1] + '.app' for a in APPS], 'Read Me.txt'], cwd=T, check=True); shutil.rmtree(T); print(dmg, os.path.getsize(dmg) >> 10, 'KB')
