# Review dashboard

A web page for checking what the AI model flagged.

- **Overview**: the numbers, the charts, the AI summary of the dataset, and the downloads.
- **Review queue**: each flagged item, the model's answer, and the reviewer's decision.

Everything runs on Ibex: images, videos and decisions never leave the cluster. It does not
use labels, so it works for any dataset.

## Start it

**On Ibex**, from the repo folder:

```bash
sbatch slurm/dashboard.sh
cat results/logs/dashboard_JOB_ID.out      # JOB_ID = the number sbatch printed
```

**On your laptop**, open a new terminal, paste the `ssh -N -L ...` line from the log, enter
your password, and leave the window open.

**In your browser**, open the address from the log, for example `http://localhost:8734`.

It stays up for 8 hours, or until `scancel JOB_ID`. To run it by hand instead:
`python dashboard/server.py --port 8700`.

## Choosing the data

- **Data** (top right) shows the open run and model. Click it to choose another: the list
  shows each run's items, flagged, reviewed, whether the AI summary is ready, and when it was
  last updated, with a search box. If more than one model checked a run, choose the model
  there. The dashboard remembers your last choice.
- **Dataset location** (gear icon, bottom left) shows where the open run's images and videos
  are. If the dataset moves, change it here and save; it is saved for everyone. The Data list
  warns when a run's folder can't be found.
- Model names and types come from `configs/models.yaml`, so nothing about the model is fixed
  in the code.

## Overview

| Part | Shows |
| --- | --- |
| Cards | items screened (by type), flagged for review (violations and notes), still to review, agreement with the model |
| Flags by LC 2.7 category | one column per category |
| Review status | approved, rejected and still to review |
| AI summary | a written summary of the dataset, by the model |
| Dataset facts | composition, sources, dataset categories, text length and common words, image sizes, video lengths, missing files, duplicates |

**Agreement** means the reviewer approved a violation, or rejected a note.

**Download** has three files:

- **Review report (PDF, with charts)**: page 1 is what the model found (headline numbers,
  flags by category and by type, review status); page 2 is what the reviewers decided (counts,
  corrections, agreement by category and by type); page 3 is the AI summary, if there is one.
- **Decisions (CSV)**: one row per reviewed item: the decision, the model's and the reviewer's
  category, score and reason, the comment and the time.
- **All figures (CSV)**: every number in the report and on the overview, including the dataset facts.

The AI summary is written at the end of every model run. To write it again on its own:
`sbatch slurm/summarise.sh RUN` (`RUN` = the results folder name).

## New run (API models)

**+ New run** (top bar) prepares a dataset and runs a model reached through an API, without
the terminal:

1. **Run name**: letters, numbers, `_` and `-`; a new name for each run.
2. **Data**: the default dataset (`configs/paths.yaml`), a saved source (`configs/sources.yaml`:
   web, cloud, Hugging Face or SQL), or any path or web address.
3. **Items**: every item, or a random sample of a given size.
4. **Model**: the models with `backend: api` in `configs/models.yaml`.
5. **Start**: the steps (prepare the data, run the model, write the AI summary) and their log
   show in the window. When the first answers are in, **Open in the dashboard** shows the run
   with its progress bar. You can close the window: the run carries on.

The steps run on the dashboard's Ibex node, so they stop if the dashboard job ends; running
the same thing again carries on where it stopped (from the terminal:
`python detectors/run_model.py --name RUN --model KEY`). Models on the Ibex GPU, like Qwen,
still run with `sbatch slurm/run_model.sh RUN`. Keys stay in `configs/secrets.env`; the page
never shows or stores them.

## While a model run is going

A progress bar under the top bar shows how many items are checked. The numbers, charts and
review queue update by themselves as answers arrive, so reviewers can start before the run
ends; the item you are looking at stays open. If the run stops, the bar turns orange and says
so: run the same command again to carry on.

## Review queue

1. **Filter** (top): to review, reviewed or all; verdict; type; category; minimum score.
   **Sort** by score, verdict (violations first), type or ID.
2. **Look at the item** (left): the text, image or video. In text, the words that made the
   model flag it are **highlighted**. Videos also show four frames, because some formats do not
   play in browsers.
3. **Read the model's answer** (right): verdict, score, category, reason, note, evidence, and
   **Model reasoning** (click to open): its short steps from what it saw to its verdict.
4. **Decide** in **Your review**. It starts as the model's answer. If something is wrong,
   click **Edit**, change the category, score or reason, then **Done editing** (**Reset** goes
   back to the model's answer). Add a comment if useful, then click **Approve** (prohibited)
   or **Reject** (false alarm). It saves straight away and moves to the next item.

To change a decision later, open the item from **Reviewed** and choose again; the latest
decision counts. **Items in this view** (bottom) lists the filtered items with the reviewer's
category and score where they changed them; click a row to open it. The ← → keys move between
items.

## Where decisions are saved

`results/RUN/reviews/decisions.csv`, one row per decision; the latest row for an item counts.
The model's own answer is always kept next to the reviewer's. Columns: `ID, model, decision,
model_lc_item, reviewed_lc_item, model_score, reviewed_score, model_reason, reviewed_reason,
edited, comment, time_utc`.

## Files

- `dashboard/server.py`: the web server (it also starts New runs).
- `dashboard/static/`: the page (`index.html`, `styles.css`, `app.js`).
- `slurm/dashboard.sh`: starts it on an Ibex node.

Design: KAUST colours (teal for actions, orange for violations and the evidence highlight,
yellow for notes, lime and warm grey for the rest). Polished with
[unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (@heydamir), CC BY 4.0.
