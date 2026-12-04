"""Capture public and authenticated portfolio screenshots against a disposable local demo."""

import json
import os
import secrets
import socket
import subprocess
from contextlib import ExitStack
from datetime import date, datetime, time
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from traceback import extract_tb
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener
from zoneinfo import ZoneInfo

from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ADELAIDE = ZoneInfo("Australia/Adelaide")
LOOPBACK_HTTP = build_opener(ProxyHandler({}))


class CaptureError(RuntimeError):
    pass


def command(args, **kwargs):
    result = subprocess.run(
        args,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        **kwargs,
    )
    if result.returncode:
        raise CaptureError(f"{Path(args[0]).name} failed during capture setup.")
    return result.stdout.strip()


def wait_for(check, name):
    deadline = monotonic() + 45
    while monotonic() < deadline:
        if check():
            return
        sleep(0.25)
    raise CaptureError(f"{name} did not become ready.")


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def ready(url):
    try:
        with LOOPBACK_HTTP.open(url, timeout=1) as result:
            return result.status == 200
    except OSError:
        return False


def start(stack, args, path, env, url):
    process = subprocess.Popen(
        args, cwd=path, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    )

    def stop():
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

    stack.callback(stop)

    def check():
        if process.poll() is not None:
            raise CaptureError(f"{Path(args[0]).name} exited before it was ready.")
        return ready(url)

    wait_for(check, url)


