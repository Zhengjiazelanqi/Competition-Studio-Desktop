"""Desktop-owned lifecycle requests; never writes Agent/Launcher records."""
import re, uuid
from pathlib import Path

def info(folder,state,read,presence):
    path=folder/'control'
    unavailable={'available':False,'status':'unsupported','reason':'此轮启动时未建立暂停通道；不能安全接管旧进程。'}
    if not path.exists():return unavailable
    if path.is_symlink() or not path.resolve().is_relative_to(folder.resolve()):return dict(unavailable,status='unknown',reason='暂停通道路径越界')
    if any((path/name).is_symlink() for name in ('status.json','request.json')):return dict(unavailable,status='unknown',reason='暂停通道不允许符号链接')
    try:
        raw=read(path/'status.json')
        if raw.get('version')!=1 or raw.get('id')!=folder.name:raise ValueError('暂停通道身份不一致')
        if state.get('status')!='running':return dict(unavailable,status='unavailable',reason='此任务已结束或桌面进程身份尚未确认。')
        for pid,stamp in [(state.get('pid'),state.get('processIdentity')),(state.get('supervisorPid'),state.get('supervisorIdentity')),(raw.get('controllerPid'),raw.get('controllerIdentity'))]:
            if presence(pid,stamp)!='alive':return dict(unavailable,status='unknown',reason='进程已退出或身份无法确认，不能声称已暂停或可继续。')
        if raw.get('status') not in ('running','paused','control_error'):return dict(unavailable,status='unavailable',reason='Agent已结束该控制通道。')
        request=read(path/'request.json') if (path/'request.json').exists() else {}
        pending=bool(request.get('nonce') and request.get('nonce')!=raw.get('nonce'))
        return {'available':True,'status':raw['status'],'pending':pending,'requestedAction':request.get('action') if pending else None,
                'controllerPid':raw['controllerPid'],'controllerIdentity':raw['controllerIdentity'],'error':raw.get('error'),
                'activeSeconds':raw.get('activeSeconds'),'reason':None}
    except FileNotFoundError:return dict(unavailable,status='starting',reason='等待Agent建立暂停通道。')
    except (OSError,ValueError,TypeError,KeyError):return dict(unavailable,status='unknown',reason='暂停回执损坏或不可读取，状态未确认。')

def request(service,payload,read,atomic,exclusive,presence,now):
    jid=payload.get('job');action=payload.get('action')
    if not isinstance(jid,str) or not re.fullmatch(r'[a-f0-9]{32}',jid):raise ValueError('无效桌面任务ID')
    if action not in ('pause','continue'):raise ValueError('未知执行控制操作')
    if action=='pause' and payload.get('confirmed') is not True:raise ValueError('暂停前请核对可继续的条件与外部工具限制')
    folder=service.data/'jobs'/jid
    if folder.is_symlink() or not folder.resolve().is_relative_to((service.data/'jobs').resolve()):raise ValueError('任务路径越界')
    job=read(folder/'job.json');kind,_=service.project_path(payload.get('project'))
    if kind!='run' or job.get('run')!=payload['project'] or job.get('id')!=jid:raise ValueError('任务不属于当前项目')
    with exclusive(folder/'lifecycle.lock'):
        state=read(folder/'state.json')
        if state.get('id')!=jid:raise ValueError('任务身份不一致')
        value=info(folder,state,read,presence)
        if not value['available']:raise ValueError(value['reason'])
        if value['pending']:raise ValueError('上一次控制请求尚未确认，请等待Agent回执；不会重复发送')
        if action=='pause' and value['status']!='running':raise ValueError('当前不是可暂停的运行状态')
        if action=='continue' and value['status'] not in ('paused','control_error'):raise ValueError('当前没有已确认的暂停进程')
        nonce=uuid.uuid4().hex
        service.audit('lifecycle_requested',{'job':jid,'action':action,'nonce':nonce})
        atomic(folder/'control'/'request.json',{'version':1,'nonce':nonce,'action':action,'controllerPid':value['controllerPid'],'controllerIdentity':value['controllerIdentity'],'requestedAt':now()})
        return {'requested':action,'nonce':nonce,'status':'pending'}
