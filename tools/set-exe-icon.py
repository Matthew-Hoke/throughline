"""Puts an .ico into a Windows program's icon resources in place (no extra tools).
Usage: python tools/set-exe-icon.py <exe> <ico>
Each image is written into the slot the program already has for that size, so the file layout
does not change; a size the program lacks is skipped."""
import struct, sys, io
from PIL import Image

exe_path, ico_path = sys.argv[1], sys.argv[2]
data = bytearray(open(exe_path, 'rb').read())
pe = struct.unpack_from('<I', data, 0x3C)[0]
assert data[pe:pe+4] == b'PE\0\0'
nsec = struct.unpack_from('<H', data, pe+6)[0]
opt = struct.unpack_from('<H', data, pe+20)[0]
sec0 = pe + 24 + opt
rsrc = None
for i in range(nsec):
    o = sec0 + 40*i
    name = data[o:o+8].rstrip(b'\0')
    va, rawsize, rawptr = struct.unpack_from('<III', data, o+12)
    if name == b'.rsrc': rsrc = (va, rawptr)
assert rsrc, 'no .rsrc'
RVA, RAW = rsrc
def rva2off(r): return r - RVA + RAW

def dir_entries(off):
    n_named, n_id = struct.unpack_from('<HH', data, off+12)
    out = []
    for k in range(n_named + n_id):
        e = off + 16 + 8*k
        ident, child = struct.unpack_from('<II', data, e)
        out.append((ident, child))
    return out

def leaf(off):  # the data entry under a name dir: its first language
    for _, child in dir_entries(off):
        d = RAW + (child & 0x7FFFFFFF)
        drva, size = struct.unpack_from('<II', data, d)
        return d, rva2off(drva), size

types = {ident: RAW + (child & 0x7FFFFFFF) for ident, child in dir_entries(RAW) if not ident & 0x80000000}
icons = {ident: leaf(RAW + (child & 0x7FFFFFFF)) for ident, child in dir_entries(types[3])}
group_entry, goff, gsize = leaf(RAW + (dir_entries(types[14])[0][1] & 0x7FFFFFFF))
cnt = struct.unpack_from('<H', data, goff+4)[0]
slots = []
for k in range(cnt):
    e = goff + 6 + 14*k
    w, h, cc, r, planes, bits, size, iid = struct.unpack_from('<BBBBHHIH', data, e)
    slots.append((w or 256, h or 256, iid, icons[iid]))
print('program icon sizes:', [s[0] for s in slots])

PNG_SIG = b'\x89PNG\r\n\x1a\n'
def img_at(n):
    im = Image.open(ico_path); im.size = (n, n); im.load(); return im.convert('RGBA')
def dib(im):  # BMP icon image: header + BGRA rows bottom-up + 1-bit AND mask
    w, h = im.size
    hdr = struct.pack('<IiiHHIIiiII', 40, w, h*2, 1, 32, 0, w*h*4, 0, 0, 0, 0)
    px = im.tobytes('raw', 'BGRA')
    rows = b''.join(px[y*w*4:(y+1)*w*4] for y in range(h-1, -1, -1))
    stride = ((w + 31)//32)*4
    mask = b''.join(b'\0'*stride for _ in range(h))
    return hdr + rows + mask
def png(im):
    b = io.BytesIO(); im.save(b, 'PNG'); return b.getvalue()

for w, h, iid, (dentry, off, size) in slots:
    im = img_at(w)
    cur_is_png = data[off:off+8] == PNG_SIG
    blob = png(im) if cur_is_png else dib(im)
    if len(blob) > size and cur_is_png: blob = dib(im)
    if len(blob) > size:
        print(f'  {w}px: new image ({len(blob)} B) does not fit the slot ({size} B), left as is'); continue
    data[off:off+len(blob)] = blob
    data[off+len(blob):off+size] = b'\0' * (size - len(blob))
    struct.pack_into('<I', data, dentry+4, len(blob))
    # group entry: size and depth
    k = [s[2] for s in slots].index(iid)
    e = goff + 6 + 14*k
    struct.pack_into('<BBBBHHI', data, e, 0 if w == 256 else w, 0 if h == 256 else h, 0, 0, 1, 32, len(blob))
    kind = 'png' if blob.startswith(PNG_SIG) else 'bmp'
    print(f'  {w}px written ({kind}, {len(blob)} B)')
open(exe_path, 'wb').write(data)
print('done')