def start_demo(stack, password):
    context = command(["docker", "context", "show"])
    docker = ["docker", "--context", context]
    endpoint = command(
        docker
        + ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}", context]
    )
    if not endpoint.startswith("unix://"):
        raise CaptureError("A local Docker Unix socket is required.")
    env = {
        key: os.environ[key]
        for key in ("PATH", "HOME", "TMPDIR", "SYSTEMROOT")
        if key in os.environ
    }
    env.update(
        POSTGRES_DB="rostaroo",
        POSTGRES_USER="rostaroo_local",
        POSTGRES_PASSWORD=secrets.token_urlsafe(24),
        SESSION_COOKIE_SECURE="false",
        ROSTAROO_ENABLE_DEMO_SEED="true",
        ROSTAROO_DEMO_PASSWORD=password,
    )
    name = f"rostaroo-gallery-{secrets.token_hex(8)}"
    container = command(
        docker
        + [
            "run",
            "--rm",
            "-d",
            "--name",
            name,
            "-e",
            "POSTGRES_DB",
            "-e",
            "POSTGRES_USER",
            "-e",
            "POSTGRES_PASSWORD",
            "-p",
            "127.0.0.1::5432",
            "postgres:17",
        ],
        env=env,
    )
    stack.callback(command, docker + ["stop", container])

    def postgres_ready():
        return (
            subprocess.run(
                docker
                + [
                    "exec",
                    container,
                    "pg_isready",
                    "-h",
                    "127.0.0.1",
                    "-d",
                    "rostaroo",
                ],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode
            == 0
        )

    wait_for(postgres_ready, "disposable PostgreSQL")
    address = command(docker + ["port", container, "5432/tcp"])
    host, _, port = address.rpartition(":")
    if host != "127.0.0.1" or not port.isdecimal():
        raise CaptureError("Disposable PostgreSQL did not have a loopback port.")
    env["POSTGRES_PORT"] = port

    backend = ROOT / "backend"
    python = str(backend / ".venv/bin/python")
    command([python, "-m", "alembic", "upgrade", "head"], cwd=backend, env=env)
    seed = command([python, "-m", "app.demo_seed"], cwd=backend, env=env)
    if seed != "Demo records created.":
        raise CaptureError("Expected a newly seeded disposable database.")

    published_week = command(
        docker
        + [
            "exec",
            container,
            "psql",
            "-U",
            "rostaroo_local",
            "-d",
            "rostaroo",
            "-Atc",
            "SELECT week_start_date FROM weekly_rosters WHERE status = 'published'",
        ]
    )
    monday = datetime.combine(date.fromisoformat(published_week), time(9), ADELAIDE)

    env.pop("ROSTAROO_DEMO_PASSWORD")
    env["ROSTAROO_ENABLE_DEMO_SEED"] = "false"
    frontend_port = free_port()
    backend_port = free_port()
    while backend_port == frontend_port:
        backend_port = free_port()
    ui = f"http://127.0.0.1:{frontend_port}"
    api = f"http://127.0.0.1:{backend_port}"
    env.update(CORS_ORIGINS=json.dumps([ui]), VITE_API_ORIGIN=api)
    start(
        stack,
        [
            python,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(backend_port),
        ],
        backend,
        env,
        f"{api}/api/health",
    )
    frontend = ROOT / "frontend"
    start(
        stack,
        [
            str(frontend / "node_modules/.bin/vite"),
            "--host",
            "127.0.0.1",
            "--port",
            str(frontend_port),
            "--strictPort",
        ],
        frontend,
        env,
        ui,
    )
    return ui, api, monday


def open_demo(browser, ui, api, password, account, monday, mobile=False):
    context = browser.new_context(
        viewport={"width": 390 if mobile else 1440, "height": 844 if mobile else 900},
        device_scale_factor=1,
        timezone_id="Australia/Adelaide",
        locale="en-AU",
        is_mobile=mobile,
        has_touch=mobile,
        service_workers="block",
    )
    origins = {urlsplit(url).netloc for url in (ui, api)}
    errors = []
    authenticated = False

    def guard(route):
        url = urlsplit(route.request.url)
        if url.scheme == "http" and url.netloc in origins:
            route.continue_()
        else:
            errors.append("non-local request")
            route.abort()

    context.route("**/*", guard)
    page = context.new_page()
    page.on("pageerror", lambda _: errors.append("uncaught page error"))

    def response_check(response):
        if response.status >= 400 and not (
            response.status == 401
            and not authenticated
            and urlsplit(response.url).path == "/api/auth/me"
        ):
            errors.append(f"HTTP {response.status} from local application")

    page.on("response", response_check)
    page.on(
        "requestfailed",
        lambda request: (
            errors.append("failed local request")
            if request.failure != "net::ERR_ABORTED"
            else None
        ),
    )
    # Capture the freshly seeded week as seen on its Monday morning. This keeps the
    # upcoming-shift example reproducible even when the capture runs on a Sunday.
    page.clock.set_fixed_time(monday)
    page.goto(ui)
    if account is None:
        return context, page, errors
    page.get_by_role("button", name="Log in to your account", exact=True).click()
    page.get_by_label("Email address").fill(f"banksia.{account}@example.com")
    page.get_by_label("Password").fill(password)
    page.get_by_role("button", name="Log in", exact=True).click()
    expect(page.get_by_role("heading", name="Banksia Café Demo")).to_be_visible()
    authenticated = True
    return context, page, errors


def capture(page, errors, output, name):
    expect(page.get_by_role("alert")).to_have_count(0)
    page.wait_for_load_state("networkidle")
    page.evaluate("document.fonts.ready")
    if errors:
        raise CaptureError(f"{name}: {', '.join(errors)}")
    page.mouse.move(1, 1)
    png = page.screenshot(animations="disabled", scale="css")
    with Image.open(BytesIO(png)) as image:
        image.save(output / f"{name}.webp", lossless=True, method=6)
    print(f"Captured {name}", flush=True)


def gallery(browser, ui, api, password, monday, output):
    public, page, errors = open_demo(browser, ui, api, password, None, monday)
    try:
        expect(page.get_by_role("heading", level=1)).to_have_text(
            "A smoother week for your team."
        )
        capture(page, errors, output, "landing")
    finally:
        public.close()

    manager, page, errors = open_demo(browser, ui, api, password, "manager", monday)
    try:
        page.set_viewport_size({"width": 1440, "height": 1040})
        nav = page.get_by_role("navigation", name="Organisation workspace")
        expect(page.get_by_role("heading", name="This week’s roster")).to_be_visible()
        capture(page, errors, output, "manager-dashboard")

        nav.get_by_role("button", name="Weekly roster", exact=True).click()
        table = page.get_by_role("table")
        expect(table.get_by_text("09:00–13:00", exact=True)).to_be_visible()
        expect(table.get_by_text("Not submitted", exact=True).first).to_be_visible()
        capture(page, errors, output, "weekly-roster")

        nav.get_by_role("button", name="Time-off requests", exact=True).click()
        expect(page.get_by_text("Unavailable on Monday", exact=False)).to_be_visible()
        page.get_by_label("Show requests").select_option("all")
        expect(page.get_by_text("approved", exact=True)).to_be_visible()
        page.set_viewport_size({"width": 1440, "height": 1150})
        capture(page, errors, output, "time-off-management")

        nav.get_by_role("button", name="Shift change requests", exact=True).click()
        expect(page.get_by_text("Colleague consent recorded.")).to_be_visible()
        page.get_by_role("button", name="Review request", exact=True).click()
        expect(page.get_by_role("heading", name="Proposed assignments")).to_be_visible()
        page.set_viewport_size({"width": 1440, "height": 1350})
        capture(page, errors, output, "shift-changes")
    finally:
        manager.close()

    employee, page, errors = open_demo(
        browser, ui, api, password, "employee-a", monday, mobile=True
    )
    try:
        bar = page.get_by_role("navigation", name="Mobile workplace navigation")
        expect(bar).to_be_visible()
        expect(page.get_by_role("heading", name="Next published shift")).to_be_visible()
        capture(page, errors, output, "employee-mobile-dashboard")

        bar.get_by_role("button", name="Rota", exact=True).click()
        expect(
            page.get_by_role("region", name="Next published shift in selected week")
        ).to_be_visible()
        expect(page.get_by_text("8 h", exact=True)).to_be_visible()
        expect(bar.get_by_role("button", name="Rota")).to_have_attribute(
            "aria-current", "page"
        )
        capture(page, errors, output, "employee-mobile-rota")

        page.set_viewport_size({"width": 390, "height": 1200})
        weekend = page.get_by_role(
            "list", name="Published assignments by day"
        ).get_by_text("Weekend setup and stock check", exact=True)
        weekend.scroll_into_view_if_needed()
        expect(weekend).to_be_in_viewport()
        expect(bar).to_be_in_viewport()
        capture(page, errors, output, "employee-mobile-rota-detail")
    finally:
        employee.close()


def main():
    if os.environ.get("CI") or os.environ.get("GITHUB_ACTIONS"):
        raise CaptureError("Run the screenshot capture locally, outside CI.")
    password = os.environ.get("ROSTAROO_DEMO_PASSWORD") or secrets.token_urlsafe(24)
    with ExitStack() as cleanup:
        output = Path(cleanup.enter_context(TemporaryDirectory()))
        ui, api, monday = start_demo(cleanup, password)
        playwright = cleanup.enter_context(sync_playwright())
        channel = os.environ.get("ROSTAROO_CHROMIUM_CHANNEL")
        browser = playwright.chromium.launch(headless=True, channel=channel)
        cleanup.callback(browser.close)
        gallery(browser, ui, api, password, monday, output)
        destination = ROOT / "docs/screenshots"
        destination.mkdir(exist_ok=True)
        for image in output.glob("*.webp"):
            (destination / image.name).write_bytes(image.read_bytes())


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        # Playwright assertion errors can contain DOM details. Keep credential
        # fields and request URLs out of console output.
        if isinstance(exc, CaptureError):
            raise SystemExit(str(exc)) from None
        location = next(
            (
                frame.lineno
                for frame in reversed(extract_tb(exc.__traceback__))
                if frame.filename == __file__
            ),
            None,
        )
        raise SystemExit(
            f"Capture failed ({type(exc).__name__}, script line {location})."
        ) from None
