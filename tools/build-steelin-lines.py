# 철골 샵 도면(Tekla에서 내보낸 DXF, 층 골조 평면도)의 부재 선을 뽑아 3D 현황 모형의 부재와 짝지은 뒤
# 철골 반입 관리 평면도(steelin.html)가 겹쳐 그리는 steelin-lines.js 를 만든다.
# 쓰는 법: pip install ezdxf  →  python3 tools/build-steelin-lines.py <도면.dxf> [층 번호(0 = 지상1층)]
#   (저장소 맨 위에서 실행. steelin-data.js 가 먼저 있어야 한다)
# 도면의 제목란·글자·치수·볼트는 넣지 않고 '부재' 층의 선만 쓴다. 중심선(일점쇄선)도 뺀다.
import sys, json, ezdxf

FLOOR = int(sys.argv[2]) if len(sys.argv) > 2 else 0
data = json.loads(open('steelin-data.js', encoding='utf8').read().split('=', 1)[1].rstrip().rstrip(';'))
model_grid = {g[0]: g for g in data['grid']}
doc = ezdxf.readfile(sys.argv[1])
msp = doc.modelspace()

# 1) 도면 좌표(mm) → 모형 좌표(m): 기준선 X1(세로)과 Y1(가로)의 위치로 맞춘다
gx = gy = None
labels, glines = [], []
for ins in msp.query('INSERT'):
    for e in doc.blocks.get(ins.dxf.name):
        if e.dxf.layer != '그리드':
            continue
        if e.dxftype() == 'TEXT':
            labels.append((e.dxf.text.strip(), e.dxf.insert.x, e.dxf.insert.y))
        elif e.dxftype() == 'LINE':
            glines.append((e.dxf.start.x, e.dxf.start.y, e.dxf.end.x, e.dxf.end.y))
vert = sorted(l[0] for l in glines if abs(l[0] - l[2]) < 1)   # 세로 기준선의 x
horz = sorted(l[1] for l in glines if abs(l[1] - l[3]) < 1)   # 가로 기준선의 y
# 글자는 선 끝 원 안에 있어 살짝 어긋나므로, 가장 가까운 선을 고른다
def near(values, v): return min(values, key=lambda t: abs(t - v))
for name, x, y in labels:
    if name == 'X1': gx = near(vert, x + 700)
    if name == 'Y1': gy = near(horz, y + 450)
assert gx is not None and gy is not None, '도면에서 기준선 X1·Y1을 찾지 못했습니다'
X0, Z0 = model_grid['X1'][1], model_grid['Y1'][2]
def tx(x): return X0 + (x - gx) / 1000
def tz(y): return Z0 - (y - gy) / 1000

# 2) 모형의 부품 도형(부재마다 여러 개)
parts = []  # (xmin, zmin, xmax, zmax, 넓이, 도형, 부재 번호)
for pi, it in enumerate(data['floors'][FLOOR]['items']):
    for poly in it[5]:
        xs, zs = poly[0::2], poly[1::2]
        ar = abs(sum(xs[i] * zs[(i + 1) % len(xs)] - xs[(i + 1) % len(xs)] * zs[i] for i in range(len(xs)))) / 2
        parts.append((min(xs), min(zs), max(xs), max(zs), ar, list(zip(xs, zs)), pi))
CELL = 2.0
index = {}
for k, p in enumerate(parts):
    for cx in range(int(p[0] // CELL), int(p[2] // CELL) + 1):
        for cz in range(int(p[1] // CELL), int(p[3] // CELL) + 1):
            index.setdefault((cx, cz), []).append(k)
def inside(poly, x, z, pad=0.03):
    sign = 0
    for i in range(len(poly)):
        ax, az = poly[i]; bx, bz = poly[(i + 1) % len(poly)]
        c = (bx - ax) * (z - az) - (bz - az) * (x - ax)
        ln = ((bx - ax) ** 2 + (bz - az) ** 2) ** 0.5 or 1
        if abs(c) / ln < pad: continue
        s = 1 if c > 0 else -1
        if sign and s != sign: return False
        sign = s
    return True

# 3) 도면의 부품(블록) 하나 = 선 묶음. 그 묶음이 놓인 자리와 크기가 가장 비슷한 모형 부품에 붙인다
out = {}
matched = lost = 0
for ins in msp.query('INSERT'):
    ox, oy = ins.dxf.insert.x, ins.dxf.insert.y
    solid, dash = [], []
    for e in doc.blocks.get(ins.dxf.name):
        if e.dxftype() != 'LINE' or e.dxf.layer != '부재': continue
        lt = e.dxf.get('linetype', '')
        if lt.endswith('03'): continue   # 중심선
        seg = (round(tx(e.dxf.start.x + ox), 2), round(tz(e.dxf.start.y + oy), 2), round(tx(e.dxf.end.x + ox), 2), round(tz(e.dxf.end.y + oy), 2))
        if seg[:2] == seg[2:]: continue
        (dash if lt.endswith('02') else solid).append(seg)
    segs = solid + dash
    if not segs: continue
    xs = [s[0] for s in segs] + [s[2] for s in segs]; zs = [s[1] for s in segs] + [s[3] for s in segs]
    bx0, bx1, bz0, bz1 = min(xs), max(xs), min(zs), max(zs)
    cx, cz = (bx0 + bx1) / 2, (bz0 + bz1) / 2
    best, score = None, 0
    for k in index.get((int(cx // CELL), int(cz // CELL)), []):
        p = parts[k]
        if not (p[0] - .05 <= cx <= p[2] + .05 and p[1] - .05 <= cz <= p[3] + .05): continue
        if not inside(p[5], cx, cz): continue
        # 겹치는 넓이 ÷ 합친 넓이 (테두리 상자 기준)
        iw = min(bx1, p[2]) - max(bx0, p[0]); ih = min(bz1, p[3]) - max(bz0, p[1])
        inter = max(iw, 0.01) * max(ih, 0.01) if iw > -0.05 and ih > -0.05 else 0
        union = max(bx1 - bx0, .01) * max(bz1 - bz0, .01) + max(p[2] - p[0], .01) * max(p[3] - p[1], .01) - inter
        sc = inter / union
        if sc > score: best, score = p, sc
    if not best or score < 0.3:
        lost += 1
        continue
    matched += 1
    o = out.setdefault(data['floors'][FLOOR]['items'][best[6]][0], [[], []])
    o[0] += solid; o[1] += dash

def path(segs):
    # 이어지는 선은 이어 붙여 글자 수를 줄인다
    d, last = [], None
    for s in sorted(set(segs)):
        d.append(('L' if last == s[:2] else 'M%g,%gL' % s[:2]) + '%g,%g' % s[2:])
        last = s[2:]
    return ''.join(d)
res = {g: [path(v[0]), path(v[1])] for g, v in out.items()}
key = 'f%d' % FLOOR
try:
    old = json.loads(open('steelin-lines.js', encoding='utf8').read().split('=', 1)[1].rstrip().rstrip(';'))
except Exception:
    old = {}
old[key] = res
text = 'window.__SLINES__=' + json.dumps(old, separators=(',', ':'), ensure_ascii=False) + ';\n'
open('steelin-lines.js', 'w', encoding='utf8').write(text)
print('도면 부품 %d개를 모형 부재 %d개에 붙임 · 짝 없음 %d개 · %dKB' % (matched, len(res), lost, len(text) // 1024))
