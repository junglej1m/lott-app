#!/usr/bin/env python3
"""
Game Plan #2 — Live 14-Day Upcoming Draw Radar.

Fetches official live data from Lotterywest's public JSON API
(https://www.lotterywest.wa.gov.au/api/games) and checks every draw in the next
14 days against Game Plan #2's verified criteria:
  - Window C (Oz Lotto): >= $90M regular, or >= $73M with +30% Prize Boost.
    Also projects the realistic max jackpot if the next Tuesday draw rolls over.
  - Window B (Millionaire Medley / Weekday Windfall): Automatically detects active
    Promo Weeks (Double Win Day / Cashcade) from live Monday/Wednesday Div 4-6
    payouts (100% Mon->Wed & 91% Mon->Fri follow-through) and lists all Mon/Wed/Fri
    draws in the next 14 days.
  - Window A (Lucky Lotteries): Not sold in WA (not in Lotterywest API); emits the
    exact break-even triggers ($36.7M Mega / $29.1M Super) and links to The Lott.
  - Context Watch: Flags upcoming Powerball & Saturday Lotto draws (e.g. Hard Skip).

Can output a human-readable CLI report and/or write `radar.json` for the web app.

Usage:
  python3 src/radar_check.py
  python3 src/radar_check.py --out web/radar.json
"""

import argparse
import datetime
import json
import os
import sys
import urllib.request

LOTTERYWEST_API = "https://www.lotterywest.wa.gov.au/api/games"

# Typical Oz Lotto rollover step ($M) after an unwon draw
def project_next_oz_jackpot_m(current_m: float) -> float:
    if current_m < 10:
        return 10.0
    if current_m < 15:
        return 15.0
    if current_m < 20:
        return 20.0
    if current_m < 30:
        return 30.0
    if current_m < 50:
        return current_m + 10.0
    return current_m + 20.0


