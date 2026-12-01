#!/usr/bin/env python3
"""MOSPORT original pixel characters, v5 (Founder-approved 2026-12-01).

Draws the six characters on a 48x64 grid in code (thick outline, 2-tone shade, left highlight) and writes:
  site/assets/characters/<name>.svg       default MOSPORT colours, the registry file (logos character-<name>)
  site/js/pages/mosport-characters.js     the same pixels as data, with the jersey (J) and trim (T) colours left
                                          symbolic so <mo-character jersey trim> can recolour them per team
  site/data/asset-registry.json           character-<name> entries (pixel-v5), then run `npm run registry:build`

Original characters only: no team name, no number, not modelled on any real person or athlete.
Run: python3 scripts/draw-characters.py
"""
import hashlib, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H = 48, 64
VIEW = (-11, 0, 70, 64)          # 70:64 ~= 11:10, the box every existing <mo-character> layout already uses
VERSION = 'pixel-v5'
VERSION_DIR = 'v5'
REGISTRY_VERSION = '2026-12-01-characters-v5'
OUT = '#1B1426'
SHADOW = 'rgba(27,20,38,.22)'
MOSPORT = ('#0B1A3D', '#F28A2E')


def hexrgb(c): return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))


def tone_hex(c, f):
    r, g, b = hexrgb(c)
    if f < 1: return '#%02X%02X%02X' % (int(r * f), int(g * f), int(b * f))
    return '#%02X%02X%02X' % tuple(min(255, int(v + (255 - v) * (f - 1))) for v in (r, g, b))


def tone(c, f):
    """Hex colours are toned now; symbolic J/T colours carry the factor so the page can tone the team colour."""
    return tone_hex(c, f) if c.startswith('#') else '%s*%s' % (c, ('%g' % f))


def resolve(token, j, t, sk='#D9A06E', hr='#1E1410'):
    parts = token.split('*')
    base = {'J': j, 'T': t, 'S': sk, 'H': hr}.get(parts[0], parts[0])
    for f in parts[1:]: base = tone_hex(base, float(f))
    return base


