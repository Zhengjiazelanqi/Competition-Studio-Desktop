"""Read models for the workspace. Summaries never reconcile jobs or authorize a start."""
import datetime as dt
import hashlib
import json
from pathlib import Path
try:
    from . import creation_history
except ImportError:
    import creation_history


def launcher_candidates(root):
    return [project for name in ('competitions', 'launcher-projects', 'projects')
            for project in (root / 'workspace' / name).glob('*')
            if (project / 'HEAD.json').is_file() and (project / 'project.yaml').is_file()]


def local_project(kind, root, settings, read):
    """Cheap local metadata only. An index key is an invalidation hint, never proof."""
    key = str(root.resolve())
    draft = settings['drafts'].get(key, {})
    name = draft.get('name')
    name = name.strip() if isinstance(name, str) else ''
    manual = settings.get('projectDeadlines', {}).get(key, {}).get('date')
    date = draft.get('deadline')
    date = date.strip() if isinstance(date, str) else ''
    row = dict(id=key, kind=kind, path=key, name=name or '比赛名称待确认 · ' + root.name,
               updatedAt=None, status='UNKNOWN', deadline=manual or date or None,
               deadlineSource='manual' if manual else 'draft' if date else None,
               manualDeadline=manual, deadlineTimezone=None)
    try:
        head = (root / 'HEAD.json').stat()
        row['updatedAt'] = dt.datetime.fromtimestamp(head.st_mtime, dt.timezone.utc).isoformat()
        stamps = [head.st_mtime_ns, head.st_size]
        if kind == 'run':
            intent = read(root / 'intent.json')
            row['url'] = intent.get('source_url')
            row['mode'] = intent.get('mode','competition')
            stamps.append((root / 'intent.json').stat().st_mtime_ns)
            for candidate in sorted(launcher_candidates(root)):
                stamps.extend((candidate.name, (candidate / 'HEAD.json').stat().st_mtime_ns))
        row['indexKey'] = hashlib.sha256(json.dumps(stamps).encode()).hexdigest()
    except (OSError, ValueError, AttributeError) as exc:
        row['error'] = str(exc)
    return row


def local_cover(service, key):
    """One bounded local thumbnail candidate, without reading remote artifact registries."""
    kind, root = service.project_path(key)
    if key in service.settings().get('deletedProjects', []):
        raise ValueError('项目已从列表移除')
    if hasattr(service, 'data'):
        cover = creation_history.cover(creation_history.location(service.data, key))
        if cover:
            return cover
    base = root / 'workspace' if kind == 'run' else root
    if not base.is_dir() or base.is_symlink() or base.resolve() != base.absolute():
        return None
    folders = [base]
    candidates = []
    remaining = 512
    # Do not let preview work for one visible row become a full project inventory.
    while folders and remaining > 0:
        folder = folders.pop(0)
        try:
            for path in folder.iterdir():
                if remaining <= 0:
                    break
                remaining -= 1
                if path.is_symlink() or path.name in {'.git', '.codex', 'node_modules', 'state'}:
                    continue
                if path.is_dir():
                    if len(folders) < 48 and path.resolve() == path.absolute():
                        folders.append(path)
                    continue
                if path.suffix.lower() not in {'.jpg', '.jpeg', '.png'} or not path.is_file():
                    continue
                resolved = path.resolve(strict=True)
                if not resolved.is_relative_to(base) or resolved != path.absolute():
                    continue
                stat = resolved.stat()
                if 0 < stat.st_size <= 80 * 1024 * 1024:
                    hero = any(s in path.stem.lower() for s in ('主视', '主图', '封面', 'hero', 'cover'))
                    candidates.append((hero, stat.st_mtime_ns, str(resolved)))
        except OSError:
            continue
    return max(candidates)[2] if candidates else None


def apply_intake(row, state):
    intake = state.get('intake') or {}
    name, deadline = intake.get('competition_name'), intake.get('deadline')
    if isinstance(name, str) and name.strip():
        row['name'] = name.strip()
    if not row.get('manualDeadline') and isinstance(deadline, str) and deadline.strip():
        zone = intake.get('timezone')
        row.update(deadline=deadline.strip(), deadlineSource='official',
                   deadlineTimezone=zone if isinstance(zone, str) else None)
    if isinstance(state.get('current_stage'), str):
        row['stage'] = state['current_stage']