def fetch_lotterywest_games(timeout: int = 12) -> dict:
    req = urllib.request.Request(
        LOTTERYWEST_API,
        headers={"User-Agent": "GamePlan2Radar/1.0 (https://junglej1m.github.io/lott-app/)"},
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


def build_radar_payload(games_data: dict, now_utc: datetime.datetime = None) -> dict:
    if now_utc is None:
        now_utc = datetime.datetime.now(datetime.timezone.utc)
    today = now_utc.date()
    horizon = today + datetime.timedelta(days=14)

    events = []

    # ------------------------------------------------------------------
    # 1. OZ LOTTO (ID 5130) — Tuesdays
    # ------------------------------------------------------------------
    oz = games_data["5130"]
    oz_up = oz["upcoming_draw"]
    oz_date = parse_iso_date(oz_up["draw_close"])
    oz_jp_m = round(float(oz_up.get("jackpot") or 0) / 1e6, 2)
    oz_draw_num = int(oz_up["draw_number"])

    cur_date, cur_jp, cur_num = oz_date, oz_jp_m, oz_draw_num
    step_idx = 0
    while cur_date <= horizon:
        is_confirmed = (step_idx == 0)
        meets_regular = cur_jp >= 90.0
        meets_boost_possible = cur_jp >= 73.0
        if meets_regular:
            status = "PLAY"
            reason = f"${cur_jp:g}M meets $90M+ Game Plan #2 trigger (91-95% surge-adj. RTP)."
        elif meets_boost_possible:
            status = "WATCH"
            reason = f"${cur_jp:g}M — PLAY only if a +30% Prize Boost is advertised (otherwise skip)."
        else:
            status = "SKIP"
            if is_confirmed:
                reason = f"Confirmed ${cur_jp:g}M (far below $90M+ regular / $73M+ Boost trigger)."
            else:
                reason = f"Projected max ~${cur_jp:g}M if prior draw rolls over (still below $90M+ trigger)."

        events.append({
            "date": cur_date.isoformat(),
            "weekday": cur_date.strftime("%a"),
            "game": "oz",
            "game_label": "Oz Lotto",
            "window": "Window C",
            "draw_number": cur_num,
            "confirmed": is_confirmed,
            "jackpot_m": cur_jp,
            "jackpot_text": f"${cur_jp:g}M" + ("" if is_confirmed else " (max est.)"),
            "status": status,
            "meets_criteria": status == "PLAY",
            "reason": reason,
        })
        cur_date += datetime.timedelta(days=7)
        cur_jp = project_next_oz_jackpot_m(cur_jp)
        cur_num += 1
        step_idx += 1

    # ------------------------------------------------------------------
    # 2. MILLIONAIRE MEDLEY (ID 5303) — Mon / Wed / Fri
    # ------------------------------------------------------------------
    med = games_data["5303"]
    med_up = med["upcoming_draw"]
    med_next_date = parse_iso_date(med_up["draw_close"])
    med_next_num = int(med_up["draw_number"])
    med_recent = [detect_medley_promo_from_result(r) for r in (med.get("results") or [])[:10]]

    # Check if the current ISO week already had a promo draw (100% Mon->Wed / 91% Mon->Fri signal!)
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

    cur_date = med_next_date
    cur_num = med_next_num
    while cur_date <= horizon:
        iso_wk = cur_date.isocalendar()[:2]
        wd = cur_date.strftime("%a")
        if iso_wk == active_week_iso and same_week_promos:
            status = "PLAY"
            reason = f"ACTIVE PROMO WEEK detected from {same_week_promos[0]['draw_date']} (Div4=${same_week_promos[0]['div4_each']:.2f}) -> 100% Wed / 91% Fri signal!"
        elif iso_wk == active_week_iso and same_week_checked and wd in ("Wed", "Fri"):
            status = "SKIP"
            reason = f"Normal week confirmed by {same_week_checked[0]['draw_date']} (Div4=${same_week_checked[0]['div4_each']:.2f}, no promo)."
        elif wd == "Mon":
            status = "WATCH"
            reason = "Check Monday night Div 4-6 payouts or The Lott promos; if Double Win/Cashcade, play Wed & Fri."
        else:
            status = "WATCH"
            reason = "Play ONLY if that week's Monday draw confirms a Double Win Day / Cashcade promo."

        events.append({
            "date": cur_date.isoformat(),
            "weekday": wd,
            "game": "medley",
            "game_label": "Millionaire Medley",
            "window": "Window B",
            "draw_number": cur_num,
            "confirmed": cur_date == med_next_date,
            "jackpot_m": 1.0,
            "jackpot_text": "$1M Div 1" + (" (PROMO!)" if status == "PLAY" else ""),
            "status": status,
            "meets_criteria": status == "PLAY",
            "reason": reason,
        })
        # Advance Mon(0)->Wed(2) +2d, Wed(2)->Fri(4) +2d, Fri(4)->Mon(0) +3d
        delta = 3 if cur_date.weekday() == 4 else 2
        cur_date += datetime.timedelta(days=delta)
        cur_num += 1

    # ------------------------------------------------------------------
    # 3. Context Watch (Hard Skip Reminders: Powerball & Saturday Lotto)
    # ------------------------------------------------------------------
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
                "status": "SKIP",
                "reason": "Outside Game Plan #2 (Hard Skip list — low RTP vs Oz/Medley/Lucky).",
            })

    events.sort(key=lambda e: (e["date"], e["game"]))
    playable = [e for e in events if e["meets_criteria"]]

    return {
        "generated_at_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "horizon_start": today.isoformat(),
        "horizon_end": horizon.isoformat(),
        "source": LOTTERYWEST_API,
        "playable_count_14d": len(playable),
        "overall_verdict": (
            f"{len(playable)} PLAYABLE GAME PLAN #2 DRAW(S) IN NEXT 14 DAYS!"
            if playable
            else "0 CONFIRMED PLAYABLE DRAWS IN NEXT 14 DAYS — HOLD YOUR CASH"
        ),
        "oz_next": {
            "draw_number": oz_draw_num,
            "date": oz_date.isoformat(),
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
            "message": "Lucky Lotteries is not sold in WA (not in Lotterywest API). Check The Lott directly: play ONLY if Mega >= $37M or Super >= $29.5M.",
            "url": "https://www.thelott.com/lucky-lotteries",
        },
        "events_14d": events,
        "context_skip": context_skip,
    }


def print_report(payload: dict):
    print(f"=== GAME PLAN #2 — LIVE 14-DAY RADAR ({payload['horizon_start']} to {payload['horizon_end']}) ===")
    print(f"  Updated : {payload['generated_at_utc']}  (Source: official Lotterywest API)")
    print(f"  VERDICT : {payload['overall_verdict']}\n")

    print(f"  {'Date':<15} {'Game':<20} {'Draw':>6}  {'Jackpot':<18} {'Status':<7} Note")
    print("  " + "-" * 96)
    for e in payload["events_14d"]:
        print(f"  {e['date']} ({e['weekday']})  {e['game_label']:<20} #{e['draw_number']:<5}  {e['jackpot_text']:<18} {e['status']:<7} {e['reason']}")

    lp = payload["medley_status"]["last_detected_promo"]
    if lp:
        print(f"\n  Last Medley Promo Detected : {lp['draw_date']} (Draw #{lp['draw_num']}, Div4=${lp['div4_each']:.2f}, Div6=${lp['div6_each']:.2f})")
    print(f"  Lucky Lotteries (Window A) : {payload['lucky_lotteries_note']['message']}")
    if payload["context_skip"]:
        print("  Other Upcoming Draws (Hard Skip):")
        for c in payload["context_skip"]:
            print(f"    - {c['date']} {c['game_label']} #{c['draw_number']} ({c['jackpot_text']}) -> SKIP")


def main():
    ap = argparse.ArgumentParser(description="Check next 14 days of official Australian draws against Game Plan #2 criteria.")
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
