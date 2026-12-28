"""Rebuilds the compendium's data and icons from a Choice Battle map.

    python tools/update.py "<...>\\Maps\\Download\\Choice_Battle_x.w3x" "<Warcraft III folder>"

Needs Node.js and Pillow (pip install pillow). Writes data/*.js and img/. Adds an empty notes/ page for new characters and never changes existing ones.
"""
import base64
import collections
import difflib
import glob
import io
import itertools
import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from wc3data import read_objects, read_profile, read_slk, split_values  # noqa: E402

ROOT = os.path.dirname(HERE)
ID = r"(?:String2Id\(\s*\"(\w{4})\"\s*\)|'(\w{4})')"
SERIES = {
    'AT01': 'Reborn!', 'AT03': 'Bleach', 'AT04': 'One Piece', 'AT05': 'Dragon Ball', 'AT07': 'Fairy Tail',
    'AT08': 'A Certain Magical Index', 'AT02': 'Naruto', 'AT06': 'Fate', 'AT12': 'Other Anime',
}
ROLES = ['Caster', 'Carry', 'Assassin', 'Durable', 'Disabler', 'Exhauster', 'Support', 'Swordsman', 'Escape',
         'Tank', 'Nuker', 'Initiator']
STYLES = {0: 'Magic damage', 1: 'Mana and spells', 2: 'AGI spell damage', 3: 'Physical damage', 4: 'Ranged damage',
          5: 'Melee fighter', 6: 'Survivability', 7: 'Support', 8: 'Mobile damage', 9: 'Spell damage',
          10: 'Assassin', 11: 'INT carry'}
SLOTS = 'QWERTFGD'
CYRILLIC = re.compile('[\u0400-\u04FF]')
# The game spells these two shop sections "Hight-level"
SECTION_NAMES = {'Hight-level Vongola Rings': 'High-level Vongola Rings',
                 'Hight-level Mare Rings': 'High-level Mare Rings'}


def slugify(name):
    s = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def jass_string(src):
    """Joins "a"+"b" and undoes JASS escapes"""
    parts = re.findall(r'"((?:[^"\\]|\\.)*)"', src)
    return re.sub(r'\\(.)', lambda m: '\n' if m[1] == 'n' else m[1], ''.join(parts))


def strip_codes(s):
    return re.sub(r'\|c[0-9a-fA-F]{8}|\|r', '', s, flags=re.I).replace('|n', ' ').strip()


def tidy(text):
    """Keeps the game's |cAARRGGBB colour codes, normalises line breaks, and shows per-level values as 1/2/3"""
    text = re.sub(r'\|n|\\n', '\n', text, flags=re.I).replace('\r', '').replace('\\', '/')
    text = re.sub(r'[ \t]+\n', '\n', text)
    return re.sub(r'\n{3,}', '\n\n', text).strip()


def merge_levels(texts):
    """Per-level tooltips that differ only in numbers become one text with 1/2/3 in those places"""
    texts = [t for t in texts if t]
    if len(set(texts)) <= 1:
        return texts[0] if texts else ''
    code = r'\|c[0-9a-f]{8}'   # kept whole, so its digits never join the number after it
    split = [re.findall(rf'{code}|\d+(?:[.,]\d+)*|(?:(?!{code})\D)+', t, re.I) for t in texts]
    if len({len(s) for s in split}) != 1:
        return texts[0]
    out = []
    for column in zip(*split):
        if len(set(column)) == 1 or all(re.fullmatch(code, c, re.I) for c in column):
            out.append(column[0])
        elif all(c[0].isdigit() for c in column):
            out.append('/'.join(column))
        else:
            return texts[0]
    return ''.join(out)


def plain_numbers(line):
    """The numbers in a tooltip line, without the digits of its colour codes"""
    return [t for t in re.findall(r'\|c[0-9a-f]{8}|\d+(?:[.,]\d+)*', line, re.I) if t[0] != '|']


