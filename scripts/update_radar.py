#!/usr/bin/env python3
"""
Degenerate Lottery Generator — Live HOLD / BUY Radar & Wait-Until-X Forecast.

Fetches official live data from Lotterywest's public JSON API
(https://www.lotterywest.wa.gov.au/api/games) and outputs a clear HOLD or BUY
verdict for the next 14 days — plus an explicit `wait_until` date when the
earliest possible BUY lies outside the 14-day window:
  - Oz Lotto (Tue): BUY at >= $90M regular (or >= $73M with +30% Prize Boost).
    If below $90M, projects forward along Australia's standard rollover ladder
    ($4M -> $10M -> $15M -> $20M -> $30M -> $40M -> $50M -> $70M -> $90M) to find
    the earliest possible BUY date.
  - Millionaire Medley (Mon/Wed/Fri): Auto-detects active Promo Weeks (Double Win
    Day / Cashcade) from Monday/Wednesday Div 4-6 payouts (100% Mon->Wed & 91% Fri).
  - Lucky Lotteries (Non-WA / The Lott): Break-even triggers ($37M+ Mega / $29.5M+ Super).

Usage:
  python3 src/radar_check.py
  python3 src/radar_check.py --out web/radar.json
"""

import argparse
import datetime
import json
import os
import urllib.request

LOTTERYWEST_API = "https://www.lotterywest.wa.gov.au/api/games"


def project_next_oz_jackpot_m(current_m: float) -> float:
    """Typical Australian Oz Lotto rollover ladder ($M) after an unwon draw."""
    if current_m < 10:
        return 10.0
    if current_m < 15:
        return 15.0
    if current_m < 20:
        return 20.0
    if current_m < 30:
        return 30.0
    if current_m < 40:
        return 40.0
    if current_m < 50:
        return 50.0
    if current_m < 70:
        return 70.0
    return current_m + 20.0


def fetch_lotterywest_games(timeout: int = 12) -> dict:
    req = urllib.request.Request(
        LOTTERYWEST_API,
        headers={"User-Agent": "DegenerateLotteryGenerator/1.0 (https://junglej1m.github.io/lott-app/)"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))["data"]


def parse_iso_date(iso_str: str) -> datetime.date:
    return datetime.date.fromisoformat(iso_str[:10])


def detect_medley_promo_from_result(result_row: dict) -> dict:
    """Detect Medley promo draw from live Div 4-6 payouts (normal Div4 ~$25-33, Div6 ~$10-15; promo ~1.8x-2.3x)."""
    divs = result_row.get("divisions") or {}
    d4 = float((divs.get("4") or {}).get("each") or 0.0)
    d5 = float((divs.get("5") or {}).get("each") or 0.0)
    d6 = float((divs.get("6") or {}).get("each") or 0.0)
    is_promo = (d4 >= 42.0) or (d6 >= 18.0)
    return {
        "draw_date": result_row.get("draw_date"),
        "draw_num": result_row.get("draw_num"),
        "div4_each": round(d4, 2),
        "div5_each": round(d5, 2),
        "div6_each": round(d6, 2),
        "is_promo": is_promo,
    }


def project_earliest_oz_buy(start_date: datetime.date, start_jp_m: float, start_draw_num: int) -> dict:
    """Project week-by-week along the Oz Lotto rollover ladder until jackpot >= $90M."""
    d, jp, num = start_date, start_jp_m, start_draw_num
    steps = 0
    while jp < 90.0 and steps < 12:
        d += datetime.timedelta(days=7)
        jp = project_next_oz_jackpot_m(jp)
        num += 1
        steps += 1
    return {
        "date": d.isoformat(),
        "date_pretty": d.strftime("%a %-d %b %Y"),
        "draw_number": num,
        "projected_jackpot_m": jp,
        "weeks_away": steps,
        "is_confirmed": steps == 0,
    }


