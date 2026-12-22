"""
MLA prediction portal - one command does everything:

    python main.py                 (Mac: python3 main.py)

  1. Checks the Python packages and the website's node_modules, installs only what is missing
       model   -> .venv              (requirements.txt)
       backend -> web/backend/.venv  (web/backend/requirements.txt)
  2. Runs the model steps (python -m mla_predict, settings in config/model.yaml) only when their outputs are
     missing or older than the data file or the config: prepare, train (back-tests every model and picks the
     best), predict; then prints the model comparison table
  3. Imports the data and predictions into the web database (skipped when nothing changed)
  4. Starts the backend (port 8000) and the website (port 3000), opens the browser
  5. Ctrl+C stops both

Options:
  --rebuild            run every model step again, even if the outputs are up to date
  --dry-run            show what would run (no installs, no model steps, no servers)
  --no-server          prepare everything, but do not start the servers
  --no-browser         do not open the browser
  --backend-port N     default 8000
  --frontend-port N    default 3000

Only the standard library is used here, so any Python 3.11+ can start it.
"""

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONFIG_FILE = ROOT / "config" / "model.yaml"
BACKEND = ROOT / "web" / "backend"
FRONTEND = ROOT / "web" / "frontend"
WINDOWS = os.name == "nt"


def say(msg=""):
    print(msg, flush=True)


def fail(msg):
    say(f"\nERROR: {msg}")
    sys.exit(1)


def model_paths(py: Path) -> dict[str, Path]:
    """Output paths from the model's config (python -m mla_predict paths), so nothing is written twice."""
    out = subprocess.run(
        [str(py), "-m", "mla_predict", "paths", "--log-level", "ERROR"], cwd=ROOT, capture_output=True, text=True
    )
    if out.returncode != 0:
        fail(f"The model configuration is invalid:\n{out.stderr.strip()}")
    return {k: Path(v) for k, v in json.loads(out.stdout).items()}


def newest_predictions(paths: dict[str, Path]) -> Path | None:
    files = sorted(paths["output_dir"].glob("predictions_*.xlsx"), key=lambda f: f.stat().st_mtime)
    return files[-1] if files else None


# ------------------------------------------------------------------ 0. one run at a time
LOCK_FILE = ROOT / ".main.lock"


def _alive(pid: int) -> bool:
    """Is this process still running? (never sends a signal: os.kill(pid, 0) would end the process on Windows)."""
    if pid <= 0:
        return False
    if WINDOWS:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        code = ctypes.c_ulong()
        ok = kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
        kernel32.CloseHandle(handle)
        return bool(ok) and code.value == 259  # STILL_ACTIVE
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def take_run_lock():
    """Two runs at once stop each other's servers and builds, so a second python main.py stops with a message."""
    try:
        other = int(LOCK_FILE.read_text().split()[0])
    except (OSError, ValueError, IndexError):
        other = 0
    if other and other != os.getpid() and _alive(other):
        fail(
            f"python main.py is already running (process {other}). Stop it first (Ctrl+C in its window), "
            "then run it again. Two runs at once stop each other's website build and servers."
        )
    LOCK_FILE.write_text(f"{os.getpid()}\n")


def release_run_lock():
    try:
        if LOCK_FILE.read_text().split()[0] == str(os.getpid()):
            LOCK_FILE.unlink()
    except (OSError, IndexError):
        pass


# ------------------------------------------------------------------ 1. packages
def venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if WINDOWS else "bin/python")


def requirement_names(req: Path) -> list[str]:
    names = []
    for line in req.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            names.append(re.split(r"[\s\[<>=!~;]", line, maxsplit=1)[0])  # "uvicorn[standard]>=0.30" -> "uvicorn"
    return names


_CHECK = (
    "import json, sys\nfrom importlib.metadata import version, PackageNotFoundError\nmissing = []\n"
    "for n in json.loads(sys.argv[1]):\n    try:\n        version(n)\n    except PackageNotFoundError:\n"
    "        missing.append(n)\nprint(json.dumps(missing))"
)