class C:
    def __init__(s): s.g = [[None] * W for _ in range(H)]; s.flat = set()
    def px(s, x, y, c):
        if 0 <= x < W and 0 <= y < H: s.g[y][x] = c
    def rect(s, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1): s.px(x, y, c)
    def ell(s, cx, cy, rx, ry, c, y0=-1, y1=99):
        for y in range(max(0, y0), min(H, y1 + 1)):
            for x in range(W):
                if ((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2 <= 1: s.px(x, y, c)
    def line(s, x0, y0, x1, y1, c, w=1):
        n = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(n + 1):
            x = round(x0 + (x1 - x0) * i / n); y = round(y0 + (y1 - y0) * i / n)
            s.rect(x - (w - 1) // 2, y - (w - 1) // 2, x + w // 2, y + w // 2, c)
    def detail(s, *cs): s.flat.update(cs)
    def finish(s):
        g = s.g; sh = [r[:] for r in g]
        for y in range(H):
            for x in range(W):
                c = g[y][x]
                if not c or c in s.flat: continue
                same = lambda dx, dy: 0 <= x + dx < W and 0 <= y + dy < H and g[y + dy][x + dx] == c
                run = 0
                while same(run + 1, 0): run += 1
                left = 0
                while same(-left - 1, 0): left += 1
                if not same(1, 0) or (run == 1 and left >= 4): sh[y][x] = tone(c, .72)
                elif not same(0, 1) and left >= 1: sh[y][x] = tone(c, .80)
                elif not same(-1, 0) and run >= 3 and same(0, 1): sh[y][x] = tone(c, 1.18)
        out = [r[:] for r in sh]
        for y in range(H):
            for x in range(W):
                if sh[y][x] is None and any(0 <= x + dx < W and 0 <= y + dy < H and sh[y + dy][x + dx] not in (None, OUT)
                                            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))): out[y][x] = OUT
        return out


SKIN = {'light': '#F6D3AE', 'mid': '#D9A06E', 'deep': '#93603E'}
WHITE, DARK, MOUTH, SHOE = '#FFFFFF', '#241B2E', '#8A2E35', '#F1F3F7'
J, T = 'J', 'T'


def face(c, skin, cy=15, eyes='open', brows='calm', mouth='smile'):
    c.ell(24, cy, 11, 10.5, skin)
    c.rect(12, cy, 13, cy + 3, skin); c.rect(35, cy, 36, cy + 3, skin)
    c.px(12, cy + 1, tone(skin, .8)); c.px(36, cy + 1, tone(skin, .8))
    for ex in (19, 28):
        if eyes == 'happy': c.px(ex, cy + 2, DARK); c.px(ex + 1, cy + 1, DARK); c.px(ex + 2, cy + 2, DARK)
        elif eyes == 'down': c.rect(ex, cy + 2, ex + 1, cy + 3, DARK)
        else: c.rect(ex, cy + 1, ex + 1, cy + 3, DARK); c.px(ex, cy + 1, WHITE)
    b = {'calm': (0, 0), 'up': (-1, -1), 'angry': (1, -1), 'raise': (0, -1)}[brows]
    c.rect(18, cy - 2 + b[0], 21, cy - 2 + b[0], DARK); c.rect(27, cy - 2 + b[1], 30, cy - 2 + b[1], DARK)
    if brows == 'angry': c.px(21, cy - 1, DARK); c.px(27, cy - 1, DARK)
    c.px(24, cy + 5, tone(skin, .78)); c.px(24, cy + 4, tone(skin, .85))
    m = cy + 7
    if mouth == 'smile': c.rect(21, m, 27, m, MOUTH); c.px(20, m - 1, MOUTH); c.px(28, m - 1, MOUTH)
    elif mouth == 'smirk': c.rect(21, m, 26, m, MOUTH); c.px(27, m - 1, MOUTH); c.px(28, m - 2, MOUTH)
    elif mouth == 'open': c.rect(21, m - 1, 27, m + 2, MOUTH); c.rect(22, m - 1, 26, m - 1, WHITE); c.rect(22, m + 2, 26, m + 2, '#E86A78')
    elif mouth == 'talk': c.rect(22, m - 1, 26, m + 1, MOUTH); c.rect(23, m - 1, 25, m - 1, WHITE)
    elif mouth == 'set': c.rect(21, m, 27, m, MOUTH)
    c.detail(DARK, MOUTH, WHITE, '#E86A78', tone(skin, .78), tone(skin, .85), tone(skin, .8))


def torso(c, skin, top=27, sleeves=False):
    c.rect(21, top - 2, 27, top, skin)
    c.rect(15, top, 33, top + 14, J)
    if not sleeves: c.rect(15, top, 16, top + 2, skin); c.rect(32, top, 33, top + 2, skin)
    c.rect(20, top, 28, top, T); c.rect(21, top + 1, 22, top + 1, T); c.rect(26, top + 1, 27, top + 1, T)
    c.rect(15, top + 13, 33, top + 14, T)
    c.rect(23, top + 3, 25, top + 7, tone(J, 1.25))          # chest mark: no number, no name


def shoe(c, x, y, right=False):
    c.rect(x, y, x + 7, y + 2, SHOE); c.rect(x + (0 if right else 1), y - 1, x + 6, y - 1, SHOE)
    c.rect(x, y + 3, x + 7, y + 3, T); c.rect(x + 2, y, x + 5, y, tone(T, .9))
    c.detail(SHOE)


def shorts_legs(c, skin, s, top=42):
    c.rect(15, top, 33, top + 6, s); c.rect(15, top + 5, 18, top + 6, T); c.rect(30, top + 5, 33, top + 6, T)
    c.rect(24, top + 4, 24, top + 6, tone(s, .6))
    for lx in (17, 27):
        c.rect(lx, top + 7, lx + 4, top + 11, skin)
        c.rect(lx, top + 12, lx + 4, top + 14, WHITE); c.rect(lx, top + 13, lx + 4, top + 13, T)
    shoe(c, 15, top + 15); shoe(c, 26, top + 15, right=True)


def arm(c, skin, side, sleeve=None, top=28):
    x = 11 if side == 'L' else 34
    c.rect(x, top, x + 3, top + 12, sleeve or skin)
    if sleeve: c.rect(x, top + 11, x + 3, top + 12, tone(sleeve, .8))
    c.rect(x, top + 13, x + 3, top + 16, skin)


def ball(c, cx, cy, r):
    c.ell(cx, cy, r, r, '#EA7A2C')
    c.line(cx - r + 1, cy, cx + r - 1, cy, '#6E3410'); c.line(cx, cy - r + 1, cx, cy + r - 1, '#6E3410')
    c.detail('#6E3410')


def mitt(c, x, y, s):
    c.ell(x, y, 3, 3, s); c.rect(x - 2, y - 4, x - 2, y - 3, s); c.rect(x, y - 5, x, y - 3, s); c.rect(x + 2, y - 4, x + 2, y - 3, s)


def reporter():
    c = C(); s = SKIN['light']; hair = '#3B2A22'
    face(c, s, brows='raise', mouth='talk')
    c.ell(24, 9, 11.5, 6.5, hair, y1=11); c.rect(13, 9, 15, 15, hair); c.rect(33, 9, 35, 13, hair)
    c.line(16, 7, 22, 6, tone(hair, 1.3)); c.detail(tone(hair, 1.3))
    for x0 in (17, 26):
        c.rect(x0, 15, x0 + 5, 15, DARK); c.rect(x0, 19, x0 + 5, 19, DARK); c.rect(x0, 15, x0, 19, DARK); c.rect(x0 + 5, 15, x0 + 5, 19, DARK)
        c.rect(x0 + 1, 16, x0 + 4, 18, '#D6ECFF')
    c.rect(19, 16, 20, 18, DARK); c.rect(28, 16, 29, 18, DARK); c.px(19, 16, WHITE); c.px(28, 16, WHITE)
    c.rect(23, 16, 25, 16, DARK); c.detail('#D6ECFF')
    torso(c, s, sleeves=True)
    arm(c, s, 'L', sleeve=J)
    c.rect(34, 28, 37, 34, J); c.line(36, 35, 31, 27, s, 4)
    c.rect(29, 22, 32, 30, '#6A707E'); c.rect(28, 19, 33, 22, '#2E2A36'); c.rect(29, 24, 32, 24, T)
    c.line(22, 27, 19, 33, '#D7262E'); c.line(26, 27, 23, 33, '#D7262E')
    c.rect(17, 33, 24, 39, WHITE); c.rect(18, 34, 20, 36, '#9DB3CF'); c.rect(21, 34, 23, 34, '#2F6FE0'); c.rect(21, 36, 23, 36, '#C3C9D3')
    c.detail('#D7262E', '#9DB3CF', '#2F6FE0', '#C3C9D3')
    shorts_legs(c, s, '#3A4152')
    return c.finish()


def fan():
    c = C(); s = SKIN['mid']; hair = '#24180F'
    face(c, s, eyes='happy', brows='up', mouth='open')
    c.ell(24, 8, 11.5, 6, hair, y1=10)
    c.rect(13, 9, 35, 11, T); c.rect(13, 11, 35, 11, J)
    c.rect(16, 20, 17, 20, '#EE8C8C'); c.rect(31, 20, 32, 20, '#EE8C8C'); c.detail('#EE8C8C')
    torso(c, s)
    arm(c, s, 'L')
    c.line(35, 29, 38, 17, s, 4)
    c.rect(35, 6, 45, 17, T); c.rect(38, 0, 41, 6, T); c.rect(35, 6, 36, 17, tone(T, 1.2))
    c.rect(37, 12, 44, 12, tone(T, .8)); c.detail(tone(T, .8))
    for i, y in enumerate(range(26, 31)): c.rect(17, y, 31, y, J if i % 2 else T)
    c.rect(26, 31, 29, 40, T); c.rect(26, 33, 29, 34, J); c.rect(26, 37, 29, 38, J); c.rect(26, 40, 29, 40, J)
    shorts_legs(c, s, J)
    return c.finish()


def streetballer():
    c = C(); s = SKIN['deep']
    face(c, s, brows='raise', mouth='smirk')
    c.ell(24, 8, 11.5, 6, J, y1=10); c.rect(13, 9, 35, 10, J); c.rect(33, 10, 40, 11, J)
    c.rect(22, 3, 26, 4, T); c.rect(13, 10, 35, 10, tone(J, .7)); c.detail(tone(J, .7))
    torso(c, s)
    arm(c, s, 'L')
    c.line(35, 29, 38, 17, s, 4); c.line(38, 17, 38, 12, s, 2)
    ball(c, 38, 7, 5)
    for (x, y) in ((30, 4), (31, 3), (32, 2), (45, 9), (46, 10), (46, 11)): c.px(x, y, '#F4C430')
    c.detail('#F4C430')
    shorts_legs(c, s, J)
    return c.finish()


def anchor():
    c = C(); s = SKIN['light']; hair = '#7A4A2A'
    face(c, s, mouth='smile')
    c.ell(24, 8, 11.5, 6, hair, y1=11); c.rect(13, 9, 17, 13, hair); c.line(18, 8, 30, 6, tone(hair, 1.3)); c.detail(tone(hair, 1.3))
    c.line(13, 5, 35, 5, DARK); c.line(13, 5, 12, 12, DARK); c.line(35, 5, 36, 12, DARK)
    c.rect(10, 12, 13, 19, '#3A3446'); c.rect(35, 12, 38, 19, '#3A3446')
    c.line(13, 19, 19, 23, DARK); c.rect(19, 22, 21, 24, '#F28A2E'); c.detail('#F28A2E')
    torso(c, s, sleeves=True)
    c.rect(21, 27, 27, 29, WHITE); c.rect(23, 29, 25, 37, T); c.rect(22, 29, 26, 29, tone(T, .8))
    c.line(20, 28, 18, 38, tone(J, .7)); c.line(28, 28, 30, 38, tone(J, .7)); c.detail(tone(J, .7))
    arm(c, s, 'L', sleeve=J); arm(c, s, 'R', sleeve=J)
    c.rect(17, 36, 31, 46, '#F6F1E6'); c.rect(17, 36, 31, 37, '#D23B3B')
    for y in (39, 41, 43): c.rect(19, y, 29, y, '#B9BDC8')
    c.rect(14, 39, 17, 42, s); c.rect(31, 39, 34, 42, s); c.detail('#F6F1E6', '#D23B3B', '#B9BDC8')
    shorts_legs(c, s, '#2A3146')
    return c.finish()


def offense():
    c = C(); s = SKIN['mid']; hair = '#1E1410'
    face(c, s, brows='raise', mouth='smirk')
    c.rect(15, 0, 33, 9, hair); c.rect(13, 6, 35, 9, hair); c.rect(13, 9, 14, 13, hair); c.rect(34, 9, 35, 13, hair)
    c.rect(15, 0, 33, 0, tone(hair, 1.4)); c.detail(tone(hair, 1.4))
    torso(c, s)
    c.rect(11, 28, 15, 36, s); c.rect(33, 28, 37, 36, s)
    c.rect(12, 33, 36, 36, s); c.rect(12, 37, 36, 40, tone(s, .9))
    c.rect(12, 36, 36, 36, tone(s, .7)); c.rect(32, 33, 35, 36, T); c.rect(12, 37, 15, 40, T)
    c.detail(tone(s, .9), tone(s, .7))
    shorts_legs(c, s, J)
    ball(c, 41, 56, 5)
    return c.finish()


def defense():
    """Textbook stance, front view: feet a little wider than the shoulders and pointed forward, knees bent and inside
    the feet, hips sat back, back straight, head centred, eyes on the waist; one hand high, one low in the lane."""
    c = C(); s = SKIN['light']; hair = '#5A3420'
    c.line(34, 33, 40, 31, s, 5); c.line(40, 31, 42, 24, s, 5); c.rect(40, 26, 44, 28, T); mitt(c, 42, 21, s)
    c.line(14, 34, 9, 40, s, 5); c.line(9, 40, 7, 46, s, 5); c.rect(5, 43, 9, 45, T); mitt(c, 7, 49, s)
    cy = 21
    face(c, s, cy=cy, eyes='down', brows='angry', mouth='set')
    c.ell(24, cy - 7, 11.5, 6, hair, y1=cy - 5); c.rect(13, cy - 6, 35, cy - 4, T)
    top = 32
    c.rect(21, top - 2, 27, top, s)
    c.rect(14, top, 34, top + 9, J); c.rect(14, top, 15, top + 1, s); c.rect(33, top, 34, top + 1, s)
    c.rect(20, top, 28, top, T); c.rect(14, top + 8, 34, top + 9, T); c.rect(23, top + 2, 25, top + 5, tone(J, 1.25))
    c.rect(13, top + 10, 35, top + 15, J); c.rect(13, top + 14, 17, top + 15, T); c.rect(31, top + 14, 35, top + 15, T)
    c.rect(15, 48, 21, 51, s); c.rect(27, 48, 33, 51, s)
    c.line(16, 52, 12, 55, s, 6); c.line(32, 52, 36, 55, s, 6)
    c.rect(9, 55, 15, 57, WHITE); c.rect(33, 55, 39, 57, WHITE); c.rect(9, 56, 15, 56, T); c.rect(33, 56, 39, 56, T)
    for x0 in (7, 32):
        c.rect(x0, 58, x0 + 9, 60, SHOE); c.rect(x0 + 1, 57, x0 + 8, 57, SHOE); c.rect(x0, 61, x0 + 9, 61, T); c.rect(x0 + 3, 58, x0 + 6, 58, tone(T, .9))
    c.detail(SHOE)
    return c.finish()


# ---------------- generic player avatar (Founder 2026-12-01 22:53: hair and skin vary, players have poses) ----------------
# Hair style, hair colour, skin tone and pose are picked from these fixed generic sets by a hash of the player's ID on the
# page (js/pages/mosport-characters.js). Nothing is chosen to match a real player.
PLAYER_SKINS = ['#F6D3AE', '#E3B48A', '#C68A5E', '#93603E']
PLAYER_HAIR_COLOURS = ['#1E1410', '#3B2A22', '#6B4226', '#C9A04A']
S, HR = 'S', 'H'


def p_stand():
    c = C(); face(c, S, mouth='smile'); torso(c, S); c.rect(23, 30, 25, 34, J)
    arm(c, S, 'L'); arm(c, S, 'R'); shorts_legs(c, S, J); return c.finish()


def p_dribble():
    c = C(); face(c, S, brows='calm', mouth='smirk'); torso(c, S); c.rect(23, 30, 25, 34, J)
    arm(c, S, 'L')
    c.rect(34, 28, 37, 36, S); c.line(36, 36, 40, 43, S, 4)
    ball(c, 42, 51, 4)
    for (x, y) in ((37, 47), (37, 49), (47, 47), (47, 49)): c.px(x, y, '#F4C430')
    c.detail('#F4C430')
    shorts_legs(c, S, J); return c.finish()


def p_shoot():
    c = C(); face(c, S, brows='raise', mouth='set'); torso(c, S); c.rect(23, 30, 25, 34, J)
    arm(c, S, 'L')
    c.line(35, 29, 40, 17, S, 4); c.line(40, 17, 41, 10, S, 3)
    ball(c, 42, 5, 4)
    shorts_legs(c, S, J); return c.finish()


def p_celebrate():
    c = C(); face(c, S, eyes='happy', brows='up', mouth='open'); torso(c, S); c.rect(23, 30, 25, 34, J)
    c.line(14, 29, 9, 18, S, 4); c.line(9, 18, 8, 11, S, 4); c.ell(8, 9, 2.6, 2.6, S)
    c.line(34, 29, 39, 18, S, 4); c.line(39, 18, 40, 11, S, 4); c.ell(40, 9, 2.6, 2.6, S)
    shorts_legs(c, S, J); return c.finish()


def h_crop():
    c = C(); c.ell(24, 8, 11.5, 6, HR, y1=10); c.rect(13, 9, 14, 12, HR); c.rect(34, 9, 35, 12, HR); return c.finish()


def h_buzz():
    c = C(); c.ell(24, 8, 11, 5.2, HR, y1=8); c.rect(13, 8, 13, 10, HR); c.rect(35, 8, 35, 10, HR); return c.finish()


def h_hightop():
    c = C(); c.rect(15, 0, 33, 9, HR); c.rect(13, 6, 35, 9, HR); c.rect(13, 9, 14, 12, HR); c.rect(34, 9, 35, 12, HR); return c.finish()


def h_curly():
    c = C(); c.ell(24, 8, 12.5, 7, HR, y1=11)
    for x in range(14, 36, 4): c.ell(x, 3.5, 2.3, 2.3, HR)
    c.rect(12, 9, 14, 13, HR); c.rect(34, 9, 36, 13, HR); return c.finish()


def h_bald():
    return [[None] * W for _ in range(H)]


PLAYER_POSES = [('stand', p_stand), ('dribble', p_dribble), ('shoot', p_shoot), ('celebrate', p_celebrate)]
PLAYER_HAIRS = [('crop', h_crop), ('buzz', h_buzz), ('hightop', h_hightop), ('curly', h_curly), ('bald', h_bald)]


def player():
    """Default combination (no player ID): stand + crop, the registered file."""
    body, hair = p_stand(), h_crop()
    return [[hair[y][x] or body[y][x] for x in range(W)] for y in range(H)]


CHARACTERS = {
    'reporter': (reporter, 'Courtside reporter (glasses, press pass, microphone)'),
    'fan': (fan, 'Die-hard fan (headband, striped scarf, foam hand)'),
    'streetballer': (streetballer, 'Streetball passer-by (tank top, side cap, spinning ball)'),
    'anchor': (anchor, 'Mosport anchor (headset, tie, cue card)'),
    'offense': (offense, 'Offense channel (high-top, arms crossed, ball at the feet)'),
    'defense': (defense, 'Defense channel (defensive stance, one hand high, one low)'),
    'player': (player, 'Generic player avatar (pose, hair and skin picked from fixed sets by player ID; real jersey number printed by the page)'),
}
NUMBER_AT = {'player': (24, 30)}                               # centre-x, top-y of the jersey number


def runs(grid):
    out = []
    for y in range(H):
        x = 0
        while x < W:
            c = grid[y][x]
            if c is None: x += 1; continue
            x2 = x
            while x2 < W and grid[y][x2] == c: x2 += 1
            out.append((y, x, x2 - x, c)); x = x2
    return out


def shadow_runs():
    return [(y, x0 + (y - 61), (x1 - x0 + 1) - 2 * (y - 61)) for y, x0, x1 in ((61, 10, 38), (62, 10, 38))]


def svg(rs, j, t):
    body = ''.join('<rect x="%d" y="%d" width="%d" height="1" fill="%s"/>' % (x, y, w, SHADOW) for y, x, w in shadow_runs())
    body += ''.join('<rect x="%d" y="%d" width="%d" height="1" fill="%s"/>' % (x, y, w, resolve(c, j, t, PLAYER_SKINS[0], PLAYER_HAIR_COLOURS[0])) for y, x, w, c in rs)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="%d %d %d %d" width="220" height="200" shape-rendering="crispEdges">'
            % VIEW) + body + '</svg>\n'


