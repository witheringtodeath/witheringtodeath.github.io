#!/usr/bin/env python3
"""Sustainability Brief: the daily news update.

Made by witheringtodeath_ (Nicolas Vargas Gonzalez). Coded with Claude (Anthropic).

Runs on GitHub every morning (see .github/workflows/daily-news.yml). It reads the
news feeds listed in news/sources.json, keeps the sustainability stories, sorts them
into Canada and International with topic tags, and writes news/news.json for the page.
Stories stay for 7 days. Only the standard Python library is used, so there is
nothing to install.

Each story keeps its headline, a short excerpt from the publisher's own feed and a
link to the original. Full articles are never copied.
"""
import datetime as dt
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = os.path.join(ROOT, 'news', 'sources.json')
OUT = os.path.join(ROOT, 'news', 'news.json')
KEEP_DAYS = 7
MAX_ITEMS = 220
PER_SOURCE = 15
EXCERPT = 260
UA = 'Mozilla/5.0 (compatible; SustainabilityBrief/1.0; +https://witheringtodeath.github.io/news/)'

# A story from a general feed is kept only if it matches one of these.
SUSTAINABILITY = re.compile(r"climat|emission|carbon|sustainab|renewabl|\bESG\b|net[- ]zero|biodivers|pollut|environment|"
                            r"clean energy|clean tech|wildfire|recycl|circular economy|greenhouse|decarboni|solar|wind (farm|power|energy)|"
                            r"heat pump|electric vehicle|\bEVs?\b|conservation|deforest|drought|flood|heat ?wave|fossil fuel|methane|"
                            r"energy efficien|energy storage|batter(y|ies)|power grid|electricity grid|green (bond|finance|building)|ISSB|CSRD|disclosure", re.I)

CANADA = re.compile(r"\b(Canada|Canadian|Canadians|Ottawa|Ontario|Toronto|Mississauga|Québec|Quebec|Montréal|Montreal|Alberta|"
                    r"British Columbia|B\.C\.|Vancouver|Victoria, B|Manitoba|Winnipeg|Saskatchewan|Regina|Nova Scotia|Halifax|"
                    r"New Brunswick|Newfoundland|Labrador|Prince Edward Island|Yukon|Nunavut|Northwest Territories|Calgary|Edmonton|"
                    r"Hamilton, Ont|Carney|Ontario's|Canada's)\b")

# Topic tags, in the order they're shown. A story gets up to two.
TOPICS = [
    ('Policy', r"\bpolic(y|ies)\b|regulat|legislat|\bbill\b|\blaw\b|government|minister|parliament|congress|\bCOP ?\d|treaty|"
               r"agreement|mandate|carbon (tax|price|pricing)|\btariff|election|court|lawsuit"),
    ('Business & ESG', r"\bESG\b|disclos|reporting|ISSB|CSRD|\bSEC\b|investor|shareholder|greenwash|corporat|compan(y|ies)|"
                       r"supply chain|scope 3|net[- ]zero (target|pledge|commitment)|\bCEO\b|brand"),
    ('Energy & buildings', r"energy|electric|\bgrid\b|solar|wind|renewabl|batter|heat pump|building|retrofit|efficien|nuclear|"
                           r"hydro|\bEVs?\b|charging|utilit|natural gas|\boil\b|\bLNG\b|hydrogen"),
    ('Finance', r"financ|\bbank|\bbond|investment|\bfund|insur|capital|carbon (market|credit|offset)|pension|\bloan"),
    ('Climate & nature', r"biodivers|wildfire|flood|drought|heat ?wave|temperature|ocean|forest|species|wildlife|nature|"
                         r"adaptation|glacier|\bice\b|storm|hurricane|extreme weather|ecosystem|water"),
    ('Cities & transport', r"\bcit(y|ies)\b|urban|transit|transport|cycling|\bbike|housing|municipal|mayor|commut"),
]
TOPICS = [(name, re.compile(rx, re.I)) for name, rx in TOPICS]