def ensure_python_env(label: str, venv: Path, req: Path) -> Path:
    """Create the virtual environment if needed and install the packages it is missing."""
    py = venv_python(venv)
    if not py.exists():
        say(f"Creating the {label} environment ({venv.relative_to(ROOT)}) ...")
        subprocess.run([sys.executable, "-m", "venv", str(venv)], check=True)
    out = subprocess.run([str(py), "-c", _CHECK, json.dumps(requirement_names(req))], capture_output=True, text=True)
    if out.returncode != 0:
        fail(f"Could not run {py}:\n{out.stderr.strip()}")
    missing = json.loads(out.stdout)
    if missing:
        say(f"Installing missing {label} packages: {', '.join(missing)}")
        if subprocess.run([str(py), "-m", "pip", "install", "-r", str(req)]).returncode != 0:
            fail(f"pip could not install {req.relative_to(ROOT)}. Check the internet connection and try again.")
    else:
        say(f"{label.capitalize()} packages: all installed")
    return py


def ensure_node_modules():
    node, npm = shutil.which("node"), shutil.which("npm")
    if not node or not npm:
        fail("Node.js is not installed (or not on PATH). Install Node.js 20 or newer from https://nodejs.org and try again.")
    pkg = json.loads((FRONTEND / "package.json").read_text(encoding="utf-8"))
    deps = list(pkg.get("dependencies", {})) + list(pkg.get("devDependencies", {}))
    missing = [d for d in deps if not (FRONTEND / "node_modules" / d / "package.json").exists()]
    if missing:
        say(f"Installing missing website packages ({len(missing)}): {', '.join(missing[:6])}{' ...' if len(missing) > 6 else ''}")
        if subprocess.run([npm, "install"], cwd=FRONTEND).returncode != 0:
            fail("npm install failed in web/frontend (see the messages above).")
    else:
        say("Website packages: all installed")
    return node


def ensure_backend_env_file():
    """First run: make web/backend/.env from .env.example with a new random SECRET_KEY."""
    env = BACKEND / ".env"
    if env.exists():
        return
    text = (BACKEND / ".env.example").read_text(encoding="utf-8")
    env.write_text(text.replace("SECRET_KEY=change-me", f"SECRET_KEY={secrets.token_urlsafe(48)}"), encoding="utf-8")
    say("Created web/backend/.env with a new random SECRET_KEY")


# ------------------------------------------------------------------ 2. model steps
def model_steps(paths: dict[str, Path]) -> list[tuple[str, list[Path]]]:
    pred = newest_predictions(paths)
    return [
        ("prepare", [paths["prepared"]]),
        ("train", [paths["comparison_json"], paths["best_model"], paths["best_model_sha256"], paths["model_results_xlsx"]]),
        ("predict", [pred] if pred else [paths["output_dir"] / "predictions_(missing).xlsx"]),
    ]


def out_of_date(outputs: list[Path], data_time: float) -> str | None:
    for f in outputs:
        if not f.exists():
            return f"{f.relative_to(ROOT) if f.is_relative_to(ROOT) else f} is missing"
        if f.stat().st_mtime < data_time:
            return f"{f.relative_to(ROOT) if f.is_relative_to(ROOT) else f} is older than the data file or config"
    return None


def run_model(py: Path, paths: dict[str, Path], rebuild: bool, dry_run: bool = False):
    data_file = paths["data_file"]
    if not data_file.exists():
        fail(f"The data file is missing: {data_file}")
    data_time = max(data_file.stat().st_mtime, CONFIG_FILE.stat().st_mtime)
    trained = False
    for step, outputs in model_steps(paths):
        why = (
            "--rebuild"
            if rebuild
            else ("the model was just trained" if step == "predict" and trained else out_of_date(outputs, data_time))
        )
        if not why:
            say(f"{step}: up to date, skipped")
            continue
        if dry_run:
            say(f"{step}: would run ({why})")
            continue
        say(f"\n>>> python -m mla_predict {step} ({why})")
        t0 = time.time()
        if (
            subprocess.run([str(py), "-m", "mla_predict", step], cwd=ROOT, env={**os.environ, "PYTHONUNBUFFERED": "1"}).returncode
            != 0
        ):
            fail(f"The model step '{step}' failed (see the messages above).")
        say(f"<<< {step} done in {time.time() - t0:.0f} s")
        trained |= step == "train"
    if not dry_run:  # always show how good the model is
        say("")
        subprocess.run([str(py), "-m", "mla_predict", "report", "--log-level", "ERROR"], cwd=ROOT)


