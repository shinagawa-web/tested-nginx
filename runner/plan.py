import json
import os
import re
import subprocess
import sys
import urllib.request


def latest(minor):
    url = f"https://hub.docker.com/v2/repositories/library/nginx/tags?page_size=100&name={minor}."
    found = []
    while url:
        with urllib.request.urlopen(url, timeout=30) as r:
            d = json.load(r)
        found += [x["name"] for x in d.get("results", []) if re.fullmatch(re.escape(minor) + r"\.\d+", x["name"])]
        url = d.get("next")
    return max(found, key=lambda s: int(s.rsplit(".", 1)[1])) if found else None


def all_tests():
    return sorted(f[:-len(".toml")] for f in os.listdir("tests") if f.endswith(".toml"))


def changed_tests(base):
    p = subprocess.run(["git", "diff", "--name-only", "--diff-filter=AMR", f"{base}...HEAD", "--", "tests"],
                       capture_output=True, text=True, check=True)
    names = [os.path.basename(l)[:-len(".toml")] for l in p.stdout.split() if l.endswith(".toml")]
    return sorted(n for n in names if os.path.exists(f"tests/{n}.toml"))


def chosen_tests(spec):
    words = re.split(r"[\s,]+", spec.strip())
    if words in ([""], ["all"]):
        return all_tests()
    ids = [os.path.basename(w).removesuffix(".toml") for w in words if w]
    unknown = [i for i in ids if not os.path.exists(f"tests/{i}.toml")]
    if unknown:
        sys.exit(f"unknown tests: {' '.join(unknown)}")
    return ids


def recorded(test_id):
    path = f"data/results/{test_id}.json"
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        return json.load(f)


def latest_per_minor():
    with open("data/versions.json") as f:
        minors = json.load(f)
    tags, missing = {}, []
    for m in minors:
        tag = latest(m)
        if tag:
            tags[m] = tag
        else:
            missing.append(m)
    return tags, missing


def plan(event, base, tests_spec, versions_spec):
    if event == "pull_request":
        tests = changed_tests(base)
        if not tests:
            return [], [], "results"
        tags, missing = latest_per_minor()
        return [{"key": m, "tag": t, "tests": tests} for m, t in tags.items()], missing, "results"
    if event == "schedule":
        versions_spec = "new"
    tests = chosen_tests(tests_spec)
    versions = re.split(r"[\s,]+", versions_spec.strip())
    if versions in ([""], ["latest"]):
        tags, missing = latest_per_minor()
        return [{"key": m, "tag": t, "tests": tests} for m, t in tags.items()], missing, "results"
    if versions == ["new"]:
        tags, _ = latest_per_minor()
        runs = []
        for m, t in tags.items():
            stale = [i for i in tests if recorded(i).get(m, {}).get("tag") != t]
            if stale:
                runs.append({"key": m, "tag": t, "tests": stale})
        return runs, [], "results"
    bad = [v for v in versions if not re.fullmatch(r"\d+\.\d+\.\d+", v)]
    if bad:
        sys.exit(f"versions must be exact releases like 1.23.0: {' '.join(bad)}")
    return [{"key": v, "tag": v, "tests": tests} for v in versions], [], "versions-results"


def main():
    runs, missing, artifact = plan(os.environ.get("EVENT", ""), os.environ.get("BASE", ""),
                                   os.environ.get("TESTS", "all"), os.environ.get("VERSIONS", "latest"))
    for r in runs:
        r["tests"] = " ".join(r["tests"])
    print(json.dumps({"runs": runs, "missing": missing, "artifact": artifact}, indent=2), file=sys.stderr)
    with open(os.environ.get("GITHUB_OUTPUT", "/dev/stdout"), "a") as f:
        f.write(f"matrix={json.dumps({'include': runs})}\n")
        f.write(f"any={'true' if runs else 'false'}\n")
        f.write(f"missing={json.dumps(missing)}\n")
        f.write(f"artifact={artifact}\n")


if __name__ == "__main__":
    main()