NS = {
    'media': 'http://search.yahoo.com/mrss/',
    'atom': 'http://www.w3.org/2005/Atom',
    'dc': 'http://purl.org/dc/elements/1.1/',
    'content': 'http://purl.org/rss/1.0/modules/content/',
}


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*'})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read()


def clean(s):
    """Strip HTML, decode entities, collapse spaces."""
    s = re.sub(r'<(script|style)[^>]*>.*?</\1>', ' ', s or '', flags=re.S | re.I)
    s = re.sub(r'<[^>]+>', ' ', s)
    s = html.unescape(html.unescape(s))
    s = re.sub(r'\s+', ' ', s).strip()
    # common feed boilerplate
    s = re.sub(r'\s*(The post .*? appeared first on .*?\.?|Continue reading\.*|Read more\.*|\[…\]|\[\.\.\.\])\s*$', '', s, flags=re.I)
    return s


def excerpt(s, n=EXCERPT):
    s = clean(s)
    if len(s) <= n:
        return s
    cut = s[:n].rsplit(' ', 1)[0].rstrip(',;:–-')
    return cut + '…'


def parse_date(s):
    if not s:
        return None
    s = s.strip()
    try:
        d = email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError, IndexError):
        d = None
    if d is None:
        try:
            d = dt.datetime.fromisoformat(s.replace('Z', '+00:00'))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return d.astimezone(dt.timezone.utc)


def first(el, *paths):
    for p in paths:
        x = el.find(p, NS)
        if x is not None:
            if x.text and x.text.strip():
                return x.text.strip()
            if x.get('href'):
                return x.get('href').strip()
    return ''


IMG_IN_HTML = re.compile(r'<img[^>]+src=["\']([^"\']+)["\']', re.I)


def image_of(it):
    """The story's picture, from the feed: media tags, an image enclosure, or the first <img>."""
    for tag in ('media:content', 'media:thumbnail', 'media:group/media:content'):
        for el in it.findall(tag, NS):
            url, kind = el.get('url', ''), (el.get('medium', '') + el.get('type', ''))
            if url.startswith('http') and ('image' in kind or not kind or re.search(r'\.(jpe?g|png|webp)', url, re.I)):
                return url
    for el in it.findall('enclosure'):
        if el.get('url', '').startswith('http') and el.get('type', '').startswith('image'):
            return el.get('url')
    for el in it.findall('atom:link', NS):
        if el.get('rel') == 'enclosure' and el.get('type', '').startswith('image'):
            return el.get('href')
    for path in ('content:encoded', 'description', 'atom:content', 'atom:summary'):
        x = it.find(path, NS)
        if x is not None and x.text:
            m = IMG_IN_HTML.search(x.text)
            if m and m.group(1).startswith('http') and not re.search(r'(pixel|tracker|feedburner|1x1|gravatar|emoji)', m.group(1), re.I):
                return html.unescape(m.group(1))
    return ''


OG = re.compile(r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)["\'][^>]*content=["\']([^"\']+)|'
                r'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\'](?:og:image|twitter:image)', re.I)


def page_image(url):
    """Fallback: the picture the article itself shares (og:image)."""
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html'})
    with urllib.request.urlopen(req, timeout=10) as r:
        head = r.read(400_000).decode('utf-8', 'ignore')
    m = OG.search(head)
    u = html.unescape((m.group(1) or m.group(2)) if m else '')
    return u if u.startswith('http') else ''