# ------------------------------------------------------------------ 3. web database
def file_hash(*files: Path) -> str:
    h = hashlib.sha256()
    for f in files:
        h.update(f.name.encode())
        with open(f, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
    return h.hexdigest()


def backend_env(paths: dict[str, Path]) -> dict[str, str]:
    """Where the backend finds the model's outputs (the same files the model just wrote)."""
    pred = newest_predictions(paths)
    env = {
        "MODEL_RESULTS_XLSX": str(paths["model_results_xlsx"]),
        "MODEL_COMPARISON_JSON": str(paths["comparison_json"]),
        "ELECTIONS_XLSX": str(paths["data_file"]),
    }
    if pred:
        env["PREDICTIONS_XLSX"] = str(pred)
    return env


def import_data(api_py: Path, paths: dict[str, Path]):
    db = BACKEND / "app.db"
    stamp_file = paths["output_dir"] / "cache" / "web_import_stamp.json"
    pred = newest_predictions(paths)
    if pred is None:
        fail("No predictions were made; run  python main.py --rebuild")
    inputs = [
        paths["data_file"],
        pred,
        paths["model_results_xlsx"],
        paths["comparison_json"],
        BACKEND / "import_data.py",
        BACKEND / "app" / "models.py",
    ]  # a changed import also re-imports
    stamp = file_hash(*inputs)
    old = json.loads(stamp_file.read_text()).get("hash") if stamp_file.exists() else None
    if db.exists() and old == stamp:
        say("Web database: up to date, import skipped")
    else:
        say("\n>>> Importing the data and predictions into the web database (import_data.py)")
        if subprocess.run([str(api_py), "import_data.py"], cwd=BACKEND, env={**os.environ, **backend_env(paths)}).returncode != 0:
            fail("import_data.py failed (see the messages above).")
        stamp_file.parent.mkdir(parents=True, exist_ok=True)
        stamp_file.write_text(json.dumps({"hash": stamp, "at": time.strftime("%Y-%m-%d %H:%M:%S")}))
    # the super admin is made once; its password is printed and saved in web/backend/private/
    try:
        with sqlite3.connect(db) as con:
            admins = con.execute("select count(*) from admins").fetchone()[0]
    except sqlite3.Error:
        admins = 0
    if not admins:
        say("\n>>> Creating the super admin (create_admin.py) - write down the password it prints")
        if subprocess.run([str(api_py), "create_admin.py"], cwd=BACKEND).returncode != 0:
            fail("create_admin.py failed (see the messages above).")


# ------------------------------------------------------------------ 4. servers
def port_busy(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _listeners(port: int) -> set[int]:
    """Process ids listening on this TCP port."""
    pids: set[int] = set()
    try:
        if WINDOWS:
            out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True).stdout
            for line in out.splitlines():
                parts = line.split()
                if len(parts) >= 5 and parts[3].upper() == "LISTENING" and parts[1].rsplit(":", 1)[-1] == str(port):
                    pids.add(int(parts[4]))
        else:
            out = subprocess.run(["lsof", "-ti", f"tcp:{port}", "-sTCP:LISTEN"], capture_output=True, text=True).stdout
            pids.update(int(x) for x in out.split() if x.isdigit())
    except (OSError, ValueError):
        pass
    pids.discard(0)
    return pids


def _command_line(pid: int) -> str:
    try:
        if WINDOWS:
            cmd = [
                "powershell",
                "-NoProfile",
                "-Command",
                f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine",
            ]
        else:
            cmd = ["ps", "-o", "command=", "-p", str(pid)]
        return subprocess.run(cmd, capture_output=True, text=True, timeout=15).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _ours(cmdline: str) -> bool:
    """A server of this project: the website started from web/frontend, or the backend (uvicorn app.main:app)."""
    c = cmdline.replace("\\", "/").lower()
    root = str(ROOT).replace("\\", "/").lower()
    return (root in c and ("next" in c or "uvicorn" in c)) or ("uvicorn" in c and "app.main:app" in c)


def stop_old_servers(ports: dict[str, int]):
    """Stops servers of this project that still hold the ports (an earlier run); never touches other programs."""
    for name, port in ports.items():
        for pid in _listeners(port):
            if pid == os.getpid() or not _ours(_command_line(pid)):
                continue
            say(f"Stopping the old {name} on port {port} (process {pid}) ...")
            if WINDOWS:
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True)
            else:
                try:
                    os.kill(pid, signal.SIGTERM)
                except OSError:
                    pass
        for _ in range(20):
            if not port_busy(port):
                break
            time.sleep(0.5)