JS = '''/* MOSPORT original characters %(version)s, drawn by scripts/draw-characters.py (generated: edit the script, not this file).
   Founder-approved 2026-12-01. Original: no team name, no number, not modelled on any real person or athlete.
   Each character is runs of [y, x, width, palette index]; a palette entry is a hex colour or J/T (jersey/trim) with
   tone factors, e.g. "J*1.25*0.72", so the jersey follows the team a character stands with.
   Shown only through <mo-character> (js/components.js), which first resolves the registry entry character-<name>. */
(function (root) {
  'use strict';
  var VERSION = '%(version)s', VIEW = '%(view)s', SHADOW = %(shadow)s;
  var DATA = %(data)s;
  var NUMBER_AT = %(number_at)s;
  var HEX = /^#[0-9A-F]{6}$/i;
  function tone(c, f) {
    var v = [1, 3, 5].map(function (i) { return parseInt(c.slice(i, i + 2), 16); });
    v = v.map(function (x) { return f < 1 ? Math.floor(x * f) : Math.min(255, Math.floor(x + (255 - x) * (f - 1))); });
    return '#' + v.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16).toUpperCase(); }).join('');
  }
  var PLAYER = %(player)s;
  function resolve(token, j, t, sk, hr) {
    var k = { J: j, T: t, S: sk || PLAYER.skins[0], H: hr || PLAYER.hairColours[0] }, parts = token.split('*');
    var c = Object.prototype.hasOwnProperty.call(k, parts[0]) ? k[parts[0]] : parts[0];
    for (var i = 1; i < parts.length; i++) c = tone(c, parseFloat(parts[i]));
    return c;
  }
  /* 4x6 pixel digits for a jersey number (Founder exception 2026-12-01: player avatars only, number only). */
  var DIGITS = ['.##.#..##..##..##..#.##.', '.#..##...#...#...#..###.', '.##.#..#..#..#..#...####', '###....#.##....#...####.',
    '#..##..#####...#...#...#', '#####...###....#...####.', '.##.#...###.#..##..#.##.', '####...#..#..#...#...#..',
    '.##.#..#.##.#..##..#.##.', '.##.#..##..#.###...#.##.'];
  function number(name, n, t) {
    var at = NUMBER_AT[name];
    if (!at || !/^[0-9]{1,2}$/.test(n || '')) return '';
    var w = n.length * 5 - 1, x0 = at[0] - Math.floor(w / 2), out = '';
    n.split('').forEach(function (ch, i) {
      var g = DIGITS[+ch];
      for (var k = 0; k < 24; k++) if (g[k] === '#') out += '<rect x="' + (x0 + i * 5 + k %% 4) + '" y="' + (at[1] + Math.floor(k / 4)) + '" width="1" height="1" fill="' + t + '"/>';
    });
    return out;
  }
  /* FNV-1a: the same player ID always gives the same look; nothing about the real player is used. */
  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  /** Pose, hair, hair colour and skin for a player ID (fixed generic sets), or the default look without an ID. */
  function look(id) {
    if (!/^[0-9A-Za-z_-]{1,32}$/.test(id || '')) return { pose: 0, hair: 0, hairColour: 0, skin: 0 };
    var h = hash(String(id));
    return { skin: h %% PLAYER.skins.length, hair: (h >>> 3) %% PLAYER.hairs.length, hairColour: (h >>> 7) %% PLAYER.hairColours.length, pose: (h >>> 11) %% PLAYER.poses.length };
  }
  function layers(name, id) {
    if (name !== 'player') return [DATA[name]];
    var l = look(id);
    return [PLAYER.poses[l.pose].data, PLAYER.hairs[l.hair].data];
  }
  /** Inline SVG for a character in the given jersey / trim colours (hex), or '' for an unknown name.
      num: a real jersey number ('0'-'99', '00') and id: the player's ID, both used only by the generic player avatar. */
  function svg(name, jersey, trim, num, id) {
    if (!Object.prototype.hasOwnProperty.call(DATA, name)) return '';
    var j = HEX.test(jersey || '') ? jersey : '%(j)s', t = HEX.test(trim || '') ? trim : '%(t)s';
    var l = name === 'player' ? look(id) : null, sk = l && PLAYER.skins[l.skin], hr = l && PLAYER.hairColours[l.hairColour];
    return '<svg viewBox="' + VIEW + '" shape-rendering="crispEdges" aria-hidden="true">' +
      SHADOW.map(function (r) { return '<rect x="' + r[1] + '" y="' + r[0] + '" width="' + r[2] + '" height="1" fill="rgba(27,20,38,.22)"/>'; }).join('') +
      layers(name, id).map(function (d) {
        var pal = d.p.map(function (k) { return resolve(k, j, t, sk, hr); });
        return d.r.map(function (r) { return '<rect x="' + r[1] + '" y="' + r[0] + '" width="' + r[2] + '" height="1" fill="' + pal[r[3]] + '"/>'; }).join('');
      }).join('') + number(name, num, t) + '</svg>';
  }
  var api = { VERSION: VERSION, names: Object.keys(DATA), svg: svg, resolve: resolve, tone: tone, look: look };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MOSPORT_CHARACTERS = api;
})(typeof window !== 'undefined' ? window : globalThis);
'''


