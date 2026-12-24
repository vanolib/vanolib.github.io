#!/usr/bin/env python3
"""Harvest a small fake arXiv server, build the site from it and check the result.  python3 tests/test_vanolib.py"""
import gzip
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse
from xml.sax.saxutils import escape

TMP = tempfile.mkdtemp()
os.environ.update(VANOLIB_DB=os.path.join(TMP, "library.db"), VANOLIB_DIST=os.path.join(TMP, "dist"), VANOLIB_PAUSE="0")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))


def rec(i, stamp, created="", title="", authors=(), cats="", abstract="", deleted=False):
    if deleted:
        return stamp, f'<record><header status="deleted"><identifier>oai:arXiv.org:{i}</identifier><datestamp>{stamp}</datestamp></header></record>'
    names = "".join(f"<author><keyname>{k}</keyname><forenames>{f}</forenames></author>" for f, k in authors)
    return stamp, (f"<record><header><identifier>oai:arXiv.org:{i}</identifier><datestamp>{stamp}</datestamp></header><metadata>"
                   f'<arXiv xmlns="http://arxiv.org/OAI/arXiv/"><id>{i}</id><created>{created}</created><authors>{names}</authors>'
                   f"<title>{escape(title)}</title><categories>{cats}</categories><abstract>{escape(abstract)}</abstract></arXiv></metadata></record>")


import harvest  # noqa: E402

NOW = harvest.today().isoformat()
YM = NOW[2:4] + NOW[5:7]
RECORDS = [
    rec("dg-ga/9701001", "2007-05-23", "1997-01-03", "Old geometry", [("A.", "Weil")], "dg-ga math.SG"),
    rec("hep-th/9901001", "2008-11-26", "2003-02-02", "Strings", [("E.", "Müller")], "hep-th"),
    rec("0704.0001", "2008-11-26", "2008-05-01", "Quantum   groups\n and knots", [("J.", "Doe")], "math.QA hep-th"),
    rec("2001.00005", "2020-01-02", "2019-12-31", "Learning quantum states", [("A", f"N{j}") for j in range(40)], "cs.LG quant-ph stat.ML"),
    rec("2001.00006", "2020-01-02", "2020-01-01", "Withdrawn soon", [("B", "C")], "cs.AI"),
    rec(YM + ".00002", NOW, NOW, "Second paper of the month", [("Q", "Li")], "q-bio.NC", "Neurons & maps.\n  They fire."),
    rec(YM + ".00001", NOW, NOW, "First paper of the month", [("Q", "Li")], "astro-ph.GA", "Galaxies."),
]
CALLS = {"n": 0, "expired": False, "busy": False, "sets": []}


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        CALLS["n"] += 1
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        if CALLS["n"] == 2:
            CALLS["busy"] = True
            self.send_response(503)
            self.send_header("Retry-After", "0")
            self.end_headers()
            return
        if "resumptionToken" in q:
            start, until, pos, only = q["resumptionToken"].split("|")
            if not CALLS["expired"]:
                CALLS["expired"] = True
                return self.send('<error code="badResumptionToken">expired</error>')
        else:
            start, until, pos, only = q["from"], q.get("until", "9999"), 0, q.get("set", "")
            CALLS["sets"].append(only)
            if start < "2005-09-16":
                return self.send('<error code="badArgument">start date too early</error>')
        parts = only.split(":")
        name = ".".join(parts[-2:]) if len(parts) == 3 else parts[-1]
        within = lambda r: any(c == name or c.startswith(name + ".") for c in r[1].partition("<categories>")[2].partition("<")[0].split())  # noqa: E731
        found = sorted((r for r in RECORDS if start <= r[0] <= until and (not name or within(r))), key=lambda r: r[0])
        page, pos = found[int(pos):int(pos) + 1], int(pos) + 1
        if not found:
            return self.send('<error code="noRecordsMatch"/>')
        token = f"{start}|{until}|{pos}|{only}" if pos < len(found) else ""
        self.send("<ListRecords>" + "".join(r[1] for r in page)
                  + (f'<resumptionToken completeListSize="{len(found)}">{token}</resumptionToken>' if token else "") + "</ListRecords>")

    def send(self, body):
        data = gzip.compress(f'<?xml version="1.0"?><OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">{body}</OAI-PMH>'.encode())
        self.send_response(200)
        self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        self.wfile.write(data)


def data(name):
    with gzip.open(os.path.join(TMP, "dist", "data", name + ".json.gz"), "rt") as f:
        return json.load(f)


def numbers(text):
    out, p = [], 0
    for x in text.split(","):
        p += int(x, 36)
        out.append(p)
    return out


