# NCC between the time-averaged box and the alpha map: high = watermark present.
import subprocess, sys, numpy as np
from PIL import Image
amap = np.asarray(Image.open(sys.argv[1]), np.float32); box = amap.shape[0]; off = float(sys.argv[2])
for f in sys.argv[3:]:
    w, h = map(int, subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',f]).decode().strip().split(','))
    X = int(w - off - box / 2); Y = int(h - off - box / 2)
    raw = subprocess.check_output(['ffmpeg','-v','error','-i',f,'-vf',f'fps=2,crop={box}:{box}:{X}:{Y},format=gray','-f','rawvideo','-'])
    M = np.frombuffer(raw, np.uint8).reshape(-1, box, box).astype(np.float32).mean(0)
    a = amap - amap.mean(); m = M - M.mean()
    print('%-28s ncc %.3f' % (f, (a * m).sum() / np.sqrt((a * a).sum() * (m * m).sum())))
