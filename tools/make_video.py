"""Assemble the captioned demo video from the screenshots.

    python3 tools/make_video.py      # writes syllable-demo.mp4 (1920x1080, silent)

The video is silent on purpose: the caption band carries the argument, so it can
be watched anywhere, uploaded to YouTube as is, and narrated later without
re-recording the screen. Frames are piped straight into ffmpeg, so no PNG
sequence is left on disk.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT / "screenshots"
OUT = ROOT / "syllable-demo.mp4"

W, H = 1920, 1080
FPS = 24
BG = (10, 16, 22)
INK = (233, 239, 247)
MUTED = (147, 167, 189)
TEAL = (79, 209, 181)
AMBER = (255, 182, 72)
BAND_H = 172

FONT_DIR = Path("/usr/local/lib/python3.12/site-packages/matplotlib/mpl-data/fonts/ttf")
FONT_BOLD = FONT_DIR / "DejaVuSans-Bold.ttf"
FONT_REG = FONT_DIR / "DejaVuSans.ttf"


def font(path: Path, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(path), size)


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt, width: int) -> list[str]:
    words, lines, line = text.split(), [], ""
    for word in words:
        trial = (line + " " + word).strip()
        if draw.textlength(trial, font=fnt) <= width:
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def slide(shot: Path, kicker: str, caption: str) -> Image.Image:
    img = Image.new("RGB", (W, H), BG)
    shot_img = Image.open(shot).convert("RGB")
    shot_img = shot_img.resize((W, int(shot_img.height * W / shot_img.width)), Image.LANCZOS)
    shot_img = shot_img.crop((0, 0, W, min(shot_img.height, H - BAND_H)))
    img.paste(shot_img, (0, 0))

    draw = ImageDraw.Draw(img)
    draw.rectangle([0, H - BAND_H, W, H], fill=(8, 13, 20))
    draw.rectangle([0, H - BAND_H, W, H - BAND_H + 3], fill=(34, 50, 71))
    draw.rectangle([80, H - BAND_H + 38, 86, H - 34], fill=AMBER)

    draw.text((112, H - BAND_H + 22), kicker.upper(), font=font(FONT_BOLD, 21), fill=TEAL)

    room = W - 240
    size = 34
    lines = [caption]
    while size >= 25:
        f_cap = font(FONT_REG, size)
        lines = wrap(draw, caption, f_cap, room)
        if len(lines) <= 2:
            break
        size -= 2
    f_cap = font(FONT_REG, size)
    y = H - BAND_H + 54
    for line in lines:
        draw.text((112, y), line, font=f_cap, fill=INK)
        y += size + 10
    return img


def card(title: str, subtitle: str, foot: str, accent: tuple[int, int, int] = AMBER, big: int = 118) -> Image.Image:
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, 14, H], fill=accent)
    draw.text((150, 340), title, font=font(FONT_BOLD, big), fill=INK)
    y = 500
    for line in wrap(draw, subtitle, font(FONT_REG, 42), 1520):
        draw.text((154, y), line, font=font(FONT_REG, 42), fill=(199, 212, 227))
        y += 58
    for i, line in enumerate(wrap(draw, foot, font(FONT_REG, 29), 1520)):
        draw.text((154, H - 210 + i * 40), line, font=font(FONT_REG, 29), fill=MUTED)
    return img


def zoom(frame: Image.Image, t: float, amount: float = 0.04) -> Image.Image:
    scale = 1 + amount * t
    big = frame.resize((int(W * scale), int(H * scale)), Image.BILINEAR)
    left = (big.width - W) // 2
    top = (big.height - H) // 2
    return big.crop((left, top, left + W, top + H))


def fade(frame: Image.Image, amount: float) -> Image.Image:
    if amount >= 1:
        return frame
    return Image.blend(Image.new("RGB", (W, H), (0, 0, 0)), frame, max(0.0, amount))


def scenes() -> list[tuple[Image.Image, float, bool]]:
    needed = {
        "01-hero.png": None, "02-speech-map.png": None, "03-captions.png": None,
        "04-player.png": None, "05-before-repair.png": None, "06-after-repair.png": None,
        "07-method.png": None,
    }
    missing = [name for name in needed if not (SHOTS / name).is_file()]
    if missing:
        raise SystemExit(f"missing screenshots: {', '.join(missing)}")
    s = {name: SHOTS / name for name in needed}

    return [
        (card("SYLLABLE",
              "Captions in time with the script you already wrote. A recording plus the words you read "
              "becomes a subtitle file whose text you never have to proofread.",
              "Silicon Valley Buildathon 2026  ·  no upload, no account, no model  ·  56 tests",
              accent=TEAL), 7.0, False),
        (slide(s["01-hero.png"], "the problem",
               "Every other tool tries to hear your words and guess them. You already wrote them down."),
         12.0, True),
        (slide(s["02-speech-map.png"], "1 · speech map",
               "20 ms frames in dBFS, a noise floor from the quiet 20% of the file: where you were talking."),
         12.0, True),
        (slide(s["03-captions.png"], "2 · words on the clock",
               "Sentences over speaking time, words by syllable share, every sentence edge snapped onto a pause."),
         13.0, True),
        (slide(s["04-player.png"], "3 · the check",
               "Play it back with the spoken word lit up: the reading speed is measured, not eyeballed."),
         12.0, True),
        (slide(s["05-before-repair.png"], "4 · an auto-transcript",
               "The same take as a transcriber returns it: one long line per breath, captions that touch."),
         12.0, True),
        (slide(s["06-after-repair.png"], "5 · the repair",
               "Split at a word boundary, re-wrapped, time borrowed from the pause: twelve problems become none."),
         13.0, True),
        (slide(s["07-method.png"], "6 · measured",
               "32 ms median word-timing error over 330 words. Sentence edges: 588 ms by syllable share, 44 ms snapped."),
         13.0, True),
        (card("One HTML file",
              "The page is the program: decode, detection, timing, checks and export all run in the browser, "
              "and the audio never leaves it.",
              "MIT licensed  ·  Korean and Latin script profiles  ·  built for the Silicon Valley Buildathon, 2026",
              accent=TEAL, big=92), 8.0, False),
    ]


def main() -> int:
    plan = scenes()
    total = sum(sec for _, sec, _ in plan)
    print(f"{len(plan)} scenes, {total:.0f}s at {FPS} fps")

    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(OUT),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    index = 0
    for image, seconds, animate in plan:
        frames = max(1, int(round(seconds * FPS)))
        for n in range(frames):
            t = n / max(1, frames - 1)
            frame = zoom(image, t) if animate else image
            if index < FPS:
                frame = fade(frame, index / FPS)
            proc.stdin.write(frame.tobytes())
            index += 1
    proc.stdin.close()
    code = proc.wait()
    if code:
        print("ffmpeg failed", file=sys.stderr)
        return code
    print(f"wrote {OUT.name} ({OUT.stat().st_size / 1e6:.1f} MB, {index / FPS:.0f}s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
