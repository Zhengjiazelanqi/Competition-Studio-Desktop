"""Project-local creative revisions. No Agent or Launcher state is modified."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import uuid
import zipfile

if __package__:
    from . import creation_history
else:
    import creation_history


def _adapter():
    # service imports this module for both CLI dispatch and the asset allowlist.
    if __package__:
        from . import service
    else:
        import service
    return service

MAX_FILES = 256
STATUSES = ('candidate', 'adopted', 'preserve', 'revise', 'rejected')
CATEGORIES = ('投稿文件', '工程源文件', '视觉素材', '展示资料', '制作资料', '检查记录')
TYPES = {
    '投稿文件': '.pdf .docx',
    '工程源文件': '.3dm .gh .ghx .bip .ksp .blend .ai .psd .dwg .fbx .skp .c4d .indd',
    '视觉素材': '.png .jpg .jpeg .webp .tif .tiff .bmp .svg .gif .exr .hdr',
    '展示资料': '.pptx .mp4 .mov .webm .m4v .mp3 .wav .avi',
    '制作资料': '.stl .obj .step .stp .iges .igs .3mf .dxf .gltf .glb .xlsx',
    '检查记录': '.txt .md .csv',
}
FORMATS = {ext: category for category, extensions in TYPES.items() for ext in extensions.split()}
INTERNAL = frozenset((
    'state', 'history', 'invocations', 'design-experience', 'node_modules',
    'logs', 'log', 'config', 'credentials', 'jobs', 'approvals', 'control', 'runtime',
    'agents.md', 'readme.md', 'prompt.txt', 'stderr.txt', 'stdout.txt', 'instructions.md',
    'status.md', 'decisions.md',
))
SENSITIVE = re.compile(
    r'api[_ -]?key|secret|password|credentials?|authorization|access[_ -]?token|'
    r'refresh[_ -]?token|private[_ -]?key|\.log\.|(?:^|[-_. ])logs?(?:$|[-_. ])|'
    r'密钥|口令|密码|令牌|运行日志|来源清单|原件与来源|sk-[A-Za-z0-9_-]{12,}', re.I)
HEX = re.compile('[a-f0-9]{64}')


def _local(path):
    """Reject redirected reads and writes, including parent directory junctions."""
    if path.resolve() != path or path.is_symlink():
        raise ValueError('创作资料不能使用链接或目录联接')
    return path


def _project(service, key):
    kind, root = service.project_path(key)
    if key in service.settings().get('deletedProjects', []):
        raise ValueError('项目已从列表移除')
    workspace = root / 'workspace' if kind == 'run' else root
    return _local(workspace.absolute())


def _directory(service, key, area='creative'):
    name = hashlib.sha256(key.encode()).hexdigest()[:24]
    return _local(service.data.absolute() / area / name)


def _state(directory):
    path = _local(directory / 'versions.json')
    if not path.exists():
        return {'versions': [], 'current': ''}
    data = _adapter().read(path)
    by_id = set()
    try:
        if data['schema'] != 1 or not isinstance(data['versions'], list):
            raise ValueError('版本索引格式不支持')
        for row in data['versions']:
            if (not re.fullmatch('[a-f0-9]{32}', row['id']) or row['id'] in by_id
                    or (row['parent'] and row['parent'] not in by_id)
                    or row['status'] not in STATUSES or not isinstance(row['feedback'], list)
                    or not isinstance(row['files'], list) or len(row['files']) > MAX_FILES):
                raise ValueError('版本索引不一致')
            for f in row['files']:
                if (not HEX.fullmatch(f['sha256']) or not Path(f['path']).is_absolute()
                        or f['category'] not in CATEGORIES or Path(f['name']).name != f['name']):
                    raise ValueError('版本素材索引不一致')
            by_id.add(row['id'])
        if data['current'] not in by_id:
            raise ValueError('当前版本已失效')
    except (KeyError, TypeError) as exc:
        raise ValueError('版本记录损坏，请先核对本地索引') from exc
    return {'versions': data['versions'], 'current': data['current']}


def get_state(service, key):
    _project(service, key)
    return _state(_directory(service, key))


def _category(relative):
    for part in relative.parts:
        if (part.startswith(('.', '~$')) or part.casefold() in INTERNAL or SENSITIVE.search(part)
                or re.search(r'[<>:"/\\|?*\x00-\x1f]', part)):
            raise ValueError('创作版本不能包含内部记录、日志或敏感文件')
    ext = relative.suffix.lower()
    if ext not in FORMATS:
        raise ValueError('该格式不作为创作素材归档')
    if re.search(r'预览|缩略图|检查|preview|thumbnail|proof', relative.stem, re.I):
        if FORMATS[ext] in ('视觉素材','投稿文件'):
            return '检查记录'
    if FORMATS[ext] == '视觉素材' and re.search(r'投稿|终稿|提交|展板|(?:^|[-_ ])board[-_ 0-9]', relative.stem, re.I):
        return '投稿文件'
    return FORMATS[ext]


def _check_bytes(path, expected=None):
    _local(path)
    info = path.stat()
    if not path.is_file() or info.st_nlink != 1 or info.st_size <= 0:
        raise ValueError('素材为空、已删除或使用了硬链接')
    if path.suffix.lower() in ('.txt', '.md', '.csv', '.svg'):
        if info.st_size > 8 * 1024**2:
            raise ValueError('文本素材超过 8 MB，请拆分或转为 PDF')
        raw = path.read_bytes()
        text = raw.decode('utf-8-sig')
        if ('\x00' in text or _adapter().redact(text) != text or
                re.search(r'-----BEGIN [\w ]*PRIVATE KEY-----|(?:^|\s)[A-Za-z]:[\\/]', text)):
            raise ValueError('文本素材含疑似密钥或本机路径，请先检查')
        sha = hashlib.sha256(raw).hexdigest()
    else:
        sha = _adapter().digest(path)
    if expected is not None and sha != expected:
        raise ValueError('素材与登记的 SHA-256 不符')
    return sha, info.st_size


def _snapshot_path(directory, item):
    return directory / 'assets' / (item['sha256'] + Path(item['name']).suffix.lower())


def _save_snapshot(directory, item):
    path = _local(_snapshot_path(directory, item))
    if path.exists():
        _check_bytes(path, item['sha256'])
    else:
        path.parent.mkdir(exist_ok=True, parents=True)
        temp = path.with_name(uuid.uuid4().hex + '.tmp')
        try:
            with _local(Path(item['path'])).open('rb') as src, temp.open('xb') as target:
                shutil.copyfileobj(src, target, 1024**2)
            if _adapter().digest(temp) != item['sha256']:
                raise ValueError('建版过程中素材已变化，未创建版本')
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
    item['snapshot'] = str(path)


def _snapshot_item(service, key, path):
    p = Path(path)
    directory = _directory(service, key)
    if not p.is_relative_to(directory / 'assets'):
        return None
    _project(service, key)
    for version in _state(directory)['versions']:
        for item in version['files']:
            if item.get('snapshot') == str(p) and p == _snapshot_path(directory, item):
                _check_bytes(p, item['sha256'])
                return item
    raise ValueError('快照未绑定当前项目的版本')


def snapshot_file(service, key, path):
    """Only pinned, intact snapshots owned by this project can be opened."""
    return Path(path) if _snapshot_item(service, key, path) else None


class _Index:
    """Read each project catalogue at most once for a batch of references."""
    def __init__(self, service, key):
        self.service, self.key = service, key
        self.workspace = _project(service, key)
        self.archive = creation_history.location(service.data, key)
        self.rows = self.catalog = None

    def resolve(self, name):
        if not isinstance(name, str) or not name or not Path(name).is_absolute() or '..' in Path(name).parts:
            raise ValueError('请从本项目选择有效素材')
        p = Path(name)
        if p.is_relative_to(self.archive):
            relative = p.relative_to(self.archive)
            if self.catalog is None:
                self.catalog = creation_history._catalog(self.archive)
            row = self.catalog.get(relative.as_posix())
            if not row or not HEX.fullmatch(str(row.get('sha256', ''))):
                raise ValueError('历史素材未登记或缺少校验值')
            source, expected = '历史导入', row['sha256']
        elif pinned := _snapshot_item(self.service, self.key, p):
            # Keep the registered design filename when branching from a content-addressed copy.
            _category(Path(pinned['name']))
            return dict(path=str(p), name=pinned['name'], category=pinned['category'],
                        sha256=pinned['sha256'], bytes=p.stat().st_size, source='版本快照')
        else:
            if self.rows is None:
                self.rows = {f['path']: f for f in self.service.files(self.key)}
            row = self.rows.get(str(p))
            if not row:
                raise ValueError('素材未登记在当前项目中')
            source = row['source']
            expected = row.get('assetDigest') or row.get('sha256')
            if p.is_relative_to(self.workspace):
                relative = p.relative_to(self.workspace)
            elif source == '创作导入':
                if self.service.allowed_file(self.key, str(p)) != p:
                    raise ValueError('创作导入来源不匹配')
                relative = Path(p.name)
            elif source == 'Launcher artifact':
                if (p.is_relative_to(self.service.data.absolute())
                        or any(p.is_relative_to(root.absolute()) for _, root in self.service.paths())):
                    raise ValueError('外部素材不能引用其他项目或内部数据')
                relative = Path(p.name)
            else:
                raise ValueError('素材不属于当前项目')
        category = _category(relative)
        sha, size = _check_bytes(p, expected)
        if row.get('bytes', size) != size:
            raise ValueError('文件大小与登记信息不符')
        return dict(path=str(p), name=p.name, category=category, sha256=sha, bytes=size, source=source)


def resolve_files(service, key, paths):
    if not isinstance(paths, list) or len(paths) > MAX_FILES:
        raise ValueError(f'每次最多选择 {MAX_FILES} 个文件')
    index, seen, files = _Index(service, key), set(), []
    for name in paths:
        if not isinstance(name, str):
            raise ValueError('请选择项目文件')
        if Path(name) not in seen:
            seen.add(Path(name))
            files.append(index.resolve(name))
    return files


def _version(data, identifier):
    for row in data['versions']:
        if row['id'] == identifier:
            return row
    raise ValueError('找不到该项目的创作版本')


def _text(value, limit):
    if not isinstance(value, str) or len(value) > limit or '\x00' in value:
        raise ValueError(f'请输入不超过 {limit} 字的文字')
    return value.strip()


def edit(service, payload, *, review=None):
    core = _adapter()
    key, op = payload['project'], payload.get('op')
    _project(service, key)
    directory = _directory(service, key)
    with core.exclusive(_local(directory / 'versions.lock'), wait=True):
        data = _state(directory)
        identifier = payload.get('id', '')
        if op == 'branch':
            parent = _version(data, identifier) if identifier else None
            label = _text(payload.get('label', ''), 128) or f"版本 {len(data['versions']) + 1:02}"
            reason = _text(payload.get('text', ''), 4000)
            references = parent.get('references', []) if parent else []
            if 'references' in payload:
                if __package__:
                    from .creative_context import verified_references
                else:
                    from creative_context import verified_references
                references = verified_references(service, key, payload['references'])
            if 'paths' in payload:
                files = resolve_files(service, key, payload['paths'])
                if 'expected' in payload and payload['expected'] != {f['path']: f['sha256'] for f in files}:
                    raise ValueError('本轮产物内容与已核验记录不符')
                for item in files:
                    if item['source'] == '版本快照':
                        item['snapshot'] = item['path']
                    elif item['source'] not in ('历史导入', '创作导入'):
                        _save_snapshot(directory, item)
            else:
                files = parent['files'] if parent else []
            row = dict(id=uuid.uuid4().hex, parent=identifier or '', label=label, createdAt=core.now(),
                       reason=reason, status='candidate', favorite=False, files=files,
                       references=references, feedback=[])
            if review is not None:
                row['review'] = review
            data['versions'].append(row)
            if not data['current'] or data['current'] == payload.get('activateIfCurrent', data['current']):
                data['current'] = row['id']
        else:
            row = _version(data, identifier)
            if op == 'select':
                data['current'] = identifier
            elif op == 'favorite':
                row['favorite'] = not row['favorite']
            elif op == 'feedback':
                status = payload.get('status', row['status'])
                text = _text(payload.get('text', ''), 4000)
                if status not in STATUSES or not text and status == row['status']:
                    raise ValueError('请选择版本决定或填写反馈')
                row['feedback'].append(dict(text=text, at=core.now(), status=status))
                row['status'] = status
            else:
                raise ValueError('未知版本操作')
        core.atomic(directory / 'versions.json', dict(data, schema=1))
    return data


def _delivery_source(index, item):
    try:
        source = index.resolve(item['path'])
        if source['sha256'] == item['sha256'] and source['name'] == item['name']:
            return Path(source['path']), False
    except (OSError, ValueError):
        pass
    if item.get('snapshot'):
        try:
            path = snapshot_file(index.service, index.key, item['snapshot'])
            if path and path == _snapshot_path(_directory(index.service, index.key), item):
                return path, True
        except (OSError, ValueError):
            pass
    return None, False


def _member(item, used):
    original = Path(item['name'])
    _category(original)
    name = f"{item['category']}/{original.name}"
    n = 1
    while name.casefold() in used:
        n += 1
        name = f"{item['category']}/{original.stem} ({n}){original.suffix}"
    used.add(name.casefold())
    return name


def delivery_file(service, key, path):
    """Allow opening an intact package only in its owning project's delivery directory."""
    p = Path(path)
    directory = _directory(service, key, 'deliveries')
    if not p.is_relative_to(directory):
        return None
    _project(service, key)
    match = re.fullmatch(r'(?:交付|缺件)-[a-f0-9]{8}-[a-f0-9]{12}-([a-f0-9]{64})\.zip', p.name)
    if p.parent != directory or not match or _adapter().digest(_local(p)) != match[1]:
        raise ValueError('交付包未登记或内容已变化')
    return p


