# =====================================================================
#  Realistic Clay Head Sculpt from a portrait image  (Blender 4.x / 5.x)
# ---------------------------------------------------------------------
#  สร้างประติมากรรมหัวคนเนื้อดินเหนียว (clay) รายละเอียดสูง จากภาพต้นฉบับ
#
#  วิธีทำงาน
#   1) อ่านภาพ แล้วหา "เงาขอบหัว" (silhouette) เพื่อกำหนดความกว้างหัวทุกระดับ
#   2) ขึ้นโครงหัว 3 มิติจากความกว้างนั้น + ความลึกหน้า/หลังตามสัดส่วนกายวิภาค
#   3) ปั้นโครงหน้าตามตำแหน่งจุดสำคัญ (ตา คิ้ว จมูก ปาก คาง โหนกแก้ม)
#   4) ดึงริ้วรอย/ร่อง/เส้นผมจากภาพ (band-pass ของความสว่าง) มากดลงบนผิว
#   5) ทำหูจากภาพ, ใส่วัสดุ clay, จัดไฟสตูดิโอ, render 3 มุม (ถ้าเปิด RENDER)
#
#  วิธีใช้
#   - Blender > Scripting > Open ไฟล์นี้ > แก้ IMAGE_PATH > Run Script
#   - หรือ command line:
#       blender -b -P realistic_head_sculpt.py -- /path/image.jpg /path/out_dir
#
#  หมายเหตุ: นี่คือการปั้นจากภาพมุมเดียว (single-view) ไม่ใช่ photogrammetry
#  ด้านข้าง/ด้านหลังเป็นการประมาณตามสัดส่วนคนจริง ปั้นต่อใน Sculpt Mode ได้
#  ถ้าเปลี่ยนภาพ ต้องแก้ LANDMARKS ให้ตรงกับพิกัดพิกเซลของภาพใหม่
# =====================================================================

import bpy, math, os, sys
import numpy as np
from mathutils import Vector

# ------------------------------ CONFIG -------------------------------
IMAGE_PATH = "/path/to/portrait.jpg"   # <-- แก้เป็นที่อยู่ภาพ
OUTPUT_DIR = ""                        # ว่าง = โฟลเดอร์เดียวกับภาพ
RENDER     = True                      # render ภาพตัวอย่าง 3 มุม
SAVE_BLEND = True

# พิกัดพิกเซล (x จากซ้าย, y จากบน) ของภาพต้นฉบับ 1080x2340
LANDMARKS = dict(
    center_x   = 535,   # แนวกึ่งกลางหน้า
    head_top   = 632,   # ยอดศีรษะ
    chin       = 1045,  # ปลายคาง
    brow       = 815,   # แนวสันคิ้ว
    eye_y      = 850,   # แนวตา
    eye_l_x    = 460,   # ตาซ้าย (ฝั่งซ้ายของภาพ)
    eye_r_x    = 600,   # ตาขวา
    nose_tip_y = 935,
    nose_tip_x = 530,
    wing_dx    = 40,    # ปีกจมูกห่างจากกลาง
    mouth_y    = 995,
    mouth_hw   = 65,    # ครึ่งความกว้างปาก
    ear_top    = 852,   # ช่วงแถวที่หูยื่นออกมา
    ear_bot    = 972,
    search_x0  = 300,   # ช่วงค้นหาขอบหัวแนวนอน
    search_x1  = 770,
)
SIL_THRESHOLD = 0.42    # ความสว่างขั้นต่ำที่ถือว่าเป็นเนื้อปูน/ผิว (พื้นหลังมืด)

# ความแรงรายละเอียด (หน่วย Blender)
DETAIL_FINE   = 0.06    # ริ้วละเอียด / เส้นผม
DETAIL_MID    = 0.22    # ริ้วรอย ร่องแก้ม ถุงใต้ตา
DETAIL_BROAD  = 0.10    # ก้อนกล้ามเนื้อใหญ่

RES_SEG = 512           # จำนวนจุดรอบหัว (สูง = ละเอียด)

# รับ argument จาก command line (หลัง "--")
argv = sys.argv
if "--" in argv:
    extra = argv[argv.index("--") + 1:]
    if len(extra) > 0: IMAGE_PATH = extra[0]
    if len(extra) > 1: OUTPUT_DIR = extra[1]
