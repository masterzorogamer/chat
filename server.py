import os
import json
import platform
import subprocess
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse


class ChatServerHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            payload = json.dumps({
                "status": "ok",
                "runtime": f"Python {platform.python_version()}",
                "hostname": platform.node(),
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        if parsed.path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def log_message(self, format, *args):
        print(f"[ChatServer] {self.address_string()} - {format % args}", flush=True)


def main():
    port = int(os.environ.get("PORT", "10000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), ChatServerHandler)
    print(f"Python 3 Chat Server running on port {port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