class Test(unittest.TestCase):
    def test_everything(self):
        server = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        harvest.ENDPOINT = f"http://127.0.0.1:{server.server_port}/oai"

        self.assertFalse(harvest.run(budget=-1))                        # no time at all: stops cleanly
        self.assertFalse(harvest.run(budget=5, first=["hep-th"]))       # the first categories, then a pause to publish
        self.assertEqual(list(dict.fromkeys(CALLS["sets"]))[:3], ["physics:hep-th", "math:math:SG", "math:math:DG"])
        lib = harvest.Library()
        self.assertEqual({i for (i,) in lib.db.execute("SELECT id FROM papers")}, {"hep-th/9901001", "0704.0001", "dg-ga/9701001"})
        lib.close()
        self.assertTrue(harvest.run())                                  # complete harvest
        self.assertNotIn("math", CALLS["sets"][CALLS["sets"].index("math") + 1:])   # a category is collected once
        self.assertTrue(CALLS["expired"] and CALLS["busy"])             # expired token and busy server were met
        lib = harvest.Library()
        got = {r[0]: r for r in lib.db.execute("SELECT * FROM papers")}
        self.assertEqual(len(got), len(RECORDS))
        self.assertEqual(got["dg-ga/9701001"][3:5], ("math.DG math.SG", "1997-01-03"))
        self.assertEqual(got["hep-th/9901001"][4], "1999-01")           # revised later: only the month is known
        self.assertEqual(got["0704.0001"][1], "Quantum groups and knots")
        self.assertEqual(got["0704.0001"][4], "2007-04")
        self.assertEqual(got["2001.00005"][4], "2019-12-31")
        lib.close()

        # next day: one revision, one deletion
        RECORDS.append(rec(YM + ".00001", NOW, "2099-01-01", "First paper, revised", [("Q", "Li")], "astro-ph.GA"))
        RECORDS.append(rec("2001.00006", NOW, deleted=True))
        self.assertTrue(harvest.run())
        lib = harvest.Library()
        got = {r[0]: r for r in lib.db.execute("SELECT * FROM papers")}
        self.assertEqual(len(got), len(RECORDS) - 3)
        self.assertEqual(got[YM + ".00001"][1], "First paper, revised")
        self.assertEqual(got[YM + ".00001"][4], NOW)                    # the first date is kept
        lib.close()

        import build_site
        build_site.main()
        with open(os.path.join(TMP, "dist", "data", "meta.json")) as f:
            meta = json.load(f)
        self.assertEqual((meta["n"], meta["progress"]), (6, 1))
        docs = data("docs/0")
        self.assertEqual([d[0] for d in docs], ["dg-ga/9701001", "hep-th/9901001", "0704.0001", "2001.00005", YM + ".00001", YM + ".00002"])
        self.assertEqual(docs[3][5], 40)
        self.assertEqual(numbers(data("idx/qu")["quantum"]), [2, 3])
        self.assertEqual(numbers(data("idx/mu")["muller"]), [1])
        self.assertEqual(numbers(data("cat/hep-th")), [1, 2])
        self.assertEqual(numbers(data("cat/g-physics")), [1, 2, 3, 4])
        self.assertEqual(numbers(data("cat/a-astro-ph")), [4])
        self.assertEqual(data("ids/2001")["2001.00005"], 3)
        self.assertEqual(data("abs/0")[5], "Neurons & maps. They fire.")
        server.shutdown()

    def test_names_of_sets(self):
        names = {c: harvest.oai_set(c) for c in ("math.SG", "math", "math-ph", "hep-th", "astro-ph.GA", "cs.LG", "cs", "q-bio.NC")}
        self.assertEqual(names, {"math.SG": "math:math:SG", "math": "math", "math-ph": "physics:math-ph", "hep-th": "physics:hep-th",
                                 "astro-ph.GA": "physics:astro-ph:GA", "cs.LG": "cs:cs:LG", "cs": "cs", "q-bio.NC": "q-bio:q-bio:NC"})
        self.assertRaises(ValueError, harvest.oai_set, "maths.SG")

    def test_shards(self):
        import build_site as b
        entries = sorted([("ab", "1" * 300000), ("aba", "2" * 300000), ("abab", "3" * 9), ("ac", "4")])
        files = dict(b.shards(entries, "a"))
        self.assertEqual({k: sorted(v) for k, v in files.items()}, {"ab_": ["ab"], "aba": ["aba", "abab"], "ac": ["ac"]})


if __name__ == "__main__":
    unittest.main(verbosity=1)