def _question_count(root, latest):
    """Use only a verified reply from the latest finished invocation, never log text."""
    if latest.get('event') != 'invocation_finished':
        return 0
    directory = (root / 'invocations').resolve()
    for item in latest.get('files', []):
        path = Path(item['path'])
        if path.name != 'reply.json':
            continue
        path = path.resolve(strict=True)
        if path.parent.parent != directory or path.name != 'reply.json':
            continue
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != item.get('sha256'):
            raise ValueError('最新回复证据已变化，请重新核对')
        reply = json.loads(raw)
        if reply.get('status') != latest.get('status') or not isinstance(reply.get('message'), str):
            raise ValueError('最新回复与已核验的状态不符')
        questions = reply.get('questions', [])
        return sum(isinstance(q, str) and bool(q.strip()) for q in questions) if isinstance(questions, list) else 0
    return 0


def _describe(row, now, status, reason='', *, questions=0, approvals=0, start=False):
    row['summary'] = dict(state=status, reason=reason[:640], questionCount=questions,
                          approvalCount=approvals, canStart=start, checkedAt=now(),
                          needsAttention=status in ('action', 'blocked', 'verify'))
    return row


def project_summary(service, key, read, now):
    """One official call per project. The Agent already verifies its Launcher snapshot."""
    kind, root = service.project_path(key)
    settings = service.settings()
    if key in settings.get('deletedProjects', []):
        raise ValueError('项目已从列表移除')
    row = local_project(kind, root, settings, read)
    try:
        result = service.official(['status', '--run' if kind == 'run' else '--project', root],
                                  launcher=kind == 'launcher')
        if not result['ok']:
            raise ValueError(result.get('error') or '官方状态不可读取')
        value = result['value']
        if kind == 'launcher':
            apply_intake(row, value)
            row['status'] = value.get('workflow_status') or 'UNKNOWN'
            return _describe(row, now, 'readonly', '独立 Launcher 项目仅可查看')
        if value.get('history_integrity') != 'verified' or value.get('history_head') != read(root / 'HEAD.json'):
            raise ValueError('项目记录已变化或尚未核验')
        launcher = value.get('launcher')
        candidates = launcher_candidates(root)
        if len(candidates) != int(bool(launcher)) or (launcher and
                (Path(launcher['project']).resolve() != candidates[0].resolve() or
                 launcher.get('head') != read(candidates[0] / 'HEAD.json'))):
            raise ValueError('无法确认唯一的 Launcher 项目与版本')
        state = launcher['state'] if launcher else {}
        apply_intake(row, state)
        latest = value['latest']
        event = latest['event']
        status = row['status'] = latest.get('status') or event
        active = [job for job in service.jobs() if job['run'] == key and
                  job['status'] in ('running', 'starting', 'UNKNOWN')]
        if any(job['status'] == 'UNKNOWN' for job in active):
            return _describe(row, now, 'verify', '监督状态待核对，禁止重复启动')
        if active:
            return _describe(row, now, 'running')
        if event == 'invocation_started':
            return _describe(row, now, 'verify', '未发现正式结束记录，禁止重复启动')
        if status == 'completed' and row.get('mode') not in ('free','continue'):
            return _describe(row, now, 'completed')
        if launcher and state.get('mode') != 'live':
            return _describe(row, now, 'blocked', '非正式项目不能启动 Agent')
        remaining = value['invocation_budget']['remaining']
        if type(remaining) is not int or remaining < 0:
            raise ValueError('执行预算尚未核实')
        approvals = sum(a.get('status') == 'pending' for a in state.get('approvals', {}).values())
        questions = _question_count(root, latest)
        if not remaining:
            return _describe(row, now, 'blocked', '执行次数已用完', questions=questions, approvals=approvals)
        if approvals or questions or status == 'needs_user':
            return _describe(row, now, 'action', latest.get('message') or '',
                             questions=questions, approvals=approvals, start=True)
        if status in ('blocked', 'invocation_blocked'):
            row['statusLabel'] = ('执行错误' if status == 'invocation_blocked' else
                                  '待补比赛规则' if state.get('current_stage') == 'brief_intake' else '阶段待处理')
            row['statusReason'] = (latest.get('message') or row['statusLabel'])[:640]
            return _describe(row, now, 'blocked', row['statusReason'])
        if status not in ('prepared', 'progress','completed'):
            raise ValueError('未识别的执行状态')
        return _describe(row, now, 'ready', start=True)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError) as exc:
        row.update(status='UNKNOWN', error=str(exc)[:640])
        return _describe(row, now, 'unknown', row['error'])
