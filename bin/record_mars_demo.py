#!/usr/bin/env python3
"""Record the runs that the MARS demo page (mars/) replays.

    python bin/record_mars_demo.py /path/to/MARS_code

MARS_code is the folder that holds app/ and src/. It is only read, never copied:
the page gets the results in mars/recordings/, not the Python source. Needs numpy
and torch (CPU is enough); no language model is loaded.
"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parent.parent / "mars" / "recordings"

# Same ids and parameters as PRESETS in mars/app.js: n_m, n_j, n_edges, seed.
PRESETS = {
    "paper40": (10, 100, 40, 0),
    "paper": (10, 100, 0, 0),
    "small": (4, 16, 6, 3),
    "ood": (20, 200, 0, 0),
}
PATHWAYS = ("auto", "repair", "rerun")
ARRAYS = ("processing_time", "due", "ready", "setup_time", "precedence", "machine_eligibility", "priority")


def delta(base, data):
    """data as its schedule plus [flat index, value] pairs where it differs from base."""
    if data["_dtypes"] != base["_dtypes"]:
        raise SystemExit("a run changed a dtype, which the page cannot restore")
    edits = {}
    for key in ARRAYS:
        # object dtype keeps ints, floats and the "Infinity" strings as they are in the JSON
        a, b = (np.array(d[key], dtype=object).ravel() for d in (base, data))
        changed = [[int(i), b[i]] for i in np.flatnonzero(a != b)]
        if changed:
            edits[key] = changed
    return {"edits": edits, "schedule": data["schedule"]}


def call(fn, payload):
    """Through JSON both ways, like a request to app/server.py."""
    from app.instance_io import jsonable

    out = fn(json.loads(json.dumps(payload)))
    return json.loads(json.dumps(jsonable(out), allow_nan=False))


def write(name, obj):
    path = OUT / f"{name}.json"
    path.write_text(json.dumps(obj, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{path.name}: {path.stat().st_size / 1e6:.2f} MB", flush=True)


def record(mars_code, preset):
    sys.path.insert(0, mars_code)
    from app import runner

    n_m, n_j, n_edges, seed = PRESETS[preset]
    scheduler = runner.DEFAULT_RULE
    instance = call(runner.generate, {"n_m": n_m, "n_j": n_j, "n_edges": n_edges, "seed": seed,
                                      "scheduler": scheduler, "example_seed": 7})
    base = instance["data"]
    code = {e["type"]: e["code"] for e in instance["examples"]}
    codes = [e["code"] for e in instance["examples"]]
    codes.append(f"{code['due-date-change']}\n---\n{code['job-swap-same-machine']}")

    runs = {}
    for text in codes:
        for pathway in PATHWAYS:
            r = call(runner.run, {"data": base, "mode": "code", "input": text, "pathway": pathway,
                                  "scheduler": scheduler, "options": {}})
            after = r.get("data_after")
            if after:
                r["data_after"] = delta(base, after)
            if r["status"] == "ok":
                schedule = {m: [job[0] for job in jobs] for m, jobs in r["schedule_after"].items()}
                d = call(runner.load, {"data": {**after, "schedule": schedule}, "source": "accepted", "scheduler": scheduler})
                r["accepted"] = {"data": delta(base, d["data"]), "timed": d["timed"], "metrics": d["metrics"]}
            runs[f"{pathway}\n{text}"] = r
    write(preset, {"instance": instance, "runs": runs})


def main():
    mars_code = str(Path(sys.argv[1]).resolve())
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as pool:
        for done in [pool.submit(record, mars_code, preset) for preset in PRESETS]:
            done.result()
    sys.path.insert(0, mars_code)
    from app import runner

    health = runner.health()
    write("engine", {k: health[k] for k in ("python", "numpy")})


if __name__ == "__main__":
    main()
