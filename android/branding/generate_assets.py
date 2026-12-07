"""Regenerates the Android launcher icons, splash screens and web icons.

Sources: logo-source.png (circle logo) and splash-source.png (logo + wordmark).
Both sources have an opaque, fake transparency checkerboard, so the green ink is
extracted into an alpha mask and recomposited on clean backgrounds.

Usage: python3 generate_assets.py   (requires Pillow and numpy)
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
RES = HERE.parent / 'project/app/src/main/res'
WEB_PUBLIC = HERE.parents[1] / 'web/public'

INK = np.array([8, 100, 53], dtype=float)
LAUNCHER_BACKGROUND = (221, 247, 227)
SPLASH_TOP = (221, 248, 226)
SPLASH_BOTTOM = (181, 247, 194)


def extract_ink(image, background):
    """Returns an RGBA image of the ink; background is an (H, W, 3) array."""
    pixels = np.asarray(image.convert('RGB'), dtype=float)
    direction = background - INK
    alpha = ((background - pixels) * direction).sum(axis=2) / (direction ** 2).sum(axis=2)
    alpha = np.clip((alpha - 0.12) / 0.8, 0, 1)
    out = np.zeros(pixels.shape[:2] + (4,), dtype=np.uint8)
    out[..., :3] = INK.astype(np.uint8)
    out[..., 3] = (alpha * 255).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def crop_to_content(ink, threshold=128):
    bbox = ink.getchannel('A').point(lambda v: 255 if v > threshold else 0).getbbox()
    return ink.crop(bbox)


def load_logo():
    source = Image.open(HERE / 'logo-source.png')
    background = np.full((source.height, source.width, 3), 248.0)
    ink = crop_to_content(extract_ink(source, background))
    return ink


def load_splash_logo():
    source = Image.open(HERE / 'splash-source.png').convert('RGB')
    pixels = np.asarray(source, dtype=float)
    # Per-row background estimated from a clean strip of the gradient panel.
    strip = np.median(pixels[:, 125:215, :], axis=1)
    background = np.repeat(strip[:, None, :], source.width, axis=1)
    ink = extract_ink(source, background)
    alpha = np.array(ink.getchannel('A'))
    alpha[:, :120] = 0
    alpha[:, 660:] = 0
    alpha[470:, :] = 0  # the faint trail is not reproduced
    ink.putalpha(Image.fromarray(alpha))
    return crop_to_content(ink, 100)


def disc_logo(logo, size, margin=0.0, background=None, shape='square'):
    """Logo (white disc + ink) centered on a size x size canvas."""
    canvas = Image.new('RGBA', (size, size), background or (0, 0, 0, 0))
    if shape == 'round':
        mask = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
        canvas.putalpha(mask)
    elif shape == 'rounded':
        mask = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), size // 5, fill=255)
        canvas.putalpha(mask)
    diameter = round(size * (1 - 2 * margin))
    scaled = logo.resize((diameter, diameter), Image.LANCZOS)
    disc = Image.new('RGBA', (diameter, diameter), (0, 0, 0, 0))
    inset = max(1, round(diameter * 0.015))
    ImageDraw.Draw(disc).ellipse((inset, inset, diameter - inset - 1, diameter - inset - 1), fill=(255, 255, 255, 255))
    disc.alpha_composite(scaled)
    offset = (size - diameter) // 2
    layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    layer.paste(disc, (offset, offset))
    canvas.alpha_composite(layer)
    return canvas


def gradient(width, height):
    top = np.array(SPLASH_TOP, dtype=float)
    bottom = np.array(SPLASH_BOTTOM, dtype=float)
    t = np.linspace(0, 1, height)[:, None, None]
    column = top * (1 - t) + bottom * t
    return Image.fromarray(np.repeat(column, width, axis=1).astype(np.uint8), 'RGB').convert('RGBA')


def make_splash(content, width, height):
    canvas = gradient(width, height)
    target_width = min(width, height * 0.62) * 0.62
    scale = target_width / content.width
    size = (round(content.width * scale), round(content.height * scale))
    scaled = content.resize(size, Image.LANCZOS)
    canvas.alpha_composite(scaled, ((width - size[0]) // 2, round((height - size[1]) * 0.42)))
    return canvas.convert('RGB')


def main():
    logo = load_logo()

    launcher_sizes = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
    foreground_sizes = {key: round(value * 108 / 48) for key, value in launcher_sizes.items()}
    background = LAUNCHER_BACKGROUND + (255,)
    for density, size in launcher_sizes.items():
        folder = RES / f'mipmap-{density}'
        disc_logo(logo, size, 0.1, background, 'rounded').save(folder / 'ic_launcher.png')
        disc_logo(logo, size, 0.1, background, 'round').save(folder / 'ic_launcher_round.png')
        disc_logo(logo, foreground_sizes[density], 0.195).save(folder / 'ic_launcher_foreground.png')

    splash = load_splash_logo()
    portrait = {'mdpi': (320, 480), 'hdpi': (480, 800), 'xhdpi': (720, 1280), 'xxhdpi': (960, 1600), 'xxxhdpi': (1280, 1920)}
    for density, (width, height) in portrait.items():
        make_splash(splash, width, height).save(RES / f'drawable-port-{density}/splash.png')
        make_splash(splash, height, width).save(RES / f'drawable-land-{density}/splash.png')
    make_splash(splash, 480, 320).save(RES / 'drawable/splash.png')

    WEB_PUBLIC.mkdir(exist_ok=True)
    for name, size in {'favicon-32.png': 32, 'icon-192.png': 192, 'icon-512.png': 512}.items():
        disc_logo(logo, size, 0.02 if size == 32 else 0.0).save(WEB_PUBLIC / name)
    disc_logo(logo, 180, 0.12, background).save(WEB_PUBLIC / 'apple-touch-icon.png')
    disc_logo(logo, 256, 0.02).save(
        WEB_PUBLIC / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (256, 256)]
    )


if __name__ == '__main__':
    main()
