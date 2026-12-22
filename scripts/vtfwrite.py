"""
Writes VTF 7.2 textures for the editor's own materials (scripts/build-concrete-blocks.py, build-concrete-wall.py):
DXT1 (endpoints fitted along each block's principal axis) or uncompressed
BGR888, with a full mip chain. Normal maps are renormalised at every level.
"""
import struct
import numpy as np
from PIL import Image

TEXTUREFLAGS_NORMAL = 0x80
DXT1, DXT5, BGR888 = 13, 15, 3
TEXTUREFLAGS_EIGHTBITALPHA = 0x2000


def _mips(rgb, normal):
    levels, img = [], rgb.astype(np.float32)
    while True:
        levels.append(img)
        if img.shape[0] == 1 and img.shape[1] == 1: break
        nh, nw = max(1, img.shape[0] // 2), max(1, img.shape[1] // 2)
        img = np.asarray(Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).resize((nw, nh), Image.BOX)).astype(np.float32)
        if normal:
            v = img / 127.5 - 1
            v /= np.maximum(1e-6, np.linalg.norm(v, axis=2, keepdims=True))
            img = (v + 1) * 127.5
    return levels


def _to565(c):
    c = np.clip(np.round(c), 0, 255).astype(np.uint32)
    return ((c[:, 0] * 31 + 127) // 255) << 11 | ((c[:, 1] * 63 + 127) // 255) << 5 | ((c[:, 2] * 31 + 127) // 255)


def _from565(v):
    return np.stack([((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31], 1).astype(np.float32)


def dxt1(rgb):
    """DXT1 blocks of an RGB image (its sides padded to fours)."""
    h, w, _ = rgb.shape
    ph, pw = max(4, (h + 3) // 4 * 4), max(4, (w + 3) // 4 * 4)
    img = np.zeros((ph, pw, 3), np.float32)
    img[:h, :w] = rgb
    if ph > h: img[h:, :w] = rgb[-1:]
    if pw > w: img[:, w:] = img[:, w - 1:w]
    blocks = img.reshape(ph // 4, 4, pw // 4, 4, 3).transpose(0, 2, 1, 3, 4).reshape(-1, 16, 3)
    return b''.join(_encode(blocks[at:at + 65536]) for at in range(0, len(blocks), 65536))


def _fit(blocks, hi, lo):
    """The four-colour block two endpoints give: (c0, c1, indices, squared error per block)."""
    h565, l565 = _to565(hi), _to565(lo)
    # the larger value first: four-colour mode
    c0, c1 = np.maximum(h565, l565), np.minimum(h565, l565)
    a, b = _from565(c0), _from565(c1)
    pal = np.stack([a, b, (2 * a + b) / 3, (a + 2 * b) / 3], 1)
    d = ((blocks[:, :, None, :] - pal[:, None, :, :]) ** 2).sum(3)
    idx = d.argmin(2).astype(np.uint32)
    idx[c0 == c1] = 0
    return c0, c1, idx, np.take_along_axis(d, idx[:, :, None].astype(np.int64), 2).sum((1, 2))


def _encode(blocks):
    mean = blocks.mean(1, keepdims=True)
    centred = blocks - mean
    cov = np.einsum('nki,nkj->nij', centred, centred)
    axis = blocks.max(1) - blocks.min(1) + 1e-3
    for _ in range(6):
        axis = np.einsum('nij,nj->ni', cov, axis) + 1e-9
        axis /= np.maximum(1e-9, np.linalg.norm(axis, axis=1, keepdims=True))
    proj = (centred * axis[:, None, :]).sum(2)
    n = np.arange(len(blocks))
    c0, c1, idx, err = _fit(blocks, blocks[n, proj.argmax(1)], blocks[n, proj.argmin(1)])
    for _ in range(2):
        # least squares: the endpoints that best explain the pixels with these indices
        w = np.array([1.0, 0.0, 2 / 3, 1 / 3], np.float32)[idx]
        v = 1 - w
        aa, ab, bb = (w * w).sum(1), (w * v).sum(1), (v * v).sum(1)
        ax, bx = (blocks * w[:, :, None]).sum(1), (blocks * v[:, :, None]).sum(1)
        det = aa * bb - ab * ab
        ok = np.abs(det) > 1e-6
        det = np.where(ok, det, 1)
        hi = np.where(ok[:, None], (ax * bb[:, None] - bx * ab[:, None]) / det[:, None], mean[:, 0])
        lo = np.where(ok[:, None], (bx * aa[:, None] - ax * ab[:, None]) / det[:, None], mean[:, 0])
        n0, n1, nidx, nerr = _fit(blocks, hi, lo)
        better = nerr < err
        c0, c1, err = np.where(better, n0, c0), np.where(better, n1, c1), np.where(better, nerr, err)
        idx = np.where(better[:, None], nidx, idx)
    bits = np.zeros(len(blocks), np.uint32)
    for i in range(16): bits |= idx[:, i] << (2 * i)
    out = np.zeros((len(blocks), 8), np.uint8)
    out[:, 0], out[:, 1], out[:, 2], out[:, 3] = c0 & 255, c0 >> 8, c1 & 255, c1 >> 8
    for k in range(4): out[:, 4 + k] = (bits >> (8 * k)) & 255
    return out.tobytes()


def dxt5(rgba):
    """DXT5 blocks: eight bytes of alpha (two ends and six steps between) before each DXT1 colour block."""
    colour = np.frombuffer(dxt1(rgba[:, :, :3]), np.uint8).reshape(-1, 8)
    h, w, _ = rgba.shape
    ph, pw = max(4, (h + 3) // 4 * 4), max(4, (w + 3) // 4 * 4)
    al = np.pad(rgba[:, :, 3].astype(np.float32), ((0, ph - h), (0, pw - w)), mode='edge')
    b = al.reshape(ph // 4, 4, pw // 4, 4).transpose(0, 2, 1, 3).reshape(-1, 16)
    a0, a1 = np.round(b.max(1)), np.round(b.min(1))
    steps = np.stack([a0, a1] + [((7 - i) * a0 + i * a1) / 7 for i in range(1, 7)], 1)
    idx = np.abs(b[:, :, None] - steps[:, None, :]).argmin(2).astype(np.uint64)
    idx[a0 == a1] = 0
    bits = np.zeros(len(b), np.uint64)
    for i in range(16): bits |= idx[:, i] << np.uint64(3 * i)
    out = np.zeros((len(b), 16), np.uint8)
    out[:, 0], out[:, 1] = a0, a1
    for k in range(6): out[:, 2 + k] = (bits >> np.uint64(8 * k)) & np.uint64(255)
    out[:, 8:] = colour
    return out.tobytes()


def write_vtf(path, rgb, flags=0, normal=False, fmt=DXT1):
    """An RGB image (h, w, 3, 0-255), or RGBA for DXT5, as a VTF with all its mips."""
    h, w, _ = rgb.shape
    levels = _mips(rgb, normal)
    head = struct.pack('<4sIIIHHIHH4x3f4xfiBiBBH', b'VTF\0', 7, 2, 80, w, h, flags, 1, 0, 0.5, 0.5, 0.5, 1.0, fmt, len(levels), -1, 0, 0, 1)
    with open(path, 'wb') as f:
        f.write(head.ljust(80, b'\0'))
        for lv in reversed(levels):
            lv = np.clip(lv, 0, 255)
            f.write(dxt1(lv) if fmt == DXT1 else dxt5(lv) if fmt == DXT5 else lv.astype(np.uint8)[:, :, ::-1].tobytes())