def main():
    data, files = {}, {}
    for name, (fn, _) in CHARACTERS.items():
        # The player file is drawn as the page draws it: the default pose, then the default hair on top.
        rs = runs(p_stand()) + runs(h_crop()) if name == 'player' else runs(fn())
        pal = sorted({c for *_, c in rs})
        data[name] = {'p': pal, 'r': [[y, x, w, pal.index(c)] for y, x, w, c in rs]}
        doc = svg(rs, *MOSPORT)
        # Each version keeps its own path so an earlier version's bytes and digest stay valid for rollback.
        os.makedirs(os.path.join(ROOT, 'site/assets/characters', VERSION_DIR), exist_ok=True)
        path = os.path.join(ROOT, 'site/assets/characters', VERSION_DIR, name + '.svg')
        with open(path, 'w') as fh: fh.write(doc)
        files[name] = (hashlib.sha256(doc.encode()).hexdigest(), len(doc))
    def pack(grid):
        rs = runs(grid); pal = sorted({c for *_, c in rs})
        return {'p': pal, 'r': [[y, x, w, pal.index(c)] for y, x, w, c in rs]}
    player_js = {'skins': PLAYER_SKINS, 'hairColours': PLAYER_HAIR_COLOURS,
                 'poses': [{'id': k, 'data': pack(f())} for k, f in PLAYER_POSES],
                 'hairs': [{'id': k, 'data': pack(f())} for k, f in PLAYER_HAIRS]}
    js = JS % {'player': json.dumps(player_js, separators=(',', ':')),'version': VERSION, 'view': ' '.join(map(str, VIEW)), 'shadow': json.dumps([list(r) for r in shadow_runs()]),
               'data': json.dumps(data, separators=(',', ':')), 'number_at': json.dumps(NUMBER_AT), 'j': MOSPORT[0], 't': MOSPORT[1]}
    with open(os.path.join(ROOT, 'site/js/pages/mosport-characters.js'), 'w') as fh: fh.write(js)
    reg_path = os.path.join(ROOT, 'site/data/asset-registry.json')
    with open(reg_path) as fh: reg = json.load(fh)
    for name, (h, _) in files.items():
        key = 'character-' + name
        old = reg['logos'].get(key)
        # Earlier versions (pixel-v3: reporter, fan, streetballer, anchor) stay as they are, file and digest unchanged,
        # so switching activeVersion back is a rollback.
        prev = [v for v in (old['versions'] if old else []) if v['id'] != VERSION]
        reg['logos'][key] = {
            'label': 'MOSPORT original pixel character: ' + CHARACTERS[name][1],
            'placement': 'player pages (generic avatar with the real jersey number)' if name == 'player' else 'pregame research board (standing area and row byline), daily social cards',
            'deliver': {'width': 220, 'height': 200, 'formats': ['svg'], 'expectedFile': 'assets/characters/%s/%s.svg' % (VERSION_DIR, name)},
            'fit': 'contain', 'fallback': {'kind': 'text', 'value': ''}, 'activeVersion': VERSION,
            'versions': prev + [{'id': VERSION, 'status': 'ACTIVE', 'file': 'assets/characters/%s/%s.svg' % (VERSION_DIR, name), 'format': 'svg', 'width': 220, 'height': 200,
                          'sha256': h, 'darkFile': None, 'crops': {},
                          'content': {'kinds': ['mosport-character'], 'containsText': False, 'containsLogo': False, 'containsPerson': True},
                          'rights': {'status': 'OWNED', 'licence': 'MOSPORT original character; fictional, not based on any real person or athlete',
                                     'owner': 'MOSPORT', 'source': 'Founder-approved character sheet v5, 2026-12-01 (style reference: Draft Battle; no element copied)',
                                     'generator': 'Claude (scripts/draw-characters.py)', 'generatorPrompt': None, 'attribution': None},
                          'provenance': {'addedBy': 'MOSPORT-B engineering (Claude)', 'addedAt': '2026-12-01T22:40:00+08:00',
                                         'approvedBy': 'Michael Mo (Founder)', 'approvedAt': '2026-12-01T22:22:00+08:00'}}]}
    reg['registryVersion'] = REGISTRY_VERSION   # loaders holding an older bundle accept the new table
    reg['updatedAt'] = '2026-12-01'
    with open(reg_path, 'w') as fh: json.dump(reg, fh, ensure_ascii=False, indent=2); fh.write('\n')
    print({k: v[1] for k, v in files.items()})


if __name__ == '__main__':
    main()
