import glob
import json
import os
import sys


def main():
    src, dst, missing = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
    results = {}
    for path in sorted(glob.glob(os.path.join(src, "**", "*.jsonl"), recursive=True)):
        minor = os.path.basename(path)[:-len(".jsonl")]
        with open(path) as f:
            for line in f:
                if line.strip():
                    r = json.loads(line)
                    entry = {k: v for k, v in r.items() if k not in ("id", "kind")}
                    results.setdefault(r["id"], {})[minor] = entry
    for m in missing:
        for runs in results.values():
            runs[m] = {"missing": True}
    os.makedirs(dst, exist_ok=True)
    with open(os.path.join(dst, "results.json"), "w") as f:
        json.dump({"missing": missing, "results": results}, f, indent=2, sort_keys=True)
    for tid, runs in results.items():
        with open(os.path.join(dst, f"{tid}.json"), "w") as f:
            json.dump(dict(sorted(runs.items(), key=lambda kv: [int(x) for x in kv[0].split(".")])), f, indent=2)
            f.write("\n")


if __name__ == "__main__":
    main()
