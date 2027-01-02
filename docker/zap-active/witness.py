"""The witness of the active ZAP lane (ADR 0011): it answers any request and writes down its path.

The lane puts this server's address into the parameters it attacks (server-side-request.js). Nothing
else on the scan's network knows the address, so a request that arrives was made by the application.
One line per request goes to the file named in the first argument.
"""

import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Witness(BaseHTTPRequestHandler):
    def answer(self):
        if self.path != "/health":
            with open(sys.argv[1], "a", encoding="utf-8") as log:
                log.write(f"{self.path}\n")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", "7")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(b"witness")

    do_GET = do_HEAD = do_POST = do_PUT = answer

    def log_message(self, *_):
        pass


ThreadingHTTPServer(("", 8000), Witness).serve_forever()
