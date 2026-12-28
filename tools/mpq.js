// Reads Warcraft III archives: maps (.w3x), the game's .mpq files and the Choice packs (.mix). Reads the way the
// game does, so most "protected" maps open too: it finds the archive at any 512-byte boundary, ignores the header's
// version and size, and clamps tables that run past the end of the file.
const fs = require('fs');
const zlib = require('zlib');

// ------------------------------------------------------------------ hashing and encryption

const CRYPT = (() => {
    const t = new Uint32Array(0x500);
    let seed = 0x00100001;
    for (let i = 0; i < 0x100; i++) {
        for (let j = 0, idx = i; j < 5; j++, idx += 0x100) {
            seed = (seed * 125 + 3) % 0x2AAAAB;
            const hi = (seed & 0xFFFF) << 16;
            seed = (seed * 125 + 3) % 0x2AAAAB;
            t[idx] = (hi | (seed & 0xFFFF)) >>> 0;
        }
    }
    return t;
})();

// type 0: hash table slot, 1 and 2: name check values, 3: encryption key
function hash(name, type) {
    let s1 = 0x7FED7FED, s2 = 0xEEEEEEEE;
    const up = name.toUpperCase().replace(/\//g, '\\');
    for (let i = 0; i < up.length; i++) {
        const ch = up.charCodeAt(i) & 0xFF;
        s1 = (CRYPT[type * 0x100 + ch] ^ ((s1 + s2) >>> 0)) >>> 0;
        s2 = (ch + s1 + s2 + ((s2 << 5) >>> 0) + 3) >>> 0;
    }
    return s1;
}

// Decrypts whole uint32s in place (a trailing partial word stays as it is, like the game)
function decrypt(buf, key) {
    let s1 = key >>> 0, s2 = 0xEEEEEEEE;
    for (let i = 0; i + 4 <= buf.length; i += 4) {
        s2 = (s2 + CRYPT[0x400 + (s1 & 0xFF)]) >>> 0;
        const ch = (buf.readUInt32LE(i) ^ ((s1 + s2) >>> 0)) >>> 0;
        buf.writeUInt32LE(ch, i);
        s1 = ((((~s1) << 0x15) + 0x11111111) >>> 0 | (s1 >>> 0x0B)) >>> 0;
        s2 = (ch + s2 + ((s2 << 5) >>> 0) + 3) >>> 0;
    }
    return buf;
}

// ------------------------------------------------------------------ decompression

// PKWARE DCL "implode" (old maps): a port of the public-domain blast.c by Mark Adler
function explode(src) {
    let pos = 0, bitbuf = 0, bitcnt = 0;
    const out = [];
    function bits(n) {
        let v = bitbuf;
        while (bitcnt < n) {
            if (pos >= src.length) throw new Error('implode: out of input');
            v |= src[pos++] << bitcnt;
            bitcnt += 8;
        }
        bitbuf = v >> n;
        bitcnt -= n;
        return v & ((1 << n) - 1);
    }
    function construct(rep) {
        const length = [];
        for (let i = 0; i < rep.length; i++) {
            let len = rep[i];
            const left = (len >> 4) + 1;
            len &= 15;
            for (let k = 0; k < left; k++) length.push(len);
        }
        const count = new Array(14).fill(0);
        for (const l of length) count[l]++;
        const offs = new Array(14).fill(0);
        for (let l = 1; l < 13; l++) offs[l + 1] = offs[l] + count[l];
        const symbol = new Array(length.length);
        for (let s = 0; s < length.length; s++) if (length[s] !== 0) symbol[offs[length[s]]++] = s;
        return { count, symbol };
    }
    function decode(h) {
        let code = 0, first = 0, index = 0;
        for (let len = 1; len <= 13; len++) {
            code |= bits(1) ^ 1;
            const count = h.count[len];
            if (code < first + count) return h.symbol[index + (code - first)];
            index += count;
            first += count;
            first <<= 1;
            code <<= 1;
        }
        throw new Error('implode: bad code');
    }
    const litlen = [11, 124, 8, 7, 28, 7, 188, 13, 76, 4, 10, 8, 12, 10, 12, 10, 8, 23, 8, 9, 7, 6, 7, 8, 7, 6, 55, 8, 23, 24, 12, 11, 7, 9, 11, 12, 6, 7, 22, 5, 7, 24, 6, 11, 9, 6, 7, 22, 7, 11, 38, 7, 9, 8, 25, 11, 8, 11, 9, 12, 8, 12, 5, 38, 5, 38, 5, 11, 7, 5, 6, 21, 6, 10, 53, 8, 7, 24, 10, 27, 44, 253, 253, 253, 252, 252, 252, 13, 12, 45, 12, 45, 12, 61, 12, 45, 44, 173];
    const lenlen = [2, 35, 36, 53, 38, 23];
    const distlen = [2, 20, 53, 230, 247, 151, 248];
    const base = [3, 2, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264];
    const extra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
    const litcode = construct(litlen), lencode = construct(lenlen), distcode = construct(distlen);
    const lit = bits(8);
    const dict = bits(8);
    if (lit > 1 || dict < 4 || dict > 6) throw new Error('implode: bad header');
    for (;;) {
        if (bits(1)) {
            let sym = decode(lencode);
            let len = base[sym] + bits(extra[sym]);
            if (len === 519) break;
            sym = len === 2 ? 2 : dict;
            let dist = decode(distcode) << sym;
            dist += bits(sym);
            dist++;
            if (dist > out.length) throw new Error('implode: distance too far');
            while (len--) out.push(out[out.length - dist]);
        } else {
            out.push(lit ? decode(litcode) : bits(8));
        }
    }
    return Buffer.from(out);
}

function decompress(data, size) {
    if (data.length >= size) return data.subarray(0, size);   // stored as is
    const mask = data[0];
    let body = data.subarray(1);
    if (mask & 0x10) throw new Error('bzip2 compression (not supported)');
    if (mask & 0x12 && mask === 0x12) throw new Error('LZMA compression (not supported)');
    if (mask & 0x08) body = explode(body);
    if (mask & 0x02) body = zlib.inflateSync(body);
    if (mask & 0x01) throw new Error('Huffman (sound) compression (not supported)');
    if (mask & 0xC0) throw new Error('ADPCM (sound) compression (not supported)');
    return body;
}

// ------------------------------------------------------------------ the archive

function open(file) {
    // The model packs are close to a gigabyte, so only the parts asked for are read
    const fd = fs.openSync(file, 'r');
    const length = fs.fstatSync(fd).size;
    function bytes(from, to) {
        const b = Buffer.alloc(Math.max(0, Math.min(to, length) - from));
        if (b.length) fs.readSync(fd, b, 0, b.length, from);
        return b;
    }
    let base = -1;
    for (let at = 0; base < 0 && at < length; at += 1 << 20) {
        const part = bytes(at, at + (1 << 20));
        for (let o = 0; o + 32 <= part.length; o += 512) {
            if (part.readUInt32LE(o) === 0x1A51504D) { base = at + o; break; }   // 'MPQ\x1A'
        }
    }
    if (base < 0) throw new Error('no MPQ archive found in ' + file);
    const head = bytes(base, base + 32);
    const sectorSize = 512 << head.readUInt16LE(14);
    const hashOff = head.readUInt32LE(16), blockOff = head.readUInt32LE(20);
    let hashN = head.readUInt32LE(24), blockN = head.readUInt32LE(28);

    function table(off, n, key) {
        const start = base + off;
        const avail = Math.max(0, Math.floor((length - start) / 16));
        n = Math.min(n, avail);
        const t = bytes(start, start + n * 16);
        decrypt(t, hash(key, 3));
        return { t, n };
    }
    const ht = table(hashOff, hashN, '(hash table)');
    const bt = table(blockOff, blockN, '(block table)');
    hashN = ht.n; blockN = bt.n;

    function block(i) {
        if (i >= blockN) return null;
        const o = i * 16;
        return {
            offset: bt.t.readUInt32LE(o), csize: bt.t.readUInt32LE(o + 4),
            size: bt.t.readUInt32LE(o + 8), flags: bt.t.readUInt32LE(o + 12),
        };
    }

    function find(name) {
        if (hashN === 0) return null;
        const a = hash(name, 1), b = hash(name, 2);
        let i = hash(name, 0) & (hashN - 1);
        for (let k = 0; k < hashN; k++, i = (i + 1) % hashN) {
            const o = i * 16;
            const bi = ht.t.readUInt32LE(o + 12);
            if (bi === 0xFFFFFFFF) return null;
            if (ht.t.readUInt32LE(o) === a && ht.t.readUInt32LE(o + 4) === b && bi !== 0xFFFFFFFE) {
                const bl = block(bi);
                if (bl && bl.flags & 0x80000000) return bl;
            }
        }
        return null;
    }

    function read(name) {
        const bl = find(name);
        if (!bl) return null;
        const start = base + bl.offset;
        let key = 0;
        if (bl.flags & 0x00010000) {
            key = hash(name.split(/[\\/]/).pop(), 3);
            if (bl.flags & 0x00020000) key = ((key + bl.offset) ^ bl.size) >>> 0;
        }
        const raw = bytes(start, start + bl.csize);
        if (bl.flags & 0x01000000) {   // one unit, no sectors
            const d = Buffer.from(raw);
            if (key) decrypt(d, key);
            return bl.flags & 0x0300 ? decompress(d, bl.size) : d.subarray(0, bl.size);
        }
        const nSec = Math.ceil(bl.size / sectorSize);
        if (!(bl.flags & 0x0300)) {   // stored, maybe encrypted per sector
            const out = Buffer.from(raw.subarray(0, bl.size));
            if (key) for (let s = 0; s < nSec; s++) decrypt(out.subarray(s * sectorSize, (s + 1) * sectorSize), key + s);
            return out;
        }
        const sec = Buffer.from(raw.subarray(0, (nSec + 1) * 4));
        if (key) decrypt(sec, (key - 1) >>> 0);
        const parts = [];
        for (let s = 0; s < nSec; s++) {
            const a = sec.readUInt32LE(s * 4), b = sec.readUInt32LE(s * 4 + 4);
            const d = Buffer.from(raw.subarray(a, b));
            if (key) decrypt(d, (key + s) >>> 0);
            const want = Math.min(sectorSize, bl.size - s * sectorSize);
            parts.push(decompress(d, want));
        }
        return Buffer.concat(parts);
    }

    return { read, find, hashN, blockN, sectorSize };
}

module.exports = { open, hash };
