"""Where a dataset comes from. A dataset can be read from anywhere:

  a folder on Ibex             /ibex/project/.../all_labels.csv
  a web address                https://HOST/PATH/items.csv
  cloud storage                s3://BUCKET/PATH/items.parquet, gs://..., az://...
  Hugging Face                 hf://datasets/ORG/NAME/items.csv
  an SQL database              a connection (kept in configs/secrets.env) and a query

The item list can be CSV, Parquet, JSON or JSON Lines. Images and videos that are not on
Ibex are downloaded once into a folder on Ibex (the media cache), so the model and the
dashboard always read local files and the rest of the pipeline does not change.

Named sources are kept in configs/sources.yaml (kept out of git; see
configs/sources.example.yaml). Passwords, keys and tokens go in configs/secrets.env.
"""
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "configs" / "sources.yaml"
REMOTE = re.compile(r"^[a-z][a-z0-9+.-]*://", re.I)      # http://, s3://, hf://, ...
EXTRA = {"s3": "s3fs", "gs": "gcsfs", "gcs": "gcsfs", "az": "adlfs", "abfs": "adlfs", "hf": "huggingface_hub"}


def is_remote(p):
    return bool(REMOTE.match(str(p))) and not str(p).startswith("file://")


def load_secrets():
    sys.path.insert(0, str(ROOT))
    from detectors.backends import load_secrets as load
    load()


def named_sources():
    if not SOURCES.exists():
        return {}
    with open(SOURCES) as f:
        return yaml.safe_load(f) or {}


def _need(pkg, why):
    try:
        __import__(pkg)
    except ImportError:
        sys.exit(f"{why} needs the package {pkg}: pip install -r requirements-sources.txt")


def _check_scheme(path):
    scheme = str(path).split("://", 1)[0].lower()
    if scheme in EXTRA:
        _need(EXTRA[scheme], f"reading {scheme}:// addresses")
    if is_remote(path):
        _need("fsspec", "reading remote files")


def read_table(path, fmt=None):
    """An item list from a local path or any address fsspec can open."""
    _check_scheme(path)
    fmt = (fmt or Path(str(path).split("?")[0]).suffix.lstrip(".")).lower()
    if fmt in ("parquet", "pq"):
        return pd.read_parquet(path)
    if fmt == "json":
        return pd.read_json(path)
    if fmt in ("jsonl", "ndjson"):
        return pd.read_json(path, lines=True)
    return pd.read_csv(path, dtype=str, low_memory=False)


def read_sql(src):
    _need("sqlalchemy", "reading an SQL database")
    import os

    from sqlalchemy import create_engine
    name = src.get("connection_env")
    url = os.environ.get(name or "", "")
    if not url:
        sys.exit(f"database connection {name!r} not found: add it to configs/secrets.env "
                 "(e.g. DB_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE)")
    if not src.get("query"):
        sys.exit("an sql source needs a query in configs/sources.yaml")
    return pd.read_sql(src["query"], create_engine(url))


def load_items(items=None, source=None):
    """The item list, from --csv (a path or address) or a named source. Returns (table, source settings)."""
    load_secrets()
    src = {}
    if source:
        all_src = named_sources()
        if source not in all_src:
            sys.exit(f"unknown source {source!r}: add it to configs/sources.yaml "
                     "(cp configs/sources.example.yaml configs/sources.yaml)")
        src = all_src[source] or {}
    kind = src.get("type", "file")
    if kind == "sql":
        df = read_sql(src)
    else:
        path = items or src.get("items")
        if not path:
            sys.exit("no item list given: pass --csv, or set items: in configs/sources.yaml")
        if not is_remote(path) and not Path(path).is_file():
            sys.exit(f"item list not found: {path}")
        df = read_table(path, src.get("format"))
    df = df.rename(columns={v: k for k, v in (src.get("columns") or {}).items()})
    df = df.astype(str).replace({"nan": "", "None": ""})
    if src.get("modality_values"):
        df["modality"] = df["modality"].replace(src["modality_values"])
    return df, src


def _safe(name):
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name)[:120]


def fetch_media(df, media_root, cache, workers=8):
    """Copy images and videos that are not on Ibex into the cache; returns (table with local paths, failures).

    content can be a full address (https://..., s3://...) or a path under media_root."""
    import fsspec
    cache = Path(cache)
    todo, failed = [], []
    for i, row in df.iterrows():
        if row["modality"] not in ("image", "video"):
            continue
        c = str(row["content"])
        if is_remote(c):
            src = [c]
        else:   # a path under media_root; videos listed without their videos/ folder are also tried there
            base = str(media_root).rstrip("/") + "/"
            src = [base + c.lstrip("/")]
            if row["modality"] == "video" and not c.startswith("videos/"):
                src.append(base + "videos/" + c.lstrip("/"))
        ext = Path(c.split("?")[0]).suffix or (".jpg" if row["modality"] == "image" else ".mp4")
        rel = f"{row['modality']}s/{_safe(str(row['ID']))}{ext}"     # images/<ID>.jpg, videos/<ID>.mp4
        todo.append((i, src, rel))
    if todo:
        _check_scheme(todo[0][1][0])

    def get(job):
        i, srcs, rel = job
        dst = cache / rel
        if dst.exists() and dst.stat().st_size:
            return i, rel, None
        dst.parent.mkdir(parents=True, exist_ok=True)
        err = None
        for src in srcs:
            try:
                with fsspec.open(src, "rb") as fin, open(str(dst) + ".part", "wb") as fout:
                    while chunk := fin.read(1 << 20):
                        fout.write(chunk)
                Path(str(dst) + ".part").replace(dst)
                return i, rel, None
            except Exception as e:
                err = f"{type(e).__name__}: {str(e)[:150]}"
        Path(str(dst) + ".part").unlink(missing_ok=True)
        return i, rel, err
    n = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for i, rel, err in pool.map(get, todo):
            n += 1
            if err:
                failed.append((df.at[i, "ID"], err))
            else:
                df.at[i, "content"] = rel
            if n % 50 == 0 or n == len(todo):
                print(f"  media: {n}/{len(todo)} ready, {len(failed)} failed", flush=True)
    return df, failed
