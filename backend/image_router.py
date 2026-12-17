"""Evidence-based image routing. This module cannot dispatch requests."""

from dataclasses import dataclass
from decimal import Decimal


# Scores come from reviewed results for the exact task and request settings.
# Family order breaks ties and supplies a cold-start preference for noncritical work.
TASKS = {
    'concept': (('flare',), {'composition': 1, 'defects': 1}, 3, 2),
    'form': (('flare', 'seedream'), {'geometry': 3, 'composition': 2}, 2, 2),
    'cmf': (('flare', 'seedream'), {'cmf': 4, 'geometry': 2}, 2, 2),
    'hero': (('sunburst',), {'cmf': 3, 'perspective': 3, 'composition': 3}, 1, 1),
    'geometry': ((), {'geometry': 5, 'parts': 5, 'perspective': 2}, 1, 1),
    'local_edit': ((), {'geometry': 5, 'parts': 5, 'defects': 2}, 1, 1),
    'board_asset': ((), {'composition': 4, 'defects': 2}, 2, 2),
    'board_complex': (('sunburst',), {'composition': 5, 'defects': 3}, 1, 1),
}
OPERATIONS = frozenset({'generate', 'edit', 'mask_edit'})
UNAVAILABLE = frozenset({'missing', 'forbidden', 'incompatible'})
PRIORITIES = ('balanced', 'material', 'composition', 'speed', 'cost')


@dataclass(frozen=True)
class Settings:
    operation: str
    size: str
    parameters: tuple[tuple[str, str], ...] = ()


@dataclass(frozen=True)
class Quote:
    settings: Settings
    amount: Decimal
    currency: str
    evidence: str


@dataclass(frozen=True)
class Review:
    task: str
    settings: Settings
    evidence: str
    scores: tuple[tuple[str, float], ...]
    elapsed_seconds: float
    reference_sha256: str | None = None
    mask_sha256: str | None = None


@dataclass(frozen=True)
class Model:
    model_id: str
    provider: str
    status: str
    # The adapter must supply these using provider-specific evidence. Unknown
    # settings never become eligible for automatic routing.
    settings: frozenset[Settings] = frozenset()
    capability_evidence: str = ''
    family: str = ''
    quotes: tuple[Quote, ...] = ()
    reviews: tuple[Review, ...] = ()
    # Advisory evidence stays separate: it cannot authorize geometry work or
    # duplicate the execution timings already present in reviews.
    agent_reviews: tuple[Review, ...] = ()


def registry(provider, discovered_ids, evidence=()):
    """Join exact IDs from a successful model listing to scoped evidence."""
    if not provider:
        raise ValueError('需要服务商标识。')
    by_id = {model.model_id: model for model in evidence if model.provider == provider}
    listed = set(discovered_ids)
    models = []
    for model_id in sorted(listed | by_id.keys()):
        if model_id not in listed:
            models.append(Model(model_id, provider, 'missing'))
        elif model_id in by_id:
            models.append(by_id[model_id])
        else:
            models.append(Model(model_id, provider, 'listed'))
    return tuple(models)


def estimate(model, settings, currency):
    quotes = [quote for quote in model.quotes if quote.settings == settings
              and quote.currency == currency and quote.evidence
              and quote.amount.is_finite() and quote.amount >= 0]
    return max(quotes, key=lambda quote: quote.amount, default=None)


def comparable_reviews(model, task, settings):
    return tuple(review for review in model.reviews
                 if review.task == task and review.settings == settings and review.evidence)


def quality_measurement(reviews, advisory, criteria):
    """Human scores win per criterion; unknown criteria remain unscored.

    Advisory scores have half influence. Three is the neutral quality anchor,
    so observed poor results cannot gain an advantage over an unknown result.
    Missing criteria reduce coverage, rather than masquerading as zero scores.
    """
    contribution, observed, weights = 0, 0, 0
    used, agent_used = set(), set()
    for name, weight in criteria.items():
        selected = [(review, dict(review.scores)[name]) for review in reviews
                    if 0 <= dict(review.scores).get(name, -1) <= 5]
        confidence = 1
        if not selected:
            selected = [(review, dict(review.scores)[name]) for review in advisory
                        if 0 <= dict(review.scores).get(name, -1) <= 5]
            confidence = .5
            agent_used.update(review.evidence for review, _ in selected)
        if selected:
            mean = sum(score for _, score in selected) / len(selected)
            contribution += weight * confidence * (mean - 3) / 5
            observed += weight * mean
            weights += weight
            used.update(review.evidence for review, _ in selected)
    return (contribution / sum(criteria.values()), observed / weights if weights else None,
            sorted(used), sorted(agent_used))


