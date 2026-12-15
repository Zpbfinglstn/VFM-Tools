"""Traversal-safe zero-dependency static server for the VFM debrief UI (Phase 2).

Maps GET / -> ui/static/index.html, /static/<f> -> ui/static/<f>,
/cache/<f> -> ui/cache/<f>; everything else 404s. Resolved paths must stay
under their mapped root (realpath + commonpath), so /cache/../regime.py is a
404 — engine code is never exposed. Reads the phase-1 cache only.
"""
import argparse
import mimetypes
import os
import sys
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

_UI = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(_UI, '..', 'src')   # upload layout: ../src
CACHE = os.path.join(_UI, '..', 'cache')   # upload layout: ../cache (generated, not bundled)


class Handler(SimpleHTTPRequestHandler):
    """GET-only mapped handler with a per-root traversal guard."""

    def do_GET(self):
        path = self.path.split('?', 1)[0].split('#', 1)[0]
        if path in ('/', '/index.html'):
            return self._send(os.path.join(STATIC, 'index.html'), STATIC)
        for prefix, root in (('/static/', STATIC), ('/cache/', CACHE)):
            if path.startswith(prefix):
                return self._send(os.path.join(root, path[len(prefix):]), root)
        self.send_error(404)

    def _send(self, path, root):
        real, root_real = os.path.realpath(path), os.path.realpath(root)
        if not os.path.isfile(real) or os.path.commonpath([real, root_real]) != root_real:
            return self.send_error(404)
        ctype = 'text/javascript' if real.endswith('.js') else (
            mimetypes.guess_type(real)[0] or 'application/octet-stream')
        with open(real, 'rb') as f:
            body = f.read()
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main(argv=None):
    """CLI: --host (default 127.0.0.1), --port (default 8765). Exit 0 on Ctrl-C."""
    ap = argparse.ArgumentParser(description='VFM debrief UI static server')
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--port', type=int, default=8765)
    a = ap.parse_args(argv)
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    print(f'serving on http://{a.host}:{a.port} (ctrl-c to stop)', file=sys.stderr)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())