"""Shared Images API adapter for the desktop and the Agent's MCP server."""
import base64
import binascii
import ctypes
from ctypes import wintypes
from decimal import Decimal
import fnmatch
import hashlib
import http.client
import importlib.util
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

try:
    from . import image_quality, image_router
except ImportError:
    import image_quality
    import image_router

DATA = Path(os.environ.get('COMPETITION_STUDIO_DATA', Path.home() / '.competition-studio'))
LAUNCHER = Path(os.environ.get('COMPETITION_STUDIO_ENGINE', Path.home() / '.competition-studio' / 'studio')) / 'scripts/competition_launcher.py'
MAX_IMAGE = 20 * 1024 * 1024
FAKE_IP_NETWORK = ipaddress.ip_network('198.18.0.0/15')
FORMATS = {'PNG': 'png', 'JPEG': 'jpg', 'WEBP': 'webp'}
SIZES = ('auto', '1024x1024', '1536x1024', '1024x1536')
USAGE_ENDPOINTS = {}
IMAGE_STEM = r'(?:生图|续改)-[0-9]{8}-[0-9]{6}-[\w-]{1,40}-[a-f0-9]{12}'


class Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('data', ctypes.c_void_p)]


def protect(value, decrypt=False):
    """DPAPI binds the credential to this Windows user."""
    buffer = ctypes.create_string_buffer(value)
    source, result = Blob(len(value), ctypes.addressof(buffer)), Blob()
    crypt = ctypes.windll.crypt32
    operation = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    operation.argtypes = [
        ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob),
    ]
    if not operation(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise ValueError('Windows 无法读取或保存生图密钥，请重新输入 API Key。')
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.data))


def read_config(root):
    try:
        return json.loads((root / 'image-api.json').read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}


def config_status(root):
    config = read_config(root)
    return {'endpoint': config.get('endpoint', ''), 'model': config.get('model', ''),
            'hasKey': bool(config.get('protectedKey'))}


def endpoint(value, *, image_url=False):
    if not isinstance(value, str) or not value or len(value) > 8192 or re.search(r'\s', value):
        raise ValueError('图片服务 URL 无效。')
    url = urllib.parse.urlsplit(value)
    if not url.hostname or url.username or url.password is not None or url.fragment:
        raise ValueError('图片服务 URL 无效。')
    if image_url:
        # The API response may contain a signed CDN URL. Never forward the API key.
        if url.scheme != 'https':
            raise ValueError('服务商返回的图片下载地址必须使用 HTTPS。')
        addresses = [ipaddress.ip_address(row[4][0]) for row in
                     socket.getaddrinfo(url.hostname, url.port or 443, type=socket.SOCK_STREAM)]
        # An HTTPS proxy receives the hostname and resolves it independently of local Fake-IP DNS.
        proxied = urllib.request.getproxies().get('https') and not urllib.request.proxy_bypass(url.netloc)
        try:
            ipaddress.ip_address(url.hostname)
            named_host = False
        except ValueError:
            named_host = '.' in url.hostname
        if not addresses or any(not address.is_global and not (
            proxied and named_host and address in FAKE_IP_NETWORK
        ) for address in addresses):
            raise ValueError('服务商返回的图片下载地址无效。')
    elif url.query or (url.scheme != 'https' and not (
        url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1', '::1')
    )):
        raise ValueError('请输入 HTTPS 生图接口地址。本机服务可以使用 HTTP。')
    return url


def generation_endpoint(payload):
    address = payload.get('endpoint', '').strip().rstrip('/')
    url = endpoint(address)
    if not url.path.endswith('/images/generations'):
        path = url.path or '/v1'
        url = url._replace(path=path + '/images/generations')
        address = url.geturl()
    return address, url


def supplied_key(payload):
    key = payload.get('key', '').strip()
    if key and (len(key) > 4096 or not key.isascii() or not key.isprintable()):
        raise ValueError('API Key 格式无效。')
    return key


def save_config(root, payload):
    address, _ = generation_endpoint(payload)
    model = payload.get('model', '').strip()
    if not model or len(model) > 256 or not model.isprintable():
        raise ValueError('请输入服务商提供的模型 ID。')
    old = read_config(root)
    key = supplied_key(payload)
    if key:
        encrypted = base64.b64encode(protect(key.encode('ascii'))).decode('ascii')
    elif old.get('endpoint') == address and old.get('protectedKey'):
        encrypted = old['protectedKey']
    else:
        raise ValueError('首次设置或更换接口地址时，请输入该服务的 API Key。')
    temporary = root / f'.image-api-{uuid.uuid4().hex}.tmp'
    try:
        temporary.write_text(json.dumps({
            'endpoint': address, 'model': model, 'protectedKey': encrypted,
        }, ensure_ascii=False), encoding='utf-8')
        os.replace(temporary, root / 'image-api.json')
    finally:
        temporary.unlink(missing_ok=True)
    return config_status(root)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def download(request, limit, deadline):
    opener = urllib.request.build_opener(NoRedirect())
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError()
    with opener.open(request, timeout=remaining) as response:
        if request.get_method() == 'POST':
            request.provider_request_id = response.headers.get('x-request-id')
        content = bytearray()
        expected = response.length
        # urllib returns an HTTPResponse over a buffered socket on HTTP(S).
        while not response.isclosed():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError()
            response.fp.raw._sock.settimeout(remaining)
            chunk = response.read1(64 * 1024)
            if not chunk:
                break
            content.extend(chunk)
            if len(content) > limit:
                raise ValueError('生图服务返回的数据过大。')
            if time.monotonic() >= deadline:
                raise TimeoutError()
        if expected is not None and len(content) != expected:
            raise http.client.IncompleteRead(b'', expected - len(content))
        return bytes(content)


def list_models(root, payload):
    address, url = generation_endpoint(payload)
    key = supplied_key(payload)
    if not key:
        config = read_config(root)
        if config.get('endpoint') != address or not config.get('protectedKey'):
            raise ValueError('请输入此服务的 API Key 后再读取模型。')
        key = protect(base64.b64decode(config['protectedKey'], validate=True), decrypt=True).decode('ascii')
    models_url = url._replace(path=url.path.removesuffix('/images/generations') + '/models').geturl()
    request = urllib.request.Request(models_url, headers={'Authorization': 'Bearer ' + key})
    try:
        result = json.loads(download(request, 2 * 1024 * 1024, time.monotonic() + 20))
    except urllib.error.HTTPError as error:
        error.close()
        raise ValueError(f'模型接口返回 HTTP {error.code}。请检查地址和 Key，或手动填写模型 ID。') from None
    except (OSError, http.client.HTTPException, ValueError):
        raise ValueError('无法读取模型列表，请检查网络或手动填写模型 ID。') from None
    entries = result.get('data') if isinstance(result, dict) else None
    if not isinstance(entries, list):
        raise ValueError('服务商未返回兼容的模型列表，请手动填写模型 ID。')
    ids = {entry.get('id') for entry in entries if isinstance(entry, dict)
           and isinstance(entry.get('id'), str) and 0 < len(entry['id']) <= 256
           and entry['id'].isprintable() and key not in entry['id']}
    models = sorted(ids, key=lambda value: (value.casefold(), value))
    if not supplied_key(payload) and read_config(root) == config:
        atomic_json(catalog_path(root, config), {'models': models, 'discoveredAt': time.time()})
    return models


def atomic_json(path, record):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f'.{uuid.uuid4().hex}.tmp')
    try:
        temporary.write_text(json.dumps(record, ensure_ascii=False), encoding='utf-8')
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def credential_scope(config):
    return hashlib.sha256(config['protectedKey'].encode()).hexdigest()


