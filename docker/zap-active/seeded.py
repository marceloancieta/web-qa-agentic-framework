"""The application the active ZAP lane proves itself on: three defects, and the same pages without them.

/seeded/* builds its query, its file path and its request out of what it is given; /sound/* does the
same work safely. It exists only on the network of a scan that `--self-check` starts.
"""

import html
import sqlite3
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

PAGES = {"guide.txt": "How to order.", "terms.txt": "The terms of the shop."}
FOLDER = Path("/tmp/seeded")
PARTNERS = {"http://partner.invalid/logo"}


def search(name, sound):
    shop = sqlite3.connect(":memory:")
    shop.execute("create table products (name text)")
    shop.executemany("insert into products values (?)", [("apple",), ("pear",)])
    if sound:
        rows = shop.execute("select name from products where name = ?", (name,))
    else:
        rows = shop.execute(f"select name from products where name = '{name}'")
    return ", ".join(row[0] for row in rows) or "nothing found"


def read(name, sound):
    if sound and name not in PAGES:
        raise FileNotFoundError("no such page")
    return (FOLDER / name).read_text(encoding="utf-8")


def preview(address, sound):
    if sound and address not in PARTNERS:
        return "not a partner"
    # Nothing of the answer is shown: only the witness can tell that the request was made.
    try:
        urllib.request.urlopen(address, timeout=2).read()
    except (OSError, ValueError):
        pass
    return "the preview is being made"


WORK = {"search": ("name", search), "page": ("file", read), "preview": ("address", preview)}
LINKS = "".join(
    f'<a href="/{kind}/{path}">{kind} {path}</a> '
    for kind in ("seeded", "sound")
    for path in ("search?name=apple", "page?file=guide.txt", "preview?address=logo")
)


class Shop(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        kind, _, page = url.path.strip("/").partition("/")
        status, text = 200, LINKS
        if url.path not in ("/", "/health"):
            if kind not in ("seeded", "sound") or page not in WORK:
                status, text = 404, "not found"
            else:
                field, work = WORK[page]
                value = parse_qs(url.query).get(field, [""])[0]
                try:
                    text = html.escape(work(value, kind == "sound"))
                except Exception as error:  # an application that shows its errors
                    status, text = 500, html.escape(f"{type(error).__module__}: {error}")
        body = f"<!doctype html><title>Shop</title><main>{text}</main>".encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


FOLDER.mkdir(exist_ok=True)
for file, content in PAGES.items():
    (FOLDER / file).write_text(content, encoding="utf-8")
ThreadingHTTPServer(("", 8000), Shop).serve_forever()
