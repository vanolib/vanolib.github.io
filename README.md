# VanoLib

Search, read and annotate papers from every arXiv category, in the browser.

**Open it: https://vanolib.github.io/**

![VanoLib, Paper layout](docs/library.jpg)

## What it does

- **All of arXiv**: mathematics, physics, computer science, quantitative biology, quantitative finance, statistics, electrical engineering and economics, with their 155 categories. A paper appears in each category it is listed in, cross-lists included.
- **Search as you type** in titles, authors and identifiers. Combine words with a category (`math.SG floer`), a field from the sidebar or a year.
- **Your fields**: choose the categories you follow and see their newest papers.
- **Reader**: outline, search, two-page view, day, sepia and night themes, highlights and notes.
- **To Read** list, reading progress and BibTeX.
- **Three layouts**: Paper, Nocturne and Studio.
- **Updated every day** from arXiv.

Your list, highlights and notes stay in your browser. Use *Your fields, Edit, Export my data* to move them to another computer.

## How it works

There is no server. A daily GitHub Actions workflow does everything:

| Step | File | Role |
|---|---|---|
| 1 | `scripts/harvest.py` | Collects the metadata of arXiv papers through its official [OAI-PMH interface](https://info.arxiv.org/help/oa/index.html) and stores it in one SQLite file |
| 2 | `scripts/build_site.py` | Writes the static search index and the paper files |
| 3 | `.github/workflows/update.yml` | Runs both every day and publishes the site on GitHub Pages |

`scripts/taxonomy.py` holds the list of categories. The database is kept in the [`data` release](../../releases/tag/data), not in the Git history, so the repository stays small.

The first harvest covers the whole archive, about three million papers. It collects mathematics first, from the oldest paper to the newest, with symplectic geometry at the head (the list `FIRST` in `scripts/harvest.py`), then everything else. It takes a few hours, spread over several automatic runs. Until it is finished, the site says that older papers are still being added. After that, each run asks arXiv only for what changed.

### Collect a category first

Open [Actions, Update library](../../actions/workflows/update.yml), press *Run workflow* and write the categories in *Categories to collect completely before the rest*, such as `cs.LG,hep-th`. On your computer: `python3 scripts/harvest.py --first cs.LG,hep-th`. The harvester sends one request every three seconds, the limit set by arXiv.

## Run it on your computer

Python 3.9 or later is enough, there is nothing to install.

```bash
git clone https://github.com/vanolib/vanolib.github.io
cd vanolib.github.io
python3 scripts/harvest.py --budget 30     # collect for 30 minutes, the newest papers first
python3 scripts/build_site.py
python3 -m http.server -d dist
```

Then open http://localhost:8000. Run the harvest again whenever you like: it continues where it stopped.
`python3 scripts/harvest.py --all-abstracts` keeps every abstract. By default, only those of the last three years are kept.

Tests: `python3 tests/test_vanolib.py`

## Data and license

The code is released under the [MIT license](LICENSE). PDF.js (Apache 2.0) is included in `site/vendor`.

Thank you to arXiv for use of its open access interoperability. VanoLib is an independent project, not affiliated with arXiv. Papers are read from arxiv.org and remain under the license chosen by their authors. Abstracts of older papers come from [OpenAlex](https://openalex.org).
