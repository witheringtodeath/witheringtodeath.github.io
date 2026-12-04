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
import math
import os
import re
import sys
import urllib.parse
import urllib.request
import urllib.robotparser
import xml.etree.ElementTree as ET
from collections import Counter

try:
    from zoneinfo import ZoneInfo
    TORONTO = ZoneInfo('America/Toronto')
except Exception:  # no time zone data: Toronto standard time is close enough
    TORONTO = dt.timezone(dt.timedelta(hours=-5))

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = os.path.join(ROOT, 'news', 'sources.json')
OUT = os.path.join(ROOT, 'news', 'news.json')
KEEP_DAYS = 7
MAX_ITEMS = 220
PER_SOURCE = 15
IMAGE_CHECK = 2          # bump to look again for pictures on stories already checked
EXCERPT = 260
UA = 'Mozilla/5.0 (compatible; SustainabilityBrief/1.0; +https://witheringtodeath.github.io/news/)'

# A story from a general feed is kept only if it matches one of these.
SUSTAINABILITY = re.compile(r"clim[aá]t|emisi|carbono|sostenib|sustentab|renovable|medio ?ambient|ambiental|biodiversidad|contamina|"
                            r"energ[ií]a limpia|incendios? forestal|amazon[ií]a|selva|recicla|econom[ií]a circular|efecto invernadero|descarboniz|e[oó]lic|"
                            r"deforest|sequ[ií]a|inundaci|ola de calor|combustibles? f[oó]sil|metano|eficiencia energ|litio|cero neto|"
                            r"climat|emission|carbon|sustainab|renewabl|\bESG\b|net[- ]zero|biodivers|pollut|environment|"
                            r"clean energy|clean tech|wildfire|recycl|circular economy|greenhouse|decarboni|solar|wind (farm|power|energy)|"
                            r"heat pump|electric vehicle|\bEVs?\b|conservation|deforest|drought|flood|heat ?wave|fossil fuel|methane|"
                            r"energy efficien|energy storage|batter(y|ies)|power grid|electricity grid|green (bond|finance|building)|ISSB|CSRD|disclosure", re.I)

# Latin America and Mexico: Spanish-language sources that also cover Spain or the world keep only these stories
LATAM = re.compile(r"\b(M[eé]xico|mexican[oa]s?|CDMX|Argentin[ao]|Brasil|brasileñ[oa]|Chile|chilen[oa]|Colombia|colombian[oa]|Per[uú]|peruan[oa]|"
                   r"Ecuador|Bolivia|Venezuela|Uruguay|Paraguay|Guatemala|Honduras|El Salvador|Nicaragua|Costa Rica|Panam[aá]|Cuba|"
                   r"Rep[uú]blica Dominicana|Puerto Rico|Latinoam[eé]rica|latinoamerican[oa]s?|Am[eé]rica Latina|Amazon[ií]a|amaz[oó]nic[oa]|"
                   r"Caribe|Centroam[eé]rica|Mesoam[eé]rica|Andes|andin[oa]|Patagonia|Yucat[aá]n|Oaxaca|Chiapas|Monterrey|Guadalajara)\b", re.I)

CANADA = re.compile(r"\b(Canada|Canadian|Canadians|Ottawa|Ontario|Toronto|Mississauga|Québec|Quebec|Montréal|Montreal|Alberta|"
                    r"British Columbia|B\.C\.|Vancouver|Victoria, B|Manitoba|Winnipeg|Saskatchewan|Regina|Nova Scotia|Halifax|"
                    r"New Brunswick|Newfoundland|Labrador|Prince Edward Island|Yukon|Nunavut|Northwest Territories|Calgary|Edmonton|"
                    r"Hamilton, Ont|Carney|Ontario's|Canada's)\b")