if not os.path.isfile(IMAGE_PATH):
    raise FileNotFoundError("ไม่พบภาพ: %s  (แก้ IMAGE_PATH ด้านบน)" % IMAGE_PATH)
if not OUTPUT_DIR:
    OUTPUT_DIR = os.path.dirname(os.path.abspath(IMAGE_PATH))
os.makedirs(OUTPUT_DIR, exist_ok=True)

L = LANDMARKS
CX, CY = L["center_x"], L["chin"]
S = 1.0 / 160.0                         # หน่วย Blender ต่อ 1 พิกเซล

def to_xz(px, py):
    return (px - CX) * S, (CY - py) * S

# --------------------------- clean scene -----------------------------
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.lights,
             bpy.data.cameras, bpy.data.images):
    for d in list(coll):
        if d.users == 0:
            coll.remove(d)

# ---------------------------- load image -----------------------------
img = bpy.data.images.load(IMAGE_PATH, check_existing=False)
IW, IH = img.size
px = np.empty(IW * IH * 4, dtype=np.float32)
img.pixels.foreach_get(px)
px = px.reshape(IH, IW, 4)[::-1]        # แถว 0 = บนสุด
lum = (0.299 * px[..., 0] + 0.587 * px[..., 1] + 0.114 * px[..., 2]).astype(np.float64)
bpy.data.images.remove(img)

def gauss_kernel(sig):
    r = max(1, int(sig * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sig) ** 2)
    return k / k.sum()

def blur(a, sig):
    if sig <= 0: return a.copy()
    k = gauss_kernel(sig); r = len(k) // 2
    p = np.pad(a, ((r, r), (0, 0)), mode="edge")
    a = sum(k[i] * p[i:i + a.shape[0]] for i in range(len(k)))
    p = np.pad(a, ((0, 0), (r, r)), mode="edge")
    return sum(k[i] * p[:, i:i + a.shape[1]] for i in range(len(k)))

# ครอปเฉพาะบริเวณหัว เพื่อความเร็ว
X0, X1 = L["search_x0"], L["search_x1"]
Y0, Y1 = max(0, L["head_top"] - 30), min(IH, CY + 120)
crop = lum[Y0:Y1, X0:X1]
b1  = blur(crop, 1.0)
b3  = blur(crop, 3.0)
b12 = blur(crop, 12.0)
b40 = blur(crop, 40.0)
fine  = b1 - b3            # เส้นผม ริ้วละเอียด
mid   = b3 - b12           # ริ้วรอยหลัก ร่อง
broad = b12 - b40          # ก้อนกล้ามเนื้อ
mask  = (blur(crop, 2.0) > SIL_THRESHOLD).astype(np.float64)
mask_soft = np.clip(blur(mask, 4.0) * 1.6 - 0.3, 0, 1)

def sample(arr, pxs, pys):
    """bilinear sample (พิกัดภาพเต็ม) -> array"""
    x = np.clip(pxs - X0, 0, arr.shape[1] - 1.001)
    y = np.clip(pys - Y0, 0, arr.shape[0] - 1.001)
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int)
    fx = x - x0; fy = y - y0
    return (arr[y0, x0] * (1 - fx) * (1 - fy) + arr[y0, x0 + 1] * fx * (1 - fy) +
            arr[y0 + 1, x0] * (1 - fx) * fy + arr[y0 + 1, x0 + 1] * fx * fy)

# ----------------------- silhouette half-widths ----------------------
rows = np.arange(L["head_top"], CY + 1)
wl = np.zeros(len(rows)); wr = np.zeros(len(rows))
for i, py in enumerate(rows):
    m = np.nonzero(mask[py - Y0] > 0.5)[0]
    if len(m) == 0: continue
    wl[i] = CX - (m[0] + X0); wr[i] = (m[-1] + X0) - CX
wl = np.maximum(wl, 0); wr = np.maximum(wr, 0)
# ตัดส่วนหูออกจากขอบหัว (ใช้ค่าเชื่อมระหว่างบน-ล่างของหู)
e0 = L["ear_top"] - L["head_top"]; e1 = L["ear_bot"] - L["head_top"]
for w in (wl, wr):
    w[e0:e1] = np.linspace(w[e0 - 1], w[e1], e1 - e0)
