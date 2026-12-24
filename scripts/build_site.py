#!/usr/bin/env python3
"""
Turn data/library.db into the static website (dist/).

    dist/data/meta.json              totals, categories with their counts, years, list of index files
    dist/data/docs/N.json.gz         papers in chronological order, CHUNK per file: [id, title, authors, categories, date, author count?]
    dist/data/abs/N.json.gz          abstracts of the same papers (recent ones only)
    dist/data/idx/<prefix>.json.gz   {word: numbers of the papers that contain it}; big prefixes are split further
    dist/data/cat/<code>.json.gz     numbers of the papers in a category, an archive (a-astro-ph) or a group (g-cs)
    dist/data/ids/<yymm>.json.gz     {identifier: paper number}

Paper numbers are written as base-36 differences. The browser downloads only the few files a search needs.
"""
import gzip
import json
import os
import re
import shutil
import sqlite3
import sys
import time
import unicodedata
from array import array
from collections import defaultdict
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harvest import DB, ROOT, months_back  # noqa: E402
from taxonomy import ARCHIVE_GROUP, CATEGORIES, GROUPS, archive_of, id_month  # noqa: E402

SITE, DIST = os.path.join(ROOT, "site"), os.environ.get("VANOLIB_DIST") or os.path.join(ROOT, "dist")
CHUNK = 250
SHARD_BYTES = 400_000            # an index file is split when it grows beyond this size (before compression)
MAX_SITE_BYTES = 550_000_000     # abstracts are left out beyond this size (GitHub Pages accepts 1 GB)
SHOWN_AUTHORS = 12
STOP = set("the of and in on for to an with by from at its is are as or via into de la le et des du en les un une".split())
WORD = re.compile(r"[a-z0-9]{2,}")
DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


def words(text):
    if not text.isascii():
        text = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return [w for w in WORD.findall(text.lower()) if w not in STOP]


def b36(n):
    s = ""
    while True:
        n, r = divmod(n, 36)
        s = DIGITS[r] + s
        if not n:
            return s


SMALL = [b36(i) for i in range(46656)]


def encode(numbers):
    out, prev = [], 0
    for i in numbers:
        d = i - prev
        out.append(SMALL[d] if d < 46656 else b36(d))
        prev = i
    return ",".join(out)


