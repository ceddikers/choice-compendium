"""Makes the 3D models for the "Show 3D model" button. Run it after tools/update.py.

    python tools/models.py "<...>\\Maps\\Download\\Choice_Battle_x.w3x" "<Warcraft III folder>"

Needs Node.js and Pillow. Writes one file per character to models/. Takes about two minutes.
"""
import base64
import gzip
import io
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from update import archives  # noqa: E402
from wc3data import read_objects, read_profile, read_slk  # noqa: E402

BIGGEST = 1024      # longest side of a texture


def extract(sources, names, work, label):
    """Copies files out of the archives; returns a function that finds the copy the game would use"""
    listing = os.path.join(work, label + '.txt')
    with open(listing, 'w', encoding='utf-8') as f:
        f.write('\n'.join(sorted(set(names))))
    dirs = [os.path.join(work, label, str(n)) for n in range(len(sources))]
    jobs = [subprocess.Popen(['node', os.path.join(HERE, 'unpack.js'), 'files', a, listing, d], stdout=subprocess.DEVNULL)
            for a, d in zip(sources, dirs)]
    if any([j.wait() for j in jobs]):
        raise SystemExit(f'{label}: extraction failed')

    def find(name):
        for d in dirs:
            p = os.path.join(d, *name.lower().split('\\'))
            if os.path.isfile(p):
                return p
        return None
    return find


def mdx(name):
    return re.sub(r'\.md[lx]$', '', name.strip(), flags=re.I) + '.mdx'


def attachments(work):
    """Heads and hats that are models of their own, hung on the character by an ability: {unit: [(model, point)]}"""
    art = {}
    for f in ('CampaignAbilityStrings', 'ItemAbilityStrings', 'CommonAbilityStrings'):
        for k, v in read_profile(os.path.join(work, 'Units', f + '.txt')).items():
            art.setdefault(k, {}).update(v)
    has = {u: [a for k in ('heroAbilList', 'abilList') for a in str(r.get(k) or '').split(',')]
           for u, r in read_slk(os.path.join(work, 'Units', 'UnitAbilities.slk')).items()}
    # The script gives a few characters theirs when they are picked
    script = open(os.path.join(work, 'war3map.j'), encoding='utf-8', errors='replace').read()
    start = script.index('function Trig_Set_Ability_Actions ')
    units = []
    for line in script[start:script.index('\nendfunction', start)].splitlines():
        code = line.split('//')[0].strip()
        if code.startswith('if '):
            units = re.findall(r"GetUnitTypeId\(u\)=='(\w{4})'", code) or units
        for a in re.findall(r"UnitAddAbility\(u,'(\w{4})'\)", code):
            for u in units:
                has.setdefault(u, []).append(a)
    out = {}
    for u, abilities in has.items():
        for a in abilities:
            p = art.get(a, {})
            at = p.get('targetattach', '').split(',')[0].strip().lower()
            if at in ('head', 'overhead') and re.search(r'\.md[lx]', p.get('targetart', ''), re.I):
                out.setdefault(u, []).append((mdx(p['targetart'].split(',')[0]), at))
    return out


