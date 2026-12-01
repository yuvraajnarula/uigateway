"""Build site/demo.gif from the captured frames.

    python demo/restaurant/gif.py

Optional tooling: the README GIF is a committed artifact, so this only needs to
run when the page or the frames change. Requires Pillow (`pip install pillow`).
`node demo/restaurant/shoot.mjs` regenerates the PNG frames first.
"""

from pathlib import Path

from PIL import Image

FRAMES = [
    ("01-hero.png", 2600),
    ("03-menu.png", 2200),
    ("04-reserve.png", 2600),
]
WIDTH = 1000

root = Path(__file__).resolve().parent
screenshots = root / "screenshots"
out = root.parents[1] / "site" / "demo.gif"

images = []
for name, duration in FRAMES:
    frame = Image.open(screenshots / name).convert("RGB")
    height = round(frame.height * WIDTH / frame.width)
    frame = frame.resize((WIDTH, height), Image.LANCZOS)
    images.append(frame.quantize(colors=128, method=Image.MEDIANCUT, dither=Image.FLOYDSTEINBERG))

images[0].save(
    out,
    save_all=True,
    append_images=images[1:],
    duration=[duration for _, duration in FRAMES],
    loop=0,
    optimize=True,
    disposal=2,
)

print(f"wrote {out.relative_to(root.parents[1])} ({out.stat().st_size // 1024} KB)")