class Writer:
    def __init__(self):
        self.bytes = self.files = 0

    def __call__(self, name, obj):
        path = os.path.join(DIST, "data", name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
        packed = gzip.compress(raw, 6, mtime=0) if name.endswith(".gz") else raw
        with open(path, "wb") as f:
            f.write(packed)
        self.bytes += len(packed)
        self.files += 1
        return len(packed)


def shards(entries, prefix=""):
    """Split a sorted [(word, encoded numbers)] list into files. 'ab' holds every word that starts with ab;
    'ab_' holds only the word ab itself, when ab was too big and had to be split."""
    size = sum(len(w) + len(v) + 6 for w, v in entries)
    if len(prefix) >= 2 and (size <= SHARD_BYTES or len(entries) == 1):
        yield prefix, dict(entries)
        return
    groups = defaultdict(list)
    for w, v in entries:
        groups[w[:len(prefix) + 1] if len(w) > len(prefix) else prefix + "_"].append((w, v))
    for p in sorted(groups):
        if p.endswith("_"):
            yield p, dict(groups[p])
        else:
            yield from shards(groups[p], p)


def main():
    t0 = time.time()
    db = sqlite3.connect(DB)
    n = db.execute("SELECT count(*) FROM papers").fetchone()[0]
    if not n:
        sys.exit("The library is empty: run scripts/harvest.py first.")
    shutil.rmtree(DIST, ignore_errors=True)
    shutil.copytree(SITE, DIST)
    write = Writer()

    post, cats = defaultdict(lambda: array("I")), defaultdict(lambda: array("I"))
    years, days, ids, chunk = {}, defaultdict(int), {}, []
    chunk_of, recent = [], (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%d")
    month, latest = None, ""

    # Papers are read in chronological order, so paper numbers never have to be sorted again.
    for k, (i, title, authors, cs, date) in enumerate(db.execute("SELECT id,title,authors,cats,date FROM papers ORDER BY skey,id")):
        names = authors.split("; ") if authors else []
        row = [i, title, authors, cs, date]
        if len(names) > SHOWN_AUTHORS:
            row[2] = "; ".join(names[:SHOWN_AUTHORS])
            row.append(len(names))
        chunk.append(row)
        if len(chunk) == CHUNK:
            write(f"docs/{k // CHUNK}.json.gz", chunk)
            chunk_of.append([r[0] for r in chunk])
            chunk = []
        for w in set(words(title)).union(words(authors)):
            post[w].append(k)
        where = set(cs.split())
        for c in list(where):
            a = archive_of(c)
            if a in ARCHIVE_GROUP:
                where.update(("a-" + a, "g-" + ARCHIVE_GROUP[a]))
        for c in where:
            cats[c].append(k)
        y = (date or "0000")[:4]
        if "/" not in i:
            y = id_month(i)[:4]
        years.setdefault(y, [k, k])[1] = k + 1
        if len(date) == 10 and date >= recent:
            days[date] += 1
            latest = max(latest, date)
        m = id_month(i)
        ids.setdefault(m, {})[i] = k
    if chunk:
        write(f"docs/{n // CHUNK}.json.gz", chunk)
        chunk_of.append([r[0] for r in chunk])
    print(f"{n} papers written, {len(post)} words ({time.time() - t0:.0f} s)", flush=True)

    for m, d in ids.items():
        write(f"ids/{m[2:4]}{m[5:7]}.json.gz", d)
    keys = {}
    vocabulary = sorted(post)
    by_letter = defaultdict(list)
    for w in vocabulary:
        by_letter[w[0]].append(w)
    for ws in by_letter.values():
        for name, content in shards([(w, encode(post.pop(w))) for w in ws], ws[0][0]):
            keys[name] = write(f"idx/{name}.json.gz", content)
    for c, v in cats.items():
        if c in CATEGORIES or c[:2] in ("a-", "g-"):
            write(f"cat/{c}.json.gz", encode(v))
    print(f"{len(keys)} index files, {write.bytes / 1e6:.0f} MB so far ({time.time() - t0:.0f} s)", flush=True)

    # Abstracts, most recent papers first, as long as the site stays below the size limit
    first_abs = len(chunk_of)
    for c in range(len(chunk_of) - 1, -1, -1):
        marks = ",".join("?" * len(chunk_of[c]))
        found = dict(db.execute(f"SELECT id,text FROM abstracts WHERE id IN ({marks})", chunk_of[c]))
        if not found or write.bytes > MAX_SITE_BYTES:
            break
        write(f"abs/{c}.json.gz", [found.get(i, "") for i in chunk_of[c]])
        first_abs = c

    state = dict(db.execute("SELECT k,v FROM state"))
    done, months = json.loads(state.get("months_done", "[]")), list(months_back())
    count = lambda c: len(cats[c]) if c in cats else 0  # noqa: E731
    size = write("meta.json", {
        "schema": 4, "n": n, "chunk": CHUNK, "first_abs": first_abs,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latest": latest, "days": dict(sorted(days.items())),
        "progress": round(len([m for m in months if m in done]) / len(months), 3) if done else 1 if not state else 0,
        "years": years, "keys": keys,
        "groups": [[g, name, count("g-" + g), [[a, aname, count("a-" + a), [[c, cname, count(c)] for c, cname in cs]]
                                               for a, aname, cs in archives]] for g, name, archives in GROUPS]})
    print(f"Site ready: {n} papers, {write.files} data files, {write.bytes / 1e6:.0f} MB, meta {size / 1e3:.0f} kB, "
          f"abstracts from file {first_abs} of {len(chunk_of)} ({time.time() - t0:.0f} s)")


if __name__ == "__main__":
    main()
