# Election Insight Portal

MLAs and MPs create their own account with their full name (picked from matching winners), email and password. The account
is active straight away and each representative sees **only their own** election records (and, for MLAs, their 2027
forecast). One person can have only one account.

```
web/
  backend/    Python FastAPI + SQLite (app.db)  -> runs on http://localhost:8000
  frontend/   Next.js website                   -> runs on http://localhost:3000  (open this one)
```

The website sends every `/api/...` request to the backend, so the sign-in cookie stays on one address.

## Quick start (one command)

From the project folder (one level up): run `python main.py`, open **http://localhost:3000**, sign in as **superadmin**.

`main.py` installs what is missing, re-runs the model only when the data changed, imports the results, builds the
website when its code changed, starts the API (port 8000) and the website (port 3000), and stops both on Ctrl+C.
If a port is busy it says which one; use `--backend-port` / `--frontend-port` to pick others.
The sections below are the same steps by hand.

### What the super admin sees
- **Overview** (`/admin`): total seats, states, toss-up seats, sitting MLAs predicted to win, the party with the most
  expected seats, the closest seat, seats by party (last election vs 2027, per state, CSV), model back-test accuracy,
  recent sign-ups and sign-ins, forecast confidence, seats holding vs changing party, sitting MLAs by state.
  Light theme by default; the Light / Dark switch is saved in the browser.
- **Seat Predictions** (`/admin/seats`): all seats with search, filters, sorting, paging and CSV download; a row opens
  that MLA's dashboard.
- **States**, **Accounts**, **Activity log**, **Settings**.
- **Select MLA** (top bar): search by name, constituency or user ID, or pick a state and constituency; the last 5 viewed
  are listed first. It opens `/admin/mla/<person_id>`: that MLA's full dashboard, read-only, with a "Viewing as admin"
  banner. Every such view is written to the activity log. MLAs never see the picker, and `/api/me/*` still reads the
  person only from the MLA's own session.

Every number on the overview comes from `prediction/predictions_2027.xlsx` and `prediction/model/model_results.xlsx`
(re-read when they change). All `/api/admin/*` need the superadmin session (MLA: 403, logged out: 401).

---

## 1. Install (first time only)

You need **Python 3.11 or newer** and **Node.js 20 or newer**.
Check in a terminal: `python --version` (Mac: `python3 --version`) and `node --version`.

If you start the portal by hand, run the prediction pipeline once first in the project folder (`python main.py --no-server`).
It creates `prediction/predictions_2027.xlsx` and `prediction/model/model_results.xlsx`, which the import needs.

### Backend

**Windows (PowerShell or Command Prompt)**
```
cd web\backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
```

**Mac / Linux**
```
cd web/backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Now open `web/backend/.env` and replace `SECRET_KEY=change-me` with a long random value. This command prints one:
```
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

### Frontend
```
cd web/frontend
npm install
```

---

## 2. Import the data (backend terminal, venv active)
```
python import_data.py
```
It prints the counts: about **2,538 MLAs**, their elections, current seats, 2027 forecasts, 3,797 seat contests
(turnout and votes per party), the forecast factors and the real model accuracy.
Run it again whenever the data changes. Accounts and passwords are kept. It needs `prediction/predictions_2027.xlsx`
with the **Factors** sheet: run `python main.py --no-server` in the project folder first if it is missing.

## 3. Create the super admin (once)
```
python create_admin.py
```
This makes the super admin (username `superadmin`) and prints its password once, also saved in
`web/backend/private/superadmin_login.txt`. Store it safely, then delete that file.
Lost it? Run `python reset_superadmin.py` and type a new one (hidden, twice).

MLA/MP accounts are **not** created in advance: people sign up on the website (step 6).
Running `import_data.py` on an older database removes the old pre-created accounts automatically.