# Topic tags, in the order they're shown. A story gets up to two.
TOPICS = [
    ('Reporting & standards', r"divulgaci|reporte de sosten|informe de sosten|lavado verde|taxonom[ií]a|NIIF S[12]|criterios ASG|\bASG\b|\bISSB\b|\bCSSB\b|\bCSRD\b|\bESRS\b|\bSASB\b|\bGRI\b|\bTCFD\b|\bTNFD\b|IFRS S[12]|disclos|"
                              r"sustainability report|climate report|reporting (rule|standard|requirement)|assurance|greenwash|taxonomy|"
                              r"\bESG (rating|data|report)|omnibus|net[- ]zero (target|pledge|commitment|plan|portfolio)|science[- ]based target|\bSBTi\b"),
    ('Carbon markets', r"mercados? de carbono|bonos de carbono|cr[eé]ditos de carbono|impuesto al carbono|precio al carbono|captura de carbono|carbon (market|credit|offset|price|pricing|tax|levy|removal|border)|cap[- ]and[- ]trade|emissions? trading|\bETS\b|"
                       r"\bCBAM\b|\bOBPS\b|output[- ]based pricing|voluntary carbon|\bVerra\b|Article 6|direct air capture|carbon capture|\bCCS\b"),
    ('Buildings & energy', r"energ[ií]a|el[eé]ctric|e[oó]lic|renovable|bater[ií]a|edific|eficiencia|hidr[oó]geno|petr[oó]le|gas natural|litio|energy|electric(?!.vehicle)|\bgrid\b|solar|\bwind\b|renewabl|batter|heat pump|building|retrofit|efficien|nuclear|"
                           r"hydro|utilit|natural gas|\bLNG\b|\boil\b|hydrogen|power plant|\bIESO\b"),
    ('Supply chain & procurement', r"cadena de suministro|proveedor|compras|reciclaj|econom[ií]a circular|empaque|deforestaci|debida diligencia|minerales cr[ií]ticos|procure|supply chain|supplier|sourcing|scope 3|purchas|value chain|circular|recycl|packaging|"
                                   r"deforestation|\bEUDR\b|due diligence|\bCSDDD\b|forced labou?r|critical mineral"),
    ('Policy', r"pol[ií]tica|regulaci|\bley\b|gobierno|ministr|congreso|senado|tratado|acuerdo|decreto|arancel|elecci|tribunal|demanda|\bpolic(y|ies)\b|regulat|legislat|\bbill\b|\blaw\b|government|minister|parliament|congress|\bCOP ?\d|treaty|"
               r"agreement|mandate|\btariff|election|court|lawsuit|\bEPA\b|federal|provincial"),
    ('Finance', r"financ|\bbanco|\bbono|inversi|\bfondo|aseguradora|pensi|cr[eé]dito|financ|\bbank|\bbond|investment|\binvestors?\b|\bfund|insur|capital|pension|\bloan|asset (owner|manager)|shareholder"),
    ('Climate & nature', r"biodiversidad|incendio|inundaci|sequ[ií]a|ola de calor|temperatura|calentamiento|oc[eé]ano|bosque|especie|fauna|naturaleza|adaptaci|glaciar|tormenta|hurac[aá]n|ecosistema|\bagua\b|contaminaci|Amazon|biodivers|wildfire|flood|drought|heat ?wave|temperature|warming|ocean|forest|species|wildlife|nature|"
                         r"adaptation|glacier|\bice\b|storm|hurricane|extreme weather|ecosystem|water|pollut|El Ni[nñ]o"),
    ('Transport & cities', r"ciudad|urban|transporte|bicicleta|vivienda|municipi|alcald|veh[ií]culos? el[eé]ctric|movilidad|aviaci|cami[oó]n|\bcit(y|ies)\b|urban|transit|transport|\bcycling|\bbike|housing|municipal|mayor|commut|\bEVs?\b|"
                           r"electric vehicle|charging|aviation|airline|shipping|truck"),
]
# The topics closest to the course work: they count extra when picking the 5 to know.
PRIORITY = {'Reporting & standards', 'Carbon markets', 'Buildings & energy', 'Supply chain & procurement'}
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


def image_of(it, base=''):
    """The story's picture, from the feed: media tags, an image enclosure, or the first <img>."""
    for tag in ('media:content', 'media:thumbnail', 'media:group/media:content'):
        for el in it.findall(tag, NS):
            url, kind = el.get('url', ''), (el.get('medium', '') + el.get('type', ''))
            url = urllib.parse.urljoin(base, url) if url else ''
            if url.startswith('http') and ('image' in kind or not kind or re.search(r'\.(jpe?g|png|webp)', url, re.I)):
                return url
    for el in it.findall('enclosure'):
        u = urllib.parse.urljoin(base, el.get('url', ''))
        if u.startswith('http') and el.get('type', '').startswith('image'):
            return u
    for el in it.findall('atom:link', NS):
        if el.get('rel') == 'enclosure' and el.get('type', '').startswith('image'):
            return urllib.parse.urljoin(base, el.get('href', ''))
    for path in ('content:encoded', 'description', 'atom:content', 'atom:summary'):
        x = it.find(path, NS)
        if x is not None and x.text:
            m = IMG_IN_HTML.search(x.text)
            u = urllib.parse.urljoin(base, html.unescape(m.group(1))) if m else ''
            if u.startswith('http') and not re.search(r'(pixel|tracker|feedburner|1x1|gravatar|emoji)', u, re.I):
                return u
    return ''


