# 生成 PWA 图标：深绿牌桌底 + 白色扑克牌 + 红桃A + 金色"整点"
from PIL import Image, ImageDraw, ImageFont

OUT = "C:/Users/a/Desktop/dice-game/public/"
GREEN = (11, 61, 46, 255)
RED   = (199, 38, 46, 255)
GOLD  = (214, 178, 92, 255)
WHITE = (252, 250, 245, 255)

def font(path, size):
    return ImageFont.truetype(path, size)

def centered(d, box, text, fnt, fill):
    x0, y0, x1, y1 = box
    bb = d.textbbox((0, 0), text, font=fnt)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    d.text((x0 + (x1 - x0 - tw) / 2 - bb[0], y0 + (y1 - y0 - th) / 2 - bb[1]), text, font=fnt, fill=fill)

def make(S):
    img = Image.new("RGBA", (S, S), GREEN)
    d = ImageDraw.Draw(img)
    # 背景填满深绿（maskable：内容居中留白，系统自行裁圆角）
    d.rectangle([0, 0, S, S], fill=GREEN)
    # 居中白色扑克牌
    cw, ch = int(S * 0.46), int(S * 0.62)
    cx, cy = (S - cw) // 2, int(S * 0.15)
    d.rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=int(S * 0.06),
                        fill=WHITE, outline=GOLD, width=max(2, int(S * 0.012)))
    sym  = font("C:/Windows/Fonts/seguisym.ttf", int(S * 0.30))
    symS = font("C:/Windows/Fonts/seguisym.ttf", int(S * 0.085))
    cn   = font("C:/Windows/Fonts/msyhbd.ttc",  int(S * 0.115))
    # 中央大红桃
    centered(d, [cx, cy + int(ch * 0.08), cx + cw, cy + int(ch * 0.78)], "♥", sym, RED)
    # 左上角 A + 小红桃
    d.text((cx + S * 0.035, cy + S * 0.025), "A", font=symS, fill=RED)
    d.text((cx + S * 0.04, cy + S * 0.115), "♥", font=symS, fill=RED)
    # 底部金色"整点"
    centered(d, [cx, cy + int(ch * 0.74), cx + cw, cy + ch - int(S * 0.02)], "整点", cn, GOLD)
    return img

base = make(512)
base.save(OUT + "icon-512.png")
make(192).save(OUT + "icon-192.png")
base.resize((180, 180), Image.LANCZOS).save(OUT + "apple-touch-icon-180.png")
base.resize((32, 32),  Image.LANCZOS).save(OUT + "favicon-32.png")
print("icons generated")