def with_numbers(line, values):
    values = iter(values)
    return re.sub(r'\|c[0-9a-f]{8}|\d+(?:[.,]\d+)*', lambda m: m[0] if m[0][0] == '|' else next(values), line, flags=re.I)


def merge_tooltips(texts):
    """merge_levels for tooltips whose wording also differs between levels. Works line by line: each line keeps its
    most common wording with 1/2/3 for the numbers, and what only some levels have is marked with those levels.
    Returns '' when the levels are unrelated texts, as with switches whose "levels" are modes."""
    texts = [t for t in texts if t]
    merged = merge_levels(texts)
    if len(set(texts)) <= 1 or merged != texts[0]:
        return merged
    count = len(texts)

    def own(line, level):
        """Some levels list the values of all levels (4/5/6/7/8); this keeps the one for this level"""
        return re.sub(r'(?<![\d./])\d+(?:\.\d+)?(?:/\d+(?:\.\d+)?){%d}(?![\d/])' % (count - 1),
                      lambda m: m[0].split('/')[level], line)

    def words(line):
        return re.findall(r'[^\W\d_]+', strip_codes(line).lower())

    def alike(a, b):
        a, b = words(a), words(b)
        same_label = a[:1] == b[:1] and max(len(a), len(b)) < 8
        return difflib.SequenceMatcher(None, a, b).ratio() + (0.2 if same_label else 0)
    def lines(text):
        """A colour code alone on a line colours what follows, so it moves to the start of the next line"""
        out, codes = [], ''
        for ln in tidy(text).split('\n'):
            if strip_codes(ln):
                out.append(codes + ln)
                codes = ''
            else:
                codes += ln.strip()
                out.append('')
        return out

    def only(line, levels):
        """Marks a line as true for some levels: "Range (level 5): 900", or "Level 5: ..." before a sentence"""
        levels = '/'.join(str(n + 1) for n in levels)
        code, rest = re.match(r'((?:\|c[0-9a-f]{8}|\|r|[ •])*)(.*)', line, re.I).groups()
        label = re.match(r'([^:.|]{2,42}):\s*\S', rest)
        return code + (f'{label[1]} (level {levels}){rest[len(label[1]):]}' if label else f'Level {levels}: {rest}')
    pages = [[own(ln, n) for ln in lines(t)] for n, t in enumerate(texts)]
    shapes = [[' '.join(words(ln)) for ln in page] for page in pages]
    base = max(range(count), key=lambda n: (shapes.count(shapes[n]), len(pages[n]), -n))
    if any(difflib.SequenceMatcher(None, words(a), words(b)).ratio() < 0.66 for a, b in itertools.combinations(texts, 2)):
        return ''
    rows = [{base: ln} for ln in pages[base]]
    for n, page in enumerate(pages):
        if n == base:
            continue
        at, extra = -1, []
        for ln in page:
            if not ln:
                continue
            free = [r for r in range(len(rows)) if n not in rows[r] and any(rows[r].values())]
            best = max(free, key=lambda r: max(alike(ln, x) for x in rows[r].values()), default=None)
            if best is not None and max(alike(ln, x) for x in rows[best].values()) >= 0.6:
                rows[best][n] = ln
                at = best
            else:
                at += 1
                extra.append({n: ln})
                rows.insert(at, extra[-1])
        # One line left over on both sides is the same line under another label (Lifespan / Duration of life)
        left = [x for x in rows if x.get(base) and n not in x]
        if len(extra) == len(left) == 1 and len(words(extra[0][n])) < 8 \
                and len(plain_numbers(extra[0][n])) == len(plain_numbers(left[0][base])) > 0:
            left[0][n] = extra[0][n]
            rows = [x for x in rows if x is not extra[0]]
    out = []
    for row in rows:
        groups = collections.defaultdict(list)   # levels whose line has the same amount of numbers
        for n in sorted(row):
            groups[len(plain_numbers(row[n]))].append(n)
        main = max(groups.values(), key=lambda g: (len(g), base in g))
        for g in sorted(groups.values(), key=lambda g: g is not main):
            wording = collections.Counter(' '.join(words(row[n])) for n in g).most_common(1)[0][0]
            line = next(row[n] for n in g if ' '.join(words(row[n])) == wording)
            columns = list(zip(*(plain_numbers(row[n]) for n in g)))
            same = all(len(set(c)) == 1 for c in columns)
            line = with_numbers(line, [c[0] if len(set(c)) == 1 else '/'.join(c) for c in columns])
            # A line one level forgot to repeat still holds when its numbers never change
            if line.strip() and not (g is main and (len(g) == count or same and len(g) >= count - 1)):
                line = only(line, g)
            out.append(line)
    return '\n'.join(out)


