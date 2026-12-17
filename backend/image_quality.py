"""Deterministic measurements for visual review. These signals carry no verdict."""

import json
import os
from pathlib import Path
import re
import subprocess
import unicodedata

from PIL import Image, ImageChops, ImageFilter, ImageStat

GRID = (96, 96)
EDGE_THRESHOLD = 24


def expected_lines(value):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 40 or any(
        not isinstance(line, str) or not 0 < len(line.strip()) <= 150 or not line.strip().isprintable()
        for line in value
    ):
        raise ValueError('预期文字最多 40 行，每行 1–150 个可打印字符。')
    return list(dict.fromkeys(line.strip() for line in value))


def read_windows_ocr(path):
    executable = Path(os.environ.get('SystemRoot', 'C:/Windows')) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    script = Path(__file__).with_name('image_ocr.ps1')
    try:
        process = subprocess.run(
            [str(executable), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
             str(script), '-ImagePath', str(Path(path).resolve())],
            stdin=subprocess.DEVNULL, capture_output=True, encoding='utf-8', errors='strict',
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), timeout=12,
        )
        if process.returncode or len(process.stdout) > 65_536:
            return {'status': 'unavailable'}
        result = json.loads(process.stdout)
        return result if isinstance(result, dict) else {'status': 'unavailable'}
    except subprocess.TimeoutExpired:
        return {'status': 'timeout'}
    except (OSError, ValueError):
        return {'status': 'unavailable'}


def normalized_line(value):
    text = ' '.join(unicodedata.normalize('NFKC', value).split())
    return re.sub(r'(?<=[\u3400-\u9fff]) (?=[\u3400-\u9fff])', '', text)


def check_text(path, expected):
    result = read_windows_ocr(path)
    status = result.get('status')
    evidence = {'engine': 'Windows.Media.Ocr', 'status': status if status in ('timeout', 'too_large') else 'unavailable'}
    lines = result.get('lines')
    if status == 'recognized' and isinstance(lines, list) and all(isinstance(line, str) for line in lines):
        recognized = {normalized_line(line) for line in lines if line.strip()}
        evidence.update(status='recognized', language=result.get('language'), recognizedLineCount=len(lines))
        evidence['checks'] = [{'expected': label, 'matched': normalized_line(label) in recognized} for label in expected]
    else:
        evidence['checks'] = [{'expected': label, 'matched': None} for label in expected]
    return evidence


def thumbnail(image):
    copy = image.convert('RGB')
    copy.thumbnail((256, 256), Image.Resampling.BOX)
    return copy


def edges(image):
    mask = image.convert('L').filter(ImageFilter.FIND_EDGES)
    # FIND_EDGES copies frame pixels. Exclude that artificial border.
    return mask.crop((1, 1, mask.width - 1, mask.height - 1))


def image_signals(image):
    sample = thumbnail(image)
    luminance = sample.convert('L')
    histogram = luminance.histogram()
    pixels = sum(histogram)
    result = {
        'schemaVersion': 1,
        'meanLuminance': round(ImageStat.Stat(luminance).mean[0], 2),
        'nearBlackPercent': round(100 * sum(histogram[:7]) / pixels, 2),
        'nearWhitePercent': round(100 * sum(histogram[249:]) / pixels, 2),
    }
    if min(sample.size) > 2:
        edge = edges(sample)
        result['edgeVariation'] = round(ImageStat.Stat(edge).stddev[0], 2)
        box = edge.point(lambda pixel: 255 if pixel >= EDGE_THRESHOLD else 0).getbbox()
        if box:
            result['edgeBoundsPercent'] = [
                round(100 * (value + 1) / sample.size[index % 2], 2) for index, value in enumerate(box)
            ]
    return result


def overlap(before, after):
    shared = ImageChops.darker(before, after).histogram()[255]
    combined = ImageChops.lighter(before, after).histogram()[255]
    return round(100 * shared / combined, 2) if combined else None


def compare_signals(original, output, before, after):
    luma_edges = [edges(image).point(lambda pixel: 255 if pixel >= EDGE_THRESHOLD else 0)
                  for image in (before, after)]
    result = {
        'schemaVersion': 1,
        'edgeOverlapPercent': overlap(*luma_edges),
        'meanRgbChannelShift': [round(target - source, 2) for source, target in zip(
            ImageStat.Stat(before).mean, ImageStat.Stat(after).mean)],
    }
    if all('A' in image.getbands() or 'transparency' in image.info for image in (original, output)):
        silhouettes = [image.convert('RGBA').getchannel('A').resize(GRID, Image.Resampling.BOX)
                       .point(lambda pixel: 255 if pixel >= 128 else 0) for image in (original, output)]
        # Opaque images supply no foreground silhouette.
        if all(mask.getextrema() == (0, 255) for mask in silhouettes):
            result['alphaSilhouetteOverlapPercent'] = overlap(*silhouettes)
    return result