OG = re.compile(r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)["\'][^>]*content=["\']([^"\']+)|'
                r'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\'](?:og:image|twitter:image)', re.I)


ROBOTS = {}


def allowed(url):
    """Respect each site's robots.txt before opening an article page."""
    host = urllib.parse.urlsplit(url); key = f'{host.scheme}://{host.netloc}'
    if key not in ROBOTS:
        rp = urllib.robotparser.RobotFileParser(key + '/robots.txt')
        try:
            req = urllib.request.Request(key + '/robots.txt', headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=10) as r:
                rp.parse(r.read(200_000).decode('utf-8', 'ignore').splitlines())
        except urllib.error.HTTPError as e:
            rp.disallow_all = e.code in (401, 403); rp.allow_all = not rp.disallow_all
        except Exception:
            rp.allow_all = True
        ROBOTS[key] = rp
    return ROBOTS[key].can_fetch(UA, url)


def page_image(url):
    """Fallback: the picture the article itself shares (og:image), where the site allows robots to look."""
    if not allowed(url):
        return ''
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html'})
    with urllib.request.urlopen(req, timeout=10) as r:
        head = r.read(400_000).decode('utf-8', 'ignore')
    m = OG.search(head)
    u = urllib.parse.urljoin(url, html.unescape((m.group(1) or m.group(2)) if m else ''))
    return u if u.startswith('http') else ''


def page_entries(raw, base, pattern):
    """For official sites without a news feed: the story links on their news page (links whose address contains
    `pattern`). No dates or excerpts there, so a story counts from the morning it first appears."""
    text = raw.decode('utf-8', 'ignore'); out, seen = [], set()
    for m in re.finditer(r'<a\b[^>]*href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', text, re.S | re.I):
        href = urllib.parse.urljoin(base, html.unescape(m.group(1))).split('#')[0]
        title = clean(m.group(2))
        if pattern not in urllib.parse.urlsplit(href).path or len(title) < 25 or href in seen:
            continue                      # menus, "read more" links and repeats
        seen.add(href); out.append({'title': title, 'link': href, 'summary': '', 'date': '', 'image': ''})
    return out[:20]