def num(v, default=0):
    try:
        f = float(v)
        return int(f) if f == int(f) else round(f, 3)
    except (TypeError, ValueError):
        return default


class Map:
    def __init__(self, work):
        def p(*a):
            return os.path.join(work, *a)
        with open(p('war3map.j'), encoding='utf-8', errors='replace') as f:
            self.lines = [ln for ln in f.read().split('\n') if not ln.lstrip().startswith('//')]
        self.unit_abils = read_slk(p('Units', 'UnitAbilities.slk'))
        self.balance = read_slk(p('Units', 'UnitBalance.slk'))
        self.weapons = read_slk(p('Units', 'UnitWeapons.slk'))
        self.abil_data = read_slk(p('Units', 'AbilityData.slk'))
        self.item_data = read_slk(p('Units', 'ItemData.slk'))
        self.units = read_profile(p('Units', 'CampaignUnitStrings.txt'))
        self.abils = {}
        for f in ('ItemAbilityStrings', 'CommonAbilityStrings', 'CampaignAbilityStrings'):
            self.abils.update(read_profile(p('Units', f + '.txt')))
        self.items = read_profile(p('Units', 'ItemStrings.txt'))
        self.abil_mods = read_objects(p('war3map.w3a'), True)
        self.unit_mods = read_objects(p('war3map.w3u'), False)
        self.item_mods = read_objects(p('war3map.w3t'), False)
        self.read_english()
        self.read_roster()
        self.read_forms()
        self.read_guides()
        self.read_shop()

    # ------------------------------------------------------------ tables inside the script

    def read_english(self):
        self.en = {'A': collections.defaultdict(dict), 'It': {}, 'U': {}}
        pat = re.compile(r"^call LANG_(A|It|U)\('(....)',(\d+),(?:(\d+),)?(\".*)\)\s*$")
        for ln in self.lines:
            m = ln.startswith('call LANG_') and pat.match(ln.strip())
            if m:
                kind, i, field, level, src = m.groups()
                if kind == 'A':
                    self.en['A'][(i, int(field))][int(level or 0)] = jass_string(src)
                else:
                    self.en[kind][(i, int(field))] = jass_string(src)

    def read_roster(self):
        self.roster, self.roles = {}, {}
        for ln in self.lines:
            if 'RH' not in ln and 'TavRole_Set' not in ln:
                continue
            m = re.match(r"\s*set (?:udg_RH|RH_Force)\[(\d+)\]\s*=\s*'(....)'", ln)
            if m:
                self.roster[int(m[1])] = m[2]
            m = re.match(r"call TavRole_Set\('(....)',(\d+)\)", ln)
            if m:
                self.roles[m[1]] = [r for b, r in enumerate(ROLES) if int(m[2]) >> b & 1]

    def read_forms(self):
        """The hero tavern shows follow-up and transformed abilities when a slot is clicked. Each branch of that
        click handler names the ability it reacts to and the ones it shows, with their key."""
        self.forms = collections.defaultdict(list)
        start = next(i for i, ln in enumerate(self.lines) if ln.startswith('function OnButtonAddonAbility'))
        stack = []
        for ln in self.lines[start + 1:]:
            s = ln.strip()
            if s.startswith('endfunction'):
                break
            if re.match(r'(else)?if\b', s):
                cond = [a or b for a, b in re.findall(r'GetFrameTexture\(but,0\)\s*==\s*GetAbilityBaseStringFieldById\(\s*' + ID, s)]
                if s.startswith('elseif') and stack:
                    stack.pop()
                stack.append(cond)
            elif s.startswith('endif') and stack:
                stack.pop()
            elif s.startswith('call AddFrameText') and 'ABILITY_SF_NAME' in s and stack:
                src = next((c for c in reversed(stack) if c), None)
                m = re.search(r'ABILITY_SF_NAME', s)
                i = re.search(r'GetAbilityBaseStringFieldById\(\s*' + ID + r'\s*,\s*ABILITY_SF_NAME', s)
                if not (src and m and i):
                    continue
                key = re.search(r'\(\|c[0-9a-fA-F]{8}([A-Z])\|r\)', s)
                extra = 'TavernAdditional' in s
                for a in src:
                    self.forms[a].append((i[1] or i[2], key[1] if key else None, extra))
        for ln in (x for x in self.lines if 'TavSwapAdd' in x):
            m = re.match(r"\s*call TavSwapAdd\('(....)','(....)'\)", ln)
            if m:
                self.forms[m[1]].append((m[2], None, False))
        # These two have their own preview functions instead of a branch in the click handler
        for a, b, key in (('FrQ1', 'FrB1', 'Q'), ('FrQ1', 'FrC1', 'Q'), ('FrTA', 'FrK1', 'Q'), ('FrTA', 'FrWT', 'W'),
                          ('FrTA', 'FrRT', 'R'), ('FrTA', 'FrTB', 'T'), ('FrTA', 'FrG2', 'G'),
                          ('GeT1', 'GeT2', 'T'), ('GeT1', 'GeG2', 'G')):
            self.forms[a].append((b, key, False))

    def read_guides(self):
        self.guides = collections.defaultdict(dict)
        for ln in (x for x in self.lines if 'SG_DB' in x):
            m = re.match(r"call Save(Str|Integer)\(SG_DB,'(....)',(\d+),(.*)\)\s*$", ln.strip())
            if m:
                self.guides[m[2]][int(m[3])] = jass_string(m[4]) if m[1] == 'Str' else int(m[4])

    def read_shop(self):
        self.sections, self.shop = {}, {}
        self.recipes = {}
        for ln in (x for x in self.lines if 'ShSec' in x or 'UIS_RegisterItem' in x):
            s = ln.strip()
            m = re.match(r'set ShSecName\[(\d+)\]="(.*)"', s)
            if m:
                self.sections[int(m[1])] = SECTION_NAMES.get(m[2], m[2])
            m = re.match(r"set ShSecItem\[(\d+)\]='(....)'", s)
            if m:
                self.shop[int(m[1])] = m[2]
            m = re.match(r'call UIS_RegisterItem\((.*?)\)', s)
            if m:
                ids = [x.strip().strip("'") for x in m[1].split(',')]
                self.recipes.setdefault(ids[-1], [x for x in ids[:-1] if x != '0'])

    # ------------------------------------------------------------ objects

    def ability(self, i):
        prof = self.abils.get(i, {})
        en, data, mods = self.en['A'], self.abil_data.get(i, {}), self.abil_mods.get(i, {})
        levels = num(mods.get(('alev', 0), data.get('levels')), 1) or 1

        def pick(field, raw, merge=merge_levels, limit=None):
            """English text for a tooltip field (merged over levels), else the map's own"""
            e = en.get((i, field), {})
            vals = [e[k] for k in sorted(e)] or split_values(prof.get(raw, ''))
            return merge([v for v in vals[:limit] if v.strip() and v != 'Default String'])

        # The learn tooltip is often outdated or copied from another ability, so the one shown on the button in
        # play comes first. The learn tooltip only fills in when that one is missing, a placeholder or still Russian.
        learn, text = pick(3, 'researchubertip'), pick(1, 'ubertip', merge_tooltips, levels)
        if not text and not learn:
            text = pick(1, 'ubertip')
        shown = strip_codes(text)
        if learn and (not re.search(r'[^\W\d_]', shown) or CYRILLIC.search(shown) and not CYRILLIC.search(strip_codes(learn))):
            text = learn
        tip = strip_codes(merge_levels([pick(0, 'tip')]) or '')
        name = split_values(prof.get('name', ''))
        name = strip_codes(name[0]) if name else ''
        if not name or CYRILLIC.search(name):
            clean = re.sub(r'\s*,?\s*[\[(].*$', '', tip).strip(' ,-')
            name = clean or name
        name = re.sub(r'\s*[\\/]\s*', ' / ', name)
        mana = []
        for lv in range(1, levels + 1):
            v = mods.get(('amcs', lv), data.get(f'Cost{lv}'))
            mana.append(num(v, mana[-1] if mana else 0))
        icon = (split_values(prof.get('art', '')) or split_values(prof.get('researchart', '')) or [''])[0]
        pos = [num(x) for x in (prof.get('buttonpos', '0,0') + ',0').split(',')[:2]]
        return {'id': i, 'name': name, 'text': tidy(text), 'mana': mana if any(mana) else [], 'icon': icon.strip(),
                'levels': levels, 'hotkey': (prof.get('hotkey') or '')[:1].upper(),
                'learnkey': (prof.get('researchhotkey') or '')[:1].upper(), 'pos': pos}

    def hero_abilities(self, h):
        row = self.unit_abils[h]
        learned = [a for a in row.get('heroAbilList', '').split(',') if len(a) == 4]
        innate = [a for a in row.get('abilList', '').split(',') if len(a) == 4]
        slots = {}
        for a in learned:
            ab = self.ability(a)
            if ab['learnkey'] in SLOTS[:5]:
                slots.setdefault(ab['learnkey'], ab)
        for a in innate:
            if a not in self.abils:
                continue
            ab = self.ability(a)
            key = {(1, 1): 'F', (2, 1): 'G', (0, 1): 'D'}.get(tuple(ab['pos']))
            if key and ab['icon'] and ab['text'] and key not in slots:
                slots[key] = ab
        # Exceptions the tavern code spells out by hand
        for key, a in OVERRIDES.get(h, {}).items():
            slots[key] = self.ability(a)
        main = {ab['id'] for ab in slots.values()}
        out = []
        seen = set(main)
        for key in SLOTS:
            ab = slots.get(key)
            if not ab:
                continue
            ab['key'] = key
            forms, queue = [], [ab['id']]
            while queue:
                for nid, nkey, _extra in self.forms.get(queue.pop(0), []):
                    if nid in seen or nid not in self.abils:
                        continue
                    seen.add(nid)
                    f = self.ability(nid)
                    if not (f['text'] or f['name']):
                        continue
                    f['key'] = nkey or f['learnkey'] or f['hotkey'] or key
                    forms.append(f)
                    queue.append(nid)
            ab['forms'] = forms
            out.append(ab)
        return out

    def hero(self, slot, h):
        prof, bal, wpn, guide = self.units[h], self.balance[h], self.weapons[h], self.guides.get(h, {})
        name = self.en['U'].get((h, 0)) or prof['name']
        name = strip_codes(split_values(name)[0])
        title = self.en['U'].get((h, 1)) or prof.get('propernames', '')
        titles = []
        for t in title.split(','):
            t = strip_codes(re.sub(r'^"(.*)"$', r'\1', t.strip()))
            if t.count('"') % 2:
                t = t.replace('"', '')
            if t and t not in titles:
                titles.append(t)
        about = self.en['U'].get((h, 3)) or (split_values(prof.get('ubertip', '')) or [''])[0]
        about = re.split(r'(?:Role|Roles)\s*:', tidy(about))[0].strip()
        markers = [a for a in self.unit_abils[h].get('abilList', '').split(',') if a in SERIES]
        dice, sides, plus = num(wpn.get('dice1'), 0), num(wpn.get('sides1'), 0), num(wpn.get('dmgplus1'), 0)
        attr = 'ALL' if h == 'H04O' else bal.get('Primary', '').upper()
        builds = {}
        for k, label in ((0, 'Main'), (1, 'Defensive'), (3, 'Mana burn' if h == 'H116' else 'Situational')):
            if guide.get(k):
                builds[label] = guide[k].split()
        return {
            'id': h, 'slot': slot, 'name': name, 'title': titles[0] if titles else '', 'about': about,
            'series': SERIES[markers[0]] if markers else 'Other Anime', 'attr': attr,
            'roles': self.roles.get(h, []), 'style': STYLES.get(guide.get(20), ''),
            'icon': prof['art'].split(',')[0],
            'stats': {'str': [num(bal.get('STR')), num(bal.get('STRplus'))],
                      'agi': [num(bal.get('AGI')), num(bal.get('AGIplus'))],
                      'int': [num(bal.get('INT')), num(bal.get('INTplus'))],
                      'dmg': [plus + dice, plus + dice * sides], 'range': num(wpn.get('rangeN1')),
                      'cooldown': num(wpn.get('cool1')), 'speed': num(bal.get('spd')), 'armor': num(bal.get('def'))},
            'abilities': self.hero_abilities(h), 'builds': builds,
        }

    def item(self, i):
        prof, en = self.items.get(i, {}), self.en['It']
        name = strip_codes(en.get((i, 0)) or prof.get('name', i))
        text = en.get((i, 2)) or en.get((i, 3)) or (split_values(prof.get('ubertip', '')) or [''])[0] or prof.get('description', '')
        cost = self.item_mods.get(i, {}).get(('igol', 0), self.item_data.get(i, {}).get('goldcost'))
        return {'id': i, 'name': name, 'text': tidy(text), 'cost': num(cost), 'icon': prof.get('art', '').split(',')[0]}


