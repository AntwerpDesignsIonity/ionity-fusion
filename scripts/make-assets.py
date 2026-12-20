"""Generate Ionity Fusion brand assets from the pulled ionity-assets repository.

Requires Pillow. Run from the ionity-fusion directory:
    python scripts/make-assets.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT.parent / "ionity-assets"
PUBLIC = ROOT / "public" / "brand"
ICONS = ROOT / "src-tauri" / "icons"
INSTALLER = ROOT / "src-tauri" / "installer"
BRAND = ROOT / "src-tauri" / "resources" / "brand"

for folder in (PUBLIC, ICONS, INSTALLER, BRAND):
    folder.mkdir(parents=True, exist_ok=True)

NAVY = (7, 20, 45)
NAVY_2 = (11, 43, 104)
BLUE = (47, 128, 237)
BLUE_DEEP = (21, 101, 192)
INK = (15, 23, 42)
MUTED = (100, 116, 139)
WHITE = (255, 255, 255)


def rounded_mask(size, radius):
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    return mask


def gradient(size, top, bottom, diagonal=True):
    img = Image.new("RGB", size, top)
    px = img.load()
    w, h = size
    for y in range(h):
        for x in range(w):
            t = (x / max(1, w - 1) + y / max(1, h - 1)) / 2 if diagonal else y / max(1, h - 1)
            px[x, y] = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return img


def load_ai_mark():
    im = Image.open(ASSETS / "Ai-ionity transparrent.png").convert("RGBA")
    alpha = im.getchannel("A")
    bbox = alpha.point(lambda x: 255 if x > 64 else 0).getbbox()
    return im.crop(bbox)


def recolor(mark, color):
    solid = Image.new("RGBA", mark.size, color + (0,))
    solid.putalpha(mark.getchannel("A"))
    return solid


def make_app_icon():
    size = 1024
    bg = gradient((size, size), (8, 24, 58), (18, 75, 170)).convert("RGBA")
    # soft electric glow
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((150, 260, 880, 790), fill=(47, 128, 237, 90))
    glow = glow.filter(ImageFilter.GaussianBlur(140))
    bg.alpha_composite(glow)
    mark = recolor(load_ai_mark(), (255, 255, 255))
    target_w = 620
    target_h = int(mark.height * target_w / mark.width)
    mark = mark.resize((target_w, target_h), Image.LANCZOS)
    # drop shadow
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow.paste((0, 8, 28, 150), ((size - target_w) // 2, (size - target_h) // 2 + 26), mark.getchannel("A"))
    shadow = shadow.filter(ImageFilter.GaussianBlur(24))
    bg.alpha_composite(shadow)
    bg.alpha_composite(mark, ((size - target_w) // 2, (size - target_h) // 2 - 10))
    # electric fusion accent line
    d = ImageDraw.Draw(bg)
    d.rounded_rectangle((232, 782, 792, 792), radius=5, fill=(88, 166, 255, 235))
    d.ellipse((762, 770, 822, 830), fill=(120, 190, 255, 255))
    bg.putalpha(rounded_mask((size, size), 220))
    out = ICONS / "app-icon.png"
    bg.save(out)
    # preview tile for web
    bg.resize((512, 512), Image.LANCZOS).save(PUBLIC / "app-icon.png")
    bg.resize((256, 256), Image.LANCZOS).save(PUBLIC / "app-icon-256.png")
    return out


def make_wordmark():
    src = Image.open(ASSETS / "assets" / "images" / "ionity-logo-edited.png").convert("RGBA")
    alpha = src.getchannel("A")
    bbox = alpha.point(lambda x: 255 if x > 64 else 0).getbbox()
    crop = src.crop(bbox)
    word = crop.resize((1200, int(crop.height * 1200 / crop.width)), Image.LANCZOS)
    word.save(PUBLIC / "ionity-wordmark.png")
    # White silhouette version for dark surfaces.
    white = Image.new("RGBA", word.size, (255, 255, 255, 0))
    white.putalpha(word.getchannel("A"))
    white.save(PUBLIC / "ionity-wordmark-white.png")
    # Small mark for inline use.
    mark = load_ai_mark()
    mark.resize((256, int(mark.height * 256 / mark.width)), Image.LANCZOS).save(PUBLIC / "ionity-mark.png")
    # AEDi artwork, compressed for onboarding/chat hero.
    art = Image.open(ASSETS / "assets" / "assets" / "images" / "aedi-logo-pc.jpeg").convert("RGB")
    art = ImageOps.fit(art, (640, 960), method=Image.LANCZOS)
    art.save(PUBLIC / "aedi-art.jpg", quality=84, optimize=True)
    return word.size


def make_ai_file_icon():
    size = 512
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # document sheet with folded corner
    sheet = (96, 48, 416, 464)
    d.rounded_rectangle(sheet, radius=44, fill=(248, 250, 252, 255), outline=(203, 213, 225, 255), width=10)
    d.polygon([(318, 48), (416, 146), (318, 146)], fill=(219, 234, 254, 255), outline=(147, 197, 253, 255))
    # brand band
    d.rounded_rectangle((140, 196, 372, 352), radius=34, fill=(21, 101, 192, 255))
    mark = recolor(load_ai_mark(), (255, 255, 255)).resize((150, 124), Image.LANCZOS)
    img.alpha_composite(mark, (181, 212))
    # text lines
    d.rounded_rectangle((156, 384, 356, 400), radius=8, fill=(148, 163, 184, 255))
    d.rounded_rectangle((156, 418, 300, 434), radius=8, fill=(203, 213, 225, 255))
    img = img.resize((256, 256), Image.LANCZOS)
    img.save(PUBLIC / "ionity-ai-file.png")
    img.save(ICONS / "ionity-ai-file.ico", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    img.resize((64, 64), Image.LANCZOS).save(PUBLIC / "ionity-ai-file-64.png")


def font(size, bold=False):
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def make_installer_art():
    # Sidebar: 164 x 314, BMP3 (24-bit) as required by NSIS MUI.
    w, h = 164, 314
    bg = gradient((w, h), (6, 18, 44), (14, 58, 128), diagonal=False).convert("RGBA")
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse((-80, 70, 240, 330), fill=(47, 128, 237, 110))
    bg.alpha_composite(glow.filter(ImageFilter.GaussianBlur(54)))
    icon = Image.open(PUBLIC / "app-icon.png").convert("RGBA").resize((76, 76), Image.LANCZOS)
    bg.alpha_composite(icon, ((w - 76) // 2, 34))
    d = ImageDraw.Draw(bg)
    title_font = font(23, bold=True)
    sub_font = font(10)
    small = font(9)
    d.text((w // 2, 128), "IONITY", font=title_font, fill=WHITE, anchor="mm")
    d.text((w // 2, 152), "F U S I O N", font=sub_font, fill=(147, 197, 253), anchor="mm")
    d.rounded_rectangle((42, 171, 122, 173), radius=1, fill=(96, 165, 250))
    d.text((w // 2, 194), "The software of 2027", font=small, fill=(219, 234, 254), anchor="mm")
    d.text((w // 2, 278), "Policy 986 AED", font=small, fill=(147, 197, 253), anchor="mm")
    d.text((w // 2, 292), "Licence AED 900", font=small, fill=(147, 197, 253), anchor="mm")
    bg.convert("RGB").save(INSTALLER / "installer-sidebar.bmp", "BMP")

    # Header: 150 x 57, white background with wordmark.
    hw, hh = 150, 57
    header = Image.new("RGB", (hw, hh), (255, 255, 255))
    word = Image.open(PUBLIC / "ionity-wordmark.png").convert("RGBA")
    word = word.resize((104, int(word.height * 104 / word.width)), Image.LANCZOS)
    header.paste(word, ((hw - word.width) // 2, 8), word)
    hd = ImageDraw.Draw(header)
    hd.text((hw // 2, 47), "F U S I O N", font=font(8, bold=True), fill=(21, 101, 192), anchor="mm")
    header.save(INSTALLER / "installer-header.bmp", "BMP")

    # Copy icons and brand files used as bundle resources.
    app_icon = Image.open(ICONS / "app-icon.png")
    app_icon.resize((256, 256), Image.LANCZOS).save(ICONS / "icon.ico", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    for name in ("app-icon.png", "ionity-wordmark.png", "ionity-wordmark-white.png", "ionity-mark.png", "aedi-art.jpg", "ionity-ai-file.png"):
        src = PUBLIC / name
        if src.exists():
            (BRAND / name).write_bytes(src.read_bytes())
    (INSTALLER / "installer-icon.ico").write_bytes((ICONS / "icon.ico").read_bytes())


if __name__ == "__main__":
    icon = make_app_icon()
    print("app icon", icon, make_wordmark())
    make_ai_file_icon()
    make_installer_art()
    print("brand assets generated")