def read_blp(data):
    """A .blp texture with its transparency, which Pillow's own reader drops"""
    if data[:4] != b'BLP1':
        return Image.open(io.BytesIO(data)).convert('RGBA')
    kind, alpha_bits, w, h = struct.unpack_from('<4I', data, 4)
    offset, size = struct.unpack_from('<I', data, 28)[0], struct.unpack_from('<I', data, 92)[0]
    if kind == 0:       # a JPEG whose channels are really blue, green, red, alpha
        n = struct.unpack_from('<I', data, 156)[0]
        im = Image.open(io.BytesIO(data[160:160 + n] + data[offset:offset + size]))
        if im.mode == 'CMYK':       # what Pillow takes four channels for, and it turns them upside down
            b, g, r, a = ImageChops.invert(im).split()
            return Image.merge('RGBA', (r, g, b, a if alpha_bits else Image.new('L', im.size, 255)))
        b, g, r = im.convert('RGB').split()
        return Image.merge('RGBA', (r, g, b, Image.new('L', im.size, 255)))
    im = Image.frombytes('P', (w, h), data[offset:offset + w * h])
    palette = data[156:156 + 1024]
    im.putpalette(b''.join(bytes((palette[i + 2], palette[i + 1], palette[i])) for i in range(0, 1024, 4)))
    im = im.convert('RGBA')
    raw = data[offset + w * h:]
    if alpha_bits == 8:
        im.putalpha(Image.frombytes('L', (w, h), raw[:w * h]))
    elif alpha_bits in (1, 4):
        per, top = 8 // alpha_bits, (1 << alpha_bits) - 1
        im.putalpha(Image.frombytes('L', (w, h), bytes((raw[i // per] >> (i % per * alpha_bits) & top) * 255 // top for i in range(w * h))))
    return im


def web_picture(path, keep_alpha):
    im = read_blp(open(path, 'rb').read())
    if not keep_alpha or im.getchannel('A').getextrema()[0] == 255:
        im = im.convert('RGB')
    if max(im.size) > BIGGEST:
        im.thumbnail((BIGGEST, BIGGEST), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=82, alpha_quality=90, method=4)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    map_path, wc3 = sys.argv[1:]
    text = open(os.path.join(ROOT, 'data', 'characters.js'), encoding='utf-8').read()
    heroes = json.loads(text[text.index('['):text.rindex(']') + 1])
    sources = archives(wc3)
    sources.insert(2, map_path)
    with tempfile.TemporaryDirectory() as work:
        subprocess.run(['node', os.path.join(HERE, 'unpack.js'), 'tables', map_path, work], check=True)
        looks = read_slk(os.path.join(work, 'Units', 'UnitUI.slk'))
        mods = read_objects(os.path.join(work, 'war3map.w3u'), False)
        extras = attachments(work)
        for h in heroes:
            name = mods.get(h['id'], {}).get(('umdl', 0)) or looks.get(h['id'], {}).get('file') or ''
            h['model'] = mdx(name)
            h['extras'] = extras.get(h['id'], [])
        find = extract(sources, [m for h in heroes for m in (h['model'], *(x for x, _ in h['extras']))], work, 'models')
        jobs, missing = [], []
        for h in heroes:
            p = find(h['model'])
            jobs.append({'slug': h['slug'], 'mdx': p, 'extras': [{'mdx': find(x), 'at': at} for x, at in h['extras'] if find(x)]}) if p else missing.append(h['name'])
            missing += [x for x, _ in h['extras'] if not find(x)]
        jobs.sort(key=lambda j: -os.path.getsize(j['mdx']))
        out = os.path.join(work, 'out')
        os.makedirs(out)
        n = min(6, max(1, (os.cpu_count() or 2) - 2))
        running = []
        for i in range(n):      # big and small models shared out evenly
            part = os.path.join(work, f'jobs{i}.json')
            with open(part, 'w', encoding='utf-8') as f:
                json.dump(jobs[i::n], f)
            running.append(subprocess.Popen(['node', os.path.join(HERE, 'mdx.js'), part, out]))
        if any([r.wait() for r in running]):
            raise SystemExit('model conversion failed')

        heads = {j['slug']: json.load(open(os.path.join(out, j['slug'] + '.json'), encoding='utf-8')) for j in jobs}
        names = {t['path'] for h in heads.values() for t in h['textures'] if t and not t['repl'] and t['path']}
        both = lambda p: [re.sub(r'\.(blp|tga)$', '', p, flags=re.I) + e for e in ('.blp', '.tga')]  # noqa: E731
        find = extract(sources, [x for p in names for x in both(p)], work, 'textures')
        dest = os.path.join(ROOT, 'models')
        os.makedirs(dest, exist_ok=True)
        lost = set()

        def pack(slug):
            head, pictures = heads[slug], []
            for t in head['textures']:
                pic = None
                if t and not t['repl'] and t['path']:
                    p = next((q for q in map(find, both(t['path'])) if q), None)
                    if p:
                        pic = web_picture(p, t['alpha'])
                    else:
                        lost.add(f"{slug}: {t['path']}")
                pictures.append(pic)
            head['textures'] = [t and [t['repl'], t['wrap']] for t in head['textures']]
            info = json.dumps(head, ensure_ascii=False, separators=(',', ':')).encode()
            body = struct.pack('<I', len(info)) + info + open(os.path.join(out, slug + '.bin'), 'rb').read()
            data = base64.b64encode(gzip.compress(body, 9, mtime=0)).decode()
            with open(os.path.join(dest, slug + '.js'), 'w', encoding='utf-8', newline='\n') as f:
                f.write(f'// Generated by tools/models.py\nChoiceModel({json.dumps(slug)},"{data}",{json.dumps(pictures)});\n')
            return os.path.getsize(os.path.join(dest, slug + '.js'))
        with ThreadPoolExecutor(6) as pool:
            sizes = list(pool.map(pack, heads))
        for old in os.listdir(dest):        # characters that were renamed or removed
            if old.endswith('.js') and old[:-3] not in heads:
                os.remove(os.path.join(dest, old))
    sizes.sort()
    print(f'{len(sizes)} models, {sum(sizes) / 1e6:.1f} MB; typical {sizes[len(sizes) // 2] // 1000} KB, biggest {sizes[-1] // 1000} KB')
    print('no model:', missing, '| missing textures:', sorted(lost)[:20])


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
