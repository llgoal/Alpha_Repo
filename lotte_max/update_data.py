#!/usr/bin/env python3
"""Rebuild results.json from the official BCLC Lotto Max history file.

Usage:
  python3 update_data.py              # download the latest file from BCLC (PlayNow)
  python3 update_data.py --csv FILE   # use a local LOTTOMAX.csv (or .zip) instead

Only the main draw (SEQUENCE NUMBER 0) is kept; MaxMillions draws are ignored.
Output is sorted newest first, same shape the web page already reads.
"""
import argparse
import csv
import io
import json
import os
import sys
import urllib.request
import zipfile

SOURCE_URL = "https://www.playnow.com/resources/documents/downloadable-numbers/LOTTOMAX.zip"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "results.json")


def read_csv_text(raw: bytes, name: str) -> str:
    if name.lower().endswith(".zip") or raw[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            csv_names = [n for n in zf.namelist() if n.lower().endswith(".csv")]
            if not csv_names:
                sys.exit("No CSV file found inside the zip.")
            raw = zf.read(csv_names[0])
    return raw.decode("utf-8-sig")


def parse(text: str):
    draws = {}
    for row in csv.DictReader(io.StringIO(text)):
        if row.get("PRODUCT", "").strip().upper() != "LOTTO MAX":
            continue
        if int(row["SEQUENCE NUMBER"]) != 0:
            continue  # MaxMillions lines
        nums = sorted(int(row[f"NUMBER DRAWN {i}"]) for i in range(1, 8))
        draws[row["DRAW DATE"]] = {
            "drawDate": row["DRAW DATE"],
            "drawNumber": int(row["DRAW NUMBER"]),
            "numbers": [f"{n:02d}" for n in nums],
            "bonus": f"{int(row['BONUS NUMBER']):02d}",
        }
    return sorted(draws.values(), key=lambda d: d["drawDate"], reverse=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", help="local LOTTOMAX.csv or LOTTOMAX.zip")
    args = ap.parse_args()

    if args.csv:
        with open(args.csv, "rb") as f:
            raw = f.read()
        name = args.csv
    else:
        print(f"Downloading {SOURCE_URL} ...")
        req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read()
        name = "LOTTOMAX.zip"

    draws = parse(read_csv_text(raw, name))
    if not draws:
        sys.exit("No Lotto Max draws parsed; file format may have changed.")

    with open(OUT, "w") as f:
        f.write("[\n")
        f.write(",\n".join("  " + json.dumps(d, separators=(",", ":")) for d in draws))
        f.write("\n]\n")
    print(f"Wrote {len(draws)} draws ({draws[-1]['drawDate']} to {draws[0]['drawDate']}) to {OUT}")


if __name__ == "__main__":
    main()
