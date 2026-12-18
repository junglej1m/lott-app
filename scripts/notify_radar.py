#!/usr/bin/env python3
"""
Degenerate Lottery Generator — Deduplicated GitHub Issue Push Notifier.

Reads `radar.json` and opens a GitHub Issue mentioning `@junglej1m` whenever a
NEW `BUY` draw appears in the next 14 days (Oz Lotto >= $90M or active
Millionaire Medley Promo Week). Deduplicated per draw/promo week so it never
spams.
"""

import argparse
import datetime
import json
import os
import urllib.request

APP_URL = "https://junglej1m.github.io/lott-app/"
PDF_URL = "https://junglej1m.github.io/lott-app/GAME_PLAN_2_LOTTERY_CHEAT_SHEET.pdf"


def build_alerts_from_radar(payload: dict, mention: str = "junglej1m") -> list:
    playable = [e for e in payload.get("events_14d", []) if e.get("status") in ("BUY", "OPTIONAL")]
    alerts = []

    for ev in playable:
        if ev.get("game") != "oz":
            continue
        key = f"oz-{ev['draw_number']}"
        tag = "BUY (+EV)" if ev.get("status") == "BUY" else "OPTIONAL (LEAST-BAD)"
        title = f"[{tag}] Oz Lotto #{ev['draw_number']} ({ev['jackpot_text']}) — {ev['date_pretty']} [{key}]"
        body = (
            f"@{mention} — **{tag} window on Degenerate Lottery Generator**\n\n"
            f"- **Game:** Oz Lotto (`#{ev['draw_number']}`, **{ev['date_pretty']}**)\n"
            f"- **Jackpot:** **{ev['jackpot_text']}**\n"
            f"- **Why:** {ev['reason']}\n\n"
            f"**Roll fresh numbers:** {APP_URL}\n"
            f"*(SA The Lott `$1.50/g` or WA via brother 4-game splits `$5.80 = $1.45/g`. Standard marked games only; still negative EV on average — gamble responsibly, Gambling Help 1800 858 858.)*\n\n"
            f"1-page cheat sheet: {PDF_URL}\n"
        )
        alerts.append({"key": key, "title": title, "body": body})

    med_by_week = {}
    for ev in playable:
        if ev.get("game") != "medley":
            continue
        dt = datetime.date.fromisoformat(ev["date"])
        iso_yr, iso_wk, _ = dt.isocalendar()
        wk_key = f"medley-{iso_yr}-W{iso_wk:02d}"
        med_by_week.setdefault(wk_key, []).append(ev)

    for wk_key, evs in sorted(med_by_week.items()):
        draws_str = ", ".join(f"{e['date_pretty']} (#{e['draw_number']})" for e in evs)
        title = f"[OPTIONAL (LEAST-BAD)] Weekday Windfall / Medley Promo Week ({len(evs)} draw(s)) [{wk_key}]"
        body = (
            f"@{mention} — **OPTIONAL (LEAST-BAD, NOT +EV): Weekday Windfall / Medley Promo Week**\n\n"
            f"- **Draws:** {draws_str}\n"
            f"- **Why:** {evs[0]['reason']}\n\n"
            f"**Roll fresh `32–45` numbers:** {APP_URL}\n"
            f"*(SA The Lott `$2.70` min 4 games = `$0.675/g`; WA via brother multiples of 3 games = `$2.00 = $0.667/g`. Still negative EV on average — Gambling Help 1800 858 858.)*\n\n"
            f"1-page cheat sheet: {PDF_URL}\n"
        )
        alerts.append({"key": wk_key, "title": title, "body": body})

    return alerts


def github_api_request(method: str, path: str, token: str, body: dict = None):
    url = f"https://api.github.com{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "DegenerateLotteryNotifier/1.0",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def existing_issue_keys(repo: str, token: str, max_pages: int = 10) -> set:
    """Paginate through all repo issues (open + closed) so duplicates are never missed past 100 issues."""
    keys = set()
    for page in range(1, max_pages + 1):
        issues = github_api_request("GET", f"/repos/{repo}/issues?state=all&per_page=100&page={page}", token)
        if not issues:
            break
        for iss in issues:
            title = iss.get("title", "")
            if "[" in title and "]" in title:
                keys.add(title.rsplit("[", 1)[-1].rstrip("]"))
        if len(issues) < 100:
            break
    return keys


def send_alerts(alerts: list, repo: str, token: str, dry_run: bool = False) -> list:
    if not alerts:
        print("HOLD — no BUY draws in the next 14 days; no notification sent.")
        return []
    if dry_run:
        for a in alerts:
            print(f"[DRY-RUN] Would open issue: {a['title']}")
        return alerts

    seen = existing_issue_keys(repo, token)
    created = []
    for a in alerts:
        if a["key"] in seen:
            print(f"Already notified for [{a['key']}] — skipping duplicate.")
            continue
        res = github_api_request("POST", f"/repos/{repo}/issues", token, {"title": a["title"], "body": a["body"]})
        print(f"Created alert issue #{res['number']}: {res['html_url']}")
        created.append(res)
    return created


def main():
    ap = argparse.ArgumentParser(description="Send deduplicated GitHub Issue BUY alerts.")
    ap.add_argument("--radar", default="radar.json")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "junglej1m/lott-app"))
    ap.add_argument("--mention", default="junglej1m")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--test-alert", action="store_true")
    args = ap.parse_args()

    with open(args.radar) as f:
        payload = json.load(f)

    if args.test_alert:
        ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M")
        alerts = [{
            "key": f"test-{ts}",
            "title": f"[TEST] Degenerate Lottery Generator Alerts Active [test-{ts}]",
            "body": (
                f"@{args.mention} — **Degenerate Lottery Generator** alerts are live!\n\n"
                f"- **Current Call:** `{payload['overall_verdict']}`\n"
                f"- **Detail:** {payload['wait_until']['detail']}\n"
                f"- **App:** {APP_URL}\n"
            ),
        }]
    else:
        alerts = build_alerts_from_radar(payload, mention=args.mention)

    token = os.environ.get("GITHUB_TOKEN", "")
    if not args.dry_run and not token:
        raise SystemExit("GITHUB_TOKEN is required unless --dry-run is set.")
    send_alerts(alerts, args.repo, token, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
