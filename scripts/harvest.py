#!/usr/bin/env python3
"""
VanoLib harvester: every arXiv paper, in every category, through arXiv's official OAI-PMH interface.

    python3 scripts/harvest.py                  update, then continue the complete harvest
    python3 scripts/harvest.py --budget 60      the same, but stop cleanly after 60 minutes
    python3 scripts/harvest.py --first cs.LG,hep-th     collect these categories completely before the rest
    python3 scripts/harvest.py --status         show what has been collected

The first runs collect the categories of FIRST from their beginning, cross-lists included, then walk the whole
archive month by month, from today back to 2005 (arXiv stamps older papers from 2005 onwards). A complete harvest
is about 3 million records and takes a few hours. Progress is saved after every page: stop it at any time and run
the same command again.
After that, each run only asks for the records that changed since the previous one.

Everything goes in one SQLite file, data/library.db:
    papers(id, title, authors, cats, date, skey)      cats: all categories, the primary one first
    abstracts(id, text)                               papers of the last ABSTRACT_MONTHS months
Use --all-abstracts to keep the abstract of every paper (adds about 4 GB).
"""
import argparse
import gzip
import json
import os
import re
import sqlite3
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from taxonomy import ARCHIVE_GROUP, base_id, id_month, normalize_categories, paper_date, sort_key  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.environ.get("VANOLIB_DB") or os.path.join(ROOT, "data", "library.db")
ENDPOINT = os.environ.get("VANOLIB_OAI") or "https://oaipmh.arxiv.org/oai"
USER_AGENT = "VanoLib/4.0 (+https://github.com/vanolib/vanolib.github.io)"
PAUSE = float(os.environ.get("VANOLIB_PAUSE", "3"))     # seconds between two requests, as arXiv asks
FIRST = ["math.SG", "math.DG", "math.AG", "math.RT", "math.QA", "math.RA", "math-ph", "math"]   # collected before the rest
FIRST_DAY = "2005-09-16"                                # earliestDatestamp of the repository: arXiv refuses an earlier date
FIRST_MONTH = FIRST_DAY[:7]
ABSTRACT_MONTHS = 36
OAI = "{http://www.openarchives.org/OAI/2.0/}"
ARX = "{http://arxiv.org/OAI/arXiv/}"

try:
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CTX = ssl.create_default_context()


class BadToken(Exception):
    pass


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def clean(s):
    return re.sub(r"\s+", " ", s or "").strip()


def today():
    return datetime.now(timezone.utc).date()


# ── requests ────────────────────────────────────────────────────────────────
class Client:
    def __init__(self):
        self.last = 0.0

    def get(self, **params):
        url, err = ENDPOINT + "?" + urllib.parse.urlencode(params), None
        for attempt in range(8):
            wait = PAUSE - (time.time() - self.last)
            if wait > 0:
                time.sleep(wait)
            self.last = time.time()                 # counted from the start of the request: a slow answer costs no extra wait
            try:
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
                with urllib.request.urlopen(req, timeout=180, context=CTX if url.startswith("https") else None) as r:
                    body = r.read()
                    if r.headers.get("Content-Encoding") == "gzip":
                        body = gzip.decompress(body)
                return self.check(ET.fromstring(body))
            except urllib.error.HTTPError as e:
                err = e
                if e.code in (400, 422) and "resumptionToken" in params:
                    raise BadToken(str(e))
                if e.code not in (403, 408, 425, 429, 500, 502, 503, 504):
                    raise
                after = e.headers.get("Retry-After") or ""
                delay = min(300, int(after)) if after.isdigit() else 10 * (attempt + 1)
            except (OSError, ET.ParseError, EOFError) as e:       # network problem or truncated answer
                err = e
                delay = min(60, 5 * (attempt + 1))
            log(f"  {err}: trying again in {delay} s")
            time.sleep(delay if PAUSE else 0)
        raise RuntimeError(f"arXiv does not answer: {err}")

    @staticmethod
    def check(root):
        e = root.find(OAI + "error")
        if e is not None and e.get("code") != "noRecordsMatch":
            if e.get("code") == "badResumptionToken":
                raise BadToken(clean(e.text))
            raise RuntimeError(f"OAI error {e.get('code')}: {clean(e.text)}")
        return root