def smooth1d(a, sig):
    k = gauss_kernel(sig); r = len(k) // 2
    p = np.pad(a, r, mode="edge"); return np.convolve(p, k, mode="valid")
wl = smooth1d(wl, 10); wr = smooth1d(wr, 10)
WMAX = max(wl.max(), wr.max())

# --------------------------- head volume -----------------------------
z_top = (CY - L["head_top"]) * S
z_eye = (CY - L["eye_y"]) * S
z_ear = (CY - (L["ear_top"] + L["ear_bot"]) / 2) * S

def smoothstep(e0, e1, t):
    t = np.clip((np.asarray(t, float) - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)

FACE_D, SKULL_D = 1.20, 1.38
NECK_W, NECK_YC, NECK_RD = 0.62, 0.24, 0.62   # คอ: กว้าง, ศูนย์กลางถอยหลัง, รัศมีหน้า-หลัง
NECK_DB = NECK_YC + NECK_RD

def front_depth(z):       # ระยะจากแกนหูถึงผิวหน้า (ต่อเนื่อง ไม่มีรอยต่อ)
    z = np.asarray(z, float)
    t = np.clip((z - z_eye) / (z_top - z_eye), 0, 1)
    up = FACE_D * np.sqrt(np.clip(1 - t ** 2.3, 0, 1))
    lo = FACE_D - 0.10 * np.clip((z_eye - z) / z_eye, 0, 1) ** 2
    return np.where(z > z_eye, up, lo) + 0.02

Z_BACK = z_ear + 0.45     # ระดับที่ท้ายทอยยื่นมากสุด
def back_depth(z):        # ระยะจากแกนหูถึงท้ายทอย -> โค้งลงหาคอ
    z = np.asarray(z, float)
    t = np.clip((z - Z_BACK) / (z_top - Z_BACK), 0, 1)
    up = SKULL_D * np.sqrt(np.clip(1 - t ** 2.0, 0, 1))
    lo = NECK_DB + (SKULL_D - NECK_DB) * smoothstep(0.05, Z_BACK, z)
    return np.where(z > Z_BACK, up, lo) + 0.02

ring_z, ring_wl, ring_wr, ring_df, ring_db = [], [], [], [], []
for i in range(len(rows)):
    z = (CY - rows[i]) * S
    chin_round = 1 - 0.5 * (1 - np.clip(z / 0.55, 0, 1)) ** 2   # คางมน (ไม่มีรอยพับ)   # คางมน
    ring_z.append(z)
    ring_wl.append(wl[i] * S * chin_round); ring_wr.append(wr[i] * S * chin_round)
    ring_df.append(float(front_depth(z))); ring_db.append(float(back_depth(z)))
# ใต้คาง -> คอ (ใต้กรามลาดเข้าหาลำคอ)
ring_yc = [0.0] * len(ring_z)
zc, wlc, wrc, dfc, dbc = ring_z[-1], ring_wl[-1], ring_wr[-1], ring_df[-1], ring_db[-1]
for t in np.linspace(0, 1, 70)[1:]:
    fpos = -dfc + (dfc - (NECK_RD - NECK_YC)) * (0.55 * t + 0.45 * t ** 0.5)  # ใต้กรามลาดเอียง
    bpos = dbc + (NECK_DB - dbc) * t
    yc = NECK_YC * t ** 0.7
    ring_z.append(zc - 0.60 * t ** 1.1)
    ring_wl.append(wlc + (NECK_W - wlc) * t); ring_wr.append(wrc + (NECK_W - wrc) * t)
    ring_df.append(yc - fpos); ring_db.append(bpos - yc); ring_yc.append(yc)
for z in np.linspace(zc - 0.62, -1.6, 50):
    flare = NECK_W + 0.10 * ((zc - 0.62 - z) / 1.0) ** 2
    ring_z.append(z); ring_wl.append(flare); ring_wr.append(flare)
    ring_df.append(NECK_RD); ring_db.append(NECK_RD); ring_yc.append(NECK_YC)

R = len(ring_z); N = RES_SEG
a = np.linspace(0, 2 * np.pi, N, endpoint=False)
ca, sa = np.cos(a), np.sin(a)
Z  = np.repeat(np.array(ring_z)[:, None], N, 1)
WL = np.array(ring_wl)[:, None]; WR = np.array(ring_wr)[:, None]
DF = np.array(ring_df)[:, None]; DB = np.array(ring_db)[:, None]
YC = np.array(ring_yc)[:, None]
W  = np.where(ca[None, :] < 0, WL, WR)
# superellipse เดียวทั้งวง (ไม่มีรอยพับด้านข้าง) หน้า/หลังลึกต่างกัน
ne = 2.2
X = W * np.sign(ca) * np.abs(ca) ** (2 / ne)
Ysh = np.where(sa < 0, -DF, DB) * np.abs(sa) ** (2 / ne)
Y = YC + Ysh

# น้ำหนัก "หันหน้าเข้ากล้อง" (เฉพาะด้านหน้า)
front = np.clip(-sa, 0, 1)[None, :] ** 1.3 * np.ones_like(Z)
face_zone = (Z > -0.05) * front

def g2(x, z, cx, cz, sx, sz):
    return np.exp(-(((x - cx) / sx) ** 2 + ((z - cz) / sz) ** 2))

# --------------------- anatomical face structure ---------------------
ex_l, ez = to_xz(L["eye_l_x"], L["eye_y"])
ex_r, _  = to_xz(L["eye_r_x"], L["eye_y"])
_, bz    = to_xz(0, L["brow"])
nx, nz   = to_xz(L["nose_tip_x"], L["nose_tip_y"])
_, mz    = to_xz(0, L["mouth_y"])
mhw      = L["mouth_hw"] * S
wing     = L["wing_dx"] * S

off = np.zeros_like(X)            # + = ยื่นออกมาด้านหน้า
# สันคิ้วและหน้าผาก
off += 0.10 * g2(X, Z, 0, bz, 0.75, 0.10)
off += 0.05 * g2(X, Z, 0, bz + 0.45, 0.65, 0.35)
# เบ้าตา (ยุบ) + ลูกตา/เปลือกตา (นูน)
for ex in (ex_l, ex_r):
    off -= 0.20 * g2(X, Z, ex, ez + 0.02, 0.24, 0.16)
    off += 0.13 * g2(X, Z, ex, ez, 0.15, 0.09)
    off += 0.04 * g2(X, Z, ex + np.sign(ex) * 0.05, ez - 0.17, 0.18, 0.06)  # ถุงใต้ตา
# ขมับ
for sx in (-1, 1):
    off -= 0.07 * g2(X, Z, sx * 0.90, bz + 0.15, 0.18, 0.30)
# โหนกแก้ม และแก้มตอบ
for sx, ex in ((-1, ex_l), (1, ex_r)):
    off += 0.08 * g2(X, Z, ex + sx * 0.18, ez - 0.32, 0.22, 0.14)
    off -= 0.06 * g2(X, Z, sx * 0.70, mz + 0.15, 0.18, 0.25)
# จมูก: สันจมูกจากหว่างคิ้ว -> ปลายจมูก
tn = np.clip((ez + 0.05 - Z) / (ez + 0.05 - nz), 0, 1)
ridge_w = 0.085 + 0.08 * tn
nose_h = (0.07 + 0.20 * tn ** 1.5) * np.exp(-((X - nx * tn) / ridge_w) ** 2)
nose_h *= smoothstep(nz - 0.13, nz - 0.02, Z)               # ใต้จมูกหักลง
nose_h *= 1 - smoothstep(ez + 0.05, ez + 0.18, Z)           # จบที่หว่างคิ้ว
off += nose_h
off += 0.07 * g2(X, Z, nx, nz + 0.01, 0.11, 0.08)           # ปลายจมูกกลม
for sx in (-1, 1):
    off += 0.09 * g2(X, Z, nx + sx * wing, nz - 0.03, 0.085, 0.075)  # ปีกจมูก
    off -= 0.05 * g2(X, Z, nx + sx * (wing + 0.07), nz + 0.02, 0.05, 0.10)
# ร่องแก้ม (nasolabial)
for sx in (-1, 1):
    for k in np.linspace(0, 1, 6):
        cx_ = nx + sx * (wing + 0.08 + 0.12 * k); cz_ = nz - 0.02 - (nz - mz + 0.05) * k
        off -= 0.025 * g2(X, Z, cx_, cz_, 0.04, 0.06)
# ปาก
off += 0.06 * g2(X, Z, 0, mz, mhw * 0.85, 0.14)              # มวลรอบปาก
off += 0.05 * g2(X, Z, 0, mz + 0.06, mhw * 0.75, 0.035)      # ริมฝีปากบน
off += 0.05 * g2(X, Z, 0, mz - 0.06, mhw * 0.70, 0.04)      # ริมฝีปากล่าง
off -= 0.04 * g2(X, Z, 0, mz, mhw * 1.05, 0.012)            # ร่องปาก
off += 0.03 * g2(X, Z, 0, (mz + nz) / 2, 0.06, 0.08)        # ร่องเหนือริมฝีปาก
# คาง
off += 0.10 * g2(X, Z, 0, 0.12, 0.26, 0.12)
off -= 0.03 * g2(X, Z, 0, mz - 0.13, 0.22, 0.04)            # ร่องใต้ริมฝีปาก

# ------------------- photo-derived surface detail --------------------
PX = CX + X / S; PY = CY - Z / S
msk = sample(mask_soft, PX, PY)
det = (DETAIL_FINE * sample(fine, PX, PY) +
       DETAIL_MID * sample(mid, PX, PY) +
       DETAIL_BROAD * sample(broad, PX, PY))
det_w = face_zone * msk
# ด้านบนกะโหลก: ใช้รายละเอียดเส้นผมจากภาพด้วย (น้ำหนักน้อยลงตามมุม)
top_w = np.clip((Z - (bz + 0.35)) / 0.6, 0, 1) * np.clip(-sa, 0, 1)[None, :] ** 0.6 * msk
det_w = np.maximum(det_w, top_w * 0.8)

push = (off * face_zone + det * det_w)
# ดันตามแนวตั้งฉากโดยประมาณ (ระนาบ XY ของวง)
nxv = X / np.maximum(W, 1e-3) * 0.35
nyv = np.where(sa < 0, -1.0, 1.0)
nl = np.sqrt(nxv ** 2 + 1.0)
X = X + push * nxv / nl
Y = Y + push * (-1.0) / nl * (sa < 0) + 0.0
# ผมสั้นนูนเล็กน้อยเหนือแนวไรผม
# แนวไรผม: หน้าผากสูง -> เหนือหู -> ท้ายทอยต่ำ (ผมสั้นเกรียนแบบในภาพ)
h_front, h_side, h_back = bz + 0.45, z_ear + 0.42, z_ear - 0.40
sa_ = sa[None, :]
hairline = np.where(sa_ < 0,
                    h_side + (h_front - h_side) * smoothstep(0.0, 1.0, -sa_),
                    h_side + (h_back - h_side) * smoothstep(0.0, 1.0, sa_))
hair = smoothstep(0, 0.22, Z - hairline)
# ร่องเส้นผมหวีไปด้านหลัง (เบา ๆ ไม่ให้เป็นทรงกะลา)
strands = 0.006 * np.sin(a[None, :] * 160 + Z * 11) * (0.5 + 0.5 * np.sin(a[None, :] * 23 - Z * 5))
hair_push = (0.018 + strands) * hair
rr = np.sqrt(X ** 2 + (Y - YC) ** 2) + 1e-6
X += X / rr * hair_push; Y += (Y - YC) / rr * hair_push

verts = np.stack([X, Y, Z], -1).reshape(-1, 3)
fi = []
idx = np.arange(R * N).reshape(R, N)
q = np.stack([idx[:-1, :], idx[:-1, np.r_[1:N, 0]], idx[1:, np.r_[1:N, 0]], idx[1:, :]], -1).reshape(-1, 4)
top_c = len(verts); bot_c = top_c + 1
verts = np.vstack([verts, [[0, 0, z_top + 0.01]], [[0, NECK_YC, ring_z[-1] - 0.02]]])
tris_top = np.stack([np.full(N, top_c), idx[0, np.r_[1:N, 0]], idx[0, :]], -1)
tris_bot = np.stack([np.full(N, bot_c), idx[-1, :], idx[-1, np.r_[1:N, 0]]], -1)

me = bpy.data.meshes.new("HeadSculpt")
nv = len(verts)
me.vertices.add(nv); me.vertices.foreach_set("co", verts.astype(np.float32).ravel())
loops = np.concatenate([q.ravel(), tris_top.ravel(), tris_bot.ravel()]).astype(np.int32)
sizes = np.concatenate([np.full(len(q), 4), np.full(N, 3), np.full(N, 3)]).astype(np.int32)
starts = np.concatenate([[0], np.cumsum(sizes)[:-1]]).astype(np.int32)
me.loops.add(len(loops)); me.loops.foreach_set("vertex_index", loops)
me.polygons.add(len(sizes))
me.polygons.foreach_set("loop_start", starts)
me.polygons.foreach_set("loop_total", sizes)
me.update(calc_edges=True); me.validate()
me.polygons.foreach_set("use_smooth", np.ones(len(sizes), dtype=bool))
head = bpy.data.objects.new("HEAD | clay sculpt", me)
bpy.context.collection.objects.link(head)
sm = head.modifiers.new("Soften", 'SMOOTH'); sm.factor = 0.5; sm.iterations = 2

# ------------------------------- ears --------------------------------
EAR_A = 0.22                                # ครึ่งความกว้างหู (หน้า-หลัง)
EAR_B = (L["ear_bot"] - L["ear_top"]) * S * 0.55   # ครึ่งความสูงหู จากภาพ
EAR_TILT = math.radians(34)                 # หูกาง (มุมจากผนังหัว)

def build_ear(side):
    s = -1 if side == "L" else 1
    zc = z_ear + 0.02
    wsk = float(np.interp(CY - zc / S, rows, wl if s < 0 else wr)) * S
    nr, nt = 60, 128
    r = np.linspace(0, 1, nr)[:, None]; t = np.linspace(0, 2 * np.pi, nt, endpoint=False)[None, :]
    lobe = 1 + 0.18 * smoothstep(0.3, 1.0, -np.sin(t)) * smoothstep(-0.2, 0.6, -np.cos(t))
    u = EAR_A * r * np.cos(t)
    v = EAR_B * r * np.sin(t) * lobe
    rr = r * np.ones_like(t)
    h = 0.035 * np.ones_like(rr)                                         # ความหนาพื้น
    h += 0.065 * np.exp(-((rr - 0.86) / 0.09) ** 2) * (1 - 0.8 * smoothstep(0.4, 0.9, -np.sin(t)) * smoothstep(-0.3, 0.3, -np.cos(t)))  # helix
    h += 0.035 * np.exp(-((rr - 0.56) / 0.08) ** 2) * smoothstep(-0.5, 0.2, np.sin(t)) * smoothstep(-0.4, 0.4, np.cos(t))      # antihelix
    h -= 0.055 * np.exp(-(((u + 0.03) / 0.085) ** 2 + ((v + 0.04) / 0.13) ** 2))   # concha
    h += 0.03 * np.exp(-(((u + EAR_A * 0.85) / 0.05) ** 2 + ((v + 0.02) / 0.07) ** 2))  # tragus
    h *= smoothstep(1.02, 0.9, rr) * 0.6 + 0.4
    # local -> world : แกน T ชี้ไปด้านหลัง (เอียงออก), N ชี้ออกด้านข้าง/หน้า
    T = np.array([s * math.sin(EAR_TILT), math.cos(EAR_TILT), 0.0])
    Nn = np.array([s * math.cos(EAR_TILT), -math.sin(EAR_TILT), 0.0])
    origin = np.array([s * (wsk - 0.03), 0.10, zc]) + EAR_A * T
    P = origin[None, None, :] + u[..., None] * T + v[..., None] * np.array([0, 0, 1.0]) + h[..., None] * Nn
    vs = P.reshape(-1, 3)
    fs = []
    for i in range(nr - 1):
        for j in range(nt):
            a_, b_ = i * nt + j, i * nt + (j + 1) % nt
            f = (a_, b_, b_ + nt, a_ + nt)
            fs.append(f if s > 0 else f[::-1])
    em = bpy.data.meshes.new("Ear_" + side)
    em.from_pydata(vs.tolist(), [], fs); em.update()
    for p_ in em.polygons: p_.use_smooth = True
    eo = bpy.data.objects.new("EAR " + side, em)
    bpy.context.collection.objects.link(eo)
    so = eo.modifiers.new("Thickness", 'SOLIDIFY'); so.thickness = 0.05; so.offset = -1.0
    eo.modifiers.new("Subsurf", 'SUBSURF').levels = 1
    return eo
ears = [build_ear("L"), build_ear("R")]

# ------------------------------ material -----------------------------
clay = bpy.data.materials.new("Clay | sculpt")
clay.use_nodes = True
nt = clay.node_tree; ns = nt.nodes; ln = nt.links
bsdf = ns.get("Principled BSDF")
base = (0.70, 0.66, 0.60, 1.0)
bsdf.inputs["Roughness"].default_value = 0.62
for key in ("Subsurface Weight", "Subsurface"):
    if key in bsdf.inputs:
        bsdf.inputs[key].default_value = 0.04; break
ao = ns.new("ShaderNodeAmbientOcclusion"); ao.inputs["Color"].default_value = base
ao.inputs["Distance"].default_value = 0.12
mix = ns.new("ShaderNodeMix"); mix.data_type = 'RGBA'
mix.inputs[0].default_value = 0.55                       # ความเข้มของร่องลึก
mix.inputs[6].default_value = base
mul = ns.new("ShaderNodeMix"); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'
mul.inputs[0].default_value = 1.0
ln.new(ao.outputs["AO"], mul.inputs[7]); mul.inputs[6].default_value = base
ln.new(mul.outputs[2], mix.inputs[7])
ln.new(mix.outputs[2], bsdf.inputs["Base Color"])
noise = ns.new("ShaderNodeTexNoise"); noise.inputs["Scale"].default_value = 180.0
bump = ns.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.05
ln.new(noise.outputs["Fac"], bump.inputs["Height"]); ln.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
for o in [head] + ears:
    o.data.materials.append(clay)

# ------------------------- studio lights/camera ----------------------
def area(name, loc, energy, size, target=(0, 0, 1.3)):
    ld = bpy.data.lights.new(name, 'AREA'); ld.energy = energy; ld.size = size
    lo = bpy.data.objects.new(name, ld); bpy.context.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target) - lo.location).to_track_quat('-Z', 'Y').to_euler()