def _project_next_pids() -> set[int]:
    """Node processes running Next.js from this project (an old build, dev or start), whatever port they use."""
    root = str(ROOT).replace("\\", "/").lower()
    pids: set[int] = set()
    try:
        if WINDOWS:
            cmd = [
                "powershell",
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | "
                'ForEach-Object { "$($_.ProcessId)`t$($_.CommandLine)" }',
            ]
        else:
            cmd = ["ps", "-eo", "pid=,command="]
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=30).stdout
        for line in out.splitlines():
            pid, _, cmdline = line.strip().replace("\t", " ").partition(" ")
            c = cmdline.replace("\\", "/").lower()
            if pid.isdigit() and root in c and "next" in c and int(pid) != os.getpid():
                pids.add(int(pid))
    except (OSError, subprocess.SubprocessError):
        pass
    return pids


def stop_project_next():
    """Stops old Next.js processes of this project so nothing holds web/frontend/.next."""
    for pid in sorted(_project_next_pids()):
        say(f"Stopping an old website process of this project (process {pid}) ...")
        if WINDOWS:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True)
        else:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass


def clear_next_dir(timeout: float = 30):
    """Removes web/frontend/.next, waiting while another process still has files in it open."""
    target = FRONTEND / ".next"
    end = time.time() + timeout
    while target.exists():
        try:
            # renaming fails while any file inside is in use, so success means the folder is free
            old = target.with_name(f".next-old-{int(time.time() * 1000)}")
            target.rename(old)
            shutil.rmtree(old, ignore_errors=True)
        except OSError:
            if time.time() > end:
                fail(f"{target} is still in use by another program. Close it (or restart the computer) and try again.")
            time.sleep(0.5)
    for old in FRONTEND.glob(".next-old-*"):  # leftovers of earlier runs
        shutil.rmtree(old, ignore_errors=True)


BUILD_ERROR = re.compile(
    r"(error|failed|cannot find|not assignable|is not defined|ENOENT|EBUSY|EPERM|"
    r"out of memory|killed|\.tsx?:\d+:\d+)",
    re.I,
)


def build_errors(lines: list[str], code: int) -> str:
    """The lines of a failed `next build` that say what went wrong (with the file:line lines around them)."""
    picked: list[str] = []
    for i, line in enumerate(lines):
        if BUILD_ERROR.search(line):
            for extra in lines[max(0, i - 1) : i + 4]:  # the error and the source lines under it
                if extra.rstrip() and extra.rstrip() not in picked:
                    picked.append(extra.rstrip())
    if picked:
        return f"next build exited with code {code}. The errors were:\n" + "\n".join("    " + x for x in picked[-60:])
    last = [x.rstrip() for x in lines if x.strip()][-5:]
    return (
        f"next build exited with code {code} without printing an error. It was most likely stopped from outside "
        "(another python main.py, an editor or a virus scanner closing node). Close the other window and run "
        "python main.py again.\nLast lines it printed:\n" + "\n".join("    " + x for x in last)
    )


