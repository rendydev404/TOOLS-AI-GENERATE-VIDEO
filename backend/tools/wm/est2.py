# Per-pixel alpha straight from the video: background under the box is guessed by harmonic fill from the box border,
# alpha_t = (W - O) / (255 - O), median over frames. Writes alpha PNG (value = alpha*255) for the whole box.
import subprocess, sys, numpy as np
from PIL import Image
wm, box, cx_off, cy_off, tag = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), sys.argv[5]
files = sys.argv[6:]; F = []
for f in files:
    w, h = map(int, subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',f]).decode().strip().split(','))
    X = int(round(w - cx_off - box / 2)); Y = int(round(h - cy_off - box / 2)); print(f, 'box at', X, Y)
    raw = subprocess.check_output(['ffmpeg','-v','error','-i',f,'-vf',f'crop={box}:{box}:{X}:{Y}','-pix_fmt','rgb24','-f','rawvideo','-'])
    F.append(np.frombuffer(raw, np.uint8).reshape(-1, box, box, 3).astype(np.float32))
F = np.concatenate(F); n = len(F); print('frames', n)
# harmonic fill (Jacobi) of each frame's interior from its 1px border
O = F.copy(); inner = (slice(None), slice(1, -1), slice(1, -1))
O[inner] = F[:, :1, :1].mean()  # rough start
for _ in range(1500):
    O[inner] = 0.25 * (O[:, :-2, 1:-1] + O[:, 2:, 1:-1] + O[:, 1:-1, :-2] + O[:, 1:-1, 2:])
A = (F - O) / np.maximum(255 - O, 20)
# keep frames whose border is smooth (fill is trustworthy)
b = np.concatenate([F[:, 0], F[:, -1], F[:, :, 0], F[:, :, -1]], axis=1)
rough = np.abs(np.diff(b, axis=1)).mean(axis=(1, 2)); keep = rough < np.percentile(rough, 60)
a = np.median(A[keep], axis=0).mean(-1); print('kept', keep.sum(), 'alpha max %.3f' % a.max())
a = np.clip(a, 0, 1); a[a < 0.012] = 0
np.save(f'{wm}/est2_{tag}.npy', a)
Image.fromarray(np.round(a * 255).astype(np.uint8)).save(f'{wm}/alpha2_{tag}.png')
Image.fromarray(np.round(np.clip(a / a.max(), 0, 1) * 255).astype(np.uint8)).resize((box * 4, box * 4), Image.NEAREST).save(f'{wm}/alpha2_{tag}_view.png')
