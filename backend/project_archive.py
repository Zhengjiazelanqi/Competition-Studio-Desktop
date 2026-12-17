"""User-confirmed, offline project archival; never changes Agent records in place."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import uuid

ARCHIVE_ROOT=Path(os.environ.get('COMPETITION_STUDIO_ARCHIVE', Path.home() / '.competition-studio' / 'archives'))
SOURCE_EXTS={'.3dm','.gh','.ghx','.bip','.ksp','.blend','.step','.stp','.iges','.igs','.ai','.psd','.pptx','.docx','.xlsx','.svg','.dwg','.dxf','.obj','.fbx','.stl'}

def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
    return h.hexdigest()

def inventory(target):
    rows=[]
    for p in sorted(target.rglob('*')):
        if p.is_symlink() or (hasattr(p,'is_junction') and p.is_junction()):raise ValueError('项目含链接目录或文件，请先核对，避免归档遗漏')
        if p.is_file():
            relative=p.relative_to(target).as_posix()
            rows.append({'path':relative,'bytes':p.stat().st_size,'sha256':digest(p),'source':p.suffix.lower() in SOURCE_EXTS,'suggestedFinal':bool(re.search(r'(^|/)(final|finals|deliverables|submission|最终版|最终提交|提交文件)(/|$)',relative,re.I))})
    return rows

def preview(service,payload):
    target=service.project_file_target(payload['project'])
    rows=inventory(target)
    if not rows:raise ValueError('项目文件夹为空，无法整理归档')
    name=next((p['name'] for p in service.projects() if p['id']==str(target)),target.name)
    return {'files':rows,'competition':name,'root':str(ARCHIVE_ROOT),'totalBytes':sum(p['bytes'] for p in rows)}

def execute(service,payload):
    if payload.get('submitted') is not True:raise ValueError('请确认比赛已提交后再归档')
    key=payload['project'];target=service.project_file_target(key)
    competition=payload.get('competition','').strip();work=payload.get('work','').strip()
    if not competition or not work:raise ValueError('请填写比赛名称与作品名称')
    def safe(value):
        value=re.sub(r'[<>:"/\\|?*\x00-\x1f]','-',value).strip(' .')[:70]
        if not value:raise ValueError('归档名称无效')
        return value
    name=f'{dt.date.today().year}-{safe(competition)}-{safe(work)}'
    if any(p.is_symlink() or (hasattr(p,'is_junction') and p.is_junction()) for p in [ARCHIVE_ROOT,*ARCHIVE_ROOT.parents]):raise ValueError('归档目录不能使用链接或目录联接')
    root=ARCHIVE_ROOT.resolve();destination=root/name
    if root==target or root in target.parents or target in root.parents:raise ValueError('归档目录不能与原项目目录重叠')
    if destination.exists():raise ValueError('同名归档目录已存在，请修改作品名称；不会覆盖已有文件')
    rows=inventory(target);selected=payload.get('finalFiles',[])
    if not isinstance(selected,list) or not selected or not all(isinstance(p,str) for p in selected):raise ValueError('请至少选择一个最终提交文件')
    lookup={p['path']:p for p in rows}
    if any(p not in lookup for p in selected):raise ValueError('最终文件清单已变化，请重新预览')
    if payload.get('manifest')!={p['path']:p['sha256'] for p in rows}:raise ValueError('项目文件已变化，请重新预览并确认')
    root.mkdir(parents=True,exist_ok=True)
    if any(p.is_symlink() or (hasattr(p,'is_junction') and p.is_junction()) for p in [root,*root.parents]):raise ValueError('归档目录不能使用链接或目录联接')
    if target.drive.casefold()!=root.drive.casefold():raise ValueError('当前归档仅支持同盘安全移动，请先将项目导入 D 盘后重试')
    stage=root/('.整理中-'+uuid.uuid4().hex);stage.mkdir()
    original=stage/'项目记录'/'原始项目';moved=False;hidden=False
    try:
        for row in rows:
            categories=(['最终提交'] if row['path'] in selected else [])+(['源文件'] if row['source'] else [])
            for category in categories:
                dest=stage/category/row['path'];dest.parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(target/row['path'],dest)
                if digest(dest)!=row['sha256']:raise ValueError('归档副本校验失败，未移动原项目')
        # Recheck files and task state immediately before the move.
        if inventory(target)!=rows:raise ValueError('整理期间项目文件发生变化，请重新预览')
        service.project_file_target(key)
        records=stage/'项目记录';records.mkdir(exist_ok=True)
        # Desktop supervision records complement the unchanged Agent project tree.
        for record in (service.data/'jobs').glob('*/job.json'):
            job=json.loads(record.read_text(encoding='utf-8'))
            if str(Path(job['run']).resolve())==key:shutil.copytree(record.parent,records/'桌面任务'/record.parent.name)
        settings=service.settings()
        metadata={section:settings.get(section,{}).get(key) for section in ('drafts','notes','projectDeadlines')}
        (records/'桌面项目记录.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf-8')
        manifest={'archivedAt':dt.datetime.now(dt.timezone.utc).isoformat(),'submittedConfirmedByUser':True,'originalPath':key,'competition':competition,'work':work,'finalFiles':selected,'files':rows}
        (stage/'归档清单.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
        service.delete_project(key,True);hidden=True
        os.rename(target,original);moved=True
        if inventory(original)!=rows:raise ValueError('移动后校验不一致，正在恢复原项目')
        os.rename(stage,destination)
    except Exception:
        if moved and original.exists() and not target.exists():os.rename(original,target)
        if hidden and target.exists():service.restore_deleted_project(key)
        if stage.exists() and not original.exists():shutil.rmtree(stage)
        raise
    service.audit('archive_project',{'source':key,'destination':str(destination)})
    return {'archived':True,'path':str(destination),'files':len(rows)}
