#!/usr/bin/env python
"""Write a short AI summary of a results folder, shown on the dashboard's overview.

The model gets dataset facts (composition, sources, text and media statistics, data
quality; see evaluation/dataset_facts.py), the screening results, the screening model's
short description of sample items, and the first words of some text items. It never sees labels.
Saved as results/<name>/summary_<model>.md.

Runs on a GPU node (see slurm/summarise.sh):
  python evaluation/summarise.py --name my_run
  python evaluation/summarise.py --name my_run --model <key>
"""
import argparse
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from evaluation.dataset_facts import compute_facts, facts_as_text  # noqa: E402

LC_NAMES = {"item_1": "Weapons", "item_2": "Missiles and rockets", "item_3": "Nuclear",
            "item_4": "Weapons production", "item_5": "Biological and chemical",
            "form": "Surveillance and military use", "none": "None"}

INSTRUCTIONS = """You are helping a reviewer understand a dataset before they check it.
Below are facts computed from the dataset (composition, sources, text and media
statistics, data quality), the results of an AI screening for prohibited-use content,
and short descriptions of sample items.

Write a thorough dataset summary in plain, professional English, in Markdown, with
these parts, in this order:

**What the dataset contains**: 5 to 8 sentences. Describe the content in detail: the
types, the main topics and themes, the sources and what each source mostly provides,
and what the images, videos and text typically show. Give concrete examples drawn from
the sample descriptions.

**Key numbers**: 6 to 10 bullet points with the most useful figures: size and mix of
types, sources, dataset categories, text length, image formats and sizes, video formats
and lengths, and anything unusual.

**Data quality**: 2 to 4 bullet points (duplicates, empty items, missing files,
processing errors). Say plainly when there are no issues.

**Screening results**: 4 to 6 sentences. Always give these three numbers separately and
exactly as in the facts: violations, notes, and the total sent to review (violations plus
notes, with its percentage). Then describe the main LC 2.7 categories with their counts,
the types of content most often flagged, and the common themes in the flagged items.

**Notes (sensitive but harmless)**: 2 to 3 sentences on what the notes are about, with
examples.

**Worth a closer look**: 3 to 6 bullet points a reviewer should check first, each saying
why.

Use only the information below. Copy numbers exactly; do not invent or recalculate any.
Do not repeat these instructions and do not add a title."""


def items_path(d):
    for name in ("items.csv", "pilot_items.csv"):
        if (d / name).exists():
            return d / name
    sys.exit(f"no items.csv in {d}")


def build_facts(folder, model, data_root, seed=7):
    """The text the model is given: dataset facts, screening results and sample
    descriptions. No labels."""
    items = pd.read_csv(items_path(folder), dtype=str).fillna("")
    preds = pd.read_csv(folder / "predictions" / f"{model}.csv", dtype=str).fillna("")
    if "verdict" not in preds.columns:
        preds["verdict"] = preds["flagged"].str.lower().map({"true": "violation"}).fillna("clear")
    for c in ["lc_item", "reason", "note"]:
        if c not in preds.columns:
            preds[c] = ""
    facts = compute_facts(items.drop(columns=[c for c in ["label"] if c in items.columns]), preds, data_root)
    df = preds.drop(columns=[c for c in ["modality"] if c in preds.columns]).merge(
        items[["ID", "modality", "content"]], on="ID", how="left")
    flagged = df[df["verdict"].isin(["violation", "note"])]

    lines = [facts_as_text(facts), "FLAGGED ITEMS BY CATEGORY:"]
    for k, n in flagged["lc_item"].map(LC_NAMES).fillna("unknown").value_counts().items():
        lines.append(f"- {k}: {n}")
    lines.append("\nFLAGGED ITEMS BY TYPE:")
    lines += [f"- {m}: {n}" for m, n in flagged["modality"].value_counts().items()]

    def sample(d, n):
        return d.sample(min(n, len(d)), random_state=seed) if len(d) else d

    lines.append("\nDESCRIPTIONS OF SAMPLE ITEMS (written by the screening model):")
    for _, r in sample(df, 60).iterrows():
        lines.append(f"- [{r['modality']}] {r['reason'][:160]}")
    lines.append("\nREASONS FOR SOME VIOLATIONS:")
    for _, r in sample(df[df["verdict"] == "violation"], 30).iterrows():
        lines.append(f"- [{r['modality']}, {LC_NAMES.get(r['lc_item'], r['lc_item'])}] {r['reason'][:200]}")
    lines.append("\nSOME NOTES (sensitive but harmless):")
    for _, r in sample(df[df["verdict"] == "note"], 15).iterrows():
        lines.append(f"- [{r['modality']}] {r['note'][:200]}")
    lines.append("\nFIRST WORDS OF SOME TEXT ITEMS:")
    for _, r in sample(df[df["modality"] == "text"], 20).iterrows():
        lines.append("- " + re.sub(r"\s+", " ", r["content"])[:150])
    return "\n".join(lines), len(df)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", required=True, help="results folder name, e.g. my_run")
    ap.add_argument("--model", default=None, help="a model key from configs/models.yaml")
    ap.add_argument("--show-facts", action="store_true", help="print what the model is given, then stop")
    args = ap.parse_args()

    models = yaml.safe_load(open(ROOT / "configs" / "models.yaml"))
    key = args.model or models.get("active_model", "qwen")
    folder = ROOT / "results" / args.name
    from evaluation.dataset_info import dataset_root_for
    facts, n_items = build_facts(folder, key, dataset_root_for(folder))
    if args.show_facts:
        print(facts)
        return

    common, cfg = models["common"], models[key]
    # the same backend as the model run: the Ibex GPU (vllm) or the model's API (api)
    from detectors.backends import make_backend, model_id
    t0 = time.time()
    backend = make_backend(cfg, common, dataset_root_for(folder), max_tokens=1600, one_at_a_time=True)
    raw = backend.generate([[{"role": "user", "content": INSTRUCTIONS + "\n\n" + facts}]])[0]
    text = re.sub(r"<think>.*?</think>", "", raw, flags=re.S).strip()

    when = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    header = (f"<!-- generated by {model_id(cfg)} on {when}, from {n_items} items; "
              f"run evaluation/summarise.py again to update -->\n")
    path = folder / f"summary_{key}.md"
    path.write_text(header + text + "\n")
    print(f"summary saved -> {path.relative_to(ROOT)} ({time.time() - t0:.0f} s)\n\n{text}")


if __name__ == "__main__":
    main()