# Slots the tavern fills by explicit code because the generic rule misses them
OVERRIDES = {
    'H01A': {'Q': 'A0A3', 'W': 'A01E', 'E': 'A0A6', 'R': 'A0B9', 'T': 'A02J', 'F': 'A0A2', 'G': 'MkCX'},
    'HFri': {'Q': 'FrQ1', 'W': 'FrW1', 'E': 'FrE1', 'R': 'FrR1', 'T': 'FrTA', 'F': 'FrF1', 'G': 'FrG1', 'D': 'FrD1'},
    'HGen': {'Q': 'GeQ1', 'W': 'GeW1', 'E': 'GeE1', 'R': 'GeR1', 'T': 'GeT1', 'F': 'GeF1', 'G': 'GeG1', 'D': 'GeD1'},
    'HCro': {'Q': 'CrQ1', 'W': 'CrW1', 'E': 'CrE1', 'R': 'CrR1', 'T': 'CrT1', 'F': 'CrF1', 'G': 'CrG1', 'D': 'CrD1'},
}
HIDDEN_SLOTS = {200, 208}   # in the script but never offered in the tavern


def archives(wc3):
    """The archives with pictures and models, in the order the game searches them"""
    miles = os.path.join(wc3, 'redist', 'miles')
    packs = [os.path.join(miles, f) for f in os.listdir(miles) if f.lower().endswith('.mix')
             and not re.search('sound|music', f, re.I)]
    # The Choice packs come first ([[[[[ sorts before [[[[), then the game's own archives
    packs.sort(key=lambda p: -os.path.basename(p).count('['))
    return packs + [os.path.join(wc3, f) for f in ('War3Patch.mpq', 'War3x.mpq', 'war3.mpq')]


