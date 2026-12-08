import json
import os
import re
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


def main():
    with open("data/versions.json") as f:
        minors = json.load(f)
    include, missing = [], []
    for m in minors:
        tag = latest(m)
        if tag:
            include.append({"minor": m, "tag": tag})
        else:
            missing.append(m)
    with open(os.environ.get("GITHUB_OUTPUT", "/dev/stdout"), "a") as f:
        f.write(f"matrix={json.dumps({'include': include})}\n")
        f.write(f"missing={json.dumps(missing)}\n")


if __name__ == "__main__":
    main()
