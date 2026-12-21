"""Rebuild surveys.json from the two CCFRP derived CSVs, using only Python's standard library.

Source: Johnston et al. (2026), CC BY 4.0
https://opc.dataone.org/view/urn%3Auuid%3A0f6bc702-060d-4b02-b7ce-3a81b8647138

python3 scripts/build_reef_atlas.py <effort.csv> <length.csv> > surveys.json
Before replacing public/reef-atlas/surveys.json, compare the values to the previous
snapshot. Check the map, photo coverage, years and attribution for new releases.
"""

import csv
import json
import statistics
import sys
from collections import defaultdict

TOTAL = "All species"
STATE = "All areas"
SITES = ("MPA", "REF")


def records(path):
    with open(path, encoding="utf-8-sig", newline="") as file:
        yield from csv.DictReader(file)


def aggregate(effort_path, length_path):
    # Each cell visited on a trip has equal weight. Keep zero catches in the
    # denominator, summing the species within each visit for the totals.
    cells = defaultdict(lambda: [0.0, 0.0, 0])
    missing = set()
    for row in records(effort_path):
        area, year, site = row["Area"], row["Year"], row["MPA_Status"]
        value = row["BPUE_biomass(kg)_per_angler_hour"]
        for name in (row["Common_Name"], TOTAL):
            cell = cells[area, name, year, site, row["ID_Cell_per_Trip"]]
            cell[0] += float(row["CPUE_catch_per_angler_hour"])
            if value == "NA":
                missing.update([(area, name, year, site), (STATE, name, year, site)])
            else:
                cell[1] += float(value)
            cell[2] += int(row["Count"])

    lengths = defaultdict(list)
    for row in records(length_path):
        if row["Length_cm"] != "NA":
            key = row["Area"], row["Common_Name"], row["Year"], row["Site"], row["ID_Cell_per_Trip"]
            lengths[key].append(float(row["Length_cm"]))

    rates, sizes = defaultdict(list), defaultdict(list)
    for visits, groups in ((cells, rates), (lengths, sizes)):
        for (area, name, year, site, _), values in visits.items():
            for place in (area, STATE):
                groups[place, name, year, site].append(values)

    output = {}
    for key, visits in rates.items():
        area, name, year, site = key
        measured = sizes.get(key, [])
        total = sum(v[2] for v in visits)
        if not total and not measured and name != TOTAL:
            continue  # The browser restores zeros using the all-species survey calendar.
        catch = estimates([v[0] for v in visits])
        mass = estimates([v[1] for v in visits]) if name == TOTAL or key not in missing else [None, None]
        record = [*catch, *mass, total]
        if measured:
            record.extend(estimates([statistics.mean(group) for group in measured]))
            record.append(sum(map(len, measured)))
        if key in missing:
            record.extend([None] * (8 - len(record)) + [1])
        series = output.setdefault(area, {}).setdefault(name, {})
        series.setdefault(year, [None, None])[SITES.index(site)] = record
    return output


def estimates(values):
    error = statistics.stdev(values) / len(values) ** 0.5 if len(values) > 1 else None
    return [round(statistics.mean(values), 5), round(error, 5) if error is not None else None]


def eligible(series):
    def enough(site):
        return site and len(site) > 7 and site[4] >= 5 and (site[7] or 0) >= 5

    return sum(all(enough(site) for site in pair) for pair in series.values()) >= 5


def filter_menus(data):
    # Filter only after calculating all-area and all-species summaries.
    result = {}
    for area, species in sorted(data.items()):
        calendar = species[TOTAL]
        if sum(all(pair) for pair in calendar.values()) < 5:
            continue
        selected = {name: rows for name, rows in sorted(species.items()) if name != TOTAL and eligible(rows)}
        result[area] = {
            name: dict(sorted(rows.items())) for name, rows in {TOTAL: calendar, **selected}.items()
        }
    return result


if __name__ == "__main__":
    print(json.dumps(filter_menus(aggregate(*sys.argv[1:])), allow_nan=False, separators=(",", ":")))