class Icons:
    """Extracts, converts and names icons; the same source image is stored once"""

    def __init__(self, wc3, work, wanted):
        self.raw = os.path.join(work, 'icons')
        names = set()
        for w in wanted:
            if w:
                stem = re.sub(r'\.(blp|tga)$', '', w, flags=re.I)
                names.update({stem + '.blp', stem + '.tga'})
        lst = os.path.join(work, 'icons.txt')
        with open(lst, 'w', encoding='utf-8') as f:
            f.write('\n'.join(sorted(names)))
        sources = archives(wc3)
        self.dirs = [os.path.join(self.raw, str(n)) for n in range(len(sources))]
        jobs = [subprocess.Popen(['node', os.path.join(HERE, 'unpack.js'), 'files', a, lst, d])
                for a, d in zip(sources, self.dirs)]
        if any([j.wait() for j in jobs]):
            raise SystemExit('icon extraction failed')
        self.used, self.missing = {}, set()
        self.pool, self.jobs = ThreadPoolExecutor(8), []
        for old in glob.glob(os.path.join(ROOT, 'img', '*', '*')):   # all generated, so stale ones go
            os.remove(old)

    @staticmethod
    def convert(src, dest):
        with Image.open(src) as im:
            im.convert('RGB').save(dest, quality=88, method=4)

    def finish(self):
        for j in self.jobs:
            j.result()

    def find(self, path):
        """The extracted file for a game path, from the first archive that has it"""
        stem = re.sub(r'\.(blp|tga)$', '', path, flags=re.I).lower().split('\\')
        for d in self.dirs:
            for ext in ('.blp', '.tga'):
                p = os.path.join(d, *stem) + ext
                if os.path.exists(p):
                    return p
        return None

    def put(self, path, folder):
        """Writes img/<folder>/<name>.webp and returns its name, or '' when the archives lack it"""
        key = (folder, path.lower())
        if key not in self.used:
            src = self.find(path) if path else None
            if src is None:
                self.missing.add(path)
                self.used[key] = ''
            else:
                base = slugify(re.sub(r'^(BTN|PASBTN|ATCBTN)', '', path.split('\\')[-1].rsplit('.', 1)[0], flags=re.I)) or 'icon'
                taken = {v for (f, _), v in self.used.items() if f == folder}
                name, n = base, 2
                while name in taken:
                    name, n = f'{base}-{n}', n + 1
                dest = os.path.join(ROOT, 'img', folder)
                os.makedirs(dest, exist_ok=True)
                self.jobs.append(self.pool.submit(self.convert, src, os.path.join(dest, name + '.webp')))
                self.used[key] = name
        return self.used[key]


