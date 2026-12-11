# Least-squares fit of a parametric alpha (size, offset, edge sharpness, gain) to the alpha measured from video.
import sys, numpy as np
from PIL import Image
wm, box, nom, tag = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
ref = np.asarray(Image.open(f'{wm}/bg_96.png').convert('L'), np.float32) / 255
e = np.load(f'{wm}/est2_{tag}.npy')
SS = 4
off = (np.arange(SS) + 0.5) / SS - 0.5
yy, xx = np.mgrid[0:box, 0:box] + 0.5
def render(size, dx, dy, k):
    acc = np.zeros((box, box), np.float32)
    for sy in off:
        for sx in off:
            u = (xx + sx - (box / 2 + dx)) / size * 96 + 48 - 0.5; v = (yy + sy - (box / 2 + dy)) / size * 96 + 48 - 0.5
            x0 = np.floor(u).astype(int); y0 = np.floor(v).astype(int); fx = u - x0; fy = v - y0
            def g(a, b):
                ok = (a >= 0) & (a < 96) & (b >= 0) & (b < 96)
                return np.where(ok, ref[np.clip(b, 0, 95), np.clip(a, 0, 95)], 0)
            val = g(x0, y0) * (1 - fx) * (1 - fy) + g(x0 + 1, y0) * fx * (1 - fy) + g(x0, y0 + 1) * (1 - fx) * fy + g(x0 + 1, y0 + 1) * fx * fy
            acc += np.clip((val - 0.5) * k + 0.5, 0, 1)
    return acc / SS ** 2
best = None
for k in (1.0, 1.5, 2.5, 4.0):
    for size in np.arange(nom - 1.5, nom + 2.51, .25):
        for dx in np.arange(-1, 1.01, .25):
            for dy in np.arange(-1, 1.01, .25):
                r = render(size, dx, dy, k)
                gain = float((r * e).sum() / (r * r).sum())
                err = float(((gain * r - e) ** 2).sum())
                if best is None or err < best[0]: best = (err, k, size, dx, dy, gain)
    print('k', k, 'best so far', [round(float(x), 4) for x in best])
err, k, size, dx, dy, gain = best
a = gain * render(size, dx, dy, k)
base = render(nom, 0, 0, 1.0); g0 = float((base * e).sum() / (base * base).sum())
print('fit err', round(err, 3), 'vs plain ref', round(float(((g0 * base - e) ** 2).sum()), 3), 'gain', round(gain, 3))
Image.fromarray(np.clip(np.round(a * 255), 0, 255).astype(np.uint8)).save(f'{wm}/alpha4_{tag}.png')
