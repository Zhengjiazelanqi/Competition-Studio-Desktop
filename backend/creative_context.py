"""Local project data. Only the installed Agent produces execution records."""
import hashlib
import json
import math
import shutil
import uuid
from pathlib import Path

try:
    from . import creation_history, creative_store
except ImportError:
    import creation_history, creative_store

FORMATS = {'.jpg','.jpeg','.png','.pdf','.3dm','.gh','.ghx','.obj','.bip','.ksp','.3mf','.stp',
           '.step','.stl','.blend','.svg','.ai','.psd','.pptx','.docx','.mp4','.mov','.webp','.dxf',
           '.dwg','.tif','.tiff','.glb','.gltf','.fbx','.md','.txt','.csv'}
STATES = ('confirmed','target','measured','rejected','unverified')
MODES = ('competition','free','continue')


def file_hash(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def location(s, key):
    s.project_path(key)
    if key in s.settings().get('deletedProjects', []):
        raise ValueError('项目已从列表移除')
    root = s.data / 'creative-imports' / hashlib.sha256(key.encode()).hexdigest()
    if root.resolve() != root.absolute():
        raise ValueError('导入目录已变化')
    return root


def imported(s, key):
    base = location(s, key)
    result = []
    for entry in base.glob('*/manifest.json'):
        if entry.resolve() != entry.absolute() or entry.stat().st_size > 2_000_000:
            raise ValueError('导入索引无效')
        for row in json.loads(entry.read_bytes()):
            p = entry.parent / row['name']
            if p.parent != entry.parent or p.resolve() != p.absolute() or p.suffix.lower() not in FORMATS:
                raise ValueError('导入路径无效')
            result.append({**row, 'path': str(p), 'source': '创作导入'})
    return result


def import_sources(s, payload):
    """Only called with paths from Electron's own open-file dialog."""
    key, paths = payload['project'], payload['paths']
    if not isinstance(paths, list) or not 1 <= len(paths) <= 256:
        raise ValueError('请选择 1 至 256 份文件')
    base = location(s, key)
    sources = [Path(raw) for raw in paths]
    if len({p.name.casefold() for p in sources}) != len(paths):
        raise ValueError('存在同名文件，请分批导入')
    for p in sources:
        if (not p.is_absolute() or p.resolve(strict=True) != p or not p.is_file()
                or p.suffix.lower() not in FORMATS or not p.stat().st_size or p.name.startswith('.')):
            raise ValueError('请选择支持的非空设计文件')
    folder = base / uuid.uuid4().hex
    folder.mkdir(parents=True)
    rows = []
    for p in sources:
        dest = folder / p.name
        with p.open('rb') as src, dest.open('xb') as dst:
            shutil.copyfileobj(src, dst, 1024*1024)
        sha = file_hash(dest)
        if sha != file_hash(p):
            raise ValueError('来源在复制时发生变化，未登记本批资料')
        rows.append(dict(s.file_info(dest, folder, '创作导入'), assetDigest=sha))
    manifest = folder / 'manifest.json'
    temp = folder / 'manifest.tmp'
    temp.write_text(json.dumps(rows, ensure_ascii=False), encoding='utf-8')
    temp.rename(manifest)
    s.audit('creative_import', {'project': key, 'files': len(rows)})
    return rows


def memories(s, key, detail=None):
    kind, root = s.project_path(key)
    settings = s.settings()
    form = settings['drafts'].get(key, {})
    # A display name by itself is insufficient to bind private memories to a new competition.
    history = detail.get('retrospective') if detail else creation_history.summary(creation_history.location(s.data, key))
    name = form.get('name', '').strip()
    intent = detail.get('intent') if detail else (json.loads((root/'intent.json').read_bytes()) if kind == 'run' else {})
    context = (intent or {}).get('experience_context', {})
    records, exclusions = [], []
    if name and history and name == history['title'] and kind == 'run':
        check = s.official(['experience-status','--project-name',name,'--project-type',
                            context.get('project_type','industrial_product')])
        if not check['ok']:
            raise ValueError('项目经验未能核验，请检查 Agent 版本和来源。' + check.get('error','')[:300])
        value = check['value']
        if value.get('context',{}).get('project_name') != name:
            raise ValueError('项目经验身份不匹配')
        for r in value['rules']:
            if r.get('project') != name or r.get('scope') != 'project_only':
                continue
            records.append({k:r.get(k) for k in ('id','claim','action','rule_sha256','sources')})
        exclusions = value.get('excluded', [])
    notes = settings.get('creativeMemory', {}).get(key, [])
    return dict(history=records, excluded=exclusions, project=notes,
                preferences=settings.get('designPreferences', []),
                specialist=context.get('project_type','industrial_product'))


def remember(s, payload, exclusive, atomic, now):
    key = payload['project']
    location(s, key)
    status, text = payload['status'], payload['text']
    scope = payload.get('scope', 'project')
    if (status not in STATES or scope not in ('project','preference') or not isinstance(text,str)
            or not text.strip() or len(text)>1200):
        raise ValueError('请核对记录类型和内容')
    with exclusive(s.data/'index.lock', wait=True):
        settings = s.settings()
        records = (settings.setdefault('designPreferences', []) if scope == 'preference' else
                   settings.setdefault('creativeMemory', {}).setdefault(key, []))
        replaces = payload.get('replaces')
        if replaces and not any(row['id']==replaces and not row.get('superseded') for row in records):
            raise ValueError('原记录已变化，请刷新后重试')
        rid = uuid.uuid4().hex
        for row in records:
            if row['id']==replaces:
                row['superseded']=rid
        records.append(dict(id=rid, at=now(), text=text.strip(), status=status, source='desktop_user'))
        atomic(s.data/'index.json', settings)
    s.audit('creative_memory', dict(project=key,scope=scope,status=status,id=rid))
    return memories(s,key)


def verified_result(root, event):
    """Read only signed output paths, never interpret a stray file as a decision."""
    if not event or event.get('event') != 'invocation_finished':
        return None
    rows = [r for r in event.get('files',[]) if Path(r['path']).name=='creative-result.json']
    if len(rows)!=1:
        return None
    row = rows[0]
    path = Path(row['path'])
    try:
        if (path.resolve(strict=True)!=path or not path.is_relative_to(root.resolve()/'workspace')
                or path.stat().st_size>256*1024 or file_hash(path)!=row['sha256']):
            return None
        value = json.loads(path.read_bytes())
        if not isinstance(value,dict) or value.get('schema_version')!=1 or not isinstance(value.get('summary'),str):
            return None
        return value
    except (OSError,ValueError,KeyError):
        return None


def verified_references(s, key, refs):
    if not isinstance(refs,list) or len(refs)>16 or not all(isinstance(r,dict) for r in refs):
        raise ValueError('引用文件最多 16 份')
    if not refs:
        return []
    files = creative_store.resolve_files(s,key,[r['path'] for r in refs])
    if len(files)!=len(refs):
        raise ValueError('请移除重复引用')
    result=[]
    for ref,row in zip(refs,files):
        if ref.get('sha256') != row['sha256']:
            raise ValueError('引用文件已变化，请重新选择')
        item = {k:row[k] for k in ('path','name','category','sha256')}
        box = ref.get('region')
        if box is not None:
            if (not isinstance(box,dict) or set(box)!=set('xywh') or
                    not all(type(v) in (int,float) and math.isfinite(v) and 0<=v<=1 for v in box.values()) or
                    min(box['w'],box['h'])<=0 or box['x']+box['w']>1.000001 or box['y']+box['h']>1.000001 or
                    Path(item['path']).suffix.lower() not in ('.png','.jpeg','.jpg')):
                raise ValueError('画布选区无效')
            item['region']=box
        result.append(item)
    return result


def build(s, detail, payload, folder):
    key, intent = detail['id'], detail['intent']
    mode = intent.get('mode','competition')
    draft = payload.get('creative') or {}
    if not isinstance(draft,dict) or draft.get('reviewMode','create') not in ('create','review','blind'):
        raise ValueError('创作任务类型无效')
    role = draft.get('reviewMode','create')
    if role in ('blind','review'):
        latest = (detail.get('conversation') or [{}])[-1]
        approvals = (detail.get('state') or {}).get('approvals') or {}
        if latest.get('questions') or any(a.get('status') == 'pending' for a in approvals.values()):
            raise ValueError('请先处理待答问题及审批，再单独评审作品')
        if not draft.get('references'):
            raise ValueError('评审需要选择作品')
    refs = verified_references(s,key,draft.get('references',[]))
    if role=='blind':
        if (len(refs)!=2 or refs[0]['sha256']==refs[1]['sha256'] or payload.get('desktopImages')
                or payload.get('opinionIds')):
            raise ValueError('盲评仅接受两份不同图片，请先处理待答问题及其他附件')
        aliases=[]
        for name,ref in zip('AB',refs):
            path = Path(ref['path'])
            if path.suffix.lower() not in ('.png','.jpeg','.jpg') or path.stat().st_size > 80*1024**2:
                raise ValueError('盲评仅支持 80 MB 以内的 PNG/JPEG')
            copy = folder / (name+path.suffix.lower())
            with path.open('rb') as src, copy.open('xb') as dst:
                shutil.copyfileobj(src,dst)
            if file_hash(copy)!=ref['sha256']:
                raise ValueError('盲评图片已变化')
            aliases.append(dict(name=name,path=str(copy),sha256=ref['sha256']))
        return dict(schema_version=1, reviewMode='blind', references=aliases)
    memory = memories(s,key,detail)
    for field in ('preferences','project'):
        memory[field]=[r for r in memory[field] if not r.get('superseded')]
    state = creative_store.get_state(s,key)
    vid = draft.get('versionId',state['current'])
    version = next((v for v in state['versions'] if v['id']==vid),None)
    if vid and not version:
        raise ValueError('版本已失效，请重新选择')
    if version:
        files = [dict(name=f['name'], category=f['category'], path=f.get('snapshot') or f['path'],
                      sha256=f['sha256']) for f in version['files']]
        version = {k:version.get(k) for k in ('id','label','parent','status','reason','feedback','review')}
        version['files'] = files
    form = detail['draft']
    project = dict(id=hashlib.sha256(key.encode()).hexdigest(),name=form.get('name',''),mode=mode,brief=form)
    return dict(schema_version=1, reviewMode=role, references=refs, project=project, memory=memory,
                version=version, previous=detail.get('creativeResult'))


def capture(s,key,folder):
    """Register verified new work on the branch the user sent, never the branch opened later."""
    from_context = folder/'creative-context.json'
    if not from_context.is_file():
        return
    context = json.loads(from_context.read_bytes())
    if context['reviewMode']!='create':
        return
    check=s.official(['status','--run',key])
    if not check['ok'] or check['value'].get('history_integrity')!='verified':
        raise ValueError('本轮产物未通过正式历史校验')
    latest=check['value']['latest']
    if latest.get('event')!='invocation_finished':
        return
    root=Path(key)
    result=verified_result(root,latest)
    if not result:
        return
    evidence={r['path']:r['sha256'] for r in latest['files']}
    matches=[Path(p) for p in evidence if Path(p).name=='reply.json' and Path(p).parent.parent==root/'invocations']
    if len(matches)!=1:
        raise ValueError('无法唯一关联本轮回复')
    reply=matches[0]
    source=reply.parent/'input.json'
    if (evidence[str(reply)]!=file_hash(reply) or source.resolve()!=source
            or (json.loads(source.read_bytes()) or {}).get('reference')!=str(folder/'input.json')):
        raise ValueError('本轮创作输入无法关联')
    paths=[p for p in json.loads(reply.read_bytes()).get('outputs',[]) if p in evidence
           and Path(p).suffix.lower() in creative_store.FORMATS and Path(p).name not in {'AGENTS.md','status.md','decisions.md'}]
    if not paths:
        return
    if any(file_hash(Path(p))!=evidence[p] for p in paths):
        raise ValueError('本轮产物已变化，未自动建版')
    parent = (context.get('version') or {}).get('id','')
    creative_store.edit(s,dict(project=key,op='branch',id=parent,label='创作 · '+reply.parent.name[:8],
        text=result['summary'][:4000],paths=paths,references=context.get('references',[]),
        expected={p:evidence[p] for p in paths},activateIfCurrent=parent), review=result.get('review'))