def build_frontend(node: str, next_bin: str, env: dict) -> str | None:
    """next build, output shown live; returns None on success, else the error lines.
    Retries once on a clean .next if it fails with ENOENT on .next files."""
    report = "next build did not run"
    for attempt in (1, 2):
        proc = subprocess.Popen(
            [node, next_bin, "build"],
            cwd=FRONTEND,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        tail: deque[str] = deque(maxlen=400)
        assert proc.stdout is not None
        for line in proc.stdout:
            sys.stdout.write(line)
            tail.append(line)
        code = proc.wait()
        if code == 0:
            return None
        text = "".join(tail)
        report = build_errors(list(tail), code)
        if attempt == 1 and "ENOENT" in text and ".next" in text:
            say("\n>>> The build could not find files in .next; clearing .next and building once more ...")
            stop_project_next()
            clear_next_dir()
            continue
        return report
    return report


def check_ports(ports: dict[str, int]):
    stop_old_servers(ports)
    busy = [(name, p) for name, p in ports.items() if port_busy(p)]
    if not busy:
        return
    lines = []
    for name, p in busy:
        find = f"netstat -ano | findstr :{p}" if WINDOWS else f"lsof -i :{p}"
        lines.append(
            f"  Port {p} is in use by another program, so the {name} cannot start there.\n    See which program has it:  {find}"
        )
    flag = " ".join(f"--{name}-port <free port>" for name, _ in busy)
    fail("a port is busy.\n" + "\n".join(lines) + f"\n  Close that program, or start on other ports:  python main.py {flag}")


class Server:
    """A child process whose output is shown with a prefix and kept (last lines) for error messages."""

    def __init__(self, name: str, cmd: list[str], cwd: Path, env: dict):
        kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
        self.name, self.tail = name, deque(maxlen=25)
        self.proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            **kw,
        )
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self):  # must never stop reading, or a full pipe would stall the server
        for line in self.proc.stdout:
            line = line.rstrip()
            self.tail.append(line)
            if line:
                try:
                    say(f"[{self.name}] {line}")
                except (OSError, ValueError):
                    pass

    def running(self) -> bool:
        return self.proc.poll() is None

    def last_output(self) -> str:
        return "\n".join(f"    {line}" for line in self.tail) or "    (no output)"

    def stop(self):
        if not self.running():
            return
        try:
            if WINDOWS:
                self.proc.send_signal(signal.CTRL_BREAK_EVENT)  # polite stop for the whole process group
            else:
                os.killpg(self.proc.pid, signal.SIGTERM)
            self.proc.wait(timeout=8)
        except (subprocess.TimeoutExpired, OSError):
            pass
        if self.running():  # still there: stop the whole tree
            if WINDOWS:
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(self.proc.pid)], capture_output=True)
            else:
                try:
                    os.killpg(self.proc.pid, signal.SIGKILL)
                except OSError:
                    pass
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass


def wait_until_up(server: Server, url: str, others: list[Server], timeout: int):
    deadline = time.time() + timeout
    while time.time() < deadline:
        for s in [server, *others]:
            if not s.running():
                fail(f"The {s.name} stopped while starting (exit code {s.proc.returncode}). Last output:\n{s.last_output()}")
        try:
            urllib.request.urlopen(url, timeout=3).close()
            return
        except urllib.error.HTTPError:
            return  # it answered (any status is fine here)
        except (urllib.error.URLError, OSError):
            time.sleep(0.5)
    fail(f"The {server.name} did not answer at {url} within {timeout} s. Last output:\n{server.last_output()}")


