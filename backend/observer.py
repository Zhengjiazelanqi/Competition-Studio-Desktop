"""Reconnect Desktop supervision to verified live handles; never starts a worker."""
import os,re,subprocess,time,uuid
from pathlib import Path


def binding(service,folder,read,presence):
    job=read(folder/'job.json');state=read(folder/'state.json');control=read(folder/'control/status.json')
    if job.get('id')!=folder.name or state.get('id')!=folder.name or control.get('id')!=folder.name:
        raise ValueError('Supervision job identity differs')
    kind,run=service.project_path(job['run'])
    if kind!='run' or state.get('status') not in ('running','UNKNOWN'):
        raise ValueError('Only a registered active Agent run can reconnect')
    if presence(state.get('supervisorPid'),state.get('supervisorIdentity')) not in ('exited','absent','reused'):
        raise ValueError('Original supervisor is live or unknown; do not replace it')
    if presence(state.get('pid'),state.get('processIdentity'))!='alive' or presence(control.get('controllerPid'),control.get('controllerIdentity'))!='alive':
        raise ValueError('Original worker/controller is not confirmed live')
    args=job.get('args',[])
    if args.count('--control-dir')!=1 or Path(args[args.index('--control-dir')+1]).resolve()!=(folder/'control').resolve():
        raise ValueError('Job does not own the controller path')
    status=service.official(['status','--run',run])
    if not status['ok']:raise ValueError('Official Agent integrity check failed')
    latest=status['value']['latest']
    if latest.get('event')!='invocation_started' or Path((latest.get('user_input') or {}).get('reference','')).resolve()!=(folder/'input.json').resolve():
        raise ValueError('Official active invocation does not match this job')
    if control.get('status')!='running' or control.get('transport')!='app-server' or not control.get('threadId') or not control.get('turnId'):
        raise ValueError('Controller is not a verified current turn')
    return job,state,control


def request(service,payload,read,atomic,exclusive,presence,identity,now):
    identifier=payload.get('job')
    if not isinstance(identifier,str) or not re.fullmatch('[a-f0-9]{32}',identifier):raise ValueError('Invalid job ID')
    folder=service.data/'jobs'/identifier
    if folder.is_symlink() or not folder.resolve().is_relative_to((service.data/'jobs').resolve()):raise ValueError('Invalid supervision path')
    with exclusive(folder/'lifecycle.lock'):
        reservation=folder/'observer-request.json'
        if reservation.exists():
            prior=read(reservation)
            if prior.get('status') not in ('spawn_failed','exited_before_attach') and presence(prior.get('observerPid'),prior.get('observerIdentity')) not in ('absent','exited','reused'):
                raise ValueError('Previous observer is live or its outcome is unknown')
        job,state,control=binding(service,folder,read,presence)
        pending=dict(version=1,nonce=uuid.uuid4().hex,requestedAt=now(),state=state,control=control,worker_started=False)
        atomic(reservation,pending)
        flags=getattr(subprocess,'DETACHED_PROCESS',0)|getattr(subprocess,'CREATE_NEW_PROCESS_GROUP',0)
        try:
            child=subprocess.Popen([str(service.python),'-X','utf8','-B',str(Path(__file__).with_name('service.py')),'--observe',str(folder),'--data-root',str(service.data)],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,close_fds=True,creationflags=flags)
        except OSError:
            atomic(reservation,dict(pending,status='spawn_failed'))
            raise
        child_identity=identity(child.pid)
        atomic(reservation,dict(pending,observerPid=child.pid,observerIdentity=child_identity,
                                status='exited_before_attach' if not child_identity and child.poll() is not None else 'starting'))
    service.audit('supervision_reconnect_requested',dict(job=identifier,observerPid=child.pid,workerPid=state['pid'],worker_started=False))
    return dict(status='observer_starting',observerPid=child.pid,workerPid=state['pid'],worker_started=False)


def observe(service,folder,read,atomic,exclusive,presence,identity,now):
    folder=Path(folder).resolve()
    if not folder.is_relative_to((service.data/'jobs').resolve()):raise ValueError('Invalid observer job')
    with exclusive(folder/'lifecycle.lock',wait=True):
        job,state,control=binding(service,folder,read,presence)
        request=read(folder/'observer-request.json')
        self_identity=identity(os.getpid())
        if (not self_identity or request.get('observerPid')!=os.getpid()
                or request.get('observerIdentity') not in (None,self_identity)
                or request.get('state')!=state or any(request.get('control',{}).get(key)!=control.get(key)
                    for key in ('controllerPid','controllerIdentity','threadId','turnId'))):
            raise ValueError('Supervision changed after reconnect request')
        atomic(folder/('supervision-before-'+request['nonce']+'.json'),state)
        state.update(status='running',supervisorPid=os.getpid(),supervisorIdentity=self_identity,supervisorMode='observer',error=None,endedAt=None)
        atomic(folder/'state.json',state)
    try:service.audit('supervision_reconnected',dict(job=job['id'],workerPid=state['pid'],observerPid=os.getpid(),worker_started=False))
    except OSError:pass
    while (worker_status:=presence(state['pid'],state['processIdentity']))=='alive':
        time.sleep(.5)
    with exclusive(folder/'lifecycle.lock',wait=True):
        current=read(folder/'state.json')
        if current.get('supervisorPid')!=os.getpid() or current.get('supervisorIdentity')!=state['supervisorIdentity']:return
        current.update(status='UNKNOWN',endedAt=now() if worker_status in ('absent','exited','reused') else None,exitCode=None,
                       error='原 Agent 进程已退出，需核对官方结束记录。' if worker_status in ('absent','exited','reused') else '暂时无法核实原 Agent 进程状态。')
        atomic(folder/'state.json',current)