def provider_usage(root):
    """Read aggregate billing only; never settles or approves a request."""
    config = read_config(root)
    if not config.get('endpoint') or not config.get('protectedKey'):
        raise ValueError('请先保存生图 API 设置。')
    endpoint(config['endpoint'])
    address = USAGE_ENDPOINTS.get(config['endpoint'])
    if not address:
        return {'status': 'unsupported', 'provider': config['endpoint'],
                'reason': '当前服务商尚无已验证的用量查询适配，请按账单核对项目费用。'}
    key = protect(base64.b64decode(config['protectedKey'], validate=True), decrypt=True).decode('ascii')
    request = urllib.request.Request(address, headers={'Authorization': 'Bearer ' + key})
    try:
        raw = json.loads(download(request, 2 * 1024 * 1024, time.monotonic() + 20), parse_float=Decimal)
    except urllib.error.HTTPError as error:
        error.close()
        raise ValueError(f'服务商用量接口返回 HTTP {error.code}，请检查当前 Key 的查询权限。') from None
    except (OSError, http.client.HTTPException, ValueError):
        raise ValueError('无法读取服务商用量，请检查网络后再查询。') from None
    usage = raw.get('usage') if isinstance(raw, dict) else None
    today = usage.get('today') if isinstance(usage, dict) else None
    models = raw.get('model_stats') if isinstance(raw, dict) else None
    if not isinstance(today, dict) or not isinstance(models, list):
        raise ValueError('服务商未返回已验证的用量结构，费用保持待核对。')

    def count(value):
        return value if type(value) is int and 0 <= value <= 10**9 else None

    def amount(value):
        if not isinstance(value, (int, Decimal)) or isinstance(value, bool):
            return None
        number = Decimal(value)
        if not number.is_finite() or not 0 <= number <= 10**12 or abs(number.as_tuple().exponent) > 18:
            return None
        return format(number, 'f')

    unit = raw.get('unit')
    unit = unit if isinstance(unit, str) and 0 < len(unit) <= 24 and unit.isprintable() and key not in unit else None
    rows = []
    for row in models:
        model = row.get('model') if isinstance(row, dict) else None
        if (not isinstance(model, str) or not 0 < len(model) <= 256
                or not model.isprintable() or key in model):
            continue
        rows.append({'model': model, 'requests': count(row.get('requests')),
                     'actualCost': amount(row.get('actual_cost'))})
    snapshot = {'status': 'ok', 'provider': config['endpoint'], 'source': address,
                'credentialScope': credential_scope(config), 'queriedAt': time.time(), 'unit': unit,
                'today': {'requests': count(today.get('requests')), 'actualCost': amount(today.get('actual_cost'))},
                'models': sorted(rows, key=lambda row: row['model']),
                'scope': 'Current API key aggregates; model totals cover the provider-reported period, not one project.',
                'settlement': 'No per-request IDs; no automatic currency conversion or Launcher settlement.'}
    path = root / 'image-usage-snapshots' / credential_scope(config) / f'{time.time_ns()}-{uuid.uuid4().hex}.json'
    atomic_json(path, snapshot)
    return {**snapshot, 'evidencePath': str(path.resolve()),
            'evidenceSha256': hashlib.sha256(path.read_bytes()).hexdigest()}


def model_policy_path(root, config):
    # User exclusions persist across provider and credential changes.
    return root / 'image-model-policy.json'