area("Key", (-4.5, -5.5, 5.0), 520, 3.0)
area("Fill", (5.0, -4.5, 1.8), 110, 4.0)
area("Rim", (1.5, 5.5, 4.5), 450, 2.5)
area("Top", (0, 0, 7.0), 80, 4.0)

cd = bpy.data.cameras.new("Cam"); cd.lens = 85
cam = bpy.data.objects.new("Camera", cd); bpy.context.collection.objects.link(cam)
sc = bpy.context.scene; sc.camera = cam
if sc.world is None:
    sc.world = bpy.data.worlds.new("World")
sc.world.use_nodes = True
sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.035, 0.035, 0.038, 1)
sc.render.engine = 'CYCLES'
sc.cycles.samples = 64
try:
    sc.cycles.use_denoising = True
except Exception:
    pass
sc.render.resolution_x = 1080; sc.render.resolution_y = 1350
_vt = [i.identifier for i in sc.view_settings.bl_rna.properties['view_transform'].enum_items]
sc.view_settings.view_transform = 'AgX' if 'AgX' in _vt else ('Filmic' if 'Filmic' in _vt else 'Standard')

def place_cam(ang_deg, dist=11.5, h=1.45):
    a_ = math.radians(ang_deg)
    cam.location = (dist * math.sin(a_), -dist * math.cos(a_), h + 0.4)
    cam.rotation_euler = (Vector((0, 0, h)) - cam.location).to_track_quat('-Z', 'Y').to_euler()

def shoot(name, ang_deg):
    place_cam(ang_deg)
    sc.render.filepath = os.path.join(OUTPUT_DIR, name)
    bpy.ops.render.render(write_still=True)

place_cam(0)                            # กล้องตั้งต้นไว้มุมหน้าตรง
if RENDER:
    shoot("head_three_quarter.png", 32)
    shoot("head_profile.png", 80)
    shoot("head_front.png", 0)

if SAVE_BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUTPUT_DIR, "realistic_head_sculpt.blend"))
print("Done: HEAD | clay sculpt  ->", OUTPUT_DIR)
