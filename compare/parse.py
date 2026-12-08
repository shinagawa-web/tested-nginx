import json
import re
import sys
from pathlib import Path

PLAN = re.compile(r"^1\.\.(\d+)(?:\s*#\s*(?:skip\w*)\s*(.*))?$", re.IGNORECASE)
LINE = re.compile(r"^(not )?ok\b\s*(\d+)?\s*(?:-\s*)?(.*)$")
DIRECTIVE = re.compile(r"(?<!\\)#\s*(skip|todo)\b\s*(.*)$", re.IGNORECASE)
BAIL = re.compile(r"^Bail out!\s*(.*)$")
STARTUP = re.compile(r"^nginx: |\[(emerg|alert|crit)\]|Can't start nginx")


def parse_line(line):
    m = LINE.match(line)
    if not m:
        return None
    failed, number, rest = m.group(1), m.group(2), m.group(3)
    directive = None
    reason = None
    d = DIRECTIVE.search(rest)
    if d:
        directive = d.group(1).lower()
        reason = d.group(2).strip()
        rest = rest[: d.start()]
    name = rest.strip().replace("\\#", "#")
    if directive == "skip":
        status = "skip"
    elif directive == "todo":
        status = "todo_not_ok" if failed else "todo_ok"
    else:
        status = "not_ok" if failed else "ok"
    entry = {"name": name, "status": status}
    if reason:
        entry["reason"] = reason
    return number, entry


def suite_of(name):
    if name.startswith("era/"):
        return "upstream-era"
    return "twinx" if name.startswith("twinx_") else "upstream"


def parse_file(path):
    tests = {}
    plan = None
    skip = None
    bail = None
    count = 0
    for raw in path.read_text(errors="replace").splitlines():
        if raw[:1].isspace():
            continue
        line = raw.rstrip()
        p = PLAN.match(line)
        if p:
            plan = int(p.group(1))
            if plan == 0:
                skip = (p.group(2) or "").strip()
            continue
        b = BAIL.match(line)
        if b:
            bail = b.group(1).strip()
            continue
        parsed = parse_line(line)
        if parsed is None:
            continue
        count += 1
        number, entry = parsed
        tests[number or str(count)] = entry
    return tests, plan, skip, bail, count


def startup_error(path):
    if not path.exists():
        return None
    for line in path.read_text(errors="replace").splitlines():
        if STARTUP.search(line):
            return line.strip()
    return None


def main():
    tap_dir = Path(sys.argv[1])
    meta = json.loads(Path(sys.argv[2]).read_text())
    files = {}
    skipped = {}
    incomplete = {}
    startup_errors = {}
    for path in sorted(tap_dir.rglob("*.tap")):
        name = path.relative_to(tap_dir).as_posix()[: -len(".tap")]
        tests, plan, skip, bail, count = parse_file(path)
        files[name] = tests
        if skip is not None:
            skipped[name] = skip
            continue
        problem = None
        if (tap_dir / f"{name}.timeout").exists():
            problem = "timeout"
        elif bail is not None:
            problem = f"bail out: {bail}"
        elif plan is None:
            problem = "no plan"
        elif plan != count:
            problem = f"planned {plan}, ran {count}"
        if problem:
            incomplete[name] = problem
            if not any(t["status"] in ("ok", "todo_ok") for t in tests.values()):
                error = startup_error(tap_dir / f"{name}.err")
                if error:
                    startup_errors[name] = error
    out = {
        "meta": meta,
        "files": files,
        "skipped": skipped,
        "incomplete": incomplete,
        "startup_errors": startup_errors,
    }
    json.dump(out, sys.stdout, indent=1, sort_keys=True)
    sys.stdout.write("\n")
    for suite in ("upstream", "upstream-era", "twinx"):
        names = [n for n in files if suite_of(n) == suite]
        nskip = sum(1 for n in names if n in skipped)
        ninc = sum(1 for n in names if n in incomplete)
        print(
            f"{meta.get('version')} {suite}: {len(names)} files, {len(names) - nskip} ran, {nskip} skipped, {ninc} incomplete",
            file=sys.stderr,
        )


if __name__ == "__main__":
    main()
