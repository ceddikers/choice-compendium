"""Readers for Warcraft III data files: SLK tables, the profile .txt files, and object-data (.w3a/.w3u)."""
import re
import struct


def read_slk(path):
    """{row id: {column name: value}}"""
    cells, x, y = {}, 0, 0
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            if not line.startswith('C;'):
                continue
            line = line.rstrip('\r\n')
            k = line.find(';K')
            for part in (line[2:k] if k >= 0 else line[2:]).split(';'):
                if part.startswith('X'):
                    x = int(part[1:])
                elif part.startswith('Y'):
                    y = int(part[1:])
            if k >= 0:
                v = line[k + 2:]
                if v.startswith('"'):
                    v = v[1:].rsplit('"', 1)[0]
                cells.setdefault(y, {})[x] = v
    header = cells.pop(1)
    return {row.get(1): {header[c]: v for c, v in row.items() if c in header} for row in cells.values()}


def read_profile(path):
    """{object id: {lower-case key: raw value}} from Units\\*Strings.txt style files"""
    out, cur = {}, None
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        for line in f:
            line = line.rstrip('\r\n')
            m = line.startswith('[') and re.match(r'^\[(....)\]\s*$', line)
            if m:
                cur = out.setdefault(m[1], {})
            elif cur is not None and '=' in line:
                k, v = line.split('=', 1)
                cur.setdefault(k.strip().lower(), v)
    return out


def split_values(raw):
    """A profile value is a comma list whose entries may be quoted"""
    if not raw or raw == ',':
        return []
    return [q if q else p for q, p in re.findall(r'"((?:[^"])*)"|([^,]+)', raw)]


def read_objects(path, leveled):
    """{object id: {(field id, level): value}} from war3map.w3a (leveled) or .w3u/.w3t"""
    data = open(path, 'rb').read()
    pos, out = 4, {}

    def i32():
        nonlocal pos
        v = struct.unpack_from('<i', data, pos)[0]
        pos += 4
        return v

    def tag():
        nonlocal pos
        v = data[pos:pos + 4].decode('latin1')
        pos += 4
        return v

    for _table in range(2):
        for _ in range(i32()):
            base, new = tag(), tag()
            obj = out.setdefault(base if new == '\0\0\0\0' else new, {})
            for _ in range(i32()):
                field, kind, level = tag(), i32(), 0
                if leveled:
                    level = i32()
                    i32()
                if kind == 0:
                    v = i32()
                elif kind in (1, 2):
                    v = struct.unpack_from('<f', data, pos)[0]
                    pos += 4
                else:
                    end = data.index(b'\0', pos)
                    v = data[pos:end].decode('utf-8', 'replace')
                    pos = end + 1
                pos += 4
                obj[(field, level)] = v
    return out