def model_policy(root, config):
    try:
        policy = json.loads(model_policy_path(root, config).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {'blockedModelPatterns': []}
    except (OSError, ValueError):
        raise ValueError('无法核验已保存的模型使用限制，请先检查限制配置。') from None
    patterns = policy.get('blockedModelPatterns') if isinstance(policy, dict) else None
    if (not isinstance(policy, dict) or policy.get('schemaVersion') != 1 or not isinstance(patterns, list)
            or len(patterns) > 100 or any(not isinstance(p, str) or not 0 < len(p) <= 256
                                        or not p.isprintable() for p in patterns)):
        raise ValueError('已保存的模型使用限制无效，请先检查限制配置。')
    return {'blockedModelPatterns': patterns}


def model_excluded(model_id, policy):
    return any(fnmatch.fnmatchcase(model_id.casefold(), pattern.casefold())
               for pattern in policy['blockedModelPatterns'])


def save_model_policy(root, payload):
    config = read_config(root)
    if not config.get('endpoint'):
        raise ValueError('请先保存 API 设置。')
    patterns = payload.get('blockedModelPatterns')
    if (not isinstance(patterns, list) or len(patterns) > 100
            or any(not isinstance(p, str) or not 0 < len(p) <= 256
                   or not p.isprintable() for p in patterns)):
        raise ValueError('模型禁用规则须为最多 100 条有效模型 ID 或通配模式。')
    if config.get('protectedKey'):
        key = protect(base64.b64decode(config['protectedKey'], validate=True), decrypt=True).decode('ascii')
        if any(key in pattern for pattern in patterns):
            raise ValueError('模型禁用规则不能包含 API Key。')
    atomic_json(model_policy_path(root, config), {
        'schemaVersion': 1, 'blockedModelPatterns': sorted(set(patterns)),
        'recordedAt': time.time(),
    })
    return model_policy(root, config)


def catalog_path(root, config):
    return root / 'image-model-catalogs' / f'{credential_scope(config)}.json'


def cost_limits(payload):
    currency, maximum, budget = (payload.get(key) for key in ('currency', 'maxCostMinor', 'projectBudgetMinor'))
    if not isinstance(currency, str) or not re.fullmatch('[A-Z]{3}', currency):
        raise ValueError('请输入三位大写币种代码。')
    if type(maximum) is not int or type(budget) is not int or not 0 < maximum <= budget:
        raise ValueError('请输入有效的单次费用上限和项目预算（最小货币单位）。')
    return currency, maximum, budget


def quote_folder(root, config):
    return root / 'image-model-quotes' / credential_scope(config)


def read_quotes(root, config):
    quotes = {}
    for path in quote_folder(root, config).glob('*.json'):
        try:
            row = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        quotes.setdefault(row['model'], []).append(row)
    return quotes


def model_quotes(rows):
    return tuple(image_router.Quote(
        image_router.Settings(row['operation'], row['size']), Decimal(row['amountMinor']),
        row['currency'], row['evidence'],
    ) for row in rows)


def save_quote(root, payload):
    config = read_config(root)
    if not config.get('protectedKey'):
        raise ValueError('请先保存 API 设置。')
    _, models = model_catalog(root, config)
    model = payload.get('model')
    if model != config['model'] and not any(item.model_id == model and item.status != 'missing' for item in models):
        raise ValueError('报价模型须为当前手动模型或目录中列出的 ID。')
    operation, size = payload.get('operation'), payload.get('size')
    if operation not in image_router.OPERATIONS or size not in SIZES:
        raise ValueError('报价操作或尺寸无效。')
    currency, amount = payload.get('currency'), payload.get('amountMinor')
    if not isinstance(currency, str) or not re.fullmatch('[A-Z]{3}', currency) or type(amount) is not int or amount < 0:
        raise ValueError('报价需要三位大写币种及非负整数最小货币单位。')
    evidence = payload.get('evidence')
    if not isinstance(evidence, str) or not 0 < len(evidence.strip()) <= 500 or not evidence.strip().isprintable():
        raise ValueError('请输入可追溯的报价依据，最多 500 字。')
    key = protect(base64.b64decode(config['protectedKey'], validate=True), decrypt=True).decode('ascii')
    if key in evidence:
        raise ValueError('报价依据不能包含 API Key。')
    locator = json.dumps([model, operation, size, currency], ensure_ascii=False)
    identifier = hashlib.sha256(locator.encode()).hexdigest()
    atomic_json(quote_folder(root, config) / f'{identifier}.json', {
        'model': model, 'operation': operation, 'size': size, 'currency': currency, 'amountMinor': amount,
        'evidence': evidence.strip(), 'recordedAt': time.time(),
    })
    return registry_status(root)


MODEL_FAMILIES = {
    'gpt-image-2.5-flare': 'flare',
    'gpt-image-2.6-flare': 'flare',
    'gpt-image-2.5-sunburst': 'sunburst',
    'gpt-image-2.6-sunburst': 'sunburst',
    'seedream-5-pro': 'seedream',
    # Exact alias returned by the configured provider's authenticated /models
    # listing. This only labels the family; capability still needs evidence.
    '无限制-Seedream-5-Pro': 'seedream',
}
OFFICIAL_MASK_MODELS = frozenset(model for model in MODEL_FAMILIES if model.startswith('gpt-image-'))


def read_mask(path, source):
    from PIL import Image

    if not isinstance(path, str) or not Path(path).is_absolute():
        raise ValueError('掩膜须为 PNG 文件的绝对路径。')
    file = launcher_module().no_links(path)
    if not file.is_file() or not 0 < file.stat().st_size < 4_000_000:
        raise ValueError('掩膜须为小于 4 MB 的 PNG 文件。')
    with file.open('rb') as stream:
        raw = stream.read(4_000_000)
    if len(raw) >= 4_000_000:
        raise ValueError('掩膜须为小于 4 MB 的 PNG 文件。')
    try:
        with Image.open(io.BytesIO(source), formats=['PNG']) as original, \
             Image.open(io.BytesIO(raw), formats=['PNG']) as mask:
            if original.size != mask.size or mask.width * mask.height > 25_000_000 or 'A' not in mask.getbands():
                raise ValueError('掩膜须带 Alpha 通道，并与 PNG 参考图尺寸相同。')
            alpha = mask.getchannel('A')
            if alpha.getextrema() != (0, 255):
                raise ValueError('掩膜需要全透明编辑区域和不透明保护区域。')
    except (OSError, Image.DecompressionBombError):
        raise ValueError('参考图和掩膜须为可读取的 PNG。') from None
    return raw, {'path': str(file), 'sha256': hashlib.sha256(raw).hexdigest()}


def model_catalog(root, config):
    if not config.get('protectedKey'):
        return None, ()
    try:
        catalog = json.loads(catalog_path(root, config).read_text(encoding='utf-8'))
    except FileNotFoundError:
        catalog = {'discoveredAt': None, 'models': []}
    records, failures = {}, {}
    scope = credential_scope(config)
    for path in (root / 'image-dispatches').glob('*.json'):
        try:
            record = json.loads(path.read_text(encoding='utf-8'))
            record['_observed'] = (record.get('observedAtNs') or path.stat().st_mtime_ns, path.name)
        except (OSError, ValueError):
            continue
        if record.get('credentialScope') != scope:
            continue
        if record.get('modelAvailability'):
            failures.setdefault(record['model'], []).append((record, str(path)))
        if record.get('status') == 'verified_image':
            records.setdefault(record['model'], []).append((record, str(path)))
    verified = []
    quotes = read_quotes(root, config)
    for model_id in records.keys() | quotes.keys() | failures.keys():
        observations = records.get(model_id, ())
        disabled = {}
        for record, _ in failures.get(model_id, ()):
            operation = record['operation']
            if operation not in disabled or record['_observed'] > disabled[operation][1]:
                disabled[operation] = (record['modelAvailability'], record['_observed'])
        eligible = [(record, path) for record, path in observations if record['sizeVerified']
                    and (record['operation'] not in disabled or record['_observed'] > disabled[record['operation']][1])]
        settings = frozenset(image_router.Settings(record['operation'], record['size']) for record, _ in eligible)
        reviews, agent_reviews = [], []
        for record, path in eligible:
            assessment = latest_review(root, record)
            scores = tuple((name, item['score']) for name, item in assessment['criteria'].items()
                           if item['score'] is not None) if assessment else ()
            reviews.append(image_router.Review(
                record['task'], image_router.Settings(record['operation'], record['size']),
                assessment['evidence'] if assessment else path, scores, record['apiElapsedSeconds'],
                record['sourceSha256'] if record.get('reference') or record.get('visualBaseline') else None,
                (record.get('mask') or {}).get('sha256'),
            ))
            agent = latest_review(root, record, agent=True)
            if agent:
                agent_reviews.append(image_router.Review(
                    record['task'], image_router.Settings(record['operation'], record['size']),
                    agent['evidence'], tuple((name, row['score']) for name, row in agent['criteria'].items()
                                             if row['score'] is not None), record['apiElapsedSeconds'],
                    record.get('sourceSha256'), (record.get('mask') or {}).get('sha256'),
                ))
        status = 'verified' if settings else next(iter(disabled.values()), ('listed', ''))[0]
        verified.append(image_router.Model(model_id, config['endpoint'], status,
                                          settings, eligible[0][1] if settings else '',
                                          MODEL_FAMILIES.get(model_id, ''), quotes=model_quotes(quotes.get(model_id, ())),
                                          reviews=tuple(reviews), agent_reviews=tuple(agent_reviews)))
    return catalog['discoveredAt'], image_router.registry(config['endpoint'], catalog['models'], verified)


def provider_availability(error):
    if error.code in (405, 501):
        return 'incompatible'
    if error.code not in (403, 404):
        return None
    try:
        data = json.loads(error.read(8193))
        code = data['error']['code']
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        return None
    return {
        (404, 'model_not_found'): 'missing',
        (403, 'model_access_denied'): 'forbidden',
    }.get((error.code, code)) if isinstance(code, str) else None


def registry_status(root):
    config = read_config(root)
    policy = model_policy(root, config)
    checked, models = model_catalog(root, config)
    quotes = read_quotes(root, config) if config.get('protectedKey') else {}
    return {'discoveredAt': checked, 'modelPolicy': policy, 'quotes': sorted(
        [row for rows in quotes.values() for row in rows],
        key=lambda row: (row['model'], row['operation'], row['size'], row['currency']),
    ), 'models': [{
        'id': model.model_id, 'provider': model.provider, 'status': model.status,
        'userExcluded': model_excluded(model.model_id, policy),
        'verifiedSettings': [{'operation': item.operation, 'size': item.size}
                             for item in sorted(model.settings, key=lambda item: (item.operation, item.size))],
        'samples': len(model.reviews),
        'reviewedSamples': sum(bool(review.scores) for review in model.reviews),
        'agentReviewedSamples': sum(bool(review.scores) for review in model.agent_reviews),
        'meanApiSeconds': sum(review.elapsed_seconds for review in model.reviews) / len(model.reviews)
        if model.reviews else None,
    } for model in models]}


def benchmark_cases():
    return json.loads(Path(__file__).with_name('image_benchmarks.json').read_text(encoding='utf-8'))


def prepare_request(root, payload):
    benchmark = None
    if payload.get('benchmarkCase'):
        manifest = benchmark_cases()
        benchmark = next((row for row in manifest['cases'] if row['id'] == payload['benchmarkCase']), None)
        if benchmark is None:
            raise ValueError('基准用例不存在。')
        if bool(payload.get('maskPath')) != (benchmark['operation'] == 'mask_edit'):
            raise ValueError('掩膜输入必须符合基准用例的条件。')
        needs_reference = benchmark['reference'] in {'approved_project_render', 'confirmed_product_image'}
        if bool(payload.get('referencePath')) != needs_reference or payload.get('source'):
            raise ValueError('基准参考图必须符合用例的输入条件。')
        payload = {**payload, **{key: benchmark[key] for key in ('prompt', 'size', 'task')}, 'mode': 'manual'}
    prompt, size = payload.get('prompt'), payload.get('size', 'auto')
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 12000:
        raise ValueError('请输入 1–12000 字的生图提示词。')
    if size not in SIZES:
        raise ValueError('图片尺寸无效。')
    config = read_config(root)
    if not config.get('protectedKey'):
        raise ValueError('请先在工作台的 Visual Studio 配置生图 API。')
    endpoint(config['endpoint'])
    params = {'model': config['model'], 'prompt': prompt.strip()}
    if benchmark:
        model_id = payload.get('benchmarkModel')
        _, models = model_catalog(root, config)
        if not any(model.model_id == model_id and model.status != 'missing' for model in models):
            raise ValueError('请选择当前 Provider 目录中的基准模型。')
        params['model'] = model_id
    if size != 'auto':
        params['size'] = size
    source = payload.get('source')
    reference_path = payload.get('referencePath')
    reference_mode = payload.get('referenceMode', 'project')
    if reference_mode not in ('project', 'image'):
        raise ValueError('参考方式须为项目已通过参考或图像结构基线。')
    reference_project = payload.get('referenceProject')
    if reference_project is not None and (not reference_path or not isinstance(reference_project, str)
                                          or not Path(reference_project).is_absolute()):
        raise ValueError('参考图所属项目须为绝对路径，并与项目参考图一起提供。')
    if reference_project is not None and reference_mode == 'image':
        raise ValueError('图像结构基线不填写已通过参考项目，请选择对应的参考方式。')
    address = config['endpoint']
    file, raw = None, None
    reference, baseline = None, None
    if reference_path:
        if source is not None:
            raise ValueError('请选择项目参考图或历史图片其中之一。')
        if reference_mode == 'image':
            file, raw, baseline = visual_reference(reference_path)
        else:
            file, raw, reference = approved_reference(
                reference_project if reference_project is not None else payload.get('project'), reference_path)
    elif source is not None:
        file = Path(media(root, source)['path'])
        raw = file.read_bytes()
        if reference_mode == 'image':
            file, raw, baseline = visual_reference(str(file))
    elif reference_mode == 'image':
        raise ValueError('请为图像结构基线选择参考图片或历史图片。')
    if file:
        address = address.removesuffix('/generations') + '/edits'
    task = payload.get('task', 'board_asset')
    mode = payload.get('mode', 'manual')
    if task not in image_router.TASKS or mode not in ('manual', 'auto'):
        raise ValueError('生图任务或模型模式无效。')
    priority = payload.get('priority', 'balanced')
    strict_geometry = payload.get('strictGeometry', False)
    allowed = payload.get('allowedModels')
    if priority not in image_router.PRIORITIES or type(strict_geometry) is not bool:
        raise ValueError('选型优先项或几何要求无效。')
    if allowed is not None and (not isinstance(allowed, list) or not 0 < len(allowed) <= 100
                                or any(not isinstance(item, str) or not 0 < len(item) <= 256 or not item.isprintable()
                                       for item in allowed)):
        raise ValueError('模型范围须包含至少一个有效的 Provider 模型 ID。')
    allowed_ids = set(allowed) if allowed is not None else None
    policy = model_policy(root, config)
    if mode == 'manual' and model_excluded(params['model'], policy):
        raise ValueError('该模型已按用户要求禁用，请选择其他模型。')
    if benchmark and (priority != 'balanced' or strict_geometry or allowed_ids is not None):
        raise ValueError('基准使用固定条件和单个指定模型。')
    if mode == 'manual' and allowed_ids is not None and params['model'] not in allowed_ids:
        raise ValueError('手动指定模型不在允许范围内。')
    selection = {'task': task, 'model': params['model'], 'reason': '使用已保存的手动模型。'}
    currency, maximum, _ = cost_limits(payload)
    mask = None
    mask_raw = None
    if task == 'local_edit' or payload.get('maskPath'):
        if task != 'local_edit' or not (reference or baseline):
            raise ValueError('掩膜编辑需要已通过参考图或当前审批绑定的图像结构基线。')
        if address != 'https://api.openai.com/v1/images/edits':
            raise ValueError('当前 Provider 的掩膜接口尚无兼容证据。')
        mask_raw, mask = read_mask(payload.get('maskPath'), raw)
    operation = 'mask_edit' if mask else 'edit' if file else 'generate'
    settings = image_router.Settings(operation, size)
    if mask:
        allowed_ids = OFFICIAL_MASK_MODELS if allowed_ids is None else OFFICIAL_MASK_MODELS & allowed_ids
    if not benchmark and (mode == 'auto' or strict_geometry or task in {'geometry', 'local_edit'}):
        _, models = model_catalog(root, config)
        permitted = {model.model_id for model in models if not model_excluded(model.model_id, policy)}
        allowed_ids = permitted if allowed_ids is None else allowed_ids & permitted
        selection = image_router.route(models, task, settings, currency=currency,
                                       remaining=Decimal(maximum), allow_unknown_quote=True,
                                       manual_id=params['model'] if mode == 'manual' else None,
                                       allowed_ids=allowed_ids, priority=priority, strict_geometry=strict_geometry,
                                       reference_sha256=(reference or baseline or {}).get('sha256'),
                                       mask_sha256=mask['sha256'] if mask else None)
        for model in models:
            if model_excluded(model.model_id, policy):
                selection.setdefault('excluded', {})[model.model_id] = '已按用户要求禁用'
        if selection['status'] != 'planned':
            raise ValueError(selection['reason'] + ' 请检查模型目录和能力证据。')
        params['model'] = selection['model']
    else:
        rows = read_quotes(root, config).get(params['model'], ())
        quote = next((row for row in rows if row['operation'] == operation and row['size'] == size
                      and row['currency'] == currency), None)
        if quote:
            if quote['amountMinor'] > maximum:
                raise ValueError('手动指定模型的报价超过单次费用上限。')
            selection.update(estimated_cost=str(quote['amountMinor']), currency=currency,
                             quote_evidence=quote['evidence'])
    if reference:
        selection['reference'] = reference
    if baseline:
        selection['visualBaseline'] = baseline
    if priority != 'balanced' or strict_geometry or allowed is not None:
        selection['constraints'] = {'priority': priority, 'strictGeometry': strict_geometry,
                                    'allowedModels': sorted(set(allowed)) if allowed is not None else None}
    if mask:
        if params['model'] not in OFFICIAL_MASK_MODELS:
            raise ValueError('当前模型未接入已文档确认的掩膜接口。')
        selection['mask'] = mask
    if benchmark:
        condition = {'case': benchmark, 'schemaVersion': manifest['schemaVersion'], 'provider': address,
                     'referenceSha256': (reference or baseline or {}).get('sha256')}
        if baseline:
            condition['referenceKind'] = 'visual_baseline'
        if mask:
            condition['maskSha256'] = mask['sha256']
        fingerprint = hashlib.sha256(json.dumps(condition, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        selection.update(benchmark={'caseId': benchmark['id'], 'conditionSha256': fingerprint,
                                    'criteria': benchmark['criteria'], 'size': size},
                         reason='使用单次获批的基准指定模型。')
        if 'revision' in benchmark:
            selection['benchmark']['caseRevision'] = benchmark['revision']
    return config, params, address, file, raw, selection, mask_raw


def image_scope(root, payload, prepared=None):
    config, params, address, file, raw, selection, _ = prepared or prepare_request(root, payload)
    identifier = payload.get('dispatchId')
    if identifier is None:
        kind = '续改' if file else '生图'
        model = re.sub(r'[^\w-]+', '-', params['model'])[:40].strip('-') or '模型'
        identifier = f'{kind}-{time.strftime("%Y%m%d-%H%M%S")}-{model}-{uuid.uuid4().hex[:12]}'
    if not isinstance(identifier, str) or not re.fullmatch(IMAGE_STEM, identifier):
        raise ValueError('生图审批任务 ID 无效。')
    request = {'endpoint': address, 'parameters': params, 'dispatchId': identifier,
               'credentialScope': credential_scope(config), 'task': selection['task'],
               'sourceSha256': hashlib.sha256(raw).hexdigest() if raw is not None else None,
               'sourceFilename': file.name if file else None}
    if selection.get('reference'):
        request['reference'] = selection['reference']
    if selection.get('visualBaseline'):
        request['visualBaseline'] = selection['visualBaseline']
    if selection.get('mask'):
        request['mask'] = selection['mask']
    if selection.get('benchmark'):
        request['benchmark'] = selection['benchmark']
    if selection.get('constraints'):
        request['constraints'] = selection['constraints']
    expected = image_quality.expected_lines(payload.get('expectedText'))
    if expected:
        if selection.get('benchmark'):
            raise ValueError('基准的文字条件固定，不能额外指定预期文字。')
        request['expectedText'] = expected
    if selection.get('estimated_cost') is not None:
        request['quote'] = {key: selection[key] for key in ('estimated_cost', 'currency', 'quote_evidence')}
    canonical = json.dumps(request, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    currency, maximum, budget = cost_limits(payload)
    return {'dispatchId': identifier, 'selection': selection, 'scope': {
        'provider': address, 'model': params['model'], 'request_sha256': hashlib.sha256(canonical.encode()).hexdigest(),
        'currency': currency, 'max_cost_minor': maximum, 'project_budget_minor': budget,
        'outputs': [str((root / 'image-dispatches' / f'{identifier}.json').resolve())],
    }}


def launcher_module():
    spec = importlib.util.spec_from_file_location('image_api_launcher', LAUNCHER)
    launcher = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(launcher)
    return launcher


def image_approval(root, payload, *, submit=False):
    project = payload.get('project')
    if not isinstance(project, str) or not Path(project).is_absolute() or not payload.get('dispatchId'):
        raise ValueError('请先准备审批范围并提供 Launcher 项目绝对路径。')
    plan = image_scope(root, payload)
    scope = plan['scope']
    launcher = launcher_module()
    if submit:
        if payload.get('expectedScope') != scope:
            raise ValueError('当前条件与预览范围不一致，请重新准备审批范围。')
        item = launcher.request_image_approval(project, scope)
    else:
        state = launcher.load_project(project)
        if state['mode'] != 'live':
            raise ValueError('模拟项目不能授权付费生图。')
        item = state['approvals'].get(payload.get('approvalId'))
        if not item or item['kind'] != launcher.IMAGE_API_GATE:
            raise ValueError('此项目没有对应的图像 API 审批。')
        if item['scope_sha256'] != launcher.digest(scope):
            return {'approvalId': item['id'], 'status': 'mismatched'}
        if item['context_sha256'] != launcher.context_digest(state):
            return {'approvalId': item['id'], 'status': 'stale'}
        if item['status'] == 'approved':
            if state['workflow_status'] != 'active':
                return {'approvalId': item['id'], 'status': 'stale'}
            try:
                launcher.validate_image_api_scope(state, scope)
            except launcher.LauncherError as error:
                return {'approvalId': item['id'], 'status': 'blocked', 'reason': str(error)}
    return {'approvalId': item['id'], 'status': item['status']}


def visual_reference(value):
    """Image-only baseline, authorized by the exact image-request scope, not a CAD stage."""
    if not isinstance(value, str) or not Path(value).is_absolute():
        raise ValueError('图像结构基线须为图片绝对路径。')
    file = launcher_module().no_links(value)
    if file.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.webp'} or not 0 < file.stat().st_size <= MAX_IMAGE:
        raise ValueError('图像结构基线须为大小限制内的 PNG、JPEG 或 WebP 图片。')
    raw = file.read_bytes()
    if len(raw) > MAX_IMAGE:
        raise ValueError('图像结构基线超过大小限制。')
    try:
        from PIL import Image
        with Image.open(io.BytesIO(raw), formats=list(FORMATS)) as image:
            if image.width * image.height > 40_000_000:
                raise ValueError('图像结构基线像素过大。')
            image.verify()
    except (OSError, SyntaxError):
        raise ValueError('图像结构基线无法解码。') from None
    return file, raw, {'kind': 'visual_baseline', 'path': str(file),
                       'sha256': hashlib.sha256(raw).hexdigest(), 'scope': 'Image structure only; no CAD or engineering approval.'}


def approved_reference(project, value):
    if not isinstance(project, str) or not Path(project).is_absolute():
        raise ValueError('请提供 Launcher 项目绝对路径。')
    if not isinstance(value, str) or not Path(value).is_absolute():
        raise ValueError('项目参考图须使用绝对路径。')
    launcher = launcher_module()
    file = launcher.no_links(value)
    project = str(launcher.no_links(project))
    state = launcher.load_project(project)
    if state['mode'] != 'live':
        raise ValueError('模拟项目不能作为已验证的设计参考。')
    if file.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.webp'}:
        raise ValueError('项目参考图格式不受支持。')
    for stage in ('cmf_presentation', 'shape_validation'):
        entry = state['stages'][stage]
        if entry['status'] != 'passed' or not entry['attempts']:
            continue
        attempt = entry['attempts'][-1]
        if attempt.get('verdict') != 'passed' or attempt.get('proof_level') != 'observed':
            continue
        for artifact in attempt['files']:
            if artifact['role'] != 'image' or Path(artifact['path']) != file:
                continue
            if not 0 < file.stat().st_size <= MAX_IMAGE:
                raise ValueError('项目参考图超过大小限制或为空。')
            raw = file.read_bytes()
            digest = hashlib.sha256(raw).hexdigest()
            if len(raw) > MAX_IMAGE or digest != artifact['sha256']:
                raise ValueError('项目参考图与 Launcher 登记哈希不符。')
            return file, raw, {'project': project, 'path': str(file), 'stage': stage,
                               'observedAt': attempt['recorded_at'], 'sha256': digest}
    raise ValueError('参考图须来自 Launcher 已通过的形体或 CMF 阶段。')


def handoff_image(project, identifier, scope):
    if not isinstance(project, str) or not project or not Path(project).is_absolute() or not isinstance(identifier, str) or not identifier:
        raise ValueError('请提供 Launcher 项目绝对路径和图像 API 审批 ID。')
    launcher = launcher_module()
    project = str(launcher.no_links(project))
    state = launcher.mutate(project, launcher.handoff_image_request, identifier, scope)
    return {**state['action_receipts'][-1], 'project': project}


def image_billing(root, project):
    if not isinstance(project, str) or not Path(project).is_absolute():
        raise ValueError('请提供 Launcher 项目绝对路径。')
    launcher = launcher_module()
    state = launcher.load_project(project, verify_artifacts=False)
    if state['mode'] != 'live':
        raise ValueError('模拟项目没有真实图像费用。')
    rows = []
    settlements = state.get('image_settlements', {})
    markers = (root / 'image-dispatches').resolve()
    for receipt in state['action_receipts']:
        if receipt['kind'] != launcher.IMAGE_API_GATE:
            continue
        scope = receipt['scope']
        identifier = receipt['approval_id']
        entry = settlements.get(identifier)
        marker = Path(scope['outputs'][0])
        dispatch = {}
        if marker.parent == markers and re.fullmatch(IMAGE_STEM, marker.stem) and marker.suffix == '.json':
            try:
                data = json.loads(marker.read_text(encoding='utf-8'))
                if data.get('handoff', {}).get('approval_id') == identifier and data['handoff']['scope'] == scope:
                    dispatch = data
            except (OSError, ValueError, KeyError):
                pass
        rows.append({
            'approvalId': identifier, 'model': scope['model'], 'currency': scope['currency'],
            'requestSha256': scope['request_sha256'],
            'approvedMaxCostMinor': scope['max_cost_minor'], 'projectBudgetMinor': scope['project_budget_minor'],
            'estimatedCostMinor': dispatch.get('estimatedCostMinor'),
            'actualCostMinor': entry['actual_cost_minor'] if entry else None,
            'providerRequestId': dispatch.get('providerRequestId'),
            'invoiceLine': entry['line_reference'] if entry else None,
            'invoiceSha256': entry['evidence_sha256'] if entry else None,
            'dispatchStatus': dispatch.get('status'),
        })
    return {'requests': rows, 'reservedMinor': sum(row['approvedMaxCostMinor'] for row in rows
                                                  if row['actualCostMinor'] is None),
            'settledMinor': sum(row['actualCostMinor'] for row in rows if row['actualCostMinor'] is not None),
            'projectBudgetMinor': rows[0]['projectBudgetMinor'] if rows else None,
            'currency': rows[0]['currency'] if rows else None}


def generate(root, payload):
    prepared = prepare_request(root, payload)
    config, params, address, file, source_raw, selection, mask_raw = prepared
    if not payload.get('dispatchId'):
        raise ValueError('请先准备生图审批范围。')
    plan = image_scope(root, payload, prepared)
    key = protect(base64.b64decode(config['protectedKey'], validate=True), decrypt=True).decode('ascii')
    expected = image_quality.expected_lines(payload.get('expectedText'))
    if key in params['prompt'] or any(key in label for label in expected):
        raise ValueError('提示词或预期文字不能包含 API Key。')
    content_type = 'application/json'
    body = json.dumps(params, ensure_ascii=False).encode('utf-8')
    if file is not None:
        boundary = uuid.uuid4().hex
        mime = {'png': 'png', 'jpg': 'jpeg', 'jpeg': 'jpeg', 'webp': 'webp'}[file.suffix[1:].lower()]
        filename = f'reference.{file.suffix[1:].lower()}' if selection.get('reference') or selection.get('visualBaseline') else file.name
        fields = ''.join(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'
                         for name, value in params.items())
        image_field = 'image[]' if mask_raw is not None else 'image'
        header = (f'{fields}--{boundary}\r\nContent-Disposition: form-data; name="{image_field}"; '
                  f'filename="{filename}"\r\nContent-Type: image/{mime}\r\n\r\n')
        body = header.encode('utf-8') + source_raw
        if mask_raw is not None:
            body += (f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="mask"; filename="mask.png"\r\n'
                     'Content-Type: image/png\r\n\r\n').encode('ascii') + mask_raw
        body += f'\r\n--{boundary}--\r\n'.encode('ascii')
        content_type = f'multipart/form-data; boundary={boundary}'
    request = urllib.request.Request(address, data=body, headers={
        'Authorization': 'Bearer ' + key, 'Content-Type': content_type,
    })
    handoff = handoff_image(payload.get('project'), payload.get('approvalId'), plan['scope'])
    marker = Path(plan['scope']['outputs'][0])
    marker.parent.mkdir(parents=True, exist_ok=True)
    record = {
        'handoff': handoff, 'status': 'dispatch_attempted_outcome_unknown',
        'credentialScope': credential_scope(config), 'model': params['model'],
        'operation': 'mask_edit' if mask_raw is not None else 'edit' if file else 'generate',
        'size': params.get('size', 'auto'), 'task': selection['task'],
        'sourceId': file.name if file and not selection.get('reference') and not selection.get('visualBaseline') else None,
        'reference': selection.get('reference'), 'benchmark': selection.get('benchmark'),
        'visualBaseline': selection.get('visualBaseline'),
        'mask': selection.get('mask'),
        'routingConstraints': selection.get('constraints'),
        'expectedText': expected,
        'designIntent': params['prompt'],
        'estimatedCostMinor': selection.get('estimated_cost'), 'quoteEvidence': selection.get('quote_evidence'),
        'sourceSha256': hashlib.sha256(source_raw).hexdigest() if source_raw is not None else None,
    }
    with marker.open('x', encoding='utf-8') as stream:
        json.dump(record, stream)
    started = time.monotonic()
    deadline = started + 240
    download_image = False

    def record_attempt(reason=None, **fields):
        identifier = getattr(request, 'provider_request_id', None)
        if isinstance(identifier, str) and key not in identifier and re.fullmatch(r'[A-Za-z0-9._:-]{1,160}', identifier):
            fields['providerRequestId'] = identifier
        if reason:
            fields['failureReason'] = reason
        record.update(apiElapsedSeconds=time.monotonic() - started, observedAtNs=time.time_ns(), **fields)
        atomic_json(marker, record)

    try:
        result = json.loads(download(request, MAX_IMAGE * 2, deadline))
        if isinstance(result, dict) and result.get('model') not in (None, params['model']):
            raise ValueError('服务商返回的模型与审批范围不符。')
        image = result['data'][0]
        if image.get('b64_json'):
            raw = base64.b64decode(image['b64_json'], validate=True)
        else:
            url = image['url']
            download_image = True
    except urllib.error.HTTPError as error:
        code = error.code
        try:
            availability = provider_availability(error)
            if error.headers:
                request.provider_request_id = error.headers.get('x-request-id')
        finally:
            error.close()
        record_attempt('http_error', httpStatus=code, modelAvailability=availability)
        hints = {400: '请检查模型 ID、提示词和尺寸。', 401: '请检查 API Key。',
                 403: '请检查模型权限。', 404: '请检查接口地址和模型 ID。',
                 429: '请检查速率限制或账户额度。'}
        if file is not None and code in (400, 404, 405, 422, 501):
            hints[code] = '请确认当前服务商和模型支持 /images/edits，并接受原图格式。'
        raise ValueError(f'生图服务返回 HTTP {code}。{hints.get(code, "请检查服务商状态。")}') from None
    except urllib.error.URLError as error:
        if isinstance(error.reason, TimeoutError):
            record_attempt('timeout')
            raise ValueError('等待生图服务响应超时。请先查看服务商出图记录。') from None
        if isinstance(error.reason, socket.gaierror):
            record_attempt('dns')
            raise ValueError('无法解析生图服务域名。请检查 Base URL 和代理设置。') from None
        record_attempt('connection')
        raise ValueError('无法连接生图服务。请检查 Base URL 和代理设置。') from None
    except TimeoutError:
        record_attempt('timeout')
        raise ValueError('等待生图服务响应超时。请先查看服务商出图记录。') from None
    except (ConnectionError, http.client.HTTPException):
        record_attempt('connection')
        raise ValueError('生图服务在返回结果前中断了连接。请先查看服务商出图记录。') from None
    except OSError:
        record_attempt('io')
        raise ValueError('读取生图服务响应失败。请先查看服务商出图记录。') from None
    except (KeyError, IndexError, TypeError, AttributeError, binascii.Error, json.JSONDecodeError, UnicodeError):
        record_attempt('invalid_response')
        raise ValueError('生图服务响应缺少可读取的 data[0].b64_json 或 data[0].url。') from None
    except ValueError:
        record_attempt('invalid_response')
        raise
    stem = plan['dispatchId']
    record_attempt(status='provider_returned_image')
    if download_image:
        if not isinstance(url, str) or len(url) > 8192:
            raise ValueError('图片服务 URL 无效。')
        try:
            host = urllib.parse.urlsplit(url).hostname
        except ValueError:
            raise ValueError('图片服务 URL 无效。') from None
        if not host:
            raise ValueError('图片服务 URL 无效。')
        folder = root / 'pending-images'
        folder.mkdir(parents=True, exist_ok=True)
        pending = {'host': host, 'createdAt': time.time(),
                  'link': base64.b64encode(protect(url.encode('utf-8'))).decode('ascii')}
        temporary = folder / f'.{stem}.tmp'
        try:
            temporary.write_text(json.dumps(pending), encoding='utf-8')
            os.replace(temporary, folder / f'{stem}.json')
        finally:
            temporary.unlink(missing_ok=True)
        return retry_image(root, stem)
    return finalize_image(root, stem, save_image(root, raw, stem))


def benchmark_status(root):
    config = read_config(root)
    rows = []
    bills = {}
    if not config.get('protectedKey'):
        return {**benchmark_cases(), 'results': rows}
    scope = credential_scope(config)
    for path in (root / 'image-dispatches').glob('*.json'):
        try:
            record = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        if record.get('credentialScope') != scope or not record.get('benchmark'):
            continue
        handoff = record['handoff']
        project = handoff.get('project')
        if project and project not in bills:
            try:
                bills[project] = {row['approvalId']: row['actualCostMinor']
                                  for row in image_billing(root, project)['requests']}
            except (OSError, ValueError):
                bills[project] = {}
        review = latest_review(root, record)
        rows.append({**record['benchmark'], 'model': record['model'], 'status': record['status'],
                     'approvalId': handoff['approval_id'], 'imageId': record.get('imageId'),
                     'provider': handoff['scope']['provider'], 'operation': record.get('operation'),
                     'sourceSha256': record.get('sourceSha256'),
                     'maskSha256': (record.get('mask') or {}).get('sha256'),
                     'dimensions': record.get('dimensions'), 'sizeVerified': record.get('sizeVerified'),
                     'technicalIssues': record.get('technicalIssues'), 'designIntent': record.get('designIntent'),
                     'apiElapsedSeconds': record.get('apiElapsedSeconds'), 'httpStatus': record.get('httpStatus'),
                     'failureReason': record.get('failureReason'), 'providerRequestId': record.get('providerRequestId'),
                     'estimatedCostMinor': record.get('estimatedCostMinor'),
                     'currency': handoff['scope']['currency'],
                     'actualCostMinor': bills.get(project, {}).get(handoff['approval_id']),
                     'review': review, 'agentReview': latest_review(root, record, agent=True)})
    rows.sort(key=lambda row: (row['caseId'], row['conditionSha256'], row['model'], row['approvalId']))
    return {**benchmark_cases(), 'results': rows}


def finalize_image(root, stem, saved):
    from PIL import Image

    marker = root / 'image-dispatches' / f'{stem}.json'
    try:
        record = json.loads(marker.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return saved
    if record['status'] != 'provider_returned_image':
        return saved
    raw = Path(saved['path']).read_bytes()
    with Image.open(io.BytesIO(raw), formats=list(FORMATS)) as image:
        width, height = image.size
        image.load()
        extrema = image.convert('RGB').getextrema()
        uniform = all(low == high for low, high in extrema)
        empty_alpha = ('A' in image.getbands() or 'transparency' in image.info) and (
            image.convert('RGBA').getchannel('A').getextrema()[1] == 0)
        signals = image_quality.image_signals(image)
    size_verified = record['size'] in ('auto', f'{width}x{height}')
    issues = [label for flag, label in (
        (not size_verified, 'size_mismatch'), (uniform, 'uniform_color'), (empty_alpha, 'fully_transparent'),
    ) if flag]
    record.update(status='verified_image', sizeVerified=size_verified, imageId=saved['id'],
                  imageSha256=hashlib.sha256(raw).hexdigest(), dimensions=[width, height],
                  technicalIssues=issues, imageSignals=signals, visualReview='pending')
    if record.get('sourceSha256'):
        record['referenceComparison'] = compare_reference(root, record, raw)
    expected = record.get('expectedText') or []
    if expected or record['task'] == 'board_complex':
        record['textCheck'] = image_quality.check_text(saved['path'], expected)
    atomic_json(marker, record)
    scope = record['handoff']['scope']
    return {**saved, 'width': width, 'height': height, 'model': record['model'],
            'apiElapsedSeconds': record['apiElapsedSeconds'],
            'approvedMaxCostMinor': scope['max_cost_minor'], 'currency': scope['currency'],
            'actualCostMinor': None}


REVIEW_CRITERIA = ('geometry', 'parts', 'cmf', 'perspective', 'composition', 'defects', 'text')


def recorded_source(root, record):
    reference = record.get('reference') or record.get('visualBaseline')
    if reference:
        file = Path(reference['path'])
        if file.resolve() != file or not 0 < file.stat().st_size <= MAX_IMAGE:
            raise ValueError('项目参考图不可读。')
    elif record.get('sourceId'):
        file = Path(media(root, record['sourceId'])['path'])
    else:
        raise ValueError('没有登记原图。')
    raw = file.read_bytes()
    if len(raw) > MAX_IMAGE or hashlib.sha256(raw).hexdigest() != record['sourceSha256']:
        raise ValueError('原图内容已变化。')
    return raw


def compare_reference(root, record, output):
    from PIL import Image, ImageChops, ImageStat

    try:
        source = recorded_source(root, record)
        with Image.open(io.BytesIO(source), formats=list(FORMATS)) as original, \
             Image.open(io.BytesIO(output), formats=list(FORMATS)) as image:
            if original.width * original.height > 25_000_000:
                return {'status': 'unavailable'}
            if original.width * image.height != original.height * image.width:
                return {'status': 'different_aspect'}
            size = image_quality.GRID
            before = original.convert('RGB').resize(size, Image.Resampling.BOX)
            after = image.convert('RGB').resize(size, Image.Resampling.BOX)
            mean = ImageStat.Stat(ImageChops.difference(before, after)).mean
            result = {'status': 'measured', 'meanRgbDifferencePercent': round(sum(mean) / (3 * 255) * 100, 2)}
            result['signals'] = image_quality.compare_signals(original, image, before, after)
            if record.get('mask') and original.size == image.size:
                raw, metadata = read_mask(record['mask']['path'], source)
                if metadata['sha256'] == record['mask']['sha256']:
                    with Image.open(io.BytesIO(raw), formats=['PNG']) as mask:
                        protected = mask.getchannel('A').point(lambda value: 255 if value == 255 else 0)
                        delta = ImageChops.difference(original.convert('RGB'), image.convert('RGB'))
                        outside = ImageStat.Stat(delta, protected).mean
                    result['protectedRgbDifferencePercent'] = round(sum(outside) / (3 * 255) * 100, 2)
            return result
    except (OSError, ValueError, Image.DecompressionBombError):
        return {'status': 'unavailable'}


def image_receipt(root, identifier):
    media(root, identifier)
    path = root / 'image-dispatches' / f'{Path(identifier).stem}.json'
    try:
        record = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    return record if record.get('status') == 'verified_image' and record.get('imageId') == identifier else None


def latest_review(root, receipt, *, agent=False):
    if not receipt.get('imageId'):
        return None
    folder = root / ('image-agent-reviews' if agent else 'image-reviews') / Path(receipt['imageId']).stem
    for path in sorted(folder.glob('*.json'), reverse=True):
        try:
            assessment = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        if (assessment.get('imageSha256') == receipt.get('imageSha256')
                and assessment.get('sourceSha256') == receipt.get('sourceSha256')):
            try:
                data = Path(media(root, receipt['imageId'])['path']).read_bytes()
                if hashlib.sha256(data).hexdigest() != receipt['imageSha256']:
                    return None
                if receipt.get('sourceSha256'):
                    source = recorded_source(root, receipt)
                    if receipt.get('mask'):
                        _, mask = read_mask(receipt['mask']['path'], source)
                        if mask['sha256'] != receipt['mask']['sha256']:
                            return None
            except (OSError, ValueError):
                return None
            return {**assessment, 'evidence': str(path)}
    return None


def assessment_source(root, payload):
    identifier = payload.get('id')
    record = image_receipt(root, identifier)
    if not record:
        raise ValueError('此图片没有可核验的出图回执。')
    project = payload.get('project')
    if not isinstance(project, str) or not Path(project).is_absolute():
        raise ValueError('评审需要原 Launcher 项目绝对路径。')
    canonical = str(launcher_module().no_links(project))
    handoff = record['handoff']
    if not handoff.get('project') or canonical.casefold() != handoff['project'].casefold():
        raise ValueError('图片评审必须使用生成该图的 Launcher 项目。')
    output = Path(media(root, identifier)['path']).read_bytes()
    if hashlib.sha256(output).hexdigest() != record['imageSha256']:
        raise ValueError('图片内容已变化，不能使用原出图回执。')
    source = recorded_source(root, record) if record.get('sourceSha256') else None
    if record.get('mask'):
        _, mask = read_mask(record['mask']['path'], source)
        if mask['sha256'] != record['mask']['sha256']:
            raise ValueError('掩膜内容已变化。')
    evidence = {
        'imageId': identifier, 'imageSha256': record['imageSha256'],
        'sourceSha256': record.get('sourceSha256'), 'maskSha256': (record.get('mask') or {}).get('sha256'),
        'requestSha256': handoff['scope']['request_sha256'], 'approvalId': handoff['approval_id'],
    }
    token = hashlib.sha256(json.dumps(evidence, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    metadata = {
        **evidence, 'evidenceSha256': token, 'model': record['model'], 'task': record['task'],
        'designIntent': record.get('designIntent'), 'criteria': list(REVIEW_CRITERIA),
        'imageSignals': record.get('imageSignals'), 'referenceComparison': record.get('referenceComparison'),
        'textCheck': record.get('textCheck'), 'referenceStage': (record.get('reference') or {}).get('stage'),
        'visualBaseline': record.get('visualBaseline'),
    }
    return metadata, output, source


def quality_status(root, identifier, project=None):
    record = image_receipt(root, identifier)
    if not record:
        return None
    handoff = record['handoff']
    selected_project = handoff.get('project') or (record.get('reference') or {}).get('project') or project
    billing = None
    if selected_project:
        try:
            billing = next((row for row in image_billing(root, selected_project)['requests']
                            if row['approvalId'] == handoff['approval_id']
                            and row['requestSha256'] == handoff['scope']['request_sha256']), None)
        except (OSError, ValueError, KeyError):
            pass
    return {key: record.get(key) for key in (
        'model', 'task', 'dimensions', 'imageSha256', 'sourceId', 'sourceSha256', 'technicalIssues', 'imageSignals', 'textCheck',
        'apiElapsedSeconds', 'reference', 'visualBaseline', 'referenceComparison', 'estimatedCostMinor', 'quoteEvidence', 'providerRequestId',
    )} | {'review': latest_review(root, record), 'agentReview': latest_review(root, record, agent=True), 'billing': billing,
           'actualCostMinor': billing['actualCostMinor'] if billing else None}


def review_criteria(rows):
    if not isinstance(rows, dict) or set(rows) != set(REVIEW_CRITERIA):
        raise ValueError('请填写全部评审项。无法判断的项目可标为未评。')
    criteria = {}
    for name, row in rows.items():
        if not isinstance(row, dict) or set(row) != {'score', 'note'}:
            raise ValueError('评审项格式无效。')
        score, note = row['score'], row['note']
        if score is not None and (type(score) is not int or not 0 <= score <= 5):
            raise ValueError('评审分数须为 0 至 5 的整数。')
        if not isinstance(note, str) or len(note) > 500 or (score is not None and not note.strip()):
            raise ValueError('每个评分都需填写观察依据，最多 500 字。')
        criteria[name] = {'score': score, 'note': note.strip()}
    if not any(row['score'] is not None for row in criteria.values()):
        raise ValueError('至少填写一项有观察依据的评分。')
    return criteria


def save_agent_assessment(root, payload):
    metadata, _, source = assessment_source(root, payload)
    if payload.get('evidenceSha256') != metadata['evidenceSha256']:
        raise ValueError('评审证据与图像回执不匹配。')
    criteria = review_criteria(payload.get('criteria'))
    if source is None and any(criteria[key]['score'] is not None for key in ('geometry', 'parts')):
        raise ValueError('缺少参考图时，结构和部件保持应留为未评。')
    config = read_config(root)
    if config.get('protectedKey'):
        key = protect(base64.b64decode(config['protectedKey'], validate=True), decrypt=True).decode('ascii')
        if any(key in row['note'] for row in criteria.values()):
            raise ValueError('评审依据不能包含 API Key。')
    path = root / 'image-agent-reviews' / Path(metadata['imageId']).stem / f'{time.time_ns():020d}-{uuid.uuid4().hex}.json'
    record = {**{key: metadata[key] for key in ('imageId', 'imageSha256', 'sourceSha256', 'maskSha256',
                                               'requestSha256', 'approvalId', 'evidenceSha256')},
              'kind': 'agent_visual_assessment', 'criteria': criteria, 'createdAt': time.time()}
    atomic_json(path, record)
    return {**record, 'evidence': str(path)}


def save_review(root, payload):
    identifier = payload.get('id')
    record = image_receipt(root, identifier)
    if not record:
        raise ValueError('此图片没有可评审的出图回执。')
    actual = Path(media(root, identifier)['path']).read_bytes()
    if hashlib.sha256(actual).hexdigest() != record['imageSha256']:
        raise ValueError('图片内容已变化，无法评审此回执。')
    if record.get('sourceSha256'):
        source = recorded_source(root, record)
        if record.get('mask'):
            _, mask = read_mask(record['mask']['path'], source)
            if mask['sha256'] != record['mask']['sha256']:
                raise ValueError('掩膜内容已变化，无法评审此回执。')
    criteria = review_criteria(payload.get('criteria'))
    folder = root / 'image-reviews' / Path(identifier).stem
    path = folder / f'{time.time_ns():020d}-{uuid.uuid4().hex}.json'
    atomic_json(path, {'kind': 'human_visual_review', 'imageId': identifier, 'imageSha256': record['imageSha256'],
                       'sourceSha256': record.get('sourceSha256'), 'criteria': criteria, 'createdAt': time.time()})
    return quality_status(root, identifier, payload.get('project'))


def fetch_image(url, host):
    deadline = time.monotonic() + 120
    for attempt in range(2):
        try:
            endpoint(url, image_url=True)
            request = urllib.request.Request(url, headers={
                'User-Agent': 'CompetitionStudioDesktop/1.0',
                'Accept': 'image/*,*/*;q=0.8',
            })
            return download(request, MAX_IMAGE, min(deadline, time.monotonic() + 60))
        except urllib.error.HTTPError as error:
            code = error.code
            error.close()
            detail = f'返回 HTTP {code}'
            if code in (401, 403, 404, 410):
                detail += '，链接可能已失效或访问受限'
            retry = 500 <= code < 600
        except (OSError, http.client.HTTPException) as error:
            cause = error.reason if isinstance(error, urllib.error.URLError) else error
            if isinstance(cause, socket.gaierror):
                detail = '域名解析失败'
            elif isinstance(cause, TimeoutError):
                detail = '下载超时'
            else:
                detail = '下载连接失败或中断'
            retry = True
        if not retry or attempt or time.monotonic() >= deadline:
            raise ValueError(f'图片下载域名 {host} {detail}。可在生图历史中重试下载。')


def completed_image(root, stem):
    for extension in FORMATS.values():
        name = f'{stem}.{extension}'
        if (root / 'generated-images' / name).is_file():
            return {'id': name, **media(root, name)}
    return None


def retry_image(root, stem):
    if not isinstance(stem, str) or not re.fullmatch(IMAGE_STEM, stem):
        raise ValueError('待下载图片标识无效。')
    done = completed_image(root, stem)
    if done:
        return finalize_image(root, stem, done)
    import msvcrt

    folder = root / 'pending-images'
    record_path = folder / f'{stem}.json'
    if not record_path.is_file():
        done = completed_image(root, stem)
        if done:
            return finalize_image(root, stem, done)
        raise ValueError('找不到待下载记录。')
    lock_path = folder / f'{stem}.lock'
    with lock_path.open('a+b') as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            raise ValueError('这张图片正在下载。') from None
        done = completed_image(root, stem)
        if not done:
            record = json.loads(record_path.read_text(encoding='utf-8'))
            try:
                url = protect(base64.b64decode(record['link'], validate=True), decrypt=True).decode('utf-8')
            except (ValueError, KeyError):
                raise ValueError('当前 Windows 用户无法读取保存的图片链接。') from None
            done = save_image(root, fetch_image(url, record['host']), stem)
        record_path.unlink(missing_ok=True)
    try:
        lock_path.unlink(missing_ok=True)
    except PermissionError:
        pass
    return finalize_image(root, stem, done)


def pending_history(root):
    records = []
    for path in (root / 'pending-images').glob('*.json'):
        if not re.fullmatch(IMAGE_STEM, path.stem) or completed_image(root, path.stem):
            continue
        try:
            record = json.loads(path.read_text(encoding='utf-8'))
            records.append({'id': path.stem, 'host': record['host'], 'createdAt': record['createdAt']})
        except (OSError, ValueError, KeyError):
            continue
    return sorted(records, key=lambda record: record['createdAt'], reverse=True)


def save_image(root, raw, stem):
    if len(raw) > MAX_IMAGE:
        raise ValueError('生成图片超过 20 MB。')
    from PIL import Image

    try:
        with Image.open(io.BytesIO(raw), formats=list(FORMATS)) as image:
            width, height = image.size
            if width * height > 25_000_000:
                raise ValueError()
            image.verify()
            extension = FORMATS[image.format]
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise ValueError('返回的文件必须是有效的 PNG、JPEG 或 WebP 图片，且不超过 2500 万像素。') from None
    folder = root / 'generated-images'
    folder.mkdir(parents=True, exist_ok=True)
    name = f'{stem}.{extension}'
    temporary = folder / f'.{name}.tmp'
    try:
        temporary.write_bytes(raw)
        os.replace(temporary, folder / name)
    finally:
        temporary.unlink(missing_ok=True)
    return {'id': name, 'path': str(folder / name), 'width': width, 'height': height}


def media(root, name):
    folder = (root / 'generated-images').resolve()
    if not isinstance(name, str) or not re.fullmatch(
        rf'(?:[a-f0-9]{{32}}|{IMAGE_STEM})\.(png|jpg|webp)', name
    ):
        raise ValueError('图片文件标识无效。')
    file = folder / name
    if file.resolve() != file or not file.is_file() or file.stat().st_size > MAX_IMAGE:
        raise ValueError('生成图片不可用。')
    return {'path': str(file)}


def history(root):
    images = []
    for file in (root / 'generated-images').glob('*'):
        try:
            info = media(root, file.name)
            images.append({'id': file.name, **info, 'createdAt': file.stat().st_mtime})
        except (ValueError, OSError):
            continue
    return sorted(images, key=lambda image: (image['createdAt'], image['id']), reverse=True)
