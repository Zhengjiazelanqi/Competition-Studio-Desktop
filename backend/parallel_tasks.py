"""Desktop text-task scope; dispatch still uses existing Service.start/wrapper."""
import json
from pathlib import Path

CONFIG=json.loads(Path(__file__).with_suffix('.json').read_text(encoding='utf-8'))
TASKS={task['id']:task for task in CONFIG['tasks']}

def parallel_message(work_type,note):
    if not isinstance(work_type,str) or work_type not in TASKS:raise ValueError('未知并行文字任务类型')
    if not isinstance(note,str) or len(note)>10000:raise ValueError('项目补充要求必须为不超过10000字的文本')
    task=TASKS[work_type]
    return f"并行文字任务：{task['name']}\n{task['instruction']}\n\n我的补充要求：\n{note.strip() or '无'}\n\n本次范围：{CONFIG['scope']}"

def parallel_blocker(detail):
    if detail['kind']!='run':return '独立Launcher项目没有Agent run，仅可查看'
    if not detail['canStart']:return '\n'.join(detail['blockers']) or '当前不允许启动'
    state=detail.get('state') or {}
    stage=state.get('current_stage')
    if stage and stage not in ('brief_intake','research','concepts'):return '当前阶段需单项目处理，不能从文字并行入口启动：'+stage
    if any(a.get('status')=='pending' for a in state.get('approvals',{}).values()):return '有待处理审批，请进入单项目处理'
    if detail.get('conversation') and detail['conversation'][-1].get('questions'):return '有待答问题，请先进入单项目回答'
    return None
