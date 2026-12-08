#!/usr/bin/env python3
"""Turn the Rythmik visit log into /var/lib/rythmik/stats.json for the admin page.

The log (see deploy/nginx.conf) holds one line per counted request:
    <ISO time> <status> <bytes> <path>
with no IP address or browser details. Day counts are kept in days.json, so
numbers survive log rotation. Run from cron every few minutes.
"""
import gzip
import json
import os
import re
import sys
from datetime import date, datetime, timedelta, timezone

LOG_DIR = os.environ.get("RYTHMIK_LOG_DIR", "/var/log/rythmik")
OUT_DIR = os.environ.get("RYTHMIK_STATS_DIR", "/var/lib/rythmik")

ACTIONS = [
    "play", "record", "export-beat", "export-song", "export-vocal", "export-remix",
    "export-project", "share-link", "shared-open", "clip",
]
KEYS = ["views", "opens"] + ACTIONS
LINE = re.compile(r"^(\d{4}-\d{2}-\d{2})T\S+ (\d{3}) \d+ (\S+)$")


def key_for(status, path):
    if path in ("/", "/index.html") and status in ("200", "304"):
        return "views"
    if path in ("/studio/", "/studio/index.html") and status in ("200", "304"):
        return "opens"
    if path.startswith("/e/") and status == "204":
        action = path[3:]
        return action if action in ACTIONS else None
    return None


def read_logs():
    counts = {}
    if not os.path.isdir(LOG_DIR):
        return counts
    for name in sorted(os.listdir(LOG_DIR)):
        if not name.startswith("site.log"):
            continue
        path = os.path.join(LOG_DIR, name)
        opener = gzip.open if name.endswith(".gz") else open
        try:
            with opener(path, "rt", encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    m = LINE.match(line.strip())
                    if not m:
                        continue
                    day, status, p = m.groups()
                    k = key_for(status, p)
                    if k:
                        counts.setdefault(day, {}).setdefault(k, 0)
                        counts[day][k] += 1
        except OSError:
            continue
    return counts


def load_days():
    try:
        with open(os.path.join(OUT_DIR, "days.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def write_json(name, data):
    path = os.path.join(OUT_DIR, name)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, separators=(",", ":"))
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def summed(days, day_list):
    out = {k: 0 for k in KEYS}
    for d in day_list:
        for k, v in days.get(d, {}).items():
            if k in out:
                out[k] += v
    out["exports"] = sum(out[k] for k in ACTIONS if k.startswith("export-"))
    return out


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    days = load_days()
    # Days still in the logs are recounted from scratch; older days are kept.
    days.update(read_logs())
    write_json("days.json", days)

    today = datetime.now(timezone.utc).date()
    iso = lambda d: d.isoformat()
    last = lambda n: [iso(today - timedelta(days=i)) for i in range(n)]
    since = min(days) if days else None

    series = []
    for i in range(29, -1, -1):
        d = iso(today - timedelta(days=i))
        row = summed(days, [d])
        row["day"] = d
        series.append(row)

    weeks = []
    monday = today - timedelta(days=today.weekday())
    first = date.fromisoformat(since) if since else today
    while monday + timedelta(days=6) >= first and len(weeks) < 26:
        row = summed(days, [iso(monday + timedelta(days=i)) for i in range(7)])
        row["week"] = iso(monday)
        weeks.append(row)
        monday -= timedelta(days=7)
    weeks.reverse()

    stats = {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "since": since,
        "total": summed(days, list(days)),
        "today": summed(days, last(1)),
        "last7": summed(days, last(7)),
        "last30": summed(days, last(30)),
        "days": series,
        "weeks": weeks,
    }
    write_json("stats.json", stats)


if __name__ == "__main__":
    sys.exit(main())
