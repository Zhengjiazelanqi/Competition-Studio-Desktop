"""Project-wide continuation input for the installed Agent's existing invocation.

This is an execution instruction, not a scheduler or permission grant. The Agent
and Launcher continue to own stage transitions, approvals and completion checks.
"""

PROJECT_CONTINUATION = '核对项目进度并在有效授权和预算内继续。遵循所有审批和验收要求。遇到未决事项请暂停并说明原因。不得自动投稿或重放结果未知的操作。'
LOCAL_CONTINUATION = '按当前创作目标、已核验的产物与有效授权继续。仅重做受影响的步骤。遇到关键方向、需要授权或确实无法继续时暂停。不重放结果未知的操作，不进行投稿。'


def continuation_message(payload, detail, mode):
    """Resolve a button intent after reading fresh project state, before writes."""
    policy = payload.get('executionPolicy')
    local = (detail.get('intent') or {}).get('mode') in ('free','continue')
    instruction = LOCAL_CONTINUATION if local else PROJECT_CONTINUATION
    if policy is not None:
        if policy != 'project_until_user_action' or mode is not None:
            raise ValueError('未知或不兼容的持续执行方式')
        if detail['nextAction'] != 'resume':
            raise ValueError('请先填写要求并启动项目，再继续任务')
    latest = (detail.get('conversation') or [{}])[-1]
    approvals = (detail.get('state') or {}).get('approvals') or {}
    response_to = payload.get('responseTo')
    if response_to is not None:
        message = payload.get('message')
        pending = {key: a for key, a in approvals.items() if a.get('status') == 'pending'}
        scopes = {key: a.get('scope_sha256') for key, a in pending.items()}
        ids = {key: a.get('id') for key, a in pending.items()}
        if (not isinstance(response_to, dict) or mode is not None or detail['nextAction'] != 'resume'
                or response_to.get('invocation') != latest.get('invocation')
                or response_to.get('questions') != (latest.get('questions') or [])
                or not all(isinstance(v, str) and v for v in (*ids.values(), *scopes.values()))
                or response_to.get('approvalIds') != ids or response_to.get('approvalScopes') != scopes):
            raise ValueError('待处理事项或审批范围已变化，请重新核对当前问题与审批')
        if not isinstance(message, str) or not message.strip():
            raise ValueError('请填写本次实际回答或处理结果')
        return message if policy is None else message + '\n\n' + instruction
    if policy is None:
        if mode is None and (latest.get('questions') or any(a.get('status') == 'pending' for a in approvals.values())):
            raise ValueError('待答问题或待审批事项需要对应的本轮记录，请刷新后重试')
        return payload.get('message', '')
    if payload.get('message') not in (None, ''):
        raise ValueError('已有未发送内容，请核对后发送并恢复')
    if latest.get('questions') or any(a.get('status') == 'pending' for a in approvals.values()):
        raise ValueError('当前有待答问题或待审批事项，请填写后发送并恢复')
    return instruction
