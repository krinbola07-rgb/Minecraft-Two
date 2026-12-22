import { useEffect, useRef } from 'react';

const GLYPHS: Record<string, string[]> = {
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
};

interface VoxelLogoProps {
  splash: string;
}

export function VoxelLogo({ splash }: VoxelLogoProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const drawLogo = () => {
      const cv = canvasRef.current;
      if (!cv) return;

      const cells: [number, number, number][] = [];
      let cx = 0;
      for (const ch of 'MINECRAFT') {
        GLYPHS[ch].forEach((row, y) => {
          for (let x = 0; x < 5; x++) {
            if (row[x] === '1') cells.push([cx + x, y, 0]);
          }
        });
        cx += 6;
      }
      cx += 2;
      GLYPHS['2'].forEach((row, y) => {
        for (let x = 0; x < 5; x++) {
          if (row[x] === '1') cells.push([cx + x, y, 1]);
        }
      });

      const cols = cx + 5;
      // Fit cleanly within both viewport width and landscape height
      const avail = Math.min(
        window.innerWidth * 0.9,
        window.innerHeight * 1.35,
        620,
      );
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const bs = Math.max(3, Math.floor(avail / (cols + 2)));
      const ex = Math.max(2, Math.round(bs * 0.5));
      const w = cols * bs + ex + 6;
      const h = 7 * bs + ex + 6;

      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);

      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      const rnd = (a: number, b: number) => {
        const q = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
        return q - Math.floor(q);
      };

      for (const [x, y] of cells) {
        for (let o = ex; o >= 1; o--) {
          g.fillStyle = o === ex ? '#000' : '#262626';
          g.fillRect(3 + x * bs + o, 3 + y * bs + o, bs, bs);
        }
      }

      g.fillStyle = '#000';
      for (const [x, y] of cells) {
        g.fillRect(3 + x * bs - 2, 3 + y * bs - 2, bs + 4, bs + 4);
      }

      const t = Math.max(1, Math.floor(bs / 4));
      const bv = Math.max(1, Math.floor(bs / 6));
      for (const [x, y, gold] of cells) {
        const base = gold ? [252, 200, 56] : [142, 142, 142];
        for (let sx = 0; sx < bs; sx += t) {
          for (let sy = 0; sy < bs; sy += t) {
            let k = 0.84 + rnd(x * 9 + sx, y * 9 + sy) * 0.28;
            if (gold) k *= 1 - y * 0.035;
            g.fillStyle = `rgb(${base
              .map((v) => Math.min(255, (v * k) | 0))
              .join(',')})`;
            g.fillRect(3 + x * bs + sx, 3 + y * bs + sy, t, t);
          }
        }
        g.fillStyle = 'rgba(255,255,255,.38)';
        g.fillRect(3 + x * bs, 3 + y * bs, bs, bv);
        g.fillRect(3 + x * bs, 3 + y * bs, bv, bs);
        g.fillStyle = 'rgba(0,0,0,.4)';
        g.fillRect(3 + x * bs, 3 + y * bs + bs - bv, bs, bv);
        g.fillRect(3 + x * bs + bs - bv, 3 + y * bs, bv, bs);
      }
    };

    drawLogo();
    window.addEventListener('resize', drawLogo);
    return () => window.removeEventListener('resize', drawLogo);
  }, []);

  return (
    <div id="logoBox">
      <canvas id="logo" ref={canvasRef} />
      <div id="splash">{splash}</div>
    </div>
  );
}
