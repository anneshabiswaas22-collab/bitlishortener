"""Regenerate the offline Tinybird reference with chdb 2.1.1 and tornado 6.6.2.

Run from this checkout only. The templates are the repository's own v4 SQL
nodes. No hosted endpoint, customer data or Tinybird token is involved.
"""
import json
import re
from pathlib import Path

import chdb
from tornado.template import Template

HERE = Path(__file__).resolve().parent
PIPES = HERE.parents[4] / "packages" / "tinybird" / "pipes"
CLICKS = json.loads((HERE / "clicks.json").read_text())


def quote(value, *_args):
    return "'" + value.replace("'", "''") + "'"


def node(pipe, name, group):
    source = (PIPES / f"v4_{pipe}.pipe").read_text().split(f"NODE {name}\n")[1]
    sql = source.split("\nNODE ")[0].split("%\n", 1)[1]
    # Tinybird binds string literals and treats absent query params as undefined.
    params = dict(workspaceId=quote("ws_one"), groupBy=group, timezone="UTC",
                  granularity="day", start="2026-02-01 00:00:00.000",
                  end="2026-02-04 23:59:59.999")
    sql = re.sub(r"defined\(\s*(\w+)\s*\)", lambda m: str(m[1] in params), sql)
    return Template(sql, autoescape=None).generate(
        String=quote, DateTime64=quote, DateTime=quote, **params
    ).decode().strip()


def reference(group):
    data = []
    for row in CLICKS:
        fields = ", ".join(f"{quote(row[col])} AS {col}" for col in ("country", "device", "referer"))
        data.append(f"""SELECT parseDateTime64BestEffort({quote(row['timestamp'])}, 3, 'UTC') AS timestamp,
            'ws_one' AS workspace_id, {fields}, 'link_a' AS link_id, '' AS url,
            '' AS referer_url, '' AS region, '' AS city, '' AS continent,
            '' AS browser, '' AS os, 'link' AS trigger""")
    sources = ["dub_click_events_mv AS (" + " UNION ALL ".join(data) + ")"]
    if group == "timeseries":
        for name in ("day_intervals", "timeseries_clicks_data"):
            sources.append(f"{name} AS ({node('timeseries', name, group)})")
        select = node("timeseries", "timeseries_clicks", group) + " ORDER BY groupByField"
    elif group == "count":
        select = node("count", "count_clicks", group)
    else:
        select = node("group_by", "group_by_clicks", group)
    result = chdb.query("WITH " + ", ".join(sources) + " " + select, "JSONEachRow")
    return [{**row, "clicks": int(row["clicks"])}
            for row in map(json.loads, str(result).splitlines())]


if __name__ == "__main__":
    groups = ["count", "timeseries", "countries", "devices", "referers"]
    fixtures = {group: reference(group) for group in groups}
    (HERE / "tinybird.json").write_text(json.dumps(fixtures, indent=2) + "\n")