## 4. Start the backend (keep this terminal open)
```
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## 5. Start the website (second terminal)
```
cd web/frontend
npm run build
npm start
```
(For development with live reload use `npm run dev` instead.)

## 6. Try it: create an account, sign in
Open **http://localhost:3000**.

**A. Create an account** (CREATE ACCOUNT tab): three things, **Full name → Email → Password**.
1. **Full name**: start typing, e.g. `Digamber Kamath`. Matching MLAs and MPs appear below with their state, seat,
   party and the years they won, e.g. "Digambar Kamat · MLA · Goa · 31. Margao · INC · won 2002, 2005 …".
   Spelling differences (Kamath/Kamat, Laximikant/Laxmikant, Chima/Cheema), any word order ("Parsekar Laxmikant")
   and extra words ("Dr", "Yogi") are fine. **Pick your name** from the list: several people share a name (common in
   Uttar Pradesh), and picking makes sure you get your own dashboard. A green "Linked to …" line confirms the pick.
   Someone who already has an account shows "Account exists" and cannot be picked.
2. Email address, and a password with at least 8 characters, a letter and a number (twice).
3. Click **Create Account & Access Dashboard**: you land on your own dashboard straight away, with the note
   "Welcome! Next time sign in with your email and password."

The server checks the pick again: the typed name must match the chosen person. Without a pick it accepts only a
name that matches exactly one person exactly; otherwise it asks you to choose from the list. Role, state and seat
come from the election results, never from the browser.

**B. Sign in next time** (SIGN IN tab): your email (or the username made from your name, e.g. `digambar.kamat`)
and your password. "Remember this device" keeps you signed in for 30 days.

**C. Super admin** (`superadmin` on the same SIGN IN tab) sees **Accounts** (name, role, seat, email, created,
last sign-in) with **View dashboard** (read-only), **Reset password** (temporary password shown once; it must be
changed at the next sign-in), **Disable/Enable** and **Delete** (frees that person, so the real representative can
sign up). **Activity log** lists every sign-up, sign-in, reset, disable, enable and delete.

MPs work the same way (Punjab Lok Sabha members for now).

## Security, in short
- Every data endpoint reads the person **only from the session**. No endpoint takes a person or user id from the browser.
  Disabled accounts cannot sign in; one person can have only one account.
- Passwords are hashed with **argon2id**. Session tokens are random, stored hashed, and sent in an HttpOnly cookie
  (SameSite=Lax; Secure when `COOKIE_SECURE=true`). Sessions last 8 hours, or 30 days with "Remember this device".
- Every POST needs a signed **CSRF token**, and requests from other websites are refused.
- After **5 wrong passwords in 15 minutes**, that account and that IP address are locked for 15 minutes.
  Every failure shows the same message ("Email/username or password is incorrect").
- At most **5 sign-ups per hour per IP address**. The name search returns public election facts only (never an
  email or username) and allows 600 searches per hour per IP address. The super admin has a separate session cookie; only it can reach `/api/admin/*`.
- Secrets live only in `.env` (see `.env.example`).

## Production notes
- Serve the site over **HTTPS** and set `COOKIE_SECURE=true`.
- Set `ALLOWED_ORIGINS` to your real domain.
- Keep the backend reachable only from the Next.js server (it listens on 127.0.0.1 by default).
- Back up `app.db` (never commit it). Only the super admin can see other accounts; everyone else gets 403 on every admin endpoint.

## Useful commands (frontend)
Screenshots (Playwright, 1344×756, saved to your Downloads folder). They sign up and sign in for real, so run them
against a **copy** of the database, not the real one:
- `npm run screenshots -- v8 <EMAIL> <PASSWORD> ["FULL NAME"] ["ANOTHER NAME"]`: types a full name, picks it, signs up,
  opens the dashboard, logs out and signs in again with the email: v8-suggestions.png, v8-create-account.png,
  v8-dashboard.png, v8-mobile.png
- `npm run screenshots -- admin superadmin <PASSWORD>`: admin-accounts.png
- `npm run screenshots -- dashboard <USERNAME> <PASSWORD>`: mla-dashboard.png
- `npm run screenshots -- v7 <EMAIL_OR_USERNAME> <PASSWORD>`: v7-dashboard-1920/1536/1366.png, prints the KPI and panel
  sizes (all equal) and checks that the sync time moves on by itself
- `npm run screenshots -- v3`: v3-create-account.png, v3-sign-in.png, v3-mobile.png (compare with `design/login-reference-v3.png`)

## The dashboard
Built only from the database for the person in the session (`GET /api/me/dashboard`); nothing on it is written into
the page code:
- **Layout**: four equal KPI cards, then eight equal panels: 4 x 2 on one screen from 1700 x 940 up, 2 per row on
  laptops (the page scrolls), 1 per row on phones.
- **KPIs** (numbers count up): last vote share and change, seat forecast (Likely / Leaning / Toss-up by the lead over
  the strongest rival), constituency with district and registered voters, career record.
- **Panels**: state map (party that won each seat; your seat outlined in gold; "Table" shows the same data), party
  comparison (your party by name, then Competitor A/B/C and Others: last result vs forecast chance), forecast race in
  your seat (donut), your vote share by election, turnout in your seat, what drives your forecast, election history,
  profile & benchmarks. Missing values show "Not available". No other candidate is named anywhere.
- **Auto-sync**: an open dashboard re-reads the database every `DASHBOARD_REFRESH_SECONDS` (default 60) and when the
  tab comes back into view, and shows the last sync time; the button next to it refreshes at once. A re-import
  (`python import_data.py`) therefore shows up without reloading the page.
- **Where the values come from**:
  - forecast year, test year and the Toss-up / Leaning / Likely bands: the model writes them to the Model_Info sheet
    of `predictions_<year>.xlsx` (set in `main.py`: `YEAR`, `TESTS`, `CONFIDENCE_BANDS`); the source line comes from the
    Source column of the results
  - factor wording: `main.py` (sheet Factors, column explanation)
  - states and MP states: the seats in the database
  - party colours: `backend/app/party_colours.json`
  - refresh interval: `.env` (see `.env.example`)
  - map: `frontend/public/maps/<state>.geojson`, matched to seats live (all 690 seats match)
- **Factors**: logistic-regression states (Goa, Uttarakhand) use coefficient x scaled value; gradient-boosting states
  use the change in log-odds when the factor is set to its training average.
- Punjab MPs get the same page from Lok Sabha data (no map or forecast). The admin's "View dashboard" is read-only.

## About the numbers
The 2027 forecast is a **model estimate, not a result**. The tested accuracy on the page is the real share of
2022 seats the model called correctly when it was trained only on earlier elections: 41.0% overall, between
35.2% (Uttar Pradesh) and 67.1% (Uttarakhand). Forecasts exist only for the likely contenders of each seat.
