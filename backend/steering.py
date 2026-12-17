"""Live user input through the existing Agent controller; no task state writes."""
import re,uuid
try:from . import job_control
except ImportError:import job_control


def safe(path,folder):
    if path.is_symlink() or not path.resolve().is_relative_to(folder.resolve()):raise ValueError('实时意见通道路径越界')
    return path


def info(folder,state,read,presence):
    result={'available':False,'reason':'本轮未建立实时意见通道；旧任务不能临时接管，新启动的任务才支持。','requests':[]}
    try:
        path=safe(folder/'control',folder)
        raw=read(safe(path/'status.json',folder))
        if raw.get('transport')!='app-server':return result
        lifecycle=job_control.info(folder,state,read,presence)
        result.update(threadId=raw.get('threadId'),turnId=raw.get('turnId'))
        if lifecycle.get('available') and lifecycle.get('status')=='running' and not lifecycle.get('pending') and raw.get('steeringAvailable') and raw.get('threadId') and raw.get('turnId'):
            result.update(available=True,reason='发送到当前执行中的同一轮 Agent；已发出的工具动作不会撤销。')
        else:result['reason']=lifecycle.get('reason') or ('当前已暂停，请恢复原进程后发送实时意见。' if lifecycle.get('status')=='paused' else '当前轮次未运行或控制请求尚未确认，不能发送实时意见。')
        requests=safe(path/'steer-requests',folder);receipts=safe(path/'steer-receipts',folder)
        if requests.exists():
            for file in sorted(requests.glob('*.json'),key=lambda p:p.stat().st_mtime)[-20:]:
                note=read(safe(file,folder));identifier=note.get('id')
                if identifier!=file.stem or not re.fullmatch('[a-f0-9]{32}',str(identifier)):continue
                reply_path=safe(receipts/(identifier+'.json'),folder)
                reply=read(reply_path) if reply_path.exists() else {}
                valid=reply.get('id')==identifier and reply.get('threadId')==note.get('threadId') and reply.get('turnId')==note.get('expectedTurnId')
                result['requests'].append({'id':identifier,'text':note.get('text',''),'turnId':note.get('expectedTurnId'),'status':reply.get('status') if valid else 'pending',
                                           'message':reply.get('message','') if valid else '意见已进入本轮通道，等待执行器确认；不代表已接收。'})
        return result
    except (OSError,ValueError,KeyError,TypeError):return dict(result,available=False,reason='实时意见通道尚未建立或状态无法核对，请等待状态刷新。')


def submit(service,payload,read,atomic,exclusive,presence,now):
    jid=payload.get('job');text=payload.get('text')
    if not isinstance(jid,str) or not re.fullmatch('[a-f0-9]{32}',jid):raise ValueError('无效桌面任务ID')
    if not isinstance(text,str) or not text.strip() or len(text)>10000:raise ValueError('请输入 1–10000 字的意见')
    folder=safe(service.data/'jobs'/jid,service.data/'jobs')
    kind,_=service.project_path(payload.get('project'));job=read(safe(folder/'job.json',folder))
    if kind!='run' or job.get('run')!=payload.get('project') or job.get('id')!=jid:raise ValueError('任务不属于当前项目')
    with exclusive(folder/'lifecycle.lock'):
        state=read(safe(folder/'state.json',folder))
        if state.get('id')!=jid:raise ValueError('任务身份不一致')
        value=info(folder,state,read,presence)
        if not value['available']:raise ValueError(value['reason'])
        if payload.get('threadId')!=value.get('threadId') or payload.get('expectedTurnId')!=value.get('turnId'):raise ValueError('当前执行轮次已变化，意见未发送；请刷新后核对')
        if sum(n['status'] in ('pending','sending','unknown') for n in value['requests'])>=10:raise ValueError('仍有多条意见待确认，请勿重复发送')
        control=folder/'control';raw=read(safe(control/'status.json',folder))
        request={'version':1,'id':uuid.uuid4().hex,'controllerPid':raw['controllerPid'],'controllerIdentity':raw['controllerIdentity'],
                 'threadId':value['threadId'],'expectedTurnId':value['turnId'],'text':text.strip(),'requestedAt':now()}
        try:from .production_guidance import with_guidance
        except ImportError:from production_guidance import with_guidance
        request['text']=with_guidance(request['text'])
        requests=safe(control/'steer-requests',folder);requests.mkdir(exist_ok=True)
        service.audit('live_opinion_requested',{'project':payload['project'],'job':jid,'id':request['id'],'turnId':value['turnId']})
        atomic(requests/(request['id']+'.json'),request)
        return {'id':request['id'],'status':'pending','job':jid,'turnId':value['turnId']}