def entries(xml_bytes):
    root = ET.fromstring(xml_bytes)
    out = []
    if root.tag.endswith('rss') or root.find('channel') is not None:
        for it in root.iter('item'):
            out.append({
                'title': first(it, 'title'),
                'link': first(it, 'link', 'guid'),
                'summary': first(it, 'description', 'content:encoded'),
                'date': first(it, 'pubDate', 'dc:date'),
                'image': image_of(it),
            })
    else:  # Atom
        for it in root.iter('{%s}entry' % NS['atom']):
            link = ''
            for l in it.findall('atom:link', NS):
                if l.get('rel', 'alternate') == 'alternate' and l.get('href'):
                    link = l.get('href')
                    break
            out.append({
                'title': first(it, 'atom:title'),
                'link': link,
                'summary': first(it, 'atom:summary', 'atom:content'),
                'date': first(it, 'atom:published', 'atom:updated'),
                'image': image_of(it),
            })
    return out


def tags_for(text):
    scored = []
    for i, (name, rx) in enumerate(TOPICS):
        n = len(rx.findall(text))
        if n:
            scored.append((-n, i, name))
    scored.sort()
    return [name for _, _, name in scored[:2]]


def norm_title(t):
    return re.sub(r'[^a-z0-9]+', ' ', t.lower()).strip()


def main():
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(days=KEEP_DAYS)
    with open(SOURCES, encoding='utf-8') as f:
        sources = [s for s in json.load(f)['sources'] if s.get('enabled', True)]

    old = {'items': []}
    if os.path.exists(OUT):
        try:
            with open(OUT, encoding='utf-8') as f:
                old = json.load(f)
        except ValueError:
            pass
    items = {i['id']: i for i in old.get('items', [])}

    ok, failed = [], []
    for src in sources:
        try:
            raw = entries(fetch(src['url']))
        except Exception as e:  # one bad feed never stops the others
            failed.append(src['name'])
            print(f"  skipped {src['name']}: {e}", file=sys.stderr)
            continue
        ok.append(src['name'])
        kept = 0
        for e in raw:
            title, link = clean(e['title']), e['link'].strip()
            if not title or not link.startswith('http'):
                continue
            summary = excerpt(e['summary'])
            text = title + ' ' + summary
            if src.get('filter') and not SUSTAINABILITY.search(text):
                continue
            published = parse_date(e['date'])
            if published and published < cutoff:
                continue
            iid = hashlib.sha1(link.encode()).hexdigest()[:12]
            region = 'canada' if src['region'] == 'canada' or CANADA.search(text) else 'international'
            prev = items.get(iid, {})
            items[iid] = {
                'id': iid, 'title': title, 'link': link, 'source': src['name'], 'region': region,
                'tags': tags_for(text), 'summary': summary,
                'image': e.get('image') or prev.get('image', ''),
                'image_checked': prev.get('image_checked', False),
                'published': (published or now).isoformat(timespec='minutes'),
                'first_seen': prev.get('first_seen') or now.isoformat(timespec='minutes'),
            }
            kept += 1
            if kept >= PER_SOURCE:
                break
        print(f"  {src['name']}: {kept} stories")

    # stories whose feed had no picture: use the one the article shares (a few per run)
    tries = 0
    for it in sorted(items.values(), key=lambda i: i['published'], reverse=True):
        if it.get('image') or it.get('image_checked') or tries >= 40:
            continue
        tries += 1
        try:
            it['image'] = page_image(it['link'])
        except Exception:
            it['image'] = ''
        it['image_checked'] = True

    if not ok and old.get('items'):
        print('No feed responded; keeping yesterday\'s page as it is.', file=sys.stderr)
        return

    # drop old stories and duplicates of the same headline
    fresh, seen = [], set()
    for it in sorted(items.values(), key=lambda i: i['published'], reverse=True):
        if parse_date(it['published']) < cutoff:
            continue
        key = norm_title(it['title'])
        if key in seen:
            continue
        seen.add(key)
        fresh.append(it)

    data = {
        'updated': now.isoformat(timespec='minutes'),
        'sources_ok': ok,
        'sources_failed': failed,
        'items': fresh[:MAX_ITEMS],
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f"Wrote {len(data['items'])} stories from {len(ok)} sources ({len(failed)} unavailable).")


if __name__ == '__main__':
    main()
