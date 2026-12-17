"""Trusted native Desktop dialog IPC; no renderer approval or project-state writes."""
import re, hashlib, json
try:
    from . import job_control, steering
except ImportError:
    import job_control, steering

BINDING = ('id','jobId','controllerPid','controllerIdentity','threadId','turnId','requestId','scopeSha256')


def pending(service, read, presence):
    result=[]
    for job in service.jobs():
        if job.get('status') != 'running':
            continue
        folder=service.data/'jobs'/job['id']
        state=read(steering.safe(folder/'state.json', folder))
        live=job_control.info(folder, state, read, presence)
        if not live['available'] or live['status']!='running' or live['pending']:
            continue
        control=folder/'control'; raw=read(steering.safe(control/'status.json', folder))
        for path in (control/'approval-requests').glob('*.json'):
            note=read(steering.safe(path, folder))
            scope_hash=hashlib.sha256(json.dumps(note.get('scope'),sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
            if (note.get('status')!='pending' or note.get('scopeSha256')!=scope_hash or note.get('id')!=path.stem or
                    not re.fullmatch('[a-f0-9]{32}',path.stem) or note.get('jobId')!=job['id'] or
                    note.get('controllerPid')!=raw.get('controllerPid') or note.get('controllerIdentity')!=raw.get('controllerIdentity') or
                    note.get('threadId')!=raw.get('threadId') or note.get('turnId')!=raw.get('turnId')):
                continue
            if (control/'approval-responses'/(path.stem+'.json')).exists():
                continue
            result.append(dict(note, job=job['id'], project=job['run']))
    return result


def respond(service, payload, read, atomic, exclusive, presence, now):
    jid=payload.get('job');identifier=payload.get('id');decision=payload.get('decision')
    if (not isinstance(jid,str) or not re.fullmatch('[a-f0-9]{32}',jid) or
            not isinstance(identifier,str) or not re.fullmatch('[a-f0-9]{32}',identifier) or
            decision not in ('accept','decline','cancel')):
        raise ValueError('Invalid runtime approval decision')
    folder=service.data/'jobs'/jid
    with exclusive(folder/'lifecycle.lock'):
        current=next((n for n in pending(service,read,presence) if n['id']==identifier and n['job']==jid),None)
        if not current or any(payload.get(k)!=current[k] for k in BINDING):
            raise ValueError('Runtime request expired or changed; no decision sent')
        available=current['scope']['params'].get('availableDecisions')
        if available is not None and decision not in available:
            raise ValueError('Decision is not offered by this request')
        target=steering.safe(folder/'control/approval-responses'/(identifier+'.json'),folder)
        if target.exists():
            raise ValueError('Runtime decision already submitted; never replay')
        service.audit('runtime_approval_response',dict(job=jid,id=identifier,decision=decision,scopeSha256=current['scopeSha256']))
        atomic(target,dict(version=1,source='desktop_local_user',decision=decision,answeredAt=now(),**{k:current[k] for k in BINDING}))
        return dict(status='pending_controller_confirmation',id=identifier)
