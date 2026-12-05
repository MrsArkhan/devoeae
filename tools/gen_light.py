"""Gera assets/light.css: tema claro derivado do CSS do index.html.
Uso: python3 tools/gen_light.py   (rode de novo sempre que mudar o CSS do site)
Cada regra que tem cor vira  html[data-theme=light] <seletor>{...}  com as cores trocadas."""
import re, colorsys, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
html = (ROOT / "index.html").read_text()
css = html[html.index("<style>") + 7: html.index("</style>")]
css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)

P = "html[data-theme=light]"
BG = (246, 243, 236)          # marfim
# áreas que continuam escuras no tema claro (players, cards com vídeo, seção do acesso…)
DARK = [".vf", ".reel-frame", ".card", ".drop", ".stats", "#ascomPage", ".dhero"]
NOT = ":not(" + ",".join(DARK + [d + " *" for d in DARK]) + ")"
TEXTP = {"color", "fill", "stroke", "caret-color", "-webkit-text-fill-color", "text-decoration-color"}
COL = re.compile(r"#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)")

def parse(c):
    if c.startswith("#"):
        h = c[1:]
        if len(h) == 3: h = "".join(x * 2 for x in h)
        r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1
        return r, g, b, a
    n = re.findall(r"[\d.]+%?", c)
    if len(n) < 3 or any("%" in x for x in n[:3]): return None
    r, g, b = (float(x) for x in n[:3]); a = n[3] if len(n) > 3 else "1"
    a = float(a[:-1]) / 100 if a.endswith("%") else float(a)
    return r, g, b, a

def fmt(r, g, b, a):
    r, g, b = (max(0, min(255, round(x))) for x in (r, g, b))
    return f"rgba({r},{g},{b},{round(a, 3)})" if a < 1 else f"#{r:02x}{g:02x}{b:02x}"

def conv(c, prop, shadow):
    p = parse(c)
    if not p: return c
    r, g, b, a = p
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    neutral = s < .18 or l < .06 or l > .85
    if not neutral:                       # cores (dourado, vermelho do YouTube…) ficam
        if prop in TEXTP and l > .55 and 0.08 < h < 0.17: return "var(--gd)"   # texto dourado claro → dourado legível
        return c
    if shadow:                            # sombras: viram sombras suaves e quentes
        return fmt(70, 55, 20, a * .22) if l < .5 else fmt(0, 0, 0, a * .08)
    if prop in TEXTP:
        if l < .3: return c               # texto escuro (em cima de dourado) fica
        nl = max(.07, 1 - l)              # texto claro → escuro
        return fmt(*[x * 255 for x in colorsys.hls_to_rgb(.11, nl, .08)], a)
    # fundos, bordas, gradientes
    if a < 1 and l > .6:                  # véus brancos (linhas, vidro) → véus escuros
        return fmt(20, 16, 8, a * .85)
    if a < 1 and l < .4:                  # véus pretos → véus marfim
        return fmt(*BG, a)
    nl = 1 - l * .7 if l < .5 else max(.1, 1 - l)
    return fmt(*[x * 255 for x in colorsys.hls_to_rgb(.11, min(nl, .975), .22)], a)

def conv_decl(prop, val):
    prop_l = prop.strip().lower()
    if prop_l.startswith("--"):           # variáveis: decide pelo nome
        tp = "color" if prop_l in ("--wh", "--mu") else "background"
        return COL.sub(lambda m: conv(m.group(0), tp, False), val)
    if "mask" in prop_l: return val
    shadow = "shadow" in prop_l or prop_l == "filter"
    if prop_l == "filter" and "drop-shadow" not in val: return val
    return COL.sub(lambda m: conv(m.group(0), prop_l, shadow), val)

def pref(sel):
    out = []
    for s in sel.split(","):
        s = s.strip()
        if not s: continue
        if s.startswith(":root"): out.append(P + s[5:])
        elif s.startswith("html"): out.append(P + s[4:])
        else:
            k = s.find("::")                  # :not() vai antes do pseudo-elemento
            s = s[:k] + NOT + s[k:] if k >= 0 else s + NOT
            out.append(f"{P} {s}")
    return ",".join(out)

def walk(block):
    res, i = [], 0
    while i < len(block):
        j = block.find("{", i)
        if j < 0: break
        head = block[i:j].strip()
        depth, k = 1, j + 1
        while depth:
            depth += {"{": 1, "}": -1}.get(block[k], 0); k += 1
        body = block[j + 1:k - 1]; i = k
        if head.startswith("@keyframes") or head.startswith("@font-face") or head.startswith("@-webkit-keyframes"):
            continue
        if head.startswith("@"):
            inner = walk(body)
            if inner: res.append(f"{head}{{{inner}}}")
            continue
        decls = []
        for d in re.split(r";(?![^(]*\))", body):
            if ":" not in d: continue
            pr, v = d.split(":", 1)
            if not COL.search(v) or "url(" in v: continue
            nv = conv_decl(pr, v)
            if nv != v: decls.append(f"{pr.strip()}:{nv.strip()}")
        if decls: res.append(f"{pref(head)}{{{';'.join(decls)}}}")
    return "\n".join(res)

out = walk(css)
rootv = re.search(r":root\{([^}]*)\}", css).group(1)
out += f"\n{P} :is({','.join(DARK)}){{{rootv.strip()};color:var(--wh)}}"
out += f"\n{P} :is(.drop,.stats,#ascomPage,.dhero){{background-color:#0A0A0A!important}}"
out += f"\n{P}{{--gd:#B88A00;--gd2:#D9A900;--gd3:#8F6A00}}"   # dourado mais fundo pra ler no claro
(ROOT / "assets" / "light.css").write_text("/* gerado por tools/gen_light.py — não editar à mão */\n" + out + "\n")
print(len(out.splitlines()), "regras")
