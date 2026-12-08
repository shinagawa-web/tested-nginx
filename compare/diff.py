import json
import sys
from pathlib import Path

ABSENT = "absent"
SUITES = ("upstream", "upstream-era", "twinx")


def suite_of(name):
    if name.startswith("era/"):
        return "upstream-era"
    return "twinx" if name.startswith("twinx_") else "upstream"


def file_state(data, name):
    if name not in data["files"]:
        return "missing"
    if name in data["skipped"]:
        return "skipped"
    if name in data["incomplete"]:
        return "incomplete"
    return "ran"


def never_started(data, suite):
    ran = [n for n in data["files"] if suite_of(n) == suite and n not in data["skipped"]]
    return bool(ran) and all(
        n in data["incomplete"]
        and not any(t.get("status") in ("ok", "todo_ok") for t in data["files"][n].values())
        for n in ran
    )


def first_startup_error(data, suite):
    errors = data.get("startup_errors") or {}
    for name in sorted(errors):
        if suite_of(name) == suite:
            return name, errors[name]
    return None, None


def main():
    old = json.loads(Path(sys.argv[1]).read_text())
    new = json.loads(Path(sys.argv[2]).read_text())
    out_dir = Path(sys.argv[3])
    ov = old["meta"]["version"]
    nv = new["meta"]["version"]

    names = sorted(set(old["files"]) | set(new["files"]))
    file_diffs = []
    subtest_diffs = []
    for name in names:
        os_, ns_ = file_state(old, name), file_state(new, name)
        if os_ != ns_:
            file_diffs.append(
                {
                    "suite": suite_of(name),
                    "file": name,
                    ov: os_,
                    nv: ns_,
                    "old_reason": old["skipped"].get(name) or old["incomplete"].get(name),
                    "new_reason": new["skipped"].get(name) or new["incomplete"].get(name),
                }
            )
        if "skipped" in (os_, ns_):
            continue
        ot = old["files"].get(name, {})
        nt = new["files"].get(name, {})
        for num in sorted(set(ot) | set(nt), key=lambda n: (len(n), n)):
            o = ot.get(num, {})
            n = nt.get(num, {})
            ostat = o.get("status", ABSENT)
            nstat = n.get("status", ABSENT)
            if ostat != nstat:
                subtest_diffs.append(
                    {
                        "suite": suite_of(name),
                        "file": name,
                        "number": int(num) if num.isdigit() else num,
                        "name": n.get("name") or o.get("name") or "",
                        ov: ostat,
                        nv: nstat,
                        "old_reason": o.get("reason"),
                        "new_reason": n.get("reason"),
                    }
                )

    def counts(data, suite):
        names = [n for n in data["files"] if suite_of(n) == suite]
        skipped = sum(1 for n in names if n in data["skipped"])
        return {
            "files": len(names),
            "ran": len(names) - skipped,
            "skipped": skipped,
            "incomplete": sum(1 for n in names if n in data["incomplete"]),
        }

    not_comparable = {}
    for suite in SUITES:
        for v, data in ((ov, old), (nv, new)):
            if never_started(data, suite):
                name, error = first_startup_error(data, suite)
                not_comparable.setdefault(suite, {})[v] = {"file": name, "error": error}

    summary = {
        "old": ov,
        "new": nv,
        "comparable": not not_comparable,
        "not_comparable": not_comparable,
        "wrapper": {ov: old["meta"].get("wrapper") or None, nv: new["meta"].get("wrapper") or None},
        "tests_commit": new["meta"].get("tests_commit"),
        "era_tests_commit": new["meta"].get("era_tests_commit"),
        "twinx_commit": new["meta"].get("twinx_commit"),
        "regex": {ov: old["meta"].get("regex"), nv: new["meta"].get("regex")},
        "suites": {
            suite: {
                "counts": {ov: counts(old, suite), nv: counts(new, suite)},
                "differing_files": sum(1 for d in file_diffs if d["suite"] == suite),
                "differing_subtests": sum(1 for d in subtest_diffs if d["suite"] == suite),
                "files_with_differing_subtests": len({d["file"] for d in subtest_diffs if d["suite"] == suite}),
                "comparable": suite not in not_comparable,
            }
            for suite in SUITES
        },
    }
    (out_dir / "diff.json").write_text(
        json.dumps({"summary": summary, "files": file_diffs, "subtests": subtest_diffs}, indent=1) + "\n"
    )

    lines = [f"# nginx-tests: {ov} vs {nv}", ""]
    lines.append(f"nginx-tests commit (upstream): `{summary['tests_commit']}`")
    lines.append(f"nginx-tests commit (upstream-era, last on or before the {ov} release date): `{summary['era_tests_commit']}`")
    lines.append(f"twinx commit: `{summary['twinx_commit']}`")
    lines.append(
        "regex library: " + ", ".join(f"{v} `{r or 'unknown'}`" for v, r in summary["regex"].items())
    )
    for v, w in summary["wrapper"].items():
        if w:
            lines.append(f"wrapper for {v}: {w}")
    lines.append("")
    lines.append("| suite | version | files | ran | skipped | incomplete |")
    lines.append("|---|---|---|---|---|---|")
    for suite, info in summary["suites"].items():
        for v, c in info["counts"].items():
            lines.append(f"| {suite} | {v} | {c['files']} | {c['ran']} | {c['skipped']} | {c['incomplete']} |")
    lines.append("")
    for suite, info in summary["suites"].items():
        if suite in not_comparable:
            lines.append(f"{suite}: not comparable")
        else:
            lines.append(
                f"{suite}: {info['differing_files']} files differ in state, "
                f"{info['differing_subtests']} subtests differ in status in {info['files_with_differing_subtests']} files"
            )
        lines.append("")
    for suite in SUITES:
        lines.append(f"## {suite}")
        lines.append("")
        if suite in not_comparable:
            lines.append("### Not comparable")
            lines.append("")
            for v, info in not_comparable[suite].items():
                where = f" ({info['file']})" if info["file"] else ""
                lines.append(
                    f"nginx {v} answered no request: every {suite} file that ran stopped before its first ok subtest. "
                    f"First startup error{where}: `{info['error'] or 'not found in .err'}`"
                )
                lines.append("")
            lines.append("The differences are not listed; diff.json still has them.")
            lines.append("")
            continue
        lines.append("### Files")
        lines.append("")
        lines.append(f"| file | {ov} | {nv} | reason {ov} | reason {nv} |")
        lines.append("|---|---|---|---|---|")
        for d in file_diffs:
            if d["suite"] != suite:
                continue
            lines.append(
                f"| {d['file']} | {d[ov]} | {d[nv]} | {cell(d['old_reason'])} | {cell(d['new_reason'])} |"
            )
        lines.append("")
        lines.append("### Subtests")
        lines.append("")
        lines.append(f"| file | # | name | {ov} | {nv} | reason |")
        lines.append("|---|---|---|---|---|---|")
        for d in subtest_diffs:
            if d["suite"] != suite:
                continue
            reason = "; ".join(r for r in (d["old_reason"], d["new_reason"]) if r)
            lines.append(
                f"| {d['file']} | {d['number']} | {cell(d['name'])} | {d[ov]} | {d[nv]} | {cell(reason)} |"
            )
        lines.append("")
    (out_dir / "diff.md").write_text("\n".join(lines) + "\n")
    print(json.dumps(summary, indent=1))


def cell(text):
    return (text or "").replace("|", "\\|").replace("\n", " ")


if __name__ == "__main__":
    main()
