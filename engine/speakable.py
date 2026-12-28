"""Turns written English into words a voice can read: numbers, money, years."""

import re

from num2words import num2words

MONEY = {"$": ("dollar", "cent"), "£": ("pound", "penny"), "€": ("euro", "cent")}
TITLES = {"Mr": "Mister", "Mrs": "Missus", "Ms": "Miz", "Dr": "Doctor", "Prof": "Professor", "Rev": "Reverend",
          "Capt": "Captain", "Col": "Colonel", "Gen": "General", "Lt": "Lieutenant", "Sgt": "Sergeant", "St": "Saint"}
SCALE = r"(?:\s(hundred|thousand|million|billion|trillion))?"


def words(n):
    return num2words(n).replace(",", "")


def digits(s):
    whole, _, frac = s.replace(",", "").partition(".")
    out = words(int(whole))
    return f"{out} point {' '.join(words(int(d)) for d in frac)}" if frac else out


def money(m):
    unit, sub = MONEY[m[1]]
    if m[3]:
        return f"{digits(m[2])} {m[3]} {unit}s"
    whole, _, frac = m[2].replace(",", "").partition(".")
    out = f"{words(int(whole))} {unit}{'' if int(whole) == 1 else 's'}"
    if len(frac) == 2 and int(frac):
        many = {"penny": "pence"}.get(sub, sub + "s")
        out += f" and {words(int(frac))} {sub if int(frac) == 1 else many}"
    return out


def year(n):
    if 2000 <= n < 2010 or n % 1000 == 0:
        return words(n)
    return num2words(n, to="year").replace(",", "")


def decade(m):
    said = year(int(m[1]))
    return said[:-1] + "ies" if said.endswith("y") else said + ("es" if said.endswith("x") else "s")


def clock(m):
    h, mins = int(m[1]), int(m[2])
    if h > 23 or mins > 59:
        return f"{words(h)} {words(mins)}"
    return words(h) if mins == 0 else f"{words(h)} {'oh ' if mins < 10 else ''}{words(mins)}"


def roman(s):
    v = [{"I": 1, "V": 5, "X": 10}[c] for c in s]
    return sum(-a if a < b else a for a, b in zip(v, v[1:] + [0]))


def heading(m):
    return " ".join(w if w in ("UK", "US", "EU", "UN", "TV", "USA") else w.capitalize() for w in m[0].split())


def speakable(text):
    t = re.sub(r"[*†‡\[\]]", "", text)
    t = t.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    t = re.sub(r"\s*(?:—|--+|\s–\s)\s*", ", ", t).replace("…", "...")
    t = re.sub(r"([,;:.!?]\"?)\s*, ", r"\1 ", t)                       # "wait,--no" leaves one comma
    t = re.sub(r"^[,\s]+", "", t)
    t = re.sub(rf"\b({'|'.join(TITLES)})\.(?=\s[A-Z])", lambda m: TITLES[m[1]], t)
    # SHOUTED headings, which some voices would spell out
    t = re.sub(r"\b[A-Z]{2,}(?:[ -][A-Z]{2,}){2,}\b", heading, t)
    t = re.sub(r"\b(Part|Chapter|Book|Volume|PART|CHAPTER|BOOK|VOLUME) ([IVX]{1,6})\b(?!')", lambda m: f"{m[1].capitalize()} {words(roman(m[2]))}", t)
    t = re.sub(r"(?<=\w)\.(org|com|net|edu|gov)\b", r" dot \1", t)
    t = re.sub(r"(?<![A-Za-z\d])(\d{1,2}(?:\.\d+)?)(?:\s?°\s?)?C\b", r"\1 degrees Celsius", t)
    t = re.sub(r"\bNo\.\s(?=\d)", "number ", t)
    t = re.sub(r"([$£€])(\d[\d,]*(?:\.\d+)?)" + SCALE, money, t)
    t = re.sub(r"(\d[\d,]*(?:\.\d+)?)\s?%", lambda m: digits(m[1]) + " percent", t)
    t = re.sub(r"\b(\d{1,2}):(\d{2})\b", clock, t)
    t = re.sub(r"\b(\d+)(?:st|nd|rd|th)\b", lambda m: num2words(int(m[1]), to="ordinal").replace(",", ""), t)
    t = re.sub(r"\b(1[1-9]\d0|20\d0)s\b", decade, t)
    t = re.sub(r"\b(\d+)\s?[–-]\s?(\d+)\b", r"\1 to \2", t)
    t = re.sub(r"(?<![\d.,])(1[1-9]\d\d|20\d\d)(?![\d]|[.,]\d)", lambda m: year(int(m[1])), t)
    t = re.sub(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?", lambda m: digits(m[0]), t)
    t = re.sub(r"\s&\s", " and ", t)
    return re.sub(r"\s+", " ", t).strip()