def entries(xml_bytes):
    root = ET.fromstring(xml_bytes.lstrip())
    out = []
    if root.tag.endswith('rss') or root.find('channel') is not None:
        for it in root.iter('item'):
            out.append({
                'title': first(it, 'title'),
                'link': first(it, 'link', 'guid'),
                'summary': first(it, 'description', 'content:encoded'),
                'date': first(it, 'pubDate', 'dc:date'),
                'image': image_of(it, first(it, 'link', 'guid')),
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
                'image': image_of(it, link),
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


# ---------- the same story from several outlets ----------

STOP = set("""a an the and or of to in on for with by at from as is are was were be been being it its this that these those
new says say said after over into about up out more than will can could would should how why what who when where which while amid
just not no but has have had we our you your they their he she his her them us also report reports here there now gets get make
makes made one two first last year years day week could may might under amid among back down off still
climate change study finds find canada canadian global world government people plan plans big top key""".split())  # too common to tell stories apart


def words(title):
    out = set()
    for w in re.findall(r"[^\W_]+(?:'[^\W_]+)?", title.lower().replace('’', "'")):
        w = re.sub(r"'s$", '', w)
        if len(w) < 3 or w in STOP or w.isdigit():
            continue
        if len(w) > 4 and w.endswith('s') and not w.endswith('ss'):
            w = w[:-1]
        out.add(w)
    return out


def group_same_stories(items):
    """Stories from different outlets about the same news become one, with the others listed under it."""
    for it in items:
        it.pop('also', None)
        it.pop('dup_of', None)
    n = len(items)
    toks = [words(it['title']) for it in items]
    df = Counter(w for t in toks for w in t)
    idf = {w: math.log((n + 1) / (c + 0.5)) for w, c in df.items()}
    when = [parse_date(it['published']) for it in items]
    parent = list(range(n))

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a in range(n):
        for b in range(a + 1, n):
            if items[a]['source'] == items[b]['source'] or abs((when[a] - when[b]).total_seconds()) > 72 * 3600:
                continue
            shared = toks[a] & toks[b]
            if len(shared) < 2 or not any(df[w] <= 4 for w in shared):
                continue
            wa, wb, ws = (sum(idf[w] for w in t) for t in (toks[a], toks[b], shared))
            if ws / max(math.sqrt(wa * wb), 1e-9) >= 0.42:
                parent[root(b)] = root(a)

    groups = {}
    for i in range(n):
        groups.setdefault(root(i), []).append(i)
    for members in groups.values():
        if len(members) < 2:
            continue
        # the one shown: has a picture, has a real excerpt, came out first
        lead = max(members, key=lambda i: (bool(items[i].get('image')), len(items[i].get('summary', '')) > 80, -when[i].timestamp()))
        others = sorted((i for i in members if i != lead), key=lambda i: when[i])
        items[lead]['also'] = [{'source': items[i]['source'], 'link': items[i]['link']} for i in others]
        if any(CANADA.search(items[i]['title'] + ' ' + items[i].get('summary', '')) for i in members):
            items[lead]['region'] = 'canada'
        for i in others:
            items[i]['dup_of'] = items[lead]['id']


# ---------- the 5 to know ----------

def pick_five(items, now, history):
    """Five stories for today: widely covered, close to the course topics, fresh, and a mix of Canada and International."""
    today = now.astimezone(TORONTO).date().isoformat()
    by_id = {i['id']: i for i in items}
    lead_of = lambda i: by_id.get(by_id[i].get('dup_of'), by_id[i]) if i in by_id else None

    # once today's five are picked they stay put, so everyone sees the same list all day
    kept = [lead_of(i) for i in history.get(today, [])]
    if len(kept) == 5 and all(kept) and len({k['id'] for k in kept}) == 5:
        return today, [k['id'] for k in kept]

    earlier = {i for d, ids in history.items() if d != today for i in ids}
    leads = [i for i in items if not i.get('dup_of') and i['id'] not in earlier]
    age = lambda i: max(0.0, (now - parse_date(i['published'])).total_seconds() / 3600)
    for window in (36, 72, 24 * 7):
        cand = [i for i in leads if age(i) <= window]
        if len(cand) >= 10:
            break

    def score(i):
        pri = sum(1 for t in i.get('tags', []) if t in PRIORITY)
        return (2.5 * min(len(i.get('also', [])), 4) + (2 if pri else 0) + 0.75 * max(pri - 1, 0)
                + 3 * max(0.0, 1 - age(i) / 36) + (0.5 if i.get('image') else 0)
                + (0.3 if len(i.get('summary', '')) > 80 else 0) + (0.5 if i['region'] == 'canada' else 0)
                - (0.5 if not i.get('tags') else 0))

    ranked = sorted(cand, key=score, reverse=True)
    picks, per_src, per_topic = [], Counter(), Counter()
    for i in ranked:                       # at most two from one outlet or one topic
        topic = (i.get('tags') or ['-'])[0]
        if len(picks) < 5 and per_src[i['source']] < 2 and per_topic[topic] < 2:
            picks.append(i)
            per_src[i['source']] += 1
            per_topic[topic] += 1
    for i in ranked:                       # a slow week: fill up anyway
        if len(picks) < 5 and i not in picks:
            picks.append(i)
    side = lambda i: 'canada' if i['region'] == 'canada' else 'international'   # Latin America counts as International here
    for want in ('canada', 'international'):   # at least two of each when there are
        spare = [i for i in ranked if side(i) == want and i not in picks]
        while sum(side(p) == want for p in picks) < 2 and spare:
            others = [p for p in picks if side(p) != want]
            if len(others) <= 2:
                break
            picks[picks.index(min(others, key=score))] = spare.pop(0)
    picks.sort(key=score, reverse=True)
    return today, [p['id'] for p in picks]


def finish(items, now, cutoff, old):
    """Tidy the week's stories, group repeats, pick the 5 to know."""
    fresh, seen = [], set()
    for it in sorted(items.values(), key=lambda i: i['published'], reverse=True):
        if parse_date(it['published']) < cutoff:
            continue
        key = norm_title(it['title'])
        if key in seen:
            continue
        seen.add(key)
        it['tags'] = tags_for(it['title'] + ' ' + it.get('summary', ''))
        fresh.append(it)
    fresh = fresh[:MAX_ITEMS]
    group_same_stories(fresh)
    history = {d: ids for d, ids in (old.get('top_history') or {}).items()}
    today, ids = pick_five(fresh, now, history)
    history[today] = ids
    history = dict(sorted(history.items())[-4:])
    return fresh, {'date': today, 'ids': ids}, history


def main():
    offline = '--offline' in sys.argv     # re-sort the saved stories without reading the feeds (for testing)
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(days=KEEP_DAYS)
    with open(SOURCES, encoding='utf-8') as f:
        sources = [] if offline else [s for s in json.load(f)['sources'] if s.get('enabled', True)]

    old = {'items': []}
    if os.path.exists(OUT):
        try:
            with open(OUT, encoding='utf-8') as f:
                old = json.load(f)
        except ValueError:
            pass
    items = {i['id']: i for i in old.get('items', [])}
    if not offline:   # a source taken off the list takes its stories with it
        keep = {x['name'] for x in sources}
        items = {k: v for k, v in items.items() if v.get('source') in keep}

    ok, failed, why = [], [], {}
    for src in sources:
        try:
            if src.get('type') == 'page':
                if not allowed(src['url']): raise RuntimeError('the site asks robots not to read this page')
                raw = page_entries(fetch(src['url']), src['url'], src['link'])
            else:
                raw = entries(fetch(src['url']))
        except Exception as e:  # one bad feed never stops the others
            failed.append(src['name'])
            why[src['name']] = str(e)[:160]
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
            if src.get('latam_only') and not LATAM.search(text):
                continue
            published = parse_date(e['date'])
            if published and published < cutoff:
                continue
            iid = hashlib.sha1(link.encode()).hexdigest()[:12]
            region = 'latam' if src['region'] == 'latam' else 'canada' if src['region'] == 'canada' or CANADA.search(text) else 'international'
            prev = items.get(iid, {})
            items[iid] = {
                'id': iid, 'title': title, 'link': link, 'source': src['name'], 'region': region,
                'tags': tags_for(text), 'summary': summary,
                'image': e.get('image') or prev.get('image', ''),
                'image_checked': IMAGE_CHECK if prev.get('image_checked') == IMAGE_CHECK else False,
                'published': (published or (parse_date(prev['published']) if prev.get('published') else now)).isoformat(timespec='minutes'),
                'first_seen': prev.get('first_seen') or now.isoformat(timespec='minutes'),
            }
            kept += 1
            if kept >= PER_SOURCE:
                break
        print(f"  {src['name']}: {kept} stories")

    # stories whose feed had no picture: use the one the article shares (a few per run)
    tries = 0
    for it in sorted(items.values(), key=lambda i: i['published'], reverse=True):
        if offline or it.get('image') or it.get('image_checked') == IMAGE_CHECK or tries >= 40:
            continue
        tries += 1
        try:
            it['image'] = page_image(it['link'])
        except Exception:
            it['image'] = ''
        it['image_checked'] = IMAGE_CHECK

    if not ok and not offline and old.get('items'):
        print('No feed responded; keeping yesterday\'s page as it is.', file=sys.stderr)
        return
    if offline:
        ok, failed, why = old.get('sources_ok', []), old.get('sources_failed', []), old.get('sources_errors', {})

    fresh, top, history = finish(items, now, cutoff, old)
    data = {
        'updated': old.get('updated') if offline else now.isoformat(timespec='minutes'),
        'sources_ok': ok,
        'sources_failed': failed,
        'sources_errors': why,
        'topics': [name for name, _ in TOPICS],
        'top': top,
        'top_history': history,
        'items': fresh,
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    grouped = sum(1 for i in fresh if i.get('dup_of'))
    print(f"Wrote {len(fresh)} stories ({grouped} grouped under another outlet's) from {len(ok)} sources ({len(failed)} unavailable).")
    print('5 to know:', *[next(i['title'] for i in fresh if i['id'] == t) for t in top['ids']], sep='\n  ')


if __name__ == '__main__':
    main()