def write_js(name, var, value):
    with open(os.path.join(ROOT, 'data', name), 'w', encoding='utf-8', newline='\n') as f:
        rows = ',\n'.join(json.dumps(v, ensure_ascii=False, separators=(',', ':')) for v in value) if isinstance(value, list) \
            else None
        f.write('// Generated by tools/update.py. Do not edit by hand; use notes/ for tips.\n')
        f.write(f'window.{var} = ' + (f'[\n{rows}\n]' if rows is not None else json.dumps(value, ensure_ascii=False, indent=0)) + ';\n')


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    map_path, wc3 = sys.argv[1:]
    with tempfile.TemporaryDirectory() as work:
        subprocess.run(['node', os.path.join(HERE, 'unpack.js'), 'tables', map_path, work], check=True)
        m = Map(work)
        heroes = [m.hero(s, h) for s, h in sorted(m.roster.items()) if s not in HIDDEN_SLOTS]
        items = {i: dict(m.item(i), section=m.sections[s // 64], order=s) for s, i in sorted(m.shop.items(), reverse=True)}
        for i in list(items):
            items[i]['recipe'] = m.recipes.get(i, [])
        # Upgrade steps the shop does not list (Ring, Rank C -> B -> A), followed all the way down
        queue = [x for h in heroes for b in h['builds'].values() for x in b] + [x for it in items.values() for x in it['recipe']]
        while queue:
            i = queue.pop(0)
            if i not in items:
                items[i] = dict(m.item(i), section='Upgrade steps', order=9999, recipe=m.recipes.get(i, []))
                queue += items[i]['recipe']

        def abilities(h):
            for a in h['abilities']:
                yield a
                yield from a['forms']
        wanted = [h['icon'] for h in heroes] + [a['icon'] for h in heroes for a in abilities(h)] + [i['icon'] for i in items.values()]
        icons = Icons(wc3, work, wanted)
        slugs = collections.Counter()
        portraits = {}
        os.makedirs(os.path.join(ROOT, 'img', 'heroes'), exist_ok=True)
        for h in heroes:
            slug = slugify(h['name'])
            slugs[slug] += 1
            if slugs[slug] > 1:
                slug = f"{slug}-{slugs[slug]}"
            h['slug'] = slug
            im = Image.open(icons.find(h.pop('icon'))).convert('RGB').crop((4, 4, 60, 60))   # without the grey button bevel
            im.save(os.path.join(ROOT, 'img', 'heroes', slug + '.png'), optimize=True)
            buf = io.BytesIO()
            im.save(buf, 'WEBP', quality=90, method=6)
            portraits[slug] = 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()
            for a in abilities(h):
                a['icon'] = icons.put(a['icon'], 'abilities')
                for k in ('hotkey', 'learnkey', 'pos', 'levels'):
                    a.pop(k)
        for it in items.values():
            it['icon'] = icons.put(it['icon'], 'items')
        icons.finish()

    version = re.search(r'(\d+(?:_\d+)+(?:_?(?:beta|rc)\d*)?)\D*$', os.path.splitext(os.path.basename(map_path))[0], re.I)
    order = list(SERIES.values())
    heroes.sort(key=lambda h: (order.index(h['series']), h['slot']))
    item_list = sorted(items.values(), key=lambda i: (i['order'], i['name']))
    for i in item_list:
        i.pop('order')
    write_js('characters.js', 'CHOICE_CHARACTERS', heroes)
    write_js('items.js', 'CHOICE_ITEMS', item_list)
    write_js('portraits.js', 'CHOICE_PORTRAITS', portraits)
    write_js('meta.js', 'CHOICE_META', {'version': re.sub(r'_?(beta|rc)', r' \1', version[1], flags=re.I).replace('_', '.') if version else '', 'series': order, 'roles': ROLES})
    add_notes(heroes)
    report(heroes, item_list, icons)


NOTE = '''<!-- Notes for {name}. Write under any heading; lines starting with "- " become bullet points. -->

## Tips

## Combos

## Matchups
'''


def add_notes(heroes):
    """Gives new characters an empty notes page. Existing ones are people's writing and are left alone."""
    os.makedirs(os.path.join(ROOT, 'notes'), exist_ok=True)
    for h in heroes:
        path = os.path.join(ROOT, 'notes', h['slug'] + '.md')
        if not os.path.exists(path):
            with open(path, 'w', encoding='utf-8', newline='\n') as f:
                f.write(NOTE.format(name=h['name']))


def report(heroes, items, icons):
    print(f'{len(heroes)} characters:', dict(collections.Counter(h['series'] for h in heroes)))
    n = [a for h in heroes for a in h['abilities']]
    f = [x for a in n for x in a['forms']]
    print(f'{len(n)} abilities, {len(f)} follow-ups and alternate forms, {len(items)} items')
    ru = [(h['name'], a['key'], a['name']) for h in heroes for m in h['abilities'] for a in [m] + m['forms']
          if CYRILLIC.search(a['text'] + a['name'])]
    print(f'{len(ru)} abilities without English text:', ru[:20])
    print('items without English text:', [i['id'] + ' ' + i['name'] for i in items if CYRILLIC.search(i['name'] + i['text'])][:20])
    print('abilities without text:', [(h['name'], a['key'], a['id']) for h in heroes for a in h['abilities'] if not a['text']][:20])
    print('fewer than 6 abilities:', [(h['name'], ''.join(a['key'] for a in h['abilities'])) for h in heroes if len(h['abilities']) < 6])
    print('missing icons:', sorted(x for x in icons.missing if x)[:20], '' if '' not in icons.missing else '(and some with none set)')
    print('no roles:', [h['name'] for h in heroes if not h['roles']], 'no build:', [h['name'] for h in heroes if not h['builds']])


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