def route(models, task, settings, *, manual_id=None, allowed_ids=None,
          reference_sha256=None, strict_geometry=False, remaining=None, currency=None,
          allow_unknown_quote=False, priority='balanced', mask_sha256=None):
    if task not in TASKS or settings.operation not in OPERATIONS:
        raise ValueError('未知图像任务或请求类型。')
    if remaining is not None and (not currency or not remaining.is_finite() or remaining < 0):
        raise ValueError('项目余额或币种无效。')
    if priority not in PRIORITIES:
        raise ValueError('未知图像路由优先项。')
    geometry = strict_geometry or task in {'geometry', 'local_edit'}
    if geometry and (not reference_sha256 or len(reference_sha256) != 64
                     or any(ch not in '0123456789abcdef' for ch in reference_sha256)
                     or settings.operation == 'generate'):
        return {'status': 'blocked', 'reason': '需要带 SHA-256 的已批准设计参考及编辑请求。'}
    families, criteria, speed, cost = TASKS[task]
    criteria = dict(criteria)
    preferred_criterion = {'material': 'cmf', 'composition': 'composition'}.get(priority)
    if preferred_criterion:
        criteria[preferred_criterion] = criteria.get(preferred_criterion, 0) + 5
    speed += 6 if priority == 'speed' else 0
    cost += 6 if priority == 'cost' else 0
    candidates = []
    excluded = {}
    for model in models:
        if manual_id is not None and model.model_id != manual_id:
            continue
        quote = estimate(model, settings, currency)
        reviews = comparable_reviews(model, task, settings)
        if geometry and task != 'local_edit':
            for evidence_task in ('geometry', 'form'):
                if evidence_task != task:
                    reviews += comparable_reviews(model, evidence_task, settings)
        if geometry:
            reviews = tuple(review for review in reviews if review.reference_sha256 == reference_sha256
                            and (task != 'local_edit' or review.mask_sha256 == mask_sha256))
        if allowed_ids is not None and model.model_id not in allowed_ids:
            reason = '超出允许的模型范围'
        elif model.status in UNAVAILABLE:
            reason = model.status
        elif model.capability_evidence and settings not in model.settings:
            reason = '请求设置超出已确认的能力范围'
        elif manual_id is None and not model.capability_evidence:
            reason = '缺少该请求设置的能力证据'
        elif remaining is not None and (quote.amount > remaining if quote else not allow_unknown_quote):
            reason = '缺少同币种报价或报价超出项目余额'
        elif geometry and not any(
            4 <= dict(review.scores).get('geometry', 0) <= 5
            and 4 <= dict(review.scores).get('parts', 0) <= 5
            for review in reviews
        ):
            reason = '缺少同类任务的几何和部件保持证据'
        else:
            candidates.append((model, quote, reviews))
            continue
        excluded[model.model_id] = reason
    if not candidates:
        return {'status': 'blocked', 'reason': '指定模型不可规划。' if manual_id is not None
                else '没有符合条件的模型。', 'excluded': excluded}

    def measurements(candidate):
        model, quote, reviews = candidate
        advisory = () if geometry else tuple(review for review in model.agent_reviews
                    if review.task == task and review.settings == settings and review.evidence)
        quality, mean, used, agent_used = quality_measurement(reviews, advisory, criteria)
        elapsed = [review.elapsed_seconds for review in reviews if 0 < review.elapsed_seconds < float('inf')]
        seconds = sum(elapsed) / len(elapsed) if elapsed else float('inf')
        return quality, seconds, quote.amount if quote else None, mean, used, agent_used

    measured = [(candidate, measurements(candidate)) for candidate in candidates]
    fastest = min(values[1] for _, values in measured)
    cheapest = min((values[2] for _, values in measured if values[2] is not None), default=None)

    def ranking(item):
        (model, _, _), (quality, seconds, amount, _, _, _) = item
        speed_score = fastest / seconds if seconds < float('inf') else 0
        cost_score = 0 if amount is None else float(cheapest / amount) if amount else 1
        weighted = 10 * quality + speed * speed_score + cost * cost_score
        return (-weighted, model.family not in families, model.model_id)

    (model, quote, reviews), (quality, seconds, _, mean, used, agent_used) = min(measured, key=ranking)
    signals = [f'{len(candidates)} 个模型符合当前条件']
    if geometry:
        signals.append('有同参考的结构与部件评审')
    if used:
        signals.append(f'{len(used)} 份可比评分，加权 {mean:.1f}/5')
    if agent_used:
        signals.append('含 Agent 辅助评分（半权重，人工逐项优先）')
    if seconds < float('inf'):
        signals.append(f'可比样本平均 {seconds:.1f} 秒')
    if quote:
        signals.append('有同规格、同币种报价')
    if not used and seconds == float('inf') and not quote and model.family in families:
        signals.append('符合此任务的模型系列偏好')
    return {
        'status': 'planned', 'provider': model.provider, 'model': model.model_id, 'task': task,
        'reason': '使用手动指定模型。' if manual_id is not None else '，'.join(signals) + '。',
        'estimated_cost': str(quote.amount) if quote else None,
        'currency': quote.currency if quote else None,
        'quote_evidence': quote.evidence if quote else None,
        'review_evidence': sorted(set(review.evidence for review in reviews) | set(used)),
        'quality_basis': {'meanScore': mean, 'contribution': quality,
                          'scoreEvidence': used, 'agentEvidence': agent_used,
                          'agentConfidence': .5, 'neutralScore': 3},
        'excluded': excluded,
    }
