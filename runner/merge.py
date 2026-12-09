import datetime
import glob
import json
import os
import sys


def order(key):
    return [int(x) for x in key.split(".")]


def main():
    src, dst, missing = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
    base = sys.argv[4]
    ran = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    runs_by_test = {}
    for path in sorted(glob.glob(os.path.join(src, "**", "*.jsonl"), recursive=True)):
        key = os.path.basename(path)[:-len(".jsonl")]
        with open(path) as f:
            for line in f:
                if line.strip():
                    r = json.loads(line)
                    entry = {k: v for k, v in r.items() if k not in ("id", "kind")}
                    runs_by_test.setdefault(r["id"], {})[key] = entry
    results = {}
    for tid, runs in runs_by_test.items():
        merged = {}
        if os.path.exists(os.path.join(base, f"{tid}.json")):
            with open(os.path.join(base, f"{tid}.json")) as f:
                merged = json.load(f)
        merged.update(runs)
        for m in missing:
            merged[m] = {"missing": True, "ran": ran}
        results[tid] = dict(sorted(merged.items(), key=lambda kv: order(kv[0])))
    os.makedirs(dst, exist_ok=True)
    with open(os.path.join(dst, "results.json"), "w") as f:
        json.dump({"missing": missing, "results": results}, f, indent=2, sort_keys=True)
    for tid, runs in results.items():
        with open(os.path.join(dst, f"{tid}.json"), "w") as f:
            json.dump(runs, f, indent=2)
            f.write("\n")


if __name__ == "__main__":
    main()
