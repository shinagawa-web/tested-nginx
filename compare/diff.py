import json
import sys
from pathlib import Path

ABSENT = "absent"


def file_state(data, name):
    if name not in data["files"]:
        return "missing"
    if name in data["skipped"]:
        return "skipped"
    if name in data["incomplete"]:
        return "incomplete"
    return "ran"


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
                        "file": name,
                        "number": int(num) if num.isdigit() else num,
                        "name": n.get("name") or o.get("name") or "",
                        ov: ostat,
                        nv: nstat,
                        "old_reason": o.get("reason"),
                        "new_reason": n.get("reason"),
                    }
                )

    def counts(data):
        total = len(data["files"])
        skipped = len(data["skipped"])
        return {
            "files": total,
            "ran": total - skipped,
            "skipped": skipped,
            "incomplete": len(data["incomplete"]),
        }

    summary = {
        "old": ov,
        "new": nv,
        "tests_commit": new["meta"].get("tests_commit"),
        "counts": {ov: counts(old), nv: counts(new)},
        "differing_files": len(file_diffs),
        "differing_subtests": len(subtest_diffs),
        "files_with_differing_subtests": len({d["file"] for d in subtest_diffs}),
    }
    (out_dir / "diff.json").write_text(
        json.dumps({"summary": summary, "files": file_diffs, "subtests": subtest_diffs}, indent=1) + "\n"
    )

    lines = [f"# nginx-tests: {ov} vs {nv}", ""]
    lines.append(f"nginx-tests commit: `{summary['tests_commit']}`")
    lines.append("")
    lines.append("| version | files | ran | skipped | incomplete |")
    lines.append("|---|---|---|---|---|")
    for v, c in summary["counts"].items():
        lines.append(f"| {v} | {c['files']} | {c['ran']} | {c['skipped']} | {c['incomplete']} |")
    lines.append("")
    lines.append(f"Files whose state differs: {summary['differing_files']}")
    lines.append(
        f"Subtests whose status differs: {summary['differing_subtests']} in {summary['files_with_differing_subtests']} files"
    )
    lines.append("")
    lines.append("## Files")
    lines.append("")
    lines.append(f"| file | {ov} | {nv} | reason {ov} | reason {nv} |")
    lines.append("|---|---|---|---|---|")
    for d in file_diffs:
        lines.append(
            f"| {d['file']} | {d[ov]} | {d[nv]} | {cell(d['old_reason'])} | {cell(d['new_reason'])} |"
        )
    lines.append("")
    lines.append("## Subtests")
    lines.append("")
    lines.append(f"| file | # | name | {ov} | {nv} | reason |")
    lines.append("|---|---|---|---|---|---|")
    for d in subtest_diffs:
        reason = "; ".join(r for r in (d["old_reason"], d["new_reason"]) if r)
        lines.append(
            f"| {d['file']} | {d['number']} | {cell(d['name'])} | {d[ov]} | {d[nv]} | {cell(reason)} |"
        )
    (out_dir / "diff.md").write_text("\n".join(lines) + "\n")
    print(json.dumps(summary, indent=1))


def cell(text):
    return (text or "").replace("|", "\\|").replace("\n", " ")


if __name__ == "__main__":
    main()
