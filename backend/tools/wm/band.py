# Edge band mask (0..255) around the logo outline, feathered: where the alpha map changes fast.
import sys, numpy as np
from PIL import Image
from scipy import ndimage
src, dst, width = sys.argv[1], sys.argv[2], float(sys.argv[3])
a = np.asarray(Image.open(src), np.float32) / 255
g = np.hypot(ndimage.sobel(a, 0), ndimage.sobel(a, 1))
m = (g > g.max() * 0.08).astype(np.float32)
m = ndimage.binary_dilation(m, iterations=int(round(width))).astype(np.float32)
m = ndimage.gaussian_filter(m, 0.8); m = np.clip(m * 1.3, 0, 1)
Image.fromarray(np.round(m * 255).astype(np.uint8)).save(dst)
print(dst, 'band px', int((m > .5).sum()))