def run_servers(api_py: Path, node: str, bport: int, fport: int, open_browser: bool, extra_env: dict[str, str]):
    check_ports({"backend": bport, "frontend": fport})
    backend_url = f"http://localhost:{bport}"
    site = f"http://localhost:{fport}"
    env = {**os.environ, **extra_env, "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8", "BACKEND_URL": backend_url}
    if fport != 3000:  # the backend only accepts requests from the website's own address
        env.update(ALLOWED_ORIGINS=site, WEBAUTHN_ORIGIN=site)
    next_bin = str(FRONTEND / "node_modules" / "next" / "dist" / "bin" / "next")

    # always a fresh build: stop old website processes of this project, then clear web/frontend/.next
    stop_project_next()
    clear_next_dir()
    say("\n>>> Building the website (fresh, .next cleared), about 1 minute ...")
    problem = build_frontend(node, next_bin, env)
    if problem:
        fail(f"The website build failed.\n{problem}")

    check_ports({"backend": bport, "frontend": fport})  # again: the build can take a while
    say("\n>>> Starting the backend and the website ...")
    servers: list[Server] = []
    try:
        servers.append(
            Server(
                "backend",
                [str(api_py), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(bport), "--no-access-log"],
                BACKEND,
                env,
            )
        )
        servers.append(Server("website", [node, next_bin, "start", "-p", str(fport)], FRONTEND, env))
        wait_until_up(servers[0], f"http://127.0.0.1:{bport}/api/health", servers[1:], 60)
        wait_until_up(servers[1], f"http://127.0.0.1:{fport}/", servers[:1], 90)
        say("\n" + "=" * 72)
        say(f"Open {site}")
        say("Press Ctrl+C to stop both servers.")
        say("=" * 72 + "\n")
        if open_browser:
            webbrowser.open(site)
        while all(s.running() for s in servers):
            time.sleep(0.5)
        dead = next(s for s in servers if not s.running())
        fail(
            f"The {dead.name} stopped (exit code {dead.proc.returncode}), so both are being stopped. "
            f"Last output:\n{dead.last_output()}"
        )
    except KeyboardInterrupt:
        say("\nStopping ...")
    finally:
        for s in reversed(servers):
            s.stop()
        if servers:
            say("Both servers stopped.")


# ------------------------------------------------------------------ run
def main():
    for stream in (sys.stdout, sys.stderr):  # server output may hold characters the console can't show
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    if sys.version_info < (3, 11):
        fail(f"Python 3.11 or newer is needed (this is {sys.version.split()[0]}).")
    ap = argparse.ArgumentParser(description="MLA prediction portal: model + database + website in one command")
    ap.add_argument("--rebuild", action="store_true", help="run every model step again")
    ap.add_argument("--dry-run", action="store_true", help="show what would run; change nothing")
    ap.add_argument("--no-server", action="store_true", help="prepare everything but do not start the servers")
    ap.add_argument("--no-browser", action="store_true", help="do not open the browser")
    ap.add_argument("--backend-port", type=int, default=8000, help="backend port (default 8000)")
    ap.add_argument("--frontend-port", type=int, default=3000, help="website port (default 3000)")
    args = ap.parse_args()

    if args.dry_run:
        model_py = venv_python(ROOT / ".venv")
        if not model_py.exists():
            fail("The model environment (.venv) does not exist yet; run  python main.py  once")
        paths = model_paths(model_py)
        say("Dry run: nothing is installed, trained, imported or started.")
        run_model(model_py, paths, args.rebuild, dry_run=True)
        say(f"Model outputs: {paths['output_dir']}")
        return

    take_run_lock()
    if not args.no_server:  # say it now, not after minutes of work
        check_ports({"backend": args.backend_port, "frontend": args.frontend_port})

    say("========== 1. Packages ==========")
    model_py = ensure_python_env("model", ROOT / ".venv", ROOT / "requirements.txt")
    api_py = ensure_python_env("backend", BACKEND / ".venv", BACKEND / "requirements.txt")
    node = ensure_node_modules()
    ensure_backend_env_file()

    say("\n========== 2. Model ==========")
    paths = model_paths(model_py)
    run_model(model_py, paths, args.rebuild)

    say("\n========== 3. Web database ==========")
    import_data(api_py, paths)

    if args.no_server:
        say("\nDone (--no-server). Start everything with:  python main.py")
        return
    say("\n========== 4. Servers ==========")
    run_servers(api_py, node, args.backend_port, args.frontend_port, not args.no_browser, backend_env(paths))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        say("\nStopped.")
        sys.exit(130)
    finally:
        release_run_lock()