def parse(root):
    """One OAI page -> (papers, abstracts, deleted ids, resumption token, last datestamp, total size)."""
    papers, abstracts, deleted, stamp = [], {}, [], ""
    for rec in root.iter(OAI + "record"):
        head = rec.find(OAI + "header")
        if head is None:
            continue
        stamp = max(stamp, clean(head.findtext(OAI + "datestamp")))
        if head.get("status") == "deleted":
            deleted.append(clean(head.findtext(OAI + "identifier")).split("arXiv.org:")[-1])
            continue
        m = rec.find(f"{OAI}metadata/{ARX}arXiv")
        i = base_id(clean(m.findtext(ARX + "id"))) if m is not None else ""
        if not i:
            continue
        names = []
        for au in m.iterfind(f"{ARX}authors/{ARX}author"):
            parts = (clean(au.findtext(ARX + t)) for t in ("forenames", "keyname", "suffix"))
            names.append(" ".join(p for p in parts if p))
        d = paper_date(i, clean(m.findtext(ARX + "created")))
        papers.append((i, clean(m.findtext(ARX + "title")), "; ".join(names),
                       normalize_categories(m.findtext(ARX + "categories")), d, sort_key(i, d)))
        ab = re.sub(r"[ \t]*\n[ \t]*(?=\S)", " ", (m.findtext(ARX + "abstract") or "").strip())
        if ab:
            abstracts[i] = ab
    t = root.find(f".//{OAI}resumptionToken")
    token = clean(t.text) if t is not None else ""
    size = int(t.get("completeListSize") or 0) if t is not None else 0
    return papers, abstracts, deleted, token, stamp, size


# ── storage ─────────────────────────────────────────────────────────────────
class Library:
    def __init__(self, path=DB, all_abstracts=False):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.executescript("""
            PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS papers(id TEXT PRIMARY KEY, title TEXT, authors TEXT, cats TEXT, date TEXT, skey TEXT) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS abstracts(id TEXT PRIMARY KEY, text TEXT) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;""")
        t = today()
        n = t.year * 12 + t.month - 1 - ABSTRACT_MONTHS
        self.abstracts_from = "" if all_abstracts else f"{n // 12}-{n % 12 + 1:02d}"

    def state(self, k, default=None):
        r = self.db.execute("SELECT v FROM state WHERE k=?", (k,)).fetchone()
        return json.loads(r[0]) if r else default

    def set_state(self, k, v):
        if v is None:
            self.db.execute("DELETE FROM state WHERE k=?", (k,))
        else:
            self.db.execute("INSERT OR REPLACE INTO state VALUES(?,?)", (k, json.dumps(v)))

    def count(self):
        return self.db.execute("SELECT count(*) FROM papers").fetchone()[0]

    def add(self, papers, abstracts, deleted):
        # A full date (first version seen on time) is kept when a later record only gives the month.
        keep = "(length(excluded.date)<length(date) OR (length(excluded.date)=length(date) AND date<excluded.date))"
        self.db.executemany(f"""
            INSERT INTO papers VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
              title=excluded.title, authors=excluded.authors, cats=excluded.cats,
              skey=CASE WHEN {keep} THEN skey ELSE excluded.skey END,
              date=CASE WHEN {keep} THEN date ELSE excluded.date END""", papers)
        self.db.executemany("INSERT OR REPLACE INTO abstracts VALUES(?,?)",
                            [(i, a) for i, a in abstracts.items() if id_month(i) >= self.abstracts_from])
        self.db.executemany("DELETE FROM papers WHERE id=?", [(i,) for i in deleted])
        self.db.executemany("DELETE FROM abstracts WHERE id=?", [(i,) for i in deleted])

    def drop_old_abstracts(self):
        if self.abstracts_from:
            old = [(i,) for (i,) in self.db.execute("SELECT id FROM abstracts") if id_month(i) < self.abstracts_from]
            self.db.executemany("DELETE FROM abstracts WHERE id=?", old)

    def close(self):
        self.db.commit()
        self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        self.db.execute("PRAGMA journal_mode=DELETE")
        self.db.close()


# ── harvest ─────────────────────────────────────────────────────────────────
def oai_set(category):
    """The name arXiv gives to a category or an archive: math.SG -> math:math:SG, hep-th -> physics:hep-th, math -> math."""
    archive, _, subject = category.partition(".")
    if archive not in ARCHIVE_GROUP:
        raise ValueError(f"{category} is not an arXiv category")
    if archive == ARCHIVE_GROUP[archive] and not subject:
        return archive
    return ":".join(filter(None, (ARCHIVE_GROUP[archive], archive, subject)))


