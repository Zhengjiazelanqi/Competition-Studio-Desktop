"""Read-only Desktop collections. These files never establish Agent state or approvals."""
import hashlib
import json
from pathlib import Path


def location(data, key):
    return Path(data).absolute() / 'collections' / hashlib.sha256(key.encode()).hexdigest()


def _read(root, name, limit):
    path = root / name
    if not path.is_file():
        return None
    if path.resolve(strict=True) != path or path.stat().st_size > limit:
        raise ValueError('无法安全读取导入索引')
    data = json.loads(path.read_bytes())
    if not isinstance(data, dict) or data.get('schema') != 1:
        raise ValueError('导入索引格式无效')
    return data


def _relative(name):
    if not isinstance(name, str) or not name or any(c in name for c in ('\\', ':', '\0')):
        raise ValueError('无效的导入文件名')
    parts = name.split('/')
    if parts[-1] in {'.gitignore', '.gitattributes'}:
        parts.pop()
    if any(not part or part.endswith((' ', '.')) or part.startswith('.') for part in parts):
        raise ValueError('无效的导入相对路径')
    return name


def _catalog(root):
    index = _read(root, '.studio-index.json', 16 * 1024**2)
    if index is None:
        return {}
    rows = index.get('files')
    if not isinstance(rows, dict) or len(rows) > 30000:
        raise ValueError('导入文件清单无效')
    return rows


def summary(root):
    data = _read(root, '.studio-history.json', 4 * 1024**2)
    if not data:
        return None
    events = data['events']
    if not isinstance(events, list) or any(
            not isinstance(e, dict) or e.get('role') not in ('milestone', 'user', 'assistant') or
            not all(isinstance(e.get(k), str) for k in ('id', 'at', 'text')) for e in events):
        raise ValueError('导入的创作记录格式无效')
    return dict(title=str(data['title']), events=events, missing=int(data['missing']),
                report=str(root / _relative(data['report'])))


def inventory(root):
    # Reading a snapshot avoids thousands of disk queries on every UI poll.
    # Actual opens are separately authorized, resolved and verified in asset().
    items = []
    for rel, row in _catalog(root).items():
        p = root / _relative(rel)
        item = dict(path=str(p), name=p.name, ext=p.suffix.lower(), bytes=row['bytes'],
                    modified=row['modified'], source='历史导入', collection=row['collection'], phase=row['phase'])
        for attr in ('frame', 'cover'):
            if row.get(attr) is True:
                item[attr] = True
        if not item.get('frame') and item['ext'] in {'.png', '.jpg', '.jpeg'} and row.get('sha256'):
            item['assetDigest'] = row['sha256']
        items.append(item)
    return items


def asset(root, path):
    if not path.is_relative_to(root):
        return None
    rel = _relative(path.relative_to(root).as_posix())
    row = _catalog(root).get(rel)
    if not row or path.resolve(strict=True) != path or not path.is_file():
        raise ValueError('文件不在此项目的导入清单中')
    if path.stat().st_size != row['bytes']:
        raise ValueError('导入文件大小已变化，请核对原件')
    return path


def cover(root):
    data = _read(root, '.studio-history.json', 4 * 1024**2)
    if data and data.get('cover'):
        p = root / _relative(data['cover'])
        if p.suffix.lower() in {'.png', '.jpg', '.jpeg'} and p.is_file() and p.stat().st_size <= 80 * 1024**2:
            return str(asset(root, p))
    return None
