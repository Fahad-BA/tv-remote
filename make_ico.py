import struct, zlib, os
DIR = '/home/fahad/todo'
def chunk(t, data):
    c = struct.pack('>I', len(data)) + t + data
    return c + struct.pack('>I', zlib.crc32(t + data) & 0xffffffff)
def in_rrect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1: return False
    cx = min(max(x, x0 + r), x1 - r); cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
def png_bytes(size):
    rows = []
    for yy in range(size):
        row = bytearray([0]); y = yy + 0.5
        for xx in range(size):
            x = xx + 0.5; col = (20, 24, 31)
            if in_rrect(x, y, size*0.30, size*0.13, size*0.70, size*0.87, size*0.11): col = (244, 245, 247)
            dx = x - size*0.5; dy = y - size*0.245
            if dx*dx + dy*dy <= (size*0.045)**2: col = (229, 72, 77)
            dx = x - size*0.5; dy = y - size*0.505
            d2 = dx*dx + dy*dy
            if (size*0.082)**2 <= d2 <= (size*0.105)**2: col = (58, 63, 73)
            if d2 <= (size*0.032)**2: col = (58, 63, 73)
            if in_rrect(x, y, size*0.425, size*0.70, size*0.575, size*0.755, size*0.02): col = (154, 161, 173)
            row += bytes(col)
        rows.append(bytes(row))
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(b''.join(rows), 6))
    png += chunk(b'IEND', b'')
    return png
sizes = [16, 32, 48]
imgs = [png_bytes(s) for s in sizes]
ico = struct.pack('<HHH', 0, 1, len(sizes))
off = 6 + 16 * len(sizes)
for s, img in zip(sizes, imgs):
    ico += struct.pack('<BBBBHHII', s, s, 0, 0, 1, 32, len(img), off)
    off += len(img)
ico += b''.join(imgs)
open(os.path.join(DIR, 'remote-favicon.ico'), 'wb').write(ico)
print('ico written', len(ico))
