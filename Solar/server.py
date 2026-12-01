"""
Servidor Local AgroSol Engenharia Solar (Static Files + Python Roof Analyzer API)
Executar com: python server.py
"""

import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from roof_analyzer import analyze_roof_payload, capture_satellite_image, HAS_CV2, HAS_PIL


class AgroSolHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    SPA_ROUTES = {'/', '/inicio', '/localizacao', '/simulador', '/graficos', '/engenharia', '/normas'}

    def do_GET(self):
        clean_path = self.path.split('?', 1)[0].rstrip('/') or '/'
        if clean_path == '/api/health':
            payload = {
                'ok': True,
                'python': sys.version.split()[0],
                'hasCv2': HAS_CV2,
                'hasPil': HAS_PIL,
            }
            self._send_json(200, payload)
            return
        if clean_path in self.SPA_ROUTES:
            self.path = '/index.html'
        super().do_GET()

    def do_POST(self):
        if self.path == '/api/analyze-roof':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                raw_body = self.rfile.read(content_length)
                data = json.loads(raw_body.decode('utf-8'))
                result = analyze_roof_payload(data)
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(400, {'ok': False, 'error': str(exc)})
            return

        if self.path == '/api/capture-satellite':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                raw_body = self.rfile.read(content_length)
                data = json.loads(raw_body.decode('utf-8'))
                result = capture_satellite_image(
                    lat=data.get('lat', -22.9056),
                    lon=data.get('lon', -47.0608),
                    zoom=data.get('zoom', 20),
                )
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(400, {'ok': False, 'error': str(exc)})
            return

        self._send_json(404, {'ok': False, 'error': 'Endpoint not found'})

    def _send_json(self, status_code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('PORT', 8080))
    server = ThreadingHTTPServer(('0.0.0.0', port), AgroSolHandler)
    print(f'AgroSol Server rodando em http://0.0.0.0:{port} (Python API /api/analyze-roof e /api/capture-satellite ativas)')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()


if __name__ == '__main__':
    main()
