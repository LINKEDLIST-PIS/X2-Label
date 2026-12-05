"""앱 아이콘 생성 (src-tauri/icons). 실행: python scripts/make-icons.py  (Pillow 필요)"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

out = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"
out.mkdir(parents=True, exist_ok=True)

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# 파란 둥근 사각형 배경
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=96, fill=(37, 99, 235, 255))
# 흰 라벨
d.rounded_rectangle([86, 128, S - 86, S - 128], radius=28, fill=(255, 255, 255, 255))
# 라벨 위 작은 QR 모양
q = 22
for r, c in [(0, 0), (0, 1), (0, 2), (1, 0), (1, 2), (2, 0), (2, 1), (2, 2), (1, 1)]:
    if (r, c) == (1, 1):
        continue
    d.rectangle([120 + c * q, 166 + r * q, 120 + c * q + q - 2, 166 + r * q + q - 2], fill=(17, 24, 39, 255))
d.rectangle([120 + q, 166 + 4 * q, 120 + 2 * q, 166 + 5 * q], fill=(17, 24, 39, 255))
# "X2"
font = None
for name in ("arialbd.ttf", "DejaVuSans-Bold.ttf"):
    try:
        font = ImageFont.truetype(name, 150)
        break
    except OSError:
        pass
font = font or ImageFont.load_default(size=150)
l, t, r, b = d.textbbox((0, 0), "X2", font=font)
d.text((S - 112 - (r - l) - l, (S - (b - t)) // 2 - t + 6), "X2", font=font, fill=(17, 24, 39, 255))

img.resize((32, 32), Image.LANCZOS).save(out / "32x32.png")
img.resize((128, 128), Image.LANCZOS).save(out / "128x128.png")
img.resize((256, 256), Image.LANCZOS).save(out / "128x128@2x.png")
img.save(out / "icon.png")
img.save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("아이콘 생성:", ", ".join(p.name for p in sorted(out.iterdir())))
