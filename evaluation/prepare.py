#!/usr/bin/env python
"""Prepare a run: choose the items the model will check, and remember where the dataset is.

By default every item in the dataset is used. Give --n to try a smaller random sample first.

The dataset can come from anywhere (see evaluation/sources.py): a folder on Ibex, a web
address, cloud storage (s3://, gs://, az://), Hugging Face (hf://datasets/...), or an SQL
database. Images and videos that are not on Ibex are downloaded once into a folder on Ibex
(--cache), so the rest of the pipeline reads local files.

The item list needs three columns: ID, modality (text, image or video) and content (the text
itself, or the image or video file: a path under the dataset folder, or a full address).
If your columns have other names, map them in configs/sources.yaml (columns:).
Other columns (label, category, source) are kept if present.

Output: results/<name>/items.csv     (the chosen items)
        results/<name>/dataset.yaml  (where the dataset lives, used by the model run and the dashboard)

Usage:
  python evaluation/prepare.py --name my_run                          (dataset from configs/paths.yaml)
  python evaluation/prepare.py --name my_run --source my_source       (a source from configs/sources.yaml)
  python evaluation/prepare.py --name my_run --csv ITEMS --root MEDIA (any path or address)
  python evaluation/prepare.py --name my_test --n 200                 (200 random items, to try things out)
"""
import argparse
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from evaluation.dataset_info import default_paths, write_info  # noqa: E402
from evaluation.sources import fetch_media, is_remote, load_items  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", required=True, help="results folder name, e.g. my_run")
    ap.add_argument("--n", type=int, default=0, help="number of random items (default 0 = every item)")
    ap.add_argument("--seed", type=int, default=11, help="random seed for --n: the same seed picks the same items")
    ap.add_argument("--exclude", nargs="*", default=[],
                    help="items.csv files from earlier runs: their items are left out")
    ap.add_argument("--source", help="a named source from configs/sources.yaml")
    ap.add_argument("--csv", help="the item list: a path or an address (default: all_labels_csv in configs/paths.yaml)")
    ap.add_argument("--root", help="where the images and videos are: a folder or an address "
                                   "(default: dataset_root in configs/paths.yaml)")
    ap.add_argument("--cache", help="folder on Ibex for downloaded images and videos "
                                    "(default: media_cache in the source, else results/<name>/media)")
    args = ap.parse_args()

    paths = default_paths()
    if args.source:
        df, src = load_items(args.csv, args.source)
        root = args.root or src.get("media") or ""
        described = f"source {args.source}"
    else:
        if not (args.csv or paths.get("all_labels_csv")) or not (args.root or paths.get("dataset_root")):
            sys.exit("no dataset given: pass --source, or --csv and --root, or make configs/paths.yaml "
                     "(cp configs/paths.example.yaml configs/paths.yaml, then edit the two paths)")
        csv = args.csv or paths["all_labels_csv"]
        root = args.root or paths["dataset_root"]
        df, src = load_items(csv)
        described = str(csv)
    if root and not is_remote(root) and not Path(root).is_dir():
        sys.exit(f"dataset folder not found: {root}")
    missing = {"ID", "modality", "content"} - set(df.columns)
    if missing:
        sys.exit(f"the item list is missing the column(s): {', '.join(sorted(missing))} "
                 "(map your own column names with columns: in configs/sources.yaml)")
    bad = sorted(set(df["modality"]) - {"text", "image", "video"})
    if bad:
        sys.exit(f"unknown modality values {bad}: use text, image or video "
                 "(or map them with modality_values: in configs/sources.yaml)")

    used = set()
    for e in args.exclude:
        used |= set(pd.read_csv(ROOT / e, dtype=str)["ID"])
    pool = df[~df["ID"].isin(used)]
    if args.n:
        chosen = pool.sample(min(args.n, len(pool)), random_state=args.seed).assign(part="random sample")
    else:
        chosen = pool.assign(part="all items")

    keep = [c for c in ["modality", "ID", "content", "label", "category", "source", "part"] if c in chosen.columns]
    chosen = chosen[keep].sort_values("modality").reset_index(drop=True)
    out = ROOT / "results" / args.name / "items.csv"
    out.parent.mkdir(parents=True, exist_ok=True)

    # images and videos that are not on Ibex: download them once into the media cache
    media = chosen[chosen["modality"].isin(["image", "video"])]
    if (root and is_remote(root)) or media["content"].map(is_remote).any():
        cache = Path(args.cache or src.get("media_cache") or (out.parent / "media"))
        print(f"Downloading {len(media)} images and videos to {cache} ...", flush=True)
        chosen, failed = fetch_media(chosen, root, cache)
        if failed:
            print(f"{len(failed)} could not be downloaded (they are kept, and show as missing on the dashboard):")
            for i, e in failed[:10]:
                print(f"  {i}: {e}")
        root = cache.resolve()
    chosen.to_csv(out, index=False)
    write_info(out.parent, csv=described, root=Path(root).resolve() if root else "")
    print(f"Saved {len(chosen)} items -> {out.relative_to(ROOT)}")
    print(f"Images and videos: {root or '(none)'}  (saved in {(out.parent / 'dataset.yaml').relative_to(ROOT)})")
    print(chosen.groupby("modality").size().to_string())


if __name__ == "__main__":
    main()