def build_radar_payload(games_data: dict, now_utc: datetime.datetime = None) -> dict:
    if now_utc is None:
        now_utc = datetime.datetime.now(datetime.timezone.utc)
    today = now_utc.date()
    horizon = today + datetime.timedelta(days=14)

    events = []

    # 1. OZ LOTTO (ID 5130) — Tuesdays
    oz = games_data["5130"]
    oz_up = oz["upcoming_draw"]
    oz_date = parse_iso_date(oz_up["draw_close"])
    oz_jp_m = round(float(oz_up.get("jackpot") or 0) / 1e6, 2)
    oz_draw_num = int(oz_up["draw_number"])
    earliest_oz_buy = project_earliest_oz_buy(oz_date, oz_jp_m, oz_draw_num)

    cur_date, cur_jp, cur_num = oz_date, oz_jp_m, oz_draw_num
    step_idx = 0
    while cur_date <= horizon:
        is_confirmed = (step_idx == 0)
        if cur_jp >= 90.0:
            status = "BUY"
            reason = f"${cur_jp:g}M hits our $90M+ buy zone."
        elif cur_jp >= 73.0:
            status = "WATCH"
            reason = f"${cur_jp:g}M — BUY only if a +30% Prize Boost is announced."
        else:
            status = "HOLD"
            reason = (
                f"Only ${cur_jp:g}M (way below $90M+ buy zone)."
                if is_confirmed
                else f"Max ~${cur_jp:g}M if prior draw rolls over (still below $90M+)."
            )

        events.append({
            "date": cur_date.isoformat(),
            "date_pretty": cur_date.strftime("%a %-d %b"),
            "weekday": cur_date.strftime("%a"),
            "game": "oz",
            "game_label": "Oz Lotto",
            "draw_number": cur_num,
            "confirmed": is_confirmed,
            "jackpot_m": cur_jp,
            "jackpot_text": f"${cur_jp:g}M" + ("" if is_confirmed else " (max est.)"),
            "status": status,
            "meets_criteria": status == "BUY",
            "reason": reason,
        })
        cur_date += datetime.timedelta(days=7)
        cur_jp = project_next_oz_jackpot_m(cur_jp)
        cur_num += 1
        step_idx += 1

    # 2. MILLIONAIRE MEDLEY (ID 5303) — Mon / Wed / Fri
    med = games_data["5303"]
    med_up = med["upcoming_draw"]
    med_next_date = parse_iso_date(med_up["draw_close"])
    med_next_num = int(med_up["draw_number"])
    med_recent = [detect_medley_promo_from_result(r) for r in (med.get("results") or [])[:10]]

    active_week_iso = med_next_date.isocalendar()[:2]
    same_week_promos = [
        r for r in med_recent
        if r["is_promo"] and datetime.date.fromisoformat(r["draw_date"]).isocalendar()[:2] == active_week_iso
    ]
    same_week_checked = [
        r for r in med_recent
        if datetime.date.fromisoformat(r["draw_date"]).isocalendar()[:2] == active_week_iso
    ]
    last_promo = next((r for r in med_recent if r["is_promo"]), None)

    cur_date, cur_num = med_next_date, med_next_num
    while cur_date <= horizon:
        iso_wk = cur_date.isocalendar()[:2]
        wd = cur_date.strftime("%a")
        if iso_wk == active_week_iso and same_week_promos:
            status = "BUY"
            reason = f"Promo week confirmed ({same_week_promos[0]['draw_date']} Div 4 = ${same_week_promos[0]['div4_each']:.2f}) — ~83–99% value!"
        elif iso_wk == active_week_iso and same_week_checked and wd in ("Wed", "Fri"):
            status = "HOLD"
            reason = f"Normal week (no Double Win / Cashcade promo)."
        else:
            status = "WATCH"
            reason = "Normal unless Monday's draw triggers a Double Win / Cashcade promo week."

        events.append({
            "date": cur_date.isoformat(),
            "date_pretty": cur_date.strftime("%a %-d %b"),
            "weekday": wd,
            "game": "medley",
            "game_label": "Millionaire Medley",
            "draw_number": cur_num,
            "confirmed": cur_date == med_next_date,
            "jackpot_m": 1.0,
            "jackpot_text": "$1M" + (" (PROMO!)" if status == "BUY" else ""),
            "status": status,
            "meets_criteria": status == "BUY",
            "reason": reason,
        })
        delta = 3 if cur_date.weekday() == 4 else 2
        cur_date += datetime.timedelta(days=delta)
        cur_num += 1

    # 3. Context Watch (Hard Skip Reminders)
    context_skip = []
    for gid, label in (("5132", "Powerball"), ("5127", "Saturday Lotto")):
        g = games_data.get(gid) or {}
        up = g.get("upcoming_draw") or {}
        if up:
            jp_m = round(float(up.get("jackpot") or 0) / 1e6, 2)
            context_skip.append({
                "date": parse_iso_date(up["draw_close"]).isoformat(),
                "game_label": label,
                "draw_number": int(up["draw_number"]),
                "jackpot_text": up.get("jackpot_text") or f"${jp_m:g}M",
                "status": "HOLD",
            })

    events.sort(key=lambda e: (e["date"], e["game"]))
    playable = [e for e in events if e["meets_criteria"]]

    if playable:
        first_buy = playable[0]
        signal = "BUY"
        headline = f"BUY — {first_buy['game_label']} ({first_buy['jackpot_text']}) on {first_buy['date_pretty']}"
        wait_until_text = f"BUY NOW ({first_buy['date_pretty']})"
        wait_until_detail = first_buy["reason"]
    else:
        signal = "HOLD"
        headline = f"HOLD — Wait until at least {earliest_oz_buy['date_pretty']}"
        wait_until_text = f"Wait until {earliest_oz_buy['date_pretty']}"
        wait_until_detail = (
            f"Nothing worth buying in the next 14 days. Oz Lotto is only ${oz_jp_m:g}M ({oz_date.strftime('%a %-d %b')}), "
            f"so the earliest it can roll to $90M+ is {earliest_oz_buy['date_pretty']} "
            f"(unless a surprise Monday Medley promo week drops sooner)."
        )

    return {
        "generated_at_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "horizon_start": today.isoformat(),
        "horizon_end": horizon.isoformat(),
        "source": LOTTERYWEST_API,
        "signal": signal,
        "playable_count_14d": len(playable),
        "overall_verdict": headline,
        "wait_until": {
            "date": earliest_oz_buy["date"],
            "date_pretty": earliest_oz_buy["date_pretty"],
            "label": wait_until_text,
            "detail": wait_until_detail,
            "outside_14d": earliest_oz_buy["date"] > horizon.isoformat(),
            "earliest_oz_buy": earliest_oz_buy,
        },
        "oz_next": {
            "draw_number": oz_draw_num,
            "date": oz_date.isoformat(),
            "date_pretty": oz_date.strftime("%a %-d %b"),
            "jackpot_m": oz_jp_m,
        },
        "medley_status": {
            "active_promo_week": bool(same_week_promos),
            "last_detected_promo": last_promo,
            "recent_draws": med_recent[:5],
        },
        "lucky_lotteries_note": {
            "mega_breakeven_m": 36.7,
            "super_breakeven_m": 29.1,
            "message": "Not sold in WA. Check The Lott: BUY only if Mega >= $37M or Super >= $29.5M.",
            "url": "https://www.thelott.com/lucky-lotteries",
        },
        "events_14d": events,
        "context_skip": context_skip,
    }


