# MLA prediction project (Goa, Manipur, Punjab, Uttarakhand, Uttar Pradesh)

Predicts who will win each assembly seat, using every election from 2000 to 2026.

## Run it

```
python main.py
```
Run `python main.py`, open **http://localhost:3000** (Mac: `python3 main.py`).

The site has three screens:

1. **Public predictions** at `/` (no login): 2027 seat forecasts, seats by party, closest seats, sitting MLAs at risk,
   by-elections, model accuracy; plus Seat Predictions (all 690 seats, CSV), States and About the Model.
2. **Sign in / Create account** at `/signin`: MLAs and MPs pick their state, seat and name; the super admin signs in here too.
3. **My dashboard** at `/dashboard`: an MLA's own results and 2027 forecast (only their own data).
   The super admin lands on `/admin/overview` and can open any MLA's dashboard.
You need Python 3.11+ and Node.js 20+. Press Ctrl+C in the terminal to stop both servers.

`main.py` does everything in order and skips what is already up to date:

1. Checks the Python packages (`requirements.txt` in `.venv`, `web/backend/requirements.txt` in `web/backend/.venv`)
   and the website packages (`web/frontend/node_modules`), and installs only what is missing.
   The first time it also creates `web/backend/.env` with a random `SECRET_KEY`.
2. Runs the model steps whose outputs are missing or older than the data file, the candidate list or the config:
   prepare → train → predict.
3. Imports the data and predictions into the web database (skipped when nothing changed). The first time it also
   creates the super admin and prints its password once (also saved in `web/backend/private/superadmin_login.txt`).
4. Stops any old servers of this project on ports 8000 and 3000, clears `web/frontend/.next` and builds the website
   fresh, starts the backend (port 8000) and the website (port 3000), waits until both answer, opens the browser and
   prints "Open http://localhost:3000".

If another program (not this portal) uses port 8000 or 3000, it says so and stops: close it, or pick other ports.

| Option | What it does |
|---|---|
| `--rebuild` | run every model step again, even if the outputs are up to date |
| `--dry-run` | show which model steps would run; install, train and start nothing |
| `--no-server` | prepare everything (model, database) but do not start the servers |
| `--no-browser` | do not open the browser |
| `--backend-port N`, `--frontend-port N` | other ports (default 8000 and 3000) |

The steps can also be run one by one (from the project folder, with the `.venv` Python):

| Command | Does | Writes |
|---|---|---|
| `python -m mla_predict prepare` | reads the Excel file, cleans it, builds the model features | `outputs/cache/prepared.pkl` |
| `python -m mla_predict train` | back-tests every model and baseline, chooses one, saves it with its checksum | `outputs/model/` |
| `python -m mla_predict predict` | forecasts every seat, simulates each state, what-if swings | `outputs/predictions_<year>.xlsx` |
| `python -m mla_predict report` | prints the model comparison table | (screen) |

## Folder

```
mla_prediction/
  data/Elections_Master_5_States_2000_2026.xlsx   <- the dataset
  config/model.yaml       EVERY model setting: paths, test years, features, models, search spaces, thresholds
  main.py                 one command: packages, model, database, both servers
  mla_predict/            the model package (config, data, features, models, evaluate, predict, pipeline, cli)
  outputs/                everything the model creates (paths set in config/model.yaml)
    predictions_<year>.xlsx <- the forecast (also the .csv and best_prediction_per_state_<year>.csv)
    model/                  model_comparison.xlsx/.json, best_model.joblib (+ .json metadata, .sha256), model_results.xlsx
    cache/                  prepared data
  web/                    the portal (backend + website), see web/README.md
```

## How the model works and how to run the checks

**Data.** One row = one candidate in one contest; target = won (1) or lost (0). NOTA and contests
flagged in the source are dropped. Election years, the forecast year (latest general election + one
cycle) and the named parties (a party is named in a state once it has won `party_grouping.min_seats`
seats in an earlier general election there; all others are OTHER) come from the data, not the code.

