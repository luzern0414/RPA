"""One read-only request, using pinned MediaCrawler clients and in-memory credentials.

The desktop owns login, pacing, pagination, persistence and cancellation. This
adapter deliberately does not run upstream login/proxy/CAPTCHA orchestration.
Upstream source and its NON-COMMERCIAL LEARNING LICENSE 1.1 are bundled unchanged.
"""
import asyncio
import contextlib
import importlib
import json
import logging
import os
from pathlib import Path
import sys
import types

logging.disable(logging.CRITICAL)

def load_clients(root):
    sys.path.insert(0, str(root))
    os.chdir(root)
    # Import clients without __init__ importing the unrelated all-platform crawler.
    for name in ("media_platform", "media_platform.xhs", "media_platform.douyin"):
        module = types.ModuleType(name)
        module.__path__ = [str(root.joinpath(*name.split('.')))]
        sys.modules[name] = module
    xhs = importlib.import_module('media_platform.xhs.client')
    dy = importlib.import_module('media_platform.douyin.client')
    return xhs, dy

class PlatformBlocked(Exception):
    pass

class Page:
    def __init__(self, storage):
        self.storage = storage
    async def evaluate(self, expression):
        if expression.strip() == '() => window.localStorage':
            return self.storage
        raise RuntimeError('Unsupported page operation')

async def request(self, method, url, **kwargs):
    import httpx
    from urllib.parse import urlparse
    host = urlparse(url).hostname
    if host not in ('edith.xiaohongshu.com', 'www.douyin.com'):
        raise ValueError('Unexpected host')
    async with httpx.AsyncClient(timeout=25, follow_redirects=False) as client:
        response = await client.request(method, url, **kwargs)
    if response.status_code in (401,403,429,461,471):
        raise PlatformBlocked()
    response.raise_for_status()
    try:
        data = response.json()
    except ValueError:
        raise PlatformBlocked() from None
    if not isinstance(data, dict):
        raise ValueError('Unexpected response')
    if host == 'edith.xiaohongshu.com':
        if str(data.get('code')) in ('300011','300012','-100','-101'):
            raise PlatformBlocked()
        if data.get('success') is not True:
            raise ValueError('Platform did not return data')
        return data.get('data', {})
    if data.get('status_code', 0) != 0:
        raise PlatformBlocked()
    return data

async def main(payload):
    root = Path(payload['source']).resolve()
    xhs, dy = load_clients(root)
    if payload['operation'] == 'doctor':
        return {'ready':True, 'engine':'MediaCrawler', 'python':sys.version.split()[0]}
    platform = payload['platform']
    if platform not in ('xhs','douyin'):
        raise ValueError('Unsupported platform')
    origin = 'https://www.xiaohongshu.com' if platform == 'xhs' else 'https://www.douyin.com'
    cookies = payload['cookies']
    headers = {'User-Agent':payload['userAgent'], 'Cookie':'; '.join(k+'='+v for k,v in cookies.items()),
               'Origin':origin, 'Referer':origin+'/', 'Content-Type':'application/json;charset=UTF-8'}
    client_class = xhs.XiaoHongShuClient if platform == 'xhs' else dy.DouYinClient
    client = client_class(headers=headers, playwright_page=Page(payload.get('storage',{})), cookie_dict=cookies)
    # No upstream retries after gates; the desktop offers manual login/verification.
    client.request = types.MethodType(request, client)
    args = payload.get('arguments', {})
    operation = payload['operation']
    if platform == 'xhs':
        if operation == 'user_info':
            return await client.get('/api/sns/web/v1/user/selfinfo', {})
        if operation == 'search':
            return await client.get_note_by_keyword(args['query'],page=args.get('page',1),sort=xhs.SearchSortType.LATEST if args.get('sort') == 'latest' else xhs.SearchSortType.GENERAL)
        if operation == 'comments':
            return await client.get_note_comments(args['id'],args.get('token',''),args.get('cursor',''))
        if operation == 'replies':
            return await client.get_note_sub_comments(args['id'],args['parent'],args.get('token',''),cursor=args.get('cursor',''))
    else:
        if operation == 'user_info':
            return await client.get_user_info(args['owner'])
        if operation == 'own_posts':
            return await client.get_user_aweme_posts(args['owner'],str(args.get('cursor','')))
        if operation == 'search':
            return await client.search_info_by_keyword(args['query'],offset=args.get('offset',0),sort_type=dy.SearchSortType.LATEST if args.get('sort') == 'latest' else dy.SearchSortType.GENERAL,search_id=args.get('searchId',''))
        if operation == 'comments':
            return await client.get_aweme_comments(args['id'],int(args.get('cursor',0)))
        if operation == 'replies':
            return await client.get_sub_comments(args['id'],args['parent'],int(args.get('cursor',0)))
    raise ValueError('Unsupported operation')

if __name__ == '__main__':
    try:
        payload = json.loads(sys.stdin.readline())
        # Suppress upstream prints: only the normalized protocol goes to stdout.
        with contextlib.redirect_stdout(sys.stderr):
            data = asyncio.run(main(payload))
        result = {'ok':True,'data':data}
    except PlatformBlocked:
        result = {'ok':False,'code':'platform_gate','message':'平台要求登录、验证或暂缓访问，请打开浏览器处理。'}
    except Exception as error:
        result = {'ok':False,'code':'collector_unavailable','message':'采集接口暂时不可用，可改用网页读取。','errorType':type(error).__name__}
    print(json.dumps(result,ensure_ascii=False),flush=True)