def print_report(payload: dict):
    print(f"=== DEGENERATE LOTTERY GENERATOR — LIVE RADAR ({payload['horizon_start']} -> {payload['horizon_end']}) ===")
    print(f"  SIGNAL  : {payload['signal']}")
    print(f"  VERDICT : {payload['overall_verdict']}")
    print(f"  DETAIL  : {payload['wait_until']['detail']}\n")

    print(f"  {'Date':<14} {'Game':<20} {'Draw':>6}  {'Jackpot':<16} {'Call':<6} Note")
    print("  " + "-" * 92)
    for e in payload["events_14d"]:
        print(f"  {e['date_pretty']:<14} {e['game_label']:<20} #{e['draw_number']:<5}  {e['jackpot_text']:<16} {e['status']:<6} {e['reason']}")


def main():
    ap = argparse.ArgumentParser(description="Degenerate Lottery Generator — Live HOLD/BUY radar.")
    ap.add_argument("--out", type=str, default=None, help="Optional JSON output path (e.g. web/radar.json)")
    args = ap.parse_args()

    games_data = fetch_lotterywest_games()
    payload = build_radar_payload(games_data)
    print_report(payload)

    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "w") as f:
            json.dump(payload, f, indent=2)
        print(f"\nWrote {args.out}")


if __name__ == "__main__":
    main()