def deliver(service, payload):
    """Produce a local ZIP and verify the compressed contents before publishing it."""
    key = payload['project']
    version = _version(get_state(service, key), payload.get('id'))
    if not version['files']:
        raise ValueError('请先将作品文件加入版本')
    index = _Index(service, key)
    directory = _directory(service, key, 'deliveries')
    directory.mkdir(exist_ok=True, parents=True)
    token = uuid.uuid4().hex
    temp = directory / (token + '.tmp')
    entries, missing, recovered = [], [], []
    counts = dict.fromkeys(CATEGORIES, 0)
    used = {'检查记录/manifest.json', '检查记录/核验结果.txt'}
    try:
        with zipfile.ZipFile(temp, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=1,
                             strict_timestamps=False) as archive:
            for category in CATEGORIES:
                archive.mkdir(category)
            for item in version['files']:
                member = _member(item, used)
                source, fallback = _delivery_source(index, item)
                if not source:
                    missing.append(member)
                    continue
                if fallback:
                    recovered.append(member)
                archive.write(_local(source), member)
                entries.append(dict(path=member, sha256=item['sha256'], bytes=item['bytes']))
                counts[item['category']] += 1
            manifest = dict(schema=1, version=version['id'], parent=version['parent'],
                            createdAt=_adapter().now(), files=entries, missing=missing, recovered=recovered,
                            categories=counts, algorithm='SHA-256')
            archive.writestr('检查记录/manifest.json', json.dumps(manifest, indent=2, ensure_ascii=False))
            lines = ['创作版本 ' + version['id'], f'已收录 {len(entries)} 个文件。仅核对所选文件的内容，未核验赛事要求。',
                     f'缺失或变更且无法恢复的文件共 {len(missing)} 个', *missing,
                     f'从版本快照恢复的文件共 {len(recovered)} 个', *recovered]
            archive.writestr('检查记录/核验结果.txt', '\n'.join(lines))
        with zipfile.ZipFile(temp) as archive:
            if json.loads(archive.read('检查记录/manifest.json')) != manifest:
                raise ValueError('交付清单核验失败')
            archive.read('检查记录/核验结果.txt')
            for entry in entries:
                with archive.open(entry['path']) as stream:
                    if hashlib.file_digest(stream, 'sha256').hexdigest() != entry['sha256']:
                        raise ValueError('打包期间素材已变化，未发布交付包')
                if archive.getinfo(entry['path']).file_size != entry['bytes']:
                    raise ValueError('打包文件大小核验失败')
        digest = _adapter().digest(temp)
        prefix = '缺件' if missing else '交付'
        target = directory / f"{prefix}-{version['id'][:8]}-{token[:12]}-{digest}.zip"
        os.replace(temp, target)
        return dict(path=str(target), files=len(entries), missing=missing, recovered=recovered,
                    categories=counts, sha256=digest, verified=not missing)
    finally:
        temp.unlink(missing_ok=True)
