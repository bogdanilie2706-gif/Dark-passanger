// Contact sheet: puts the top of several screenshots side by side in one PNG (quick visual review).
// Usage: node sheet.js <out.png> [--w 420] [--h 320] [--cols 4] <in.png>...
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args.splice(i, 2)[1]) : d; };
const W = opt('w', 420), H = opt('h', 320), cols = opt('cols', 4), top = opt('y', 0);
const [out, ...files] = args;
if (!out || !files.length) { console.error('Usage: node sheet.js <out.png> [--w 420] [--h 320] [--cols 4] [--y 0] <in.png>...'); process.exit(1); }
const rows = Math.ceil(files.length / cols);
const sheet = new PNG({ width: cols * (W + 6), height: rows * (H + 6) });
for (let i = 0; i < sheet.data.length; i += 4) { sheet.data[i] = 255; sheet.data[i + 1] = 0; sheet.data[i + 2] = 255; sheet.data[i + 3] = 255; }
files.forEach((f, n) => {
  const p = PNG.sync.read(readFileSync(f));
  const k = p.width / W;
  const ox = (n % cols) * (W + 6), oy = Math.floor(n / cols) * (H + 6);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Box average, so small text stays visible.
      let r = 0, g = 0, b = 0, c = 0;
      for (let sy = Math.floor(top + y * k); sy < Math.max(Math.floor(top + (y + 1) * k), Math.floor(top + y * k) + 1); sy++) {
        if (sy >= p.height) break;
        for (let sx = Math.floor(x * k); sx < Math.max(Math.floor((x + 1) * k), Math.floor(x * k) + 1); sx++) { const i = (sy * p.width + sx) * 4; r += p.data[i]; g += p.data[i + 1]; b += p.data[i + 2]; c++; }
      }
      if (!c) continue;
      const o = ((oy + y) * sheet.width + ox + x) * 4;
      sheet.data[o] = r / c; sheet.data[o + 1] = g / c; sheet.data[o + 2] = b / c;
    }
  }
});
writeFileSync(out, PNG.sync.write(sheet));
