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
    vite = str(frontend / "node_modules/.bin/vite")
    build = stack.enter_context(TemporaryDirectory())
    command([vite, "build", "--outDir", build, "--emptyOutDir"], cwd=frontend, env=env)
    start(
        stack,
        [
            vite,
            "preview",
            "--outDir",
            build,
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
        viewport={"width": 390 if mobile else 1586, "height": 844 if mobile else 1100},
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
    if not page.evaluate("document.documentElement.scrollWidth <= innerWidth"):
        raise CaptureError(f"{name}: horizontal page overflow")
    if mobile_bar(page).is_visible():
        expect(mobile_bar(page)).to_be_in_viewport()
    page.wait_for_load_state("networkidle")
    page.evaluate("document.fonts.ready")
    if errors:
        raise CaptureError(f"{name}: {', '.join(errors)}")
    page.mouse.move(1, 1)
    png = page.screenshot(animations="disabled", scale="css")
    with Image.open(BytesIO(png)) as image:
        image.save(output / f"{name}.webp", lossless=True, method=6)
    print(f"Captured {output.name}/{name}", flush=True)


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def workspace(page):
    return page.get_by_role("navigation", name="Organisation workspace")


def mobile_bar(page):
    return page.get_by_role("navigation", name="Mobile workplace navigation")


def heading(page, name):
    expect(page.get_by_role("heading", name=name, exact=True)).to_be_visible()


def select_matching_option(page, field, text):
    select = page.get_by_label(field)
    option = select.locator("option").filter(has_text=text)
    select.select_option(option.get_attribute("value"))


def prepare_swap(browser, ui, api, password, monday):
    # Add a consented swap through the real workflow, preserving the seeded cover.
    sender, page, _ = open_demo(browser, ui, api, password, "employee-a", monday)
    try:
        button(workspace(page), "Shift cover & swaps").click()
        page.get_by_label("Request type").select_option("swap")
        select_matching_option(page, "Your shift", "08:00–12:00")
        page.get_by_label("Colleague").select_option(
            label="banksia.employee-b@example.com"
        )
        page.get_by_label("Optional request note").fill(
            "Could we exchange the weekend setup and floor service shifts?"
        )
        button(page, "Review request").click()
        button(page, "Send request").click()
        expect(page.get_by_text("Request sent.", exact=True)).to_be_visible()
    finally:
        sender.close()

    receiver, page, _ = open_demo(browser, ui, api, password, "employee-b", monday)
    try:
        button(workspace(page), "Shift cover & swaps").click()
        button(page, "Respond").click()
        select_matching_option(page, "Your shift to offer", "10:00–15:00")
        button(page, "Accept request").click()
        expect(page.get_by_text("Accepted. Awaiting manager approval.")).to_be_visible()
    finally:
        receiver.close()


def public_gallery(browser, ui, api, password, monday, output, mobile):
    context, page, errors = open_demo(
        browser, ui, api, password, None, monday, mobile=mobile
    )
    try:
        heading(page, "A smoother week for your team.")
        capture(page, errors, output, "landing")
        button(page, "Log in to your account").click()
        heading(page, "Log in to Rostaroo")
        expect(page.get_by_label("Password")).to_have_value("")
        capture(page, errors, output, "login")
    finally:
        context.close()


def manager_gallery(browser, ui, api, password, monday, output, mobile):
    context, page, errors = open_demo(
        browser, ui, api, password, "manager", monday, mobile=mobile
    )
    try:
        nav = mobile_bar(page) if mobile else workspace(page)
        expect(page.locator(".workspace-brand")).to_be_visible()
        heading(page, "This week’s roster")
        expect(
            page.get_by_role("table").get_by_text("09:00–13:00", exact=True)
        ).to_be_visible()
        capture(page, errors, output, "manager-dashboard")

        if mobile:
            menu = page.locator('button[aria-controls="workspace-navigation"]')
            menu.click()
            expect(workspace(page)).to_be_visible()
            capture(page, errors, output, "manager-menu")
            menu.press("Escape")
            button(nav, "Schedule").click()
            page.get_by_label("Roster day").select_option("3")
        else:
            button(nav, "Weekly roster").click()
        heading(page, "Published roster")
        table = page.get_by_role("table")
        expect(table.get_by_text("09:00–13:00", exact=True)).to_be_visible()
        if mobile:
            page.get_by_role("heading", name="Assignments", exact=True).evaluate(
                "(heading) => heading.scrollIntoView({block: 'start'})"
            )
        capture(page, errors, output, "weekly-roster")

        if not mobile:
            button(nav, "Manage team").click()
            heading(page, "Team directory")
            expect(page.get_by_role("row")).to_have_count(5)
            capture(page, errors, output, "team-management")

            button(nav, "Team availability").click()
            expect(
                page.get_by_role("region", name="Weekly availability grid")
            ).to_be_visible()
            capture(page, errors, output, "team-availability")

            button(nav, "Time-off requests").click()
            heading(page, "Time-off requests")
            page.get_by_label("Show requests").select_option("all")
            expect(
                page.get_by_text("Unavailable on Monday", exact=False)
            ).to_be_visible()
            expect(page.get_by_text("approved", exact=True)).to_be_visible()
            capture(page, errors, output, "time-off-management")

        button(nav, "Changes" if mobile else "Shift change requests").click()
        heading(page, "Shift change requests")
        expect(page.get_by_text("Colleague consent recorded.")).to_have_count(2)
        if not mobile:
            capture(page, errors, output, "shift-change-management")
        review_type = "Shift cover" if mobile else "Shift swap"
        request = page.get_by_role("listitem").filter(
            has=page.get_by_role("heading", name=review_type, exact=True)
        )
        button(request, "Review request").click()
        heading(page, "Proposed assignments")
        expect(page.get_by_role("heading", name="After approval")).to_be_visible()
        page.get_by_role("heading", name="Proposed assignments").evaluate(
            "(heading) => heading.scrollIntoView({block: 'start'})"
        )
        expect(button(page, "Approve shift change")).to_be_in_viewport()
        capture(page, errors, output, "shift-change-review")
    finally:
        context.close()


def employee_gallery(browser, ui, api, password, monday, output, mobile):
    context, page, errors = open_demo(
        browser, ui, api, password, "employee-a", monday, mobile=mobile
    )
    try:
        nav = mobile_bar(page) if mobile else workspace(page)
        if mobile:
            heading(page, "Next published shift")
            capture(page, errors, output, "employee-dashboard")

        button(nav, "Rota" if mobile else "My shifts").click()
        heading(page, "My shifts")
        expect(
            page.get_by_role("region", name="Next published shift in selected week")
        ).to_be_visible()
        expect(page.get_by_text("8 h", exact=True)).to_be_visible()
        capture(page, errors, output, "my-shifts")

        if mobile:
            page.get_by_role("tab", name="Calendar", exact=True).click()
            calendar = page.get_by_role("list", name="Published assignments by day")
            expect(calendar.get_by_text("Counter service", exact=True)).to_be_visible()
            calendar.evaluate("(calendar) => calendar.scrollIntoView({block: 'start'})")
            capture(page, errors, output, "calendar")

        button(nav, "Availability" if mobile else "My availability").click()
        heading(page, "Recurring week")
        expect(page.get_by_role("checkbox", name="Thursday available")).to_be_checked()
        if not mobile:
            page.set_viewport_size({"width": 1586, "height": 1290})
        capture(page, errors, output, "my-availability")
        if not mobile:
            page.set_viewport_size({"width": 1586, "height": 1100})

        button(nav, "Time Off" if mobile else "My time off").click()
        heading(page, "My time off")
        request = page.get_by_text("Unavailable on Monday", exact=False)
        expect(request).to_be_visible()
        if mobile:
            request.evaluate("(note) => note.closest('section').scrollIntoView()")
        capture(page, errors, output, "my-time-off")

        button(nav, "Cover" if mobile else "Shift cover & swaps").click()
        heading(page, "My shift requests")
        heading(page, "Outgoing requests")
        expect(page.get_by_text("Could we exchange", exact=False)).to_be_visible()
        if not mobile:
            page.set_viewport_size({"width": 1586, "height": 1550})
        page.get_by_role("heading", name="Outgoing requests").evaluate(
            "(heading) => heading.scrollIntoView()"
        )
        capture(page, errors, output, "cover-and-swaps")
    finally:
        context.close()


def gallery(browser, ui, api, password, monday, output):
    prepare_swap(browser, ui, api, password, monday)
    for layout in ("desktop", "mobile"):
        directory = output / layout
        directory.mkdir()
        for capture_views in (public_gallery, manager_gallery, employee_gallery):
            capture_views(
                browser, ui, api, password, monday, directory, layout == "mobile"
            )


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
        destination = ROOT / "docs/screenshots/premium"
        for image in output.glob("*/*.webp"):
            target = destination / image.relative_to(output)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(image.read_bytes())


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
