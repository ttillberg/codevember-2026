# Bake stroke fields from the late canvases: direction, coherence, colour, second colour. 
# usage (from 29/): python3 -P tools/bake.py ref src/baked.ts   (needs numpy and ffmpeg)
import sys, subprocess, base64, numpy as np
ref, out = sys.argv[1], sys.argv[2]
CANVASES = [('willow', 'weeping-willow-1918-19.jpg'), ('arches', 'path-under-the-rose-arches-1920-22-marmottan.jpg'), ('house', 'house-from-the-rose-garden-1922-24-marmottan.jpg')]
GW = 96  # grid width

def load(path, w):
    probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.strip().split(',')
    W, H = int(probe[0]), int(probe[1]); h = round(H * w / W)
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={w}:{h}:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3).astype(np.float32) / 255.0

def blur(a, r):
    # box blur, twice: near enough a gaussian
    for _ in range(2):
        k = 2 * r + 1
        p = np.pad(a, ((r, r), (0, 0)) + ((0, 0),) * (a.ndim - 2), mode='edge')
        c = np.cumsum(p, axis=0); c = np.concatenate([np.zeros_like(c[:1]), c], 0); a = (c[k:] - c[:-k]) / k
        p = np.pad(a, ((0, 0), (r, r)) + ((0, 0),) * (a.ndim - 2), mode='edge')
        c = np.cumsum(p, axis=1); c = np.concatenate([np.zeros_like(c[:, :1]), c], 1); a = (c[:, k:] - c[:, :-k]) / k
    return a

lines = ['// Baked from the late canvases in ref/ by tools/bake.py (do not edit): for each, a grid', '// GW wide, per cell 8 bytes: colour, second colour (across the stroke), direction (0…255 = 0…π, image', '// x right, y down), coherence (0…255: how much the marks there run one way). See garden.ts, fromCanvas.', 'export const BAKED: Record<string, { w: number; h: number; data: string }> = {']
for name, file in CANVASES:
    big = load(f'{ref}/{file}', 384)
    L = big @ np.array([0.3, 0.59, 0.11], np.float32)
    gx = np.zeros_like(L); gy = np.zeros_like(L)
    gx[1:-1, 1:-1] = (L[1:-1, 2:] - L[1:-1, :-2]) * 2 + (L[:-2, 2:] - L[:-2, :-2]) + (L[2:, 2:] - L[2:, :-2])
    gy[1:-1, 1:-1] = (L[2:, 1:-1] - L[:-2, 1:-1]) * 2 + (L[2:, :-2] - L[:-2, :-2]) + (L[2:, 2:] - L[:-2, 2:])
    J = blur(np.stack([gx * gx, gx * gy, gy * gy], -1), 4)
    jxx, jxy, jyy = J[..., 0], J[..., 1], J[..., 2]
    phi = 0.5 * np.arctan2(2 * jxy, jxx - jyy)          # the way the colour changes most
    theta = np.mod(phi + np.pi / 2, np.pi)               # the stroke runs across that
    coh = np.sqrt((jxx - jyy) ** 2 + 4 * jxy ** 2) / (jxx + jyy + 1e-6)
    h384 = L.shape[0]
    # down to the grid: colour by area; the direction averaged as a doubled angle (so 0 and π agree)
    gh = round(h384 * GW / 384)
    small = load(f'{ref}/{file}', GW)
    gh = small.shape[0]
    f = 384 // GW
    def pool(a):
        hh, ww = (a.shape[0] // f) * f, (a.shape[1] // f) * f
        a = a[:hh, :ww]
        return a.reshape(hh // f, f, ww // f, f, *a.shape[2:]).mean((1, 3))
    c2, s2 = pool(np.cos(2 * theta) * coh), pool(np.sin(2 * theta) * coh)
    th = np.mod(0.5 * np.arctan2(s2, c2), np.pi)
    co = np.clip(np.sqrt(c2 ** 2 + s2 ** 2), 0, 1)
    gh = min(gh, th.shape[0]); gw = min(GW, th.shape[1])
    col = small[:gh, :gw]
    # the second colour: a step across the stroke, whichever side differs the more
    nx, ny = np.cos(th[:gh, :gw] + np.pi / 2), np.sin(th[:gh, :gw] + np.pi / 2)
    yy, xx = np.mgrid[0:gh, 0:gw]
    def at(dx, dy):
        x = np.clip(np.round(xx + dx).astype(int), 0, gw - 1); y = np.clip(np.round(yy + dy).astype(int), 0, gh - 1)
        return col[y, x]
    a, b = at(nx * 1.5, ny * 1.5), at(-nx * 1.5, -ny * 1.5)
    col2 = np.where((np.abs(a - col).sum(-1) > np.abs(b - col).sum(-1))[..., None], a, b)
    pack = np.concatenate([col * 255, col2 * 255, (th[:gh, :gw] / np.pi * 255)[..., None], (co[:gh, :gw] * 255)[..., None]], -1)
    data = base64.b64encode(np.clip(np.round(pack), 0, 255).astype(np.uint8).tobytes()).decode()
    lines.append(f"  {name}: {{ w: {gw}, h: {gh}, data: '{data}' }},")
    print(name, gw, gh, 'coherence mean', round(float(co.mean()), 3), 'bytes', len(data))
lines.append('};')
open(out, 'w').write('\n'.join(lines) + '\n')