def walk(client, lib, name, start, until, deadline, only=None):
    """Read every record whose datestamp is in [start, until], in the set only if one is given.
    Returns False when the time is up."""
    saved = lib.state("page:" + name) or {}
    token, start = saved.get("token"), saved.get("from") or start
    pages = 0
    while True:
        if deadline and time.time() > deadline:
            return False
        try:
            if token:
                root = client.get(verb="ListRecords", resumptionToken=token)
            else:
                root = client.get(verb="ListRecords", metadataPrefix="arXiv", **{"from": start},
                                  **({"until": until} if until else {}), **({"set": only} if only else {}))
        except BadToken as e:                       # tokens expire every day: start again from the last date read
            if not token:
                raise
            log(f"  {e}: continuing from {start}")
            token = None
            continue
        papers, abstracts, deleted, token, stamp, size = parse(root)
        lib.add(papers, abstracts, deleted)
        start = max(start, stamp)
        lib.set_state("page:" + name, {"token": token, "from": start} if token else None)
        lib.db.commit()
        pages += 1
        if pages % 10 == 0 or not token:
            log(f"  {name}: page {pages}, up to {start}" + (f", {size} records in this list" if size else ""))
        if not token:
            return True


def months_back():
    y, m = today().year, today().month
    while f"{y}-{m:02d}" >= FIRST_MONTH:
        yield f"{y}-{m:02d}"
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)


def month_end(month):
    y, m = int(month[:4]), int(month[5:])
    return (date(y + m // 12, m % 12 + 1, 1) - timedelta(days=1)).isoformat()


def progress(lib):
    done = lib.state("months_done", [])
    first = lib.state("harvest_started")
    total = [m for m in months_back() if not first or m <= first[:7]]
    return len([m for m in total if m in done]), len(total)


def run(budget=None, all_abstracts=False, first=()):
    """Returns True when the library is complete and up to date."""
    client, lib = Client(), Library(all_abstracts=all_abstracts)
    deadline = time.time() + budget * 60 if budget else None
    try:
        before = lib.count()
        # 1. What changed since the last successful run (two days of overlap)
        now, last = today().isoformat(), lib.state("last_update")
        if last:
            start = (date.fromisoformat(last) - timedelta(days=2)).isoformat()
            log(f"Update: records changed since {start}")
            lib.set_state("page:update", None)
            if not walk(client, lib, "update", start, None, deadline):
                return False
            lib.set_state("last_update", now)
            lib.db.commit()
        else:
            lib.set_state("harvest_started", now)
        # 2. The first categories, from their beginning to today
        known, news = lib.state("sets_done", []), False
        wanted = list(dict.fromkeys([*first, *FIRST]))
        if set(months_back()) - set(lib.state("months_done", [])):
            for category in wanted:
                if category in known:
                    continue
                log(f"Category {category} ({lib.count()} papers)")
                if not walk(client, lib, "set " + category, FIRST_DAY, None, deadline, oai_set(category)):
                    return False
                known.append(category)
                lib.set_state("sets_done", known)
                lib.db.commit()
                news = True
        if news and budget:
            log("The first categories are complete: they are published now, the next run collects the rest.")
            return False
        # 3. The complete harvest, most recent months first
        done = lib.state("months_done", [])
        started = lib.state("harvest_started")
        for month in months_back():
            if month in done or month > started[:7]:
                continue
            n, total = progress(lib)
            log(f"Month {month} ({n}/{total} done, {lib.count()} papers)")
            until = None if month == started[:7] else month_end(month)
            if not walk(client, lib, month, max(month + "-01", FIRST_DAY), until, deadline):
                return False
            done.append(month)
            lib.set_state("months_done", done)
            if month == started[:7]:
                lib.set_state("last_update", started)
            lib.db.commit()
        lib.drop_old_abstracts()
        log(f"Complete: {lib.count()} papers ({lib.count() - before:+d})")
        return True
    finally:
        lib.close()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--budget", type=float, help="stop cleanly after this many minutes")
    ap.add_argument("--all-abstracts", action="store_true", help="keep the abstract of every paper")
    ap.add_argument("--first", default="", help="categories to collect completely before the rest, such as math.SG,cs.LG")
    ap.add_argument("--status", action="store_true", help="show what has been collected and stop")
    a = ap.parse_args()
    if a.status:
        lib = Library()
        n, total = progress(lib)
        print(f"{lib.count()} papers, {n}/{total} months harvested, last update {lib.state('last_update')}, "
              f"complete categories: {', '.join(lib.state('sets_done', [])) or 'none'}")
        return
    first = [c for c in re.split(r"[\s,]+", a.first) if c]
    for c in first:
        oai_set(c)                                          # a wrong name is reported before the harvest starts
    complete = run(a.budget, a.all_abstracts, first)
    if not complete:
        log("Progress is saved, the next run continues from here.")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.write(f"complete={'true' if complete else 'false'}\n")


if __name__ == "__main__":
    main()
