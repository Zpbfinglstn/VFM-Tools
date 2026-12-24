"""Server smoke tests for ui/serve.py (Phase 2 Step 1).

Raw-socket GETs so traversal payloads reach the server unnormalized (urllib
would canonicalize ../client-side).
"""
import json
import os
import socket
import threading
from http.server import ThreadingHTTPServer
from urllib.request import urlopen

import pytest

import serve

needs_cache = pytest.mark.skipif(
    not os.path.exists(os.path.join(serve.CACHE, 'index.json')),
    reason='needs a populated cache/ (run tools/export.py)')


def _server():
    srv = ThreadingHTTPServer(('127.0.0.1', 0), serve.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def _raw(port, path):
    with socket.create_connection(('127.0.0.1', port)) as s:
        s.sendall(f'GET {path} HTTP/1.0\r\nHost: t\r\n\r\n'.encode())
        return s.recv(65536).decode('utf-8', 'replace')


def test_root_serves_index_html():
    srv, port = _server()
    try:
        body = urlopen(f'http://127.0.0.1:{port}/').read().decode()
        assert '<canvas' in body and 'app.js' in body
    finally:
        srv.shutdown()


@needs_cache
def test_cache_endpoints_json():
    srv, port = _server()
    try:
        idx = json.loads(urlopen(f'http://127.0.0.1:{port}/cache/index.json').read())
        assert idx['count'] == 259
        rep = json.loads(
            urlopen(f'http://127.0.0.1:{port}/cache/replays/replay194.json').read())
        assert rep['schema'] == 1 and rep['name'] == 'replay194'
    finally:
        srv.shutdown()


def test_static_js_content_type():
    srv, port = _server()
    try:
        head = _raw(port, '/static/render.js')
        assert head.startswith('HTTP/1.0 200') and 'text/javascript' in head
    finally:
        srv.shutdown()


def test_traversal_and_unknown_404():
    srv, port = _server()
    try:
        for path in ('/cache/../regime.py', '/static/../../regime.py',
                     '/cache/replays/../../regime.py', '/regime.py', '/'):
            if path == '/':
                continue
            assert _raw(port, path).startswith('HTTP/1.0 404'), path
    finally:
        srv.shutdown()