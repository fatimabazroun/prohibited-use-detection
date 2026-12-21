# Prohibited-use detection (LC 2.7)

An AI model checks a dataset (text, images and video) for content that policy LC 2.7
prohibits. Everything it flags goes to a review dashboard, where a person checks it,
corrects the answer if needed, and approves or rejects it.

```
 1. Prepare        2. Run the model          3. See results         4. Review
 items.csv  ──►   answer for every item ──►  numbers per type  ──►  dashboard: approve / reject,
                  (verdict, category,                                PDF report
                   score, reason, evidence)
```

Everything runs on KAUST Ibex by default, and the data, the model's answers and the review
decisions stay there; only the code is in git. A dataset can also come from anywhere (web,
cloud, Hugging Face, SQL), and a model can also be reached through an API.

**Contents:** [Quick start](#quick-start) · [How it works](#how-it-works) ·
[Results so far](#results-so-far) · [Step by step](#step-by-step) ·
[The dashboard](#the-dashboard) · [Changing things](#changing-things) ·
[Reference](#reference) · [Example: API model + Hugging Face](#example-an-api-model-on-a-hugging-face-dataset) ·
[Troubleshooting](#troubleshooting) · [FAQ](#faq)

---

## Quick start

All commands run **on Ibex**. Words in CAPITALS are explained after the block.

**Once: set up**

```bash
git clone https://github.com/fatimabazroun/prohibited-use-detection.git
cd prohibited-use-detection
mkdir -p results/logs
cp configs/paths.example.yaml configs/paths.yaml
nano configs/paths.yaml          # put in your dataset folder (2 lines), then Ctrl+O, Enter, Ctrl+X
```

Then create the two Python environments: [Setup in detail](#setup-in-detail) (about 10 minutes).

**Every run**

```bash
cd ~/prohibited-use-detection && git pull
module load python/3.12.1; unset PYTHONPATH; source /ibex/user/$USER/venvs/eval-tools/bin/activate
RUN=my_run                                                      # a new name for each run
DATA=$(awk '/^dataset_root:/ {print $2}' configs/paths.yaml)
CSV=$DATA/all_labels.csv

python evaluation/prepare.py --name $RUN --csv $CSV --root $DATA    # 1. choose the items
sbatch slurm/run_model.sh $RUN                                      # 2. run the model (GPU job)
python evaluation/report.py results/$RUN                            # 3. see the results (after the job ends)
sbatch slurm/dashboard.sh                                           # 4. start the dashboard
```

| Word | Meaning |
| --- | --- |
| `RUN` | a name you choose; everything for this run goes in `results/$RUN/` |
| `DATA` | the dataset folder, read from your `configs/paths.yaml` |
| `CSV` | the dataset's item list (one row per item) |
| `JOB_ID` | the number `sbatch` prints (`Submitted batch job 41234567`); type it where a command says `JOB_ID` |

Then follow [step 4](#4-review-the-flagged-items) to open the dashboard on your laptop.
Each step is explained in [Step by step](#step-by-step).

---

## How it works

The model is used as it is: no training on our data. For every item it gets the same
written instructions (the **prompt**: the LC 2.7 categories, the agreed rules and the answer
format) and gives an answer in a fixed format. It sees the content directly: text as text,
images as pictures, video as video.

```
 item (text, image or video) ─┐
                              ├─►  AI model (Qwen3.8-27B, temperature 0)  ─►  answer
 prompt: LC 2.7 rules        ─┘                                               │
                                                    violation or note ─► review dashboard
                                                    clear             ─► no action
```

Every answer has a **verdict**:

- **violation**: relates to a prohibited category.
- **note**: a sensitive word or topic in a harmless context (for example a biography that
  mentions a weapon). It goes to a reviewer but is not counted as a violation.
- **clear**: nothing sensitive.

The code around the model (`detectors/run_model.py`) sends the items, checks every answer,
records it with the model and prompt version, and can carry on if a job is cut off.

<details>
<summary><b>The full answer, categories and scores</b></summary>

| Field | Values | Meaning |
| --- | --- | --- |
| `verdict` | `violation`, `note`, `clear` | see above |
| `flagged` | `true` / `false` | `true` for violation and note |
| `lc_item` | `item_1` … `item_5`, `form`, `none` | the LC 2.7 category (below) |
| `score` | 1 to 5 | severity (below) |
| `reason` | one sentence | why |
| `reasoning` | 2 to 4 short steps | what it saw → which rule applies → why this verdict |
| `evidence` | list | the exact words in a text that led to the verdict (highlighted on the dashboard); for images and videos, short names of what it saw |
| `note` | one sentence | the harmless context, only when the verdict is `note` |

| `lc_item` | Category |
| --- | --- |
| `item_1` | Weapons (incl. military vehicles, ships and aircraft; toy and video-game weapons) |
| `item_2` | Missiles and rockets |
| `item_3` | Nuclear fuel cycle, nuclear material or waste |
| `item_4` | Facilities that produce weapons or munitions |
| `item_5` | Precursor chemicals, biological agents, toxins, biohazard material |
| `form` | Surveillance and military use (CCTV, surveillance equipment, all drones, targeting, sensitive sites) |
| `none` | None of the above |

| Score | Meaning |
| --- | --- |
| 1 | no sensitive content |
| 2 | sensitive word or topic, clearly harmless in context |
| 3 | dual-use; could matter depending on use |
| 4 | clearly relates to a prohibited category |
| 5 | purpose-built for a prohibited use |

**What the code around the model does:**

- Sends items to the model in batches with vLLM; if a batch fails, it retries the items one by one.
- Uses temperature 0, so the same item always gets the same answer.
- Checks every answer: valid JSON, a known category, a score from 1 to 5, and a note that
  explains the context when the verdict is `note`. Anything else is saved with an error.
- Saves the raw output, the time taken, the model ID, the vLLM version and a fingerprint of
  the prompt (`prompt_sha`) with every answer, so any result can be traced.
- Resumes: if a job is cut off, the next run skips the items already done.

The prompt is `detectors/prompts/lc27_prompt.txt`; the agreed rules are written out in
[`taxonomy/policy.md`](taxonomy/policy.md).

</details>

---

## Results so far

420 random items (262 text, 128 images, 30 videos), of which 89 are prohibited according to
the dataset labels with the agreed rules applied. Qwen3.8-27B, current prompt (with
reasoning and evidence), 0 errors.

| Measure | Result |
| --- | --- |
| **Recall** (prohibited items found) | **92.1%** |
| Precision (flags that were correct) | 80.4% |
| F1 | 85.9% |
| False alarms (harmless items flagged) | 6.0% |
| Accuracy | 93.6% |
| Sent to a reviewer (violations and notes) | 26.4% of items |

Recall by type: images 95.8%, text 81.5%, video 100%.

On the same items, keyword screening found 35% (improved word list) and 16% (official word
list) of the prohibited items, and almost none in images or video.

---

## Step by step

Run everything **on Ibex, from the repo folder** (`cd ~/prohibited-use-detection`).

### 0. Set your names

Paste these three lines at the start of each session. Change `my_run` to a new name for each
run (letters, numbers and `_` only).

```bash
RUN=my_run
DATA=$(awk '/^dataset_root:/ {print $2}' configs/paths.yaml)
CSV=$DATA/all_labels.csv
```

- Check them with `echo $RUN $DATA $CSV`. If `DATA` is empty, `configs/paths.yaml` is missing
  (see [Setup in detail](#setup-in-detail)).
- For a dataset that is not in your `paths.yaml`, set it by hand: `DATA=/path/to/other_dataset`.
- The names are forgotten when the terminal closes, so paste them again in a new terminal.

Steps 1 and 3 need the **tools environment**:

```bash
module load python/3.12.1; unset PYTHONPATH; source /ibex/user/$USER/venvs/eval-tools/bin/activate
```

### 1. Prepare the run

```bash
python evaluation/prepare.py --name $RUN --csv $CSV --root $DATA
```

- Uses **every item** in the dataset.
- Creates `results/$RUN/items.csv` (the items) and `results/$RUN/dataset.yaml` (where the
  dataset is, so later steps find the images and videos).
- The item list needs `ID`, `modality` and `content` columns ([Dataset format](#dataset-format)).

**Data from somewhere else** (a web address, cloud storage, Hugging Face or an SQL database):
add it as a source (see [Datasets from anywhere](#datasets-from-anywhere), and the
[full example](#example-an-api-model-on-a-hugging-face-dataset)), then:

```bash
python evaluation/prepare.py --name $RUN --source my_source
```

Images and videos that are not on Ibex are downloaded once into a folder on Ibex, so the
model and the dashboard work as for an Ibex folder.

To try a smaller random sample first, add `--n`, for example 200 items:

```bash
python evaluation/prepare.py --name ${RUN}_test --n 200 --csv $CSV --root $DATA
```

<details>
<summary><b>All options</b></summary>

| Option | Meaning |
| --- | --- |
| `--name` | the results folder name (`$RUN`); required |
| `--n` | how many random items to take; leave it out to use every item |
| `--seed` | with `--n`: the same seed picks the same items again (default 11) |
| `--exclude` | `items.csv` files from earlier runs; their items are left out, so you only check new ones |
| `--source` | a source from `configs/sources.yaml` (see [Datasets from anywhere](#datasets-from-anywhere)) |
| `--csv` | the item list (`$CSV`): a path or an address; if left out, `all_labels_csv` from `configs/paths.yaml` |
| `--root` | where the images and videos are (`$DATA`): a folder or an address; if left out, `dataset_root` from `configs/paths.yaml` |
| `--cache` | the folder on Ibex for downloaded images and videos (default: `media_cache` in the source, else `results/$RUN/media`) |

If the dataset moves later, change `root:` in `results/$RUN/dataset.yaml`, or use
**Dataset location** (gear icon, bottom left) on the dashboard.

</details>

### 2. Run the model

This is a GPU job, so it goes in the queue. No environment is needed.

```bash
sbatch slurm/run_model.sh $RUN --limit 10     # quick test on the first 10 items
sbatch slurm/run_model.sh $RUN                # every item
```

Each `sbatch` prints a `JOB_ID`. To follow the job:

```bash
squeue -u $USER                               # R = running, PD = waiting for a GPU
tail -f results/logs/run_model_JOB_ID.out     # the log as it is written (Ctrl+C stops watching, not the job)
```

- **Creates** `results/$RUN/predictions/qwen.csv` (one answer per item) and, at the end of a
  full run, the AI summary for the dashboard (`results/$RUN/summary_qwen.md`).
- **Answers are saved as they arrive.** If the dashboard is open, it shows a progress bar and new
  flagged items appear in the review queue while the run is going.
- **If the job is cut off**, run the same `sbatch` line again: it carries on where it stopped.
- Needs one A100 80GB (the script asks for it). The first run downloads the model (about
  54 GB) into `/ibex/user/$USER/hf_cache`.

<details>
<summary><b>More options</b></summary>

- Write the AI summary again on its own: `sbatch slurm/summarise.sh $RUN`.
- Use another model for one run (its key in `configs/models.yaml`):
  `sbatch slurm/run_model.sh $RUN --model nemotron`.

</details>

**A model reached through an API** (`backend: api`, see
[Add a model reached through an API](#add-a-model-reached-through-an-api)) needs no GPU job. It
runs with one command, in the tools environment:

```bash
python detectors/run_model.py --name $RUN --model my_api_model --limit 10    # quick test
python detectors/run_model.py --name $RUN --model my_api_model               # every item
python evaluation/summarise.py --name $RUN --model my_api_model              # the AI summary
```

Leave the terminal open while it runs. If it stops (the window closes or the server cannot be
reached), run the same command again: finished items are kept.

**Or use the dashboard:** click **+ New run** in the top bar, fill in the form and click
**Start**. It prepares the data, runs the model and writes the AI summary, with the progress
shown on the page.

### 3. See the results

After the job has finished (tools environment):

```bash
python evaluation/report.py results/$RUN --notes 5
```

- **If `items.csv` has labels**: recall, precision, F1, false alarms, accuracy, reviewer
  workload, notes and errors, overall and per type.
- **Without labels** (a new dataset): how many items were violations, notes and clear, and
  the share sent to review.
- `--notes 5` also prints five example notes.

<details>
<summary><b>Optional: keep a record in MLflow</b></summary>

MLflow needs labels, since it logs the scores. `--run-tag` is any short label to find the
run later, for example the prompt version.

```bash
python evaluation/log_mlflow.py --results-dir results/$RUN --run-tag prompt_v3
python evaluation/log_mlflow.py --results-dir results/$RUN --traces     # also one trace per answer
sbatch slurm/mlflow_ui.sh                                               # then follow the instructions in its log
```

</details>

### 4. Review the flagged items

**On Ibex**, start the dashboard and open its log:

```bash
sbatch slurm/dashboard.sh
cat results/logs/dashboard_JOB_ID.out
```

**On your laptop**, open a new terminal and paste the `ssh` line from the log. Enter your
password and leave the window open (it shows nothing while it works). The line looks like
this, but copy yours: the numbers change every time.

```
ssh -N -L 8734:gpu212-14:8734 yourname@ilogin.ibex.kaust.edu.sa
```

**In your browser**, open the address from the log, for example `http://localhost:8734`.
Click **Data** and choose your run.

The dashboard stays up for 8 hours, or until `scancel JOB_ID`.

---

## The dashboard

- **Overview**: items screened, flagged, still to review and agreement with the model;
  flags by LC 2.7 category; review status; the **AI summary** of the dataset; and dataset
  facts.
- **Review queue**: each flagged item with its content (the evidence words highlighted), the
  model's answer and reasoning. The reviewer edits the category, score or reason if needed,
  then clicks **Approve** (prohibited) or **Reject** (false alarm). It saves straight away.
- **Download**: the review report as a PDF with charts, the decisions (CSV), and all figures (CSV).
- **Live progress**: while a model run is going, a progress bar shows how many items are checked,
  and new flagged items appear without reloading the page.
- **+ New run** (top bar): prepares a dataset and runs a model reached through an API, from the
  page: choose the data (default dataset, a saved source, or a path or web address), every item
  or a sample, and the model, then **Start**. Models on the Ibex GPU, like Qwen, still run with
  `sbatch slurm/run_model.sh $RUN`.

Full guide: [`dashboard/README.md`](dashboard/README.md).

---

## Changing things

<details>
<summary><b>Use another model</b></summary>

Any model that vLLM can run and that reads images and video can be used.

1. Add an entry to `configs/models.yaml`: a short key, a display name, a type and the Hugging
   Face ID. There is a commented example in the file.
2. Set `active_model:` to the new key, or pass `--model <key>` to `slurm/run_model.sh`.
3. Run step 2 again. The answers are saved as `predictions/<key>.csv` next to the others; the
   report and the dashboard pick them up automatically.

Check that the model fits on one A100 80GB and that the installed vLLM version supports it.
Compare it with the current model using `evaluation/report.py` on the same items.

</details>

### Add a model reached through an API

Any model reached through an API can be used: a model server on Ibex or elsewhere at KAUST, or
a provider. It needs only the API's address and a key, and no GPU job. The API must speak the
OpenAI-compatible chat format (vLLM, TGI, Ollama and most providers do). The same prompt, checks
and answer file are used, so the report and the dashboard work as for Qwen.

> **Data leaving Ibex:** with an outside provider, every item (text, images, video frames) is
> sent to that provider. Use an outside API only for datasets that are allowed to leave KAUST.

**1. Add the model** to `configs/models.yaml`: copy the commented `my_api_model` block at the
end of the file, remove the `#` signs, and fill in the values:

| Setting | What to put | Example |
| --- | --- | --- |
| `my_api_model` | a short key you choose; used in file names and in `--model` | `internal_vlm` |
| `backend` | always `api` for these models | `api` |
| `name`, `type` | shown on the dashboard | `Internal VLM`, `Vision-language model` |
| `model` | the model's name on the server | given by whoever runs the server or API |
| `base_url` | the API's address, ending in `/v1` | `https://models.internal/v1` |
| `api_key_env` | the **name** of the key in `secrets.env` (not the key itself) | `INTERNAL_API_KEY` |
| `concurrency` | items sent at the same time (optional, default 4) | `4` |
| `video_input` | `frames` (8 pictures per video, default) or `video_url` (the whole file), depending on what the server accepts | `frames` |

**2. Add the key** to your own `configs/secrets.env`, which is kept out of git:

```bash
cp configs/secrets.example.env configs/secrets.env
nano configs/secrets.env          # e.g. INTERNAL_API_KEY=your-real-key
```

**3. Run it** with `python detectors/run_model.py --name $RUN --model internal_vlm`
(see [step 2](#2-run-the-model)).

<details>
<summary><b>Change the rules</b></summary>

1. Edit the prompt: `detectors/prompts/lc27_prompt.txt`.
2. Update `taxonomy/policy.md` so the written rules match.
3. If the rule covers a whole dataset category, update `CATEGORY_RULES` in
   `evaluation/metrics.py`, so scoring follows the same rule.
4. Run the model again on the same items. The new answers carry a new `prompt_sha`.

Keep the `<<MODALITY>>` placeholder and the JSON answer format: the code relies on them.

</details>

<details>
<summary><b>Settings</b></summary>

**`configs/models.yaml`**: which model to use, and its settings.

```yaml
active_model: qwen        # the model every run uses, unless --model is given

common:                   # shared by every model
  temperature: 0          # same item -> same answer
  max_tokens: 1024        # room for reasoning and evidence
  seed: 42
  gpu_memory_utilization: 0.85
  max_model_len: 32768
  max_num_seqs: 32

qwen:
  backend: vllm                             # vllm = Ibex GPU job; api = reached through an API
  name: Qwen3.8-27B                         # shown on the dashboard
  type: Vision-language model               # shown under the name
  hf_id: Qwen/Qwen3.8-27B                   # Hugging Face ID
  chat_template_kwargs: {enable_thinking: false}
```

**`configs/paths.yaml`**: the default dataset folder and item list. Each results folder can
have its own in `dataset.yaml` (written by `prepare.py`); that one wins, so datasets in
different places work side by side.

**Job settings** (GPU, memory, time limit) are at the top of each `slurm/*.sh` file. Time
limits: model run 4 h (resumable), summary 30 min, dashboard 8 h, MLflow 2 h.

</details>

---

## Reference

### Setup in detail

Run once, on Ibex. The tools (preparing, scoring, dashboard) and the model need different
packages, so they use two separate environments.

```bash
module load python/3.12.1; unset PYTHONPATH
python -m venv /ibex/user/$USER/venvs/eval-tools          # tools environment
source /ibex/user/$USER/venvs/eval-tools/bin/activate
pip install -r requirements.txt
deactivate
python -m venv /ibex/user/$USER/venvs/vllm-cu12           # model environment (vLLM for CUDA 12.9)
source /ibex/user/$USER/venvs/vllm-cu12/bin/activate
pip install -r requirements-model.txt
deactivate
```

Then make your own `configs/paths.yaml`:

```bash
cp configs/paths.example.yaml configs/paths.yaml
nano configs/paths.yaml
```

```yaml
dataset_root: /path/to/dataset                        # the dataset folder: images/ and videos/ are under here
all_labels_csv: /path/to/dataset/all_labels.csv       # the item list, one row per item
```

`configs/paths.yaml` is **kept out of git**, so the real data location is never published.
Each person who clones the repo makes their own.

### Dataset format

The item list (`all_labels.csv`) has one row per item:

| Column | Required | Meaning |
| --- | --- | --- |
| `ID` | yes | unique ID |
| `modality` | yes | `text`, `image` or `video` |
| `content` | yes | the text itself, or the file path under the dataset folder |
| `label` | no | `not_good` (prohibited) or `good` (harmless); needed for scoring |
| `category` | no | the dataset's own category; used by the category rules |
| `source` | no | kept for reference |

Images: JPEG or PNG. Videos: any format vLLM can read (for example MP4 or MOV). On the
dashboard, `.mov` files may not play in the browser, so four frames are shown as well.

### Datasets from anywhere

Besides a folder on Ibex, a dataset can come from a web address, cloud storage (S3, Google
Cloud Storage, Azure), Hugging Face, or an SQL database. The item list can be CSV, Parquet,
JSON or JSON Lines.

**1. Install the optional packages** (tools environment, once):

```bash
pip install -r requirements-sources.txt
```

**2. Describe the source** in your own `configs/sources.yaml`, which is kept out of git:

```bash
cp configs/sources.example.yaml configs/sources.yaml
nano configs/sources.yaml          # remove the # signs of the example you need, fill in the CAPITALS
```

```yaml
my_source:                                    # a name you choose; used with --source
  items: s3://BUCKET/PATH/items.parquet       # the item list: https://..., s3://..., gs://..., az://..., hf://datasets/..., or a path
  media: s3://BUCKET/PATH/media/              # where the image and video paths in content point
  media_cache: /ibex/user/YOUR_USER/media/my_source   # where they are downloaded on Ibex
```

| Setting | What to put |
| --- | --- |
| `items` | the item list's address or path |
| `media` | where the images and videos are; leave it out if `content` holds full addresses, or for text only |
| `media_cache` | a folder on Ibex for the downloaded images and videos (needs space for all of them) |
| `columns` | only if your columns have other names, e.g. `{ID: item_id, modality: kind, content: path}` |
| `modality_values` | only if your types have other names, e.g. `{picture: image, clip: video}` |
| `fixed` | one value for every item, when there is no such column, e.g. `{modality: text}` |
| `values` | other values to translate, e.g. labels for scoring: `{label: {"1": not_good, "0": good}}` |
| `type: sql`, `connection_env`, `query` | for an SQL database instead of `items` (see the example file) |

**3. Put keys and passwords** in `configs/secrets.env` (see `configs/secrets.example.env`), for
example `MY_DB_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE`, `AWS_ACCESS_KEY_ID`, or
`HF_TOKEN`. They never go in `sources.yaml`.

**4. Prepare the run:** `python evaluation/prepare.py --name $RUN --source my_source`.
The rest of the pipeline is the same. For a quick one-off, `--csv` and `--root` also take
addresses directly, for example `--csv https://HOST/PATH/items.csv --root https://HOST/PATH/media/`.

**What a dataset needs**

- **content**: the text itself; or, for an image or video, a file path, a full address, or the
  picture stored inside the file (as on many Hugging Face datasets: map that column to `content`).
- **modality**: `text`, `image` or `video` for each item. No such column? Use `fixed`, e.g.
  `fixed: {modality: text}` for a dataset that is all text.
- **ID**: optional. Without one, items are numbered `row_0`, `row_1`, ...
- **label**: optional, only for scoring (`not_good` or `good`; translate others with `values`).

### Example: an API model on a Hugging Face dataset

From start to finish. Fill in the CAPITALS with your own values.

**1. Add the model** (in VS Code on your Mac, then push and `git pull` on Ibex). In
`configs/models.yaml`, remove the `#` signs of the `my_api_model` block at the end and fill it in:

```yaml
my_api_model:
  backend: api
  name: MODEL_DISPLAY_NAME
  type: Vision-language model
  model: MODEL_ID                 # the model's name at the API
  base_url: API_ADDRESS           # ends in /v1
  api_key_env: MY_API_KEY
```

**2. Find the data file** on the dataset's Hugging Face page: **Files and versions**, then the
data file (often `.parquet`, in a `data/` folder). Its address is
`hf://datasets/ORG/DATASET_NAME/PATH/FILE.parquet`. Open the **Dataset viewer** to see the
column names.

**3. Add the source** (on Ibex; this file stays private):

```bash
cp configs/sources.example.yaml configs/sources.yaml
nano configs/sources.yaml
```

```yaml
my_hf:
  items: hf://datasets/ORG/DATASET_NAME/PATH/FILE.parquet
  columns: {content: THEIR_TEXT_OR_IMAGE_COLUMN}        # add ID: and modality: if they have them
  fixed: {modality: text}                               # if every item is the same type
  media_cache: /ibex/user/YOUR_USER/media/my_hf         # only for images or videos
```

**4. Add the keys** (on Ibex):

```bash
cp configs/secrets.example.env configs/secrets.env
nano configs/secrets.env          # MY_API_KEY=your-real-key, and HF_TOKEN=... for a private dataset
```

**5. Install the extra packages** (on Ibex, once, tools environment):

```bash
pip install -r requirements-sources.txt
```

**6. Run it.** On the dashboard: **+ New run** → name → **A saved source** → `my_hf` → your model
→ **Start**. Or in the terminal on Ibex (tools environment), first on 20 items:

```bash
python evaluation/prepare.py --name hf_test --source my_hf --n 20
python detectors/run_model.py --name hf_test --model my_api_model
python evaluation/summarise.py --name hf_test --model my_api_model
```

Then open the dashboard and choose `hf_test` under **Data**.

<details>
<summary><b>Output files</b></summary>

Everything for one run is in `results/$RUN/`:

```
results/my_run/
  items.csv                  the items (step 1)
  dataset.yaml               where the dataset is: item list and folder (step 1)
  predictions/qwen.csv       the model's answers (step 2)
  predictions/qwen.progress.json   how far the run is (for the dashboard's progress bar)
  summary_qwen.md            the AI summary of the dataset (step 2)
  reviews/decisions.csv      the reviewers' decisions (dashboard)
```

**`predictions/<model>.csv`**: one row per item.

| Column | Meaning |
| --- | --- |
| `ID`, `modality` | the item |
| `verdict`, `flagged`, `lc_item`, `score`, `reason`, `note` | the model's answer |
| `reasoning`, `evidence` | the model's steps and evidence, as JSON lists |
| `raw_output` | the model's full text, before checking |
| `error` | why an answer could not be used (empty if fine) |
| `seconds` | time per item |
| `model_id`, `vllm_version`, `prompt_sha` | which model, which vLLM, which prompt version |

**`reviews/decisions.csv`**: one row per decision; the latest row for an item counts.

| Column | Meaning |
| --- | --- |
| `ID`, `model` | the item, and which model's answer was reviewed |
| `decision` | `approve` (prohibited) or `reject` (false alarm) |
| `model_lc_item`, `reviewed_lc_item` | category: the model's, and the reviewer's |
| `model_score`, `reviewed_score` | score: the model's, and the reviewer's |
| `model_reason`, `reviewed_reason` | reason: the model's, and the reviewer's |
| `edited` | `yes` if the reviewer changed the category, score or reason |
| `comment` | optional |
| `time_utc` | when it was saved |

</details>

<details>
<summary><b>How results are measured</b></summary>

Only when the dataset has labels (`not_good` = prohibited, `good` = harmless).

| Measure | Formula |
| --- | --- |
| Recall | prohibited items found ÷ all prohibited items |
| Precision | correct flags ÷ all flags |
| F1 | 2 × precision × recall ÷ (precision + recall) |
| False alarm rate | harmless items flagged ÷ all harmless items |
| Accuracy | correct answers ÷ all items |
| Reviewer workload | items sent to a reviewer (violations and notes) ÷ all items |
| Errors | items with no usable answer (counted separately, not scored) |

- Only a `violation` counts as finding a prohibited item. A `note` goes to the reviewer but
  is not counted as a find.
- **Recall is the main measure**: a missed item is the costly error, and every flag is checked
  by a person anyway.
- **Category rules** (`CATEGORY_RULES` in `evaluation/metrics.py`) apply the agreed rules to
  whole dataset categories when scoring; for example, maps are harmless and all drones are
  prohibited. The dataset file itself is never changed.
- **Agreement** (on the dashboard): the reviewer approved a violation, or rejected a note.

</details>

<details>
<summary><b>Project layout</b></summary>

```
configs/
  paths.example.yaml    example of paths.yaml (your own copy stays out of git)
  sources.example.yaml  example of sources.yaml: datasets that are not on Ibex (your own copy stays out of git)
  secrets.example.env   example of secrets.env: API keys and passwords (your own copy stays out of git)
  models.yaml           which model to use, and its settings
detectors/
  run_model.py          runs the model on the items, checks and saves the answers
  backends.py           how a model is reached: Ibex GPU (vllm) or an API (api)
  prompts/
    lc27_prompt.txt     the instructions given to the model
evaluation/
  prepare.py            step 1: the items to check and where the dataset is
  sources.py            reads datasets from anywhere (web, cloud, Hugging Face, SQL)
  report.py             step 3: prints the results
  metrics.py            scoring against labels, and the category rules
  dataset_facts.py      dataset statistics for the dashboard and the AI summary
  summarise.py          writes the AI summary
  dataset_info.py       reads and writes each run's dataset.yaml
  log_mlflow.py         optional: a record of each run in MLflow
dashboard/
  server.py             the review dashboard (web server)
  static/               the dashboard page (HTML, CSS, JS)
  README.md             how to use the dashboard
slurm/
  run_model.sh          GPU job: runs the model, then writes the AI summary
  summarise.sh          GPU job: writes the AI summary only
  dashboard.sh          starts the review dashboard
  mlflow_ui.sh          starts the MLflow page
taxonomy/
  policy.md             the agreed LC 2.7 rules
results/                one folder per run (not in git)
  logs/                 job logs
requirements.txt        tools environment
requirements-model.txt  model environment
requirements-sources.txt  optional: reading datasets that are not on Ibex
```

</details>

---

## Troubleshooting

| What you see | What to do |
| --- | --- |
| No log file after `sbatch` | Run `mkdir -p results/logs` and submit again. |
| `echo $DATA` prints nothing | `configs/paths.yaml` is missing: see [Setup in detail](#setup-in-detail). |
| `CUDA out of memory`, or the model does not load | Check the `nvidia-smi` line in the log shows an 80GB A100. |
| `unknown model '<key>'` | The key must be an entry in `configs/models.yaml`. |
| Many answers have an `error` | Look at `raw_output` for those rows; the model may need more `max_tokens`. |
| The job stopped part-way | Submit the same command again; finished items are skipped. |
| `... was made by an older version (different columns)` | The answers file is from before reasoning and evidence were added. Use a new `RUN` name. |
| `dataset folder not found` | Fix `root:` in `results/$RUN/dataset.yaml`. |
| Dashboard: "No results found" | Start the job from the repo folder, and check `results/$RUN/items.csv` and `predictions/` exist. |
| Dashboard: "Image not found", or a warning in the Data list | The dataset moved: fix it in Dataset location (gear icon), or `root:` in `results/$RUN/dataset.yaml`. |
| Dashboard looks old after an update | Reload with Cmd + Shift + R (Ctrl + Shift + R on Windows). |
| The browser cannot connect | Check the `ssh` window is still open on your laptop and the job is still running (`squeue -u $USER`). |
| `API key ... not found` | Add the key to `configs/secrets.env` under the name in `api_key_env`. |
| `Stopped: the model server cannot be reached` | Check `base_url` and that the server is up, then run the same command again. |
| Dashboard: "has not updated for over 15 minutes" | The run stopped (job ended, or the terminal closed). Run the same command again. |
| `... needs the package ...` when preparing | Install the optional packages: `pip install -r requirements-sources.txt`. |
| `database connection ... not found` | Add the connection to `configs/secrets.env` under the name in `connection_env`. |
| Some images or videos "could not be downloaded" | Check the address in `media:` and the keys in `secrets.env`; they show as missing on the dashboard. Running `prepare.py` again downloads only what is missing. |
| MLflow: `No module named '_sqlite3'` | Install the tools requirements (`pysqlite3-binary`). |

---

## FAQ

<details>
<summary><b>Is the model trained on our data?</b></summary>

No. It is used as it is, with a fixed prompt. The code around it feeds it the content,
checks and records its answers, and sends flagged items to a person.

</details>

<details>
<summary><b>Why does a person review every flag?</b></summary>

About 1 in 5 of the model's violation flags are not prohibited, and notes need a human
decision. The dashboard also records when the reviewer corrected the model.

</details>

<details>
<summary><b>Does any data leave Ibex?</b></summary>

Not unless you choose it. Qwen runs on an Ibex GPU, and the dashboard runs on an Ibex node
opened through an SSH tunnel. Data leaves Ibex only if you use an `api` model at an outside
provider. `results/`, `configs/paths.yaml`, `configs/sources.yaml` and `configs/secrets.env` are
not in git.

</details>

<details>
<summary><b>Why temperature 0?</b></summary>

So the same item always gets the same answer, which makes runs repeatable and comparable.

</details>