**Features (no leakage).** Every feature is built from contests strictly before that election's date:
the candidate's past contests, wins, last vote share and place, years since first contest, party
switches and seat moves; the seat's previous holder, how often it changed party, the holder's streak,
last margin and turnout; the party's state vote and seat share at the last general election, its
change since the one before (momentum), its vote share in the same district; how often the state
re-elects its largest party, how many seats that party kept last time and how many terms in a row it
has been the largest party (anti-incumbency).

Engineered on top of those:
- **By-election swing**: the party's average vote-share change in the state's by-elections held since
  the last general election (the only real evidence of mood between two general elections).
- **Projected vote share**: the party's share in the seat last time moved by that by-election swing
  (independents: their own last share if they stood in the seat before).
- **Gap to the strongest rival**: last vote share, party seat/district/state share and projected share,
  each minus the best value among the other candidates in the same seat (a seat is won against rivals).

All of them use only earlier contests, so they are built the same way for the forecast election.

**Models and honest testing.** Logistic regression (pooled, and the previous one-model-per-state),
random forest, XGBoost classifier, XGBoost ranker (ranks candidates within each seat),
HistGradientBoosting and a neural network (multi-layer perceptron, 2-3 hidden layers, early stopping),
all with fixed seeds. Rolling back-tests: train on earlier general elections
only, test on 2012, 2017 and 2022 (from config). Settings are tuned by random search on the latest
*training* election, never the test election; Platt or isotonic calibration is chosen there too, and
chances are normalised to 100% in every seat. Baselines "sitting MLA wins" and "party that held the
seat wins" are in the same table. The model with the best average seat accuracy (ties: log loss) is
chosen; if nothing beats the current model, it is kept.

Latest result (average seat accuracy over the 2012, 2017 and 2022 back-tests): random forest 47.0%
(chosen), XGBoost ranker 45.2%, HistGradientBoosting 43.2%, neural network 36.1%; the "sitting MLA
wins" baseline gets 40.4%. The neural network is kept in the comparison but loses to the tree models on
this small tabular data set, so it is not used.

`python main.py` prints the comparison table every run (and saves it in `outputs/model/`); the
website shows it on **About the Model**. Run one step on its own with
`python -m mla_predict prepare|train|predict|report` (`--help` for details).

The saved model is loaded only from the outputs folder and only when its SHA-256 matches
`best_model.joblib.sha256` (pickle files can run code if replaced).

**Checks** (`pip install -r requirements-dev.txt` into `.venv` first):

```
.venv/Scripts/python -m ruff check . && .venv/Scripts/python -m ruff format --check mla_predict
.venv/Scripts/python -m mypy                      # strict on mla_predict/
.venv/Scripts/python -m bandit -r mla_predict web/backend/app -ll
.venv/Scripts/python -m pip_audit -r requirements.txt -r web/backend/requirements.txt
cd web/frontend && npm audit && npm run build
pre-commit install                                # ruff, mypy, whitespace, large files, detect-secrets
```

## predictions_2027.xlsx

- **Seat_Predictions** – predicted MLA, party, chance %, runner-up, and Confidence
  (Likely / Leaning / Toss-up).
- **Party_Seat_Totals** – `Predicted_Seats` counts seats where the party's candidate is first;
  `Expected_Seats` adds up the chances and is the more realistic total.
- **All_Contenders** – every contender with their chance.

## Use the real 2027 candidate list (much better)

Without a list, each seat's contenders are the top 3 of 2022 plus later by-elections, each with the
party they last stood for. **Party switches after 2022 are not known** (for example, MLAs who changed
party). When parties announce candidates, create the file named in `paths.candidates_file` (default `data/candidates_next.csv`):

```
State,Constituency_No,Candidate,Party,Sex,Age
Punjab,1,Example Name,AAP,M,45
```

(`Sex` and `Age` can be left blank.) Use the seat numbers of the 2022 election and the party codes in
the data (AAP, INC, BJP, SAD, SP, BSP, ...). Then run `python main.py` again: it notices the new file and re-runs the model.

## How to make it better

1. Add the **2024 Lok Sabha results by assembly segment** (from ECI / Lok Dhaba): how each party did in
   every assembly seat in the latest national vote is the best available measure of the current mood.
2. Add opinion polls (state vote share per party) as a feature for 2027.
3. Add candidate details from affidavits (myneta.info): assets, criminal cases, education.
