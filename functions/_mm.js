// Master Mind — bot do servidor DEVOE: batalhas de edit automáticas, pontos e lembrete de bump.
// Roda como "Interactions Endpoint" do Discord: o Discord chama /api/mm quando alguém aperta um botão.
// O token do bot fica só no KV (TT_KV, chave "mm_token"), nunca no código.

export const APP_ID = "1577091238446764042";
export const PUBLIC_KEY = "aee6d783e569fdc39441703a88d2f8523311196179c67f551d1f155488ed5c0f";
export const GUILD = "1251384560005156864";
export const BATTLE_CH = "1414422211821047868";
const GOLD = 0xD9A900;
const API = "https://discord.com/api/v10";
const SILENT = 4096;                 // @silent: fundo dourado sem notificar
const EPHEMERAL = 64;
const DISBOARD = "302050872383242240";
export const PTS = { bump: 10, battle: 5, win: 25 };   // pontos 💠 por ação
const LINK_RE = /^https?:\/\/([a-z0-9-]+\.)*(tiktok\.com|youtube\.com|youtu\.be|instagram\.com)\/\S+$/i;

const hex = h => new Uint8Array(h.match(/../g).map(b => parseInt(b, 16)));
const j = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
const clean = s => String(s || "").replace(/[@#*_`~|<>\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 32);

/* ---------- assinatura do Discord (Ed25519) ---------- */
export async function verify(req, body) {
  const sig = req.headers.get("x-signature-ed25519"), ts = req.headers.get("x-signature-timestamp");
  if (!sig || !ts) return false;
  const data = new TextEncoder().encode(ts + body);
  try {
    const k = await crypto.subtle.importKey("raw", hex(PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, k, hex(sig), data);
  } catch (_) {
    const k = await crypto.subtle.importKey("raw", hex(PUBLIC_KEY), { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "NODE-ED25519" }, k, hex(sig), data);
  }
}

/* ---------- API do Discord com o token do bot ---------- */
export async function api(env, path, method = "GET", body) {
  const tok = await env.TT_KV.get("mm_token");
  if (!tok) throw new Error("no token");
  const r = await fetch(API + path, { method, headers: { authorization: "Bot " + tok, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let d = null; try { d = t ? JSON.parse(t) : null; } catch (_) { d = t; }
  if (!r.ok) throw new Error(`discord ${r.status}: ${t.slice(0, 300)}`);
  return d;
}

const getJ = async (env, k, def) => (await env.TT_KV.get(k, "json")) || def;
const putJ = (env, k, v) => env.TT_KV.put(k, JSON.stringify(v));

/* ---------- painel fixo do canal ---------- */
export function panel() {
  return {
    content: "||@everyone||",
    allowed_mentions: { parse: ["everyone"] }, flags: SILENT,
    embeds: [{
      color: GOLD, title: "⚔️ Edit Battles",
      description:
        "**1v1 edit battles — the community picks the winner.**\n" +
        "**1 ・** Tap **Join a battle** and send your edit link + editor name.\n" +
        "**2 ・** As soon as another editor joins, the battle goes live here with a poll.\n" +
        "**3 ・** Everyone votes for " + VOTE_H + "h. Most votes wins. 🏆\n" +
        "💠 Join **+" + PTS.battle + "** points · Win **+" + PTS.win + "** points\n\n" +
        "-# 🇧🇷 Clique em **Entrar na batalha**, mande o link da sua edit e seu nome de editor. " +
        "Quando outro editor entrar, a batalha começa aqui com enquete de " + VOTE_H + "h. Quem tiver mais votos vence.",
      footer: { text: "Master Mind · DEVOE" }
    }],
    components: [{ type: 1, components: [
      { type: 2, style: 4, custom_id: "mm_join", label: "Join a battle · Entrar na batalha", emoji: { name: "⚔️" } },
      { type: 2, style: 2, custom_id: "mm_leave", label: "Leave queue · Sair da fila" }
    ] }]
  };
}

const modal = () => ({
  type: 9, data: {
    custom_id: "mm_join_m", title: "Join a battle · Entrar na batalha",
    components: [
      { type: 1, components: [{ type: 4, custom_id: "link", style: 1, label: "Edit link (TikTok / YouTube / Instagram)",
        placeholder: "https://www.tiktok.com/@you/video/...", required: true, min_length: 12, max_length: 300 }] },
      { type: 1, components: [{ type: 4, custom_id: "name", style: 1, label: "Editor name · Nome de editor",
        placeholder: "Your editor name", required: true, min_length: 2, max_length: 32 }] }
    ]
  }
});

const eph = content => j({ type: 4, data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } } });

/* ---------- pontos 💠 ---------- */
async function addPts(env, uid, n, why) {
  const p = await getJ(env, "mm_pts", {});
  p[uid] = (p[uid] || 0) + n;
  await putJ(env, "mm_pts", p);
  return p[uid];
}
function topList(p, k = 10) {
  return Object.entries(p).sort((a, b) => b[1] - a[1]).slice(0, k);
}
export const COMMANDS = [
  { name: "points", description: "Your 💠 points · Seus pontos 💠", type: 1,
    options: [{ type: 6, name: "user", description: "Member · Membro", required: false }] },
  { name: "top", description: "💠 points leaderboard · Ranking de pontos", type: 1 }
];
const HOW = "-# 💠 Bump the server **+" + PTS.bump + "** · Join a battle **+" + PTS.battle + "** · Win a battle **+" + PTS.win + "**";

/* ---------- começar uma batalha ---------- */
export const VOTE_H = 12;            // horas de votação de cada batalha
const post = (env, body) => api(env, `/channels/${BATTLE_CH}/messages`, "POST", body);

/* painel sempre por último no canal: apaga o antigo e posta de novo embaixo */
export async function repostPanel(env) {
  const old = await env.TT_KV.get("mm_panel");
  if (old) { try { await api(env, `/channels/${BATTLE_CH}/messages/${old}`, "DELETE"); } catch (_) {} }
  const m = await post(env, panel());
  await env.TT_KV.put("mm_panel", m.id);
}

async function startBattle(env, a, b) {
  const n = +(await env.TT_KV.get("mm_count") || 0) + 1;
  await env.TT_KV.put("mm_count", String(n));
  const end = Date.now() + VOTE_H * 3600e3, ts = Math.floor(end / 1000);
  // 1) título  2) edit A com o nome em cima  3) edit B com o nome em cima  4) enquete — cada vídeo fica logo abaixo do nome
  await post(env, { content: `||@everyone||\n## ⚔️ BATTLE #${n}\n**${a.name}** vs **${b.name}** · ⏳ voting ends <t:${ts}:R>\n-# 🇧🇷 A votação fecha <t:${ts}:R>`,
    allowed_mentions: { parse: ["everyone"] }, flags: SILENT });
  for (const [tag, e] of [["🅰️", a], ["🅱️", b]])
    await post(env, { content: `### ${tag} ${e.name}\n-# by <@${e.uid}>\n${e.link}`, allowed_mentions: { users: [e.uid] }, flags: SILENT });
  const msg = await post(env, {
    content: `🗳️ **Vote for the best edit · Vote na melhor edit** — ends <t:${ts}:R>`,
    allowed_mentions: { parse: [] }, flags: SILENT,
    poll: { question: { text: "Who wins? · Quem vence?" },
      answers: [{ poll_media: { text: a.name.slice(0, 55), emoji: { name: "🅰️" } } },
                { poll_media: { text: b.name.slice(0, 55), emoji: { name: "🅱️" } } }],
      duration: VOTE_H, allow_multiselect: false }
  });
  const battles = await getJ(env, "mm_battles", []);
  battles.push({ n, id: msg.id, a, b, end, done: false });
  await putJ(env, "mm_battles", battles.slice(-50));
  await addPts(env, a.uid, PTS.battle); await addPts(env, b.uid, PTS.battle);
  try { await repostPanel(env); } catch (_) {}   // botão de entrar volta a ficar embaixo
  return n;
}

/* ---------- interações (botões e formulário) ---------- */
export async function handle(env, it, ctx) {
  if (it.type === 1) return j({ type: 1 });
  const user = (it.member && it.member.user) || it.user || {};
  const cid = it.data && it.data.custom_id;

  if (it.type === 2) {
    const p = await getJ(env, "mm_pts", {});
    if (it.data.name === "points") {
      const o = (it.data.options || [])[0]; const uid = o ? o.value : user.id;
      const rank = topList(p, 1e6).findIndex(([u]) => u === uid) + 1;
      return eph(`💠 <@${uid}> has **${p[uid] || 0}** points${rank ? ` · rank **#${rank}**` : ""}.\n${HOW}`);
    }
    if (it.data.name === "top") {
      const t = topList(p);
      const medal = i => ["🥇", "🥈", "🥉"][i] || `**${i + 1}.**`;
      const lines = t.length ? t.map(([u, n], i) => `${medal(i)} <@${u}> — **${n}** 💠`).join("\n") : "No points yet · Ninguém pontuou ainda.";
      return j({ type: 4, data: { embeds: [{ color: GOLD, title: "💠 Top points · Ranking", description: lines + "\n\n" + HOW }], allowed_mentions: { parse: [] } } });
    }
  }

  if (it.type === 3 && cid === "mm_join") {
    const q = await getJ(env, "mm_queue", []);
    if (q.some(e => e.uid === user.id))
      return eph("⏳ You're already in the queue — the battle starts as soon as another editor joins.\n-# 🇧🇷 Você já está na fila. A batalha começa quando outro editor entrar.");
    return j(modal());
  }

  if (it.type === 3 && cid === "mm_leave") {
    const q = await getJ(env, "mm_queue", []);
    const left = q.filter(e => e.uid !== user.id);
    if (left.length === q.length) return eph("You're not in the queue.\n-# 🇧🇷 Você não está na fila.");
    await putJ(env, "mm_queue", left);
    return eph("👋 You left the queue.\n-# 🇧🇷 Você saiu da fila.");
  }

  if (it.type === 5 && cid === "mm_join_m") {
    const v = {};
    for (const row of it.data.components || []) for (const c of row.components || []) v[c.custom_id] = (c.value || "").trim();
    const link = v.link || "", name = clean(v.name);
    if (!LINK_RE.test(link))
      return eph("❌ Send a valid **TikTok, YouTube or Instagram** link to your edit.\n-# 🇧🇷 Mande um link válido do TikTok, YouTube ou Instagram.");
    if (name.length < 2) return eph("❌ Editor name too short.\n-# 🇧🇷 Nome de editor muito curto.");

    const q = await getJ(env, "mm_queue", []);
    if (q.some(e => e.uid === user.id)) return eph("⏳ You're already in the queue.\n-# 🇧🇷 Você já está na fila.");
    const me = { uid: user.id, name, link, t: Date.now() };
    const opp = q.find(e => e.uid !== user.id);
    if (!opp) {
      q.push(me); await putJ(env, "mm_queue", q);
      return eph("✅ **You're in the queue!** As soon as another editor joins, your battle goes live in this channel.\n-# 🇧🇷 Você está na fila! Quando outro editor entrar, a batalha começa aqui automaticamente.");
    }
    await putJ(env, "mm_queue", q.filter(e => e !== opp));
    ctx.waitUntil(startBattle(env, opp, me).catch(e => env.TT_KV.put("mm_err", String(e).slice(0, 500))));
    return eph(`🔥 **Opponent found: ${opp.name}!** Your battle is going live in this channel now.\n-# 🇧🇷 Oponente encontrado! A batalha está começando aqui.`);
  }
  if (it.type === 3 && cid === "mm_callstaff") return j(callModal());
  if (it.type === 5 && cid === "mm_callstaff_m") {
    const key = "mm_cs_" + user.id;
    if (await env.TT_KV.get(key)) return eph("⏳ A staff já foi avisada há pouco. Aguarde uma resposta.\n-# Staff was already notified — please wait.");
    let why = "";
    for (const row of it.data.components || []) for (const c of row.components || []) if (c.custom_id === "why") why = (c.value || "").trim();
    await env.TT_KV.put(key, "1", { expirationTtl: 900 });                 // 1 aviso a cada 15 min por pessoa
    ctx.waitUntil(notifyStaff(env, user, why).catch(() => {}));
    return eph("🔔 **A staff foi avisada!** Alguém vai te chamar em breve.\n-# Staff notified — someone will reach out soon.");
  }
  return eph("Unknown action.");
}

function callModal() {
  return { type: 9, data: { custom_id: "mm_callstaff_m", title: "Falar com a staff · Contact staff", components: [
    { type: 1, components: [{ type: 4, custom_id: "why", label: "O que você precisa? · What do you need?", style: 2, min_length: 3, max_length: 300, required: true,
      placeholder: "Ex.: quero entrar na call da staff / tenho uma dúvida sobre…" }] }] } };
}

async function staffMembers(env) {
  const roles = await api(env, `/guilds/${GUILD}/roles`);
  const staff = roles.filter(r => /ADM|Moderador/i.test(r.name)).map(r => r.id);
  return (await api(env, `/guilds/${GUILD}/members?limit=1000`)).filter(m => !m.user.bot && m.roles.some(r => staff.includes(r)));
}
async function notifyStaff(env, user, why) {
  const txt = `🔔 **<@${user.id}>** (${user.global_name || user.username}) quer falar com a staff.\n> ${why.replace(/\n/g, "\n> ")}\n-# Clique no nome pra mandar mensagem ou puxe a pessoa pra 🔒・Staff.`;
  for (const m of await staffMembers(env)) {
    try { const dm = await api(env, "/users/@me/channels", "POST", { recipient_id: m.user.id });
      await api(env, `/channels/${dm.id}/messages`, "POST", { content: txt, allowed_mentions: { parse: [] } }); } catch (_) {}
  }
}

/* ---------- checagem periódica: anuncia vencedores ---------- */
export async function tick(env) {
  if (!(await env.TT_KV.get("mm_token"))) return { ok: false, why: "no token" };
  const battles = await getJ(env, "mm_battles", []);
  const out = [];
  for (const bt of battles) {
    if (bt.done || Date.now() < bt.end) continue;
    let m;
    try { m = await api(env, `/channels/${BATTLE_CH}/messages/${bt.id}`); }
    catch (e) { if (/404/.test(String(e))) { bt.done = true; } continue; }
    const res = m.poll && m.poll.results;
    if (!res || !res.is_finalized) {
      if (Date.now() > bt.end + 15 * 60e3) { try { await api(env, `/channels/${BATTLE_CH}/polls/${bt.id}/expire`, "POST"); } catch (_) {} }
      continue;
    }
    const cnt = id => ((res.answer_counts || []).find(x => x.id === id) || {}).count || 0;
    const ca = cnt(1), cb = cnt(2);
    const tie = ca === cb, w = ca > cb ? bt.a : bt.b;
    await api(env, `/channels/${BATTLE_CH}/messages`, "POST", {
      content: tie
        ? `||@everyone||\n## 🤝 BATTLE #${bt.n} — IT'S A TIE!\n**${bt.a.name}** ${ca} × ${cb} **${bt.b.name}**\n-# 🇧🇷 Empate na batalha #${bt.n}!`
        : `||@everyone||\n## 🏆 BATTLE #${bt.n} — WINNER: ${w.name}\nCongrats <@${w.uid}>! **${bt.a.name}** ${ca} × ${cb} **${bt.b.name}** · **+${PTS.win} 💠**\n-# 🇧🇷 Vencedor da batalha #${bt.n}: **${w.name}**! Parabéns!`,
      allowed_mentions: { parse: ["everyone"], users: tie ? [] : [w.uid] }, flags: SILENT,
      message_reference: { message_id: bt.id, fail_if_not_exists: false }
    });
    if (!tie) await addPts(env, w.uid, PTS.win);
    bt.done = true; out.push(bt.n);
  }
  if (out.length) {               // batalha acabou: começa a próxima da fila, ou deixa o painel novo embaixo
    const q = await getJ(env, "mm_queue", []);
    if (q.length >= 2) { const [a, b] = q.splice(0, 2); await putJ(env, "mm_queue", q); await startBattle(env, a, b); }
    else { try { await repostPanel(env); } catch (_) {} }
  }
  if (out.length || battles.some(b => b.done && !b._saved)) { battles.forEach(b => { if (b.done) b._saved = true; }); await putJ(env, "mm_battles", battles); }
  return { ok: true, announced: out };
}

/* ---------- bump: pontos para quem bumpa + lembrete no privado da staff ---------- */
// Lê as últimas mensagens do canal de bump (KV "mm_bump_ch"); cada "Bump done" do DISBOARD dá pontos a quem usou /bump.
// Quando o cooldown de 2h acaba, manda DM para ADMs e Moderadores (uma vez por ciclo).
export async function bumpTick(env) {
  let ch = await env.TT_KV.get("mm_bump_ch");
  if (!ch) {                                   // descobre sozinho o canal onde o DISBOARD responde aos /bump
    const chans = (await api(env, `/guilds/${GUILD}/channels`)).filter(c => c.type === 0);
    for (const c of chans) {
      try { const ms = await api(env, `/channels/${c.id}/messages?limit=50`); if (ms.some(m => m.author && m.author.id === DISBOARD)) { ch = c.id; break; } } catch (_) {}
    }
    if (!ch) return { bump: "no channel" };
    await env.TT_KV.put("mm_bump_ch", ch);
  }
  const msgs = await api(env, `/channels/${ch}/messages?limit=30`);
  const done = (await getJ(env, "mm_bumps", [])).slice(-200);
  const before = done.length, prevLast = await env.TT_KV.get("mm_last_bump");
  let last = +(prevLast || 0), lastId = await env.TT_KV.get("mm_last_bump_id");
  const awarded = [];
  for (const m of msgs.slice().reverse()) {
    if (!m.author || m.author.id !== DISBOARD) continue;
    const txt = JSON.stringify(m.embeds || []);
    if (!/Bump done|Bump efetuado|bumped/i.test(txt)) continue;
    const t = Date.parse(m.timestamp);
    if (t > last) { last = t; lastId = m.id; }
    if (done.includes(m.id)) continue;
    done.push(m.id);
    const uid = (m.interaction_metadata && m.interaction_metadata.user && m.interaction_metadata.user.id) || (m.interaction && m.interaction.user && m.interaction.user.id);
    if (!uid) continue;
    const total = await addPts(env, uid, PTS.bump);
    awarded.push(uid);
    try { await api(env, `/channels/${ch}/messages`, "POST", { content: `💠 Thanks for bumping, <@${uid}>! **+${PTS.bump}** points (total **${total}**). Next bump in 2h.\n-# 🇧🇷 Valeu pelo bump! Use \`/points\` para ver seus pontos.`,
      allowed_mentions: { parse: [] }, message_reference: { message_id: m.id, fail_if_not_exists: false } }); } catch (_) {}
  }
  if (awarded.length || done.length !== before) await putJ(env, "mm_bumps", done);     // só grava o que mudou (KV tem limite diário)
  if (last && String(last) !== prevLast) { await env.TT_KV.put("mm_last_bump", String(last)); if (lastId) await env.TT_KV.put("mm_last_bump_id", lastId); }

  // lembrete: 2h depois do último bump, uma vez por ciclo
  let dm = 0;
  const cycle = lastId || "none";
  if ((!last || Date.now() - last >= 2 * 3600e3) && (await env.TT_KV.get("mm_reminded")) !== cycle) {
    const roles = await api(env, `/guilds/${GUILD}/roles`);
    const staff = roles.filter(r => /ADM|Moderador/i.test(r.name)).map(r => r.id);
    const members = await api(env, `/guilds/${GUILD}/members?limit=1000`);
    for (const mem of members) {
      if (mem.user.bot || !mem.roles.some(r => staff.includes(r))) continue;
      try {
        const dmc = await api(env, "/users/@me/channels", "POST", { recipient_id: mem.user.id });
        await api(env, `/channels/${dmc.id}/messages`, "POST", {
          content: `⏰ **Bump liberado!** Vai no <#${ch}> e manda \`/bump\` para o DISBOARD divulgar o servidor. Quem bumpa ganha **+${PTS.bump} 💠**.\n-# Bump is ready — type /bump in <#${ch}>.` });
        dm++;
      } catch (_) {}
    }
    await env.TT_KV.put("mm_reminded", cycle);
  }
  return { bump: "ok", awarded, dm };
}

/* ---------- cargos de nível (recompensas do Koya) ---------- */
// Cria os cargos uma vez (se já existir com o mesmo nome, só reaproveita) e o chat/call exclusivos do nível 35+.
export const LEVEL_ROLES = [
  { lvl: 5,  name: "🥉 Rookie · Lv 5",      color: 0xC08A5B, hoist: false, perms: 0n },
  { lvl: 10, name: "🥈 Regular · Lv 10",    color: 0xC0C7D0, hoist: false, perms: (1n << 18n) | (1n << 37n) },  // emojis e figurinhas externos
  { lvl: 20, name: "🥇 Veteran · Lv 20",    color: 0xD9A900, hoist: true,  perms: (1n << 18n) | (1n << 37n) },
  { lvl: 35, name: "💠 Legend · Lv 35",     color: 0x5FD3E6, hoist: true,  perms: (1n << 18n) | (1n << 37n) },
  { lvl: 50, name: "👑 Mastermind · Lv 50", color: 0xFFE38A, hoist: true,  perms: (1n << 18n) | (1n << 37n) }
];
export async function setupLevelRoles(env, onlyPos = false) {
  const roles = await api(env, `/guilds/${GUILD}/roles`);
  const out = {};
  for (const r of LEVEL_ROLES) {
    let ex = roles.find(x => x.name === r.name);
    if (!ex) ex = await api(env, `/guilds/${GUILD}/roles`, "POST", { name: r.name, color: r.color, hoist: r.hoist, mentionable: false, permissions: String(r.perms) });
    out[r.lvl] = ex.id;
  }
  // posição: maior nível em cima, logo abaixo do cargo do Master Mind (que fica abaixo do Koya, que é quem dá os cargos)
  const all = await api(env, `/guilds/${GUILD}/roles`);
  const anchor = all.find(x => x.tags && x.tags.bot_id === APP_ID);   // logo abaixo do próprio Master Mind (ele só move cargos abaixo do dele)
  if (anchor) {
    const ids = LEVEL_ROLES.map(r => out[r.lvl]).reverse();       // maior nível mais alto
    const base = anchor.position;                                  // ficam logo abaixo do booster
    const pos = ids.map((id, i) => ({ id, position: Math.max(1, base - 1 - i) }));
    try { await api(env, `/guilds/${GUILD}/roles`, "PATCH", pos); } catch (_) {}
  }
  // chat + call exclusivos para Legend (35) e Mastermind (50)
  const chans = await api(env, `/guilds/${GUILD}/channels`);
  if (onlyPos) return out;
  if (!chans.some(c => /legends/.test(c.name))) {
    const cat = chans.find(c => c.type === 4 && /General/i.test(c.name));
    const ow = [{ id: GUILD, type: 0, deny: String(1n << 10n), allow: "0" },
      ...[35, 50].map(l => ({ id: out[l], type: 0, allow: String((1n << 10n) | (1n << 11n) | (1n << 20n) | (1n << 21n)), deny: "0" }))];
    await api(env, `/guilds/${GUILD}/channels`, "POST", { name: "💠・legends", type: 0, parent_id: cat && cat.id, permission_overwrites: ow, topic: "Level 35+ only · Só para nível 35 ou mais" });
    await api(env, `/guilds/${GUILD}/channels`, "POST", { name: "💠・Legends Lounge", type: 2, parent_id: cat && cat.id, permission_overwrites: ow });
  }
  await env.TT_KV.put("mm_level_roles", JSON.stringify(out));
  return out;
}

/* ---------- SERVER STATS: 2 canais de voz trancados (membros e meta) ---------- */
const STATS = [["all", /^Members:/, n => `Members: ${n.all}`], ["goal", /^Goal:/, n => `Goal: ${n.goal}`]];
const STATS_CAT = "📊 SERVER STATS 📊";
export async function statsTick(env) {
  const chans = await api(env, `/guilds/${GUILD}/channels`);
  const cat = chans.find(c => c.type === 4 && /SERVER STATS/i.test(c.name));
  if (!cat) return { stats: "sem categoria" };
  if (cat.name !== STATS_CAT) await api(env, `/channels/${cat.id}`, "PATCH", { name: STATS_CAT });
  const mem = await api(env, `/guilds/${GUILD}/members?limit=1000`);
  const all = mem.length;
  const goal = all < 1000 ? Math.ceil((all + 1) / 250) * 250 : Math.ceil((all + 1) / 1000) * 1000;
  const n = { all, goal };
  let vcs = chans.filter(c => c.type === 2 && c.parent_id === cat.id);
  // versão anterior tinha 4 contadores: some com "Bots" e com o "Members" de humanos; "All Members" vira "Members"
  const allM = vcs.find(c => /^All Members:/.test(c.name));
  for (const c of vcs.filter(c => /^Bots:/.test(c.name) || (allM && /^Members:/.test(c.name)))) await api(env, `/channels/${c.id}`, "DELETE");
  vcs = vcs.filter(c => !/^Bots:/.test(c.name) && !(allM && /^Members:/.test(c.name)));
  const ow = (vcs[0] || {}).permission_overwrites || [{ id: GUILD, type: 0, allow: "0", deny: String(1n << 20n) }];
  const out = [], ids = [];
  for (const [key, re, fmt] of STATS) {
    const name = fmt(n);
    let c = vcs.find(x => re.test(x.name)) || (key === "all" ? allM || vcs.find(x => /Membros :/.test(x.name)) : null);
    if (!c) c = await api(env, `/guilds/${GUILD}/channels`, "POST", { name, type: 2, parent_id: cat.id, permission_overwrites: ow });
    else if (c.name !== name) await api(env, `/channels/${c.id}`, "PATCH", { name });
    out.push(name); ids.push(c.id);
  }
  const cur = vcs.slice().sort((a, b) => a.position - b.position).map(c => c.id);
  if (cur.join() !== ids.join() && cur.length === ids.length) await api(env, `/guilds/${GUILD}/channels`, "PATCH", ids.map((id, i) => ({ id, position: i })));
  return { stats: out };
}

/* ---------- arrumação única do servidor (estilo Lofix) — roda uma vez (mm_layout_v1) ---------- */
export async function layoutOnce(env) {
  if (await env.TT_KV.get("mm_layout_v1")) return { layout: "já feito" };
  const ch = await api(env, `/guilds/${GUILD}/channels`);
  const cats = ch.filter(c => c.type === 4).sort((a, b) => a.position - b.position);
  const cat = re => cats.find(c => re.test(c.name));
  const kids = id => ch.filter(c => c.parent_id === id);
  const find = (re, type) => ch.find(c => re.test(c.name) && (type === undefined || c.type === type));
  const log = [];

  const stats = cat(/SERVER STATS/i), info = cat(/server info/i), verifyCat = cat(/^\W*\|?\s*verify$/i),
        voice = cat(/voice channels/i);
  if (!stats || !info || !voice) throw new Error("categorias não encontradas");

  // 1) nomes no estilo Lofix
  const ren = async (c, name) => { if (c && c.name !== name) { await api(env, `/channels/${c.id}`, "PATCH", { name }); log.push(name); } };
  await ren(info, "SERVER INFO");
  await ren(voice, "VOICE CHANNELS");
  await ren(find(/Call 01/, 2), "📞・Voice Call #1");
  await ren(find(/Call 02/, 2), "📞・Voice Call #2");
  await ren(find(/・Gaming$/, 2), "🎮・Gaming Zone");
  await ren(find(/・Editing$/, 2), "✇・Editing Zone #1");
  await ren(find(/Watching/, 2), "🎥・Movie Zone");

  // 2) canais novos: Editing Zone #2 (voz) e giveaway (só leitura)
  const vOw = voice.permission_overwrites || [];
  let ez2 = find(/Editing Zone #2/, 2);
  if (!ez2) { ez2 = await api(env, `/guilds/${GUILD}/channels`, "POST", { name: "✇・Editing Zone #2", type: 2, parent_id: voice.id, permission_overwrites: vOw }); log.push("+ Editing Zone #2"); }
  let gw = find(/giveaway/, 0);
  if (!gw) {
    const ow = (info.permission_overwrites || []).filter(o => o.id !== GUILD);
    const ev = (info.permission_overwrites || []).find(o => o.id === GUILD) || { id: GUILD, type: 0, allow: "0", deny: "0" };
    ow.push({ ...ev, deny: String(BigInt(ev.deny) | 2048n) });          // @everyone não envia mensagem
    gw = await api(env, `/guilds/${GUILD}/channels`, "POST", { name: "🎁・giveaway", type: 0, parent_id: info.id, permission_overwrites: ow });
    log.push("+ giveaway");
  }

  // 3) SERVER INFO: verify, announcements, welcome, rules, partnerships, giveaway
  const order = [find(/creator-verify/), find(/announcements/), find(/welcome/, 0), find(/・rules/), find(/partnerships/), gw].filter(Boolean);
  // Discord só aceita mudar o parent de um canal por vez: move o verify sozinho antes
  for (const c of order) if (c.parent_id !== info.id) { await api(env, `/guilds/${GUILD}/channels`, "PATCH", [{ id: c.id, parent_id: info.id, lock_permissions: false }]); c.parent_id = info.id; log.push("move " + c.name); }
  const pos = order.map((c, i) => ({ id: c.id, position: i }));
  // voz: Staff, Voice Call #1, #2, Editing Zone #1, #2, Gaming, Movie
  const vorder = [find(/Staff/, 2), find(/Call 01|Voice Call #1/, 2), find(/Call 02|Voice Call #2/, 2), find(/・Editing$|Editing Zone #1/, 2), ez2, find(/Gaming/, 2), find(/Watching|Movie Zone/, 2)].filter(Boolean);
  vorder.forEach((c, i) => pos.push({ id: c.id, position: i }));
  // categorias: SERVER STATS no topo, SERVER INFO logo abaixo, o resto na ordem atual
  const rest = cats.filter(c => ![stats.id, info.id, verifyCat && verifyCat.id].includes(c.id));
  [stats, info, ...rest].forEach((c, i) => pos.push({ id: c.id, position: i }));
  await api(env, `/guilds/${GUILD}/channels`, "PATCH", pos);
  log.push("posições");

  // 4) categoria "Verify" ficou vazia → some
  if (verifyCat && !kids(verifyCat.id).some(c => !order.includes(c))) { await api(env, `/channels/${verifyCat.id}`, "DELETE"); log.push("- Verify (vazia)"); }

  await env.TT_KV.put("mm_layout_v1", new Date().toISOString());
  return { layout: log };
}

/* ---------- arrumação v2: servidor clean com identidade DEVOE ---------- */
// Nada é excluído: o que sobra vai pra 🗄️ ARQUIVO (escondida). Só categorias que ficaram vazias somem.
// Resumível: faz no máximo ~38 chamadas por execução e continua na próxima checagem (a cada 10 min).
const B = { VIEW: 1024n, SEND: 2048n, CONNECT: 1n << 20n };
export async function layoutV2(env) {
  if (await env.TT_KV.get("mm_layout_v2")) return { layout2: "já feito" };
  let budget = 30; const log = [];
  const call = async (...a) => { if (budget-- <= 0) throw new Error("BUDGET"); await new Promise(r => setTimeout(r, 350)); return api(env, ...a); };
  try {
    const ch = await call(`/guilds/${GUILD}/channels`);
    const C = re => ch.find(c => c.type === 4 && re.test(c.name));
    const F = (re, t) => ch.find(c => c.type !== 4 && re.test(c.name) && (t === undefined || c.type === t));
    const ren = async (c, name) => { if (c && c.name !== name) { await call(`/channels/${c.id}`, "PATCH", { name }); c.name = name; log.push(name); } };
    const move = async (c, cat) => { if (c && cat && c.parent_id !== cat.id) { await call(`/guilds/${GUILD}/channels`, "PATCH", [{ id: c.id, parent_id: cat.id, lock_permissions: false }]); c.parent_id = cat.id; log.push("→ " + c.name); } };

    const stats = C(/SERVER STATS/i), info = C(/SERVER INFO/i), comm = C(/General|COMMUNITY/i), edit = C(/\|\s*Editing|◈ EDITING/i),
          voice = C(/VOICE/i), arch = C(/Important|ARQUIVO/i);
    if (!stats || !info || !comm || !edit || !voice || !arch) throw new Error("categoria faltando");

    // nomes com identidade
    await ren(stats, "◈ SERVER STATS"); await ren(info, "◈ SERVER INFO"); await ren(comm, "◈ COMMUNITY");
    await ren(edit, "◈ EDITING"); await ren(voice, "◈ VOICE"); await ren(arch, "🗄️ ARQUIVO");
    await ren(F(/Voice Call #1|Lounge/, 2), "🔊・Lounge");
    await ren(F(/Editing Zone #1|Edit Room/, 2), "🎬・Edit Room");
    await ren(F(/Gaming Zone|Game Room/, 2), "🎮・Game Room");
    await ren(F(/Movie Zone|Cinema/, 2), "🍿・Cinema");

    // ARQUIVO privado
    const archOw = [{ id: GUILD, type: 0, allow: "0", deny: String(B.VIEW) }];
    const isArch = c => (c.permission_overwrites || []).length === 1 && c.permission_overwrites[0].id === GUILD && BigInt(c.permission_overwrites[0].deny) & B.VIEW;
    if (!isArch(arch)) { await call(`/channels/${arch.id}`, "PATCH", { permission_overwrites: archOw }); arch.permission_overwrites = archOw; log.push("arquivo privado"); }

    // quem fica: COMMUNITY e EDITING
    const FA = re => ch.filter(c => c.type !== 4 && re.test(c.name));
    for (const re of [/new-videos/, /legends/, /level-ups/, /・support/]) for (const c of FA(re)) await move(c, comm);
    for (const re of [/useful-links/, /sfx-audio/]) for (const c of FA(re)) await move(c, edit);

    // quem vai pro ARQUIVO (escondido, nada apagado)
    const toArch = [/commands/, /・socials/, /・software/, /・fonts/, /・tutorials/, /・overlays/, /scenepacks/, /Voice Call #2/, /Editing Zone #2/,
                    /after-effects/, /ae-projects/, /alight-motion/, /am-projects/, /capcut/, /song-requests/, /Music 1/, /Music 2/];
    const skip = await getJ(env, "mm_arch_skip", []);                     // canais do onboarding não podem ser escondidos
    for (const c of toArch.flatMap(re => FA(re))) {
      if (skip.includes(c.id)) continue;
      if (!isArch(c)) {
        try { await call(`/channels/${c.id}`, "PATCH", { permission_overwrites: archOw }); c.permission_overwrites = archOw; }
        catch (e) { if (/350003/.test(e.message)) { skip.push(c.id); await putJ(env, "mm_arch_skip", skip); log.push("onboarding: " + c.name); continue; } throw e; }
      }
      await move(c, arch);
      if (c.parent_id === arch.id && !isArch(c)) { await call(`/channels/${c.id}`, "PATCH", { permission_overwrites: archOw }); c.permission_overwrites = archOw; }
    }

    // canal do onboarding que já tinha ido pro arquivo volta pra uma categoria visível
    for (const c of ch.filter(c => skip.includes(c.id) && c.parent_id === arch.id))
      await move(c, /fonts|tutorials|overlays|software|scenepacks|sfx/.test(c.name) ? edit : comm);

    // categorias que ficaram vazias
    for (const re of [/Socials/i, /Resources/i, /Projects/i, /\|\s*Music/i]) {
      const cat = C(re);
      if (cat && !ch.some(c => c.parent_id === cat.id)) { await call(`/channels/${cat.id}`, "DELETE"); log.push("- " + cat.name); cat.gone = true; }
    }

    // ordem
    const pos = [];
    [stats, info, comm, edit, voice, arch].forEach((c, i) => pos.push({ id: c.id, position: i }));
    const order = (list) => list.map(re => F(re)).filter(Boolean).forEach((c, i) => pos.push({ id: c.id, position: i }));
    order([/global-chat/, /chat-br/, /・media/, /new-videos/, /level-ups/, /・support/, /legends/, /server-logs/]);
    order([/your-edits/, /edit-battles/, /useful-links/, /sfx-audio/]);
    order([/・Staff/, /Lounge/, /Edit Room/, /Game Room/, /Cinema/]);
    await call(`/guilds/${GUILD}/channels`, "PATCH", pos);

    // 🔒・Staff: todo mundo vê, só ADM/Moderador/🎙️ Staff Call entram
    const roles = await call(`/guilds/${GUILD}/roles`);
    let sc = roles.find(r => r.name === "🎙️ Staff Call");
    if (!sc) { sc = await call(`/guilds/${GUILD}/roles`, "POST", { name: "🎙️ Staff Call", color: GOLD, hoist: false, mentionable: false, permissions: "0" }); log.push("+ cargo Staff Call"); }
    const staffVc = F(/・Staff/, 2);
    if (staffVc) {
      const mods = roles.filter(r => /ADM|Moderador/i.test(r.name)).map(r => r.id);
      const keep = (staffVc.permission_overwrites || []).filter(o => o.id !== GUILD && o.id !== sc.id && !mods.includes(o.id))
        .map(o => ({ ...o, allow: String(BigInt(o.allow) & ~B.CONNECT) }));
      const ow = [{ id: GUILD, type: 0, allow: String(B.VIEW), deny: String(B.CONNECT) },
                  ...[sc.id, ...mods].map(id => ({ id, type: 0, allow: String(B.VIEW | B.CONNECT), deny: "0" })), ...keep];
      await call(`/channels/${staffVc.id}`, "PATCH", { permission_overwrites: ow });
      if (!(await env.TT_KV.get("mm_callpanel"))) {
        const m = await call(`/channels/${staffVc.id}/messages`, "POST", {
          content: "||@everyone||", allowed_mentions: { parse: ["everyone"] }, flags: SILENT,
          embeds: [{ color: GOLD, title: "🔒 Call da Staff",
            description: "Essa call é só da staff e de convidados.\n**Quer entrar ou precisa de ajuda?** Clique no botão e diga o motivo — a staff recebe o aviso na hora.\n\n-# 🇺🇸 Staff-only call. Need something? Tap the button and the staff gets notified." }],
          components: [{ type: 1, components: [{ type: 2, style: 1, custom_id: "mm_callstaff", label: "Chamar a staff · Call staff", emoji: { name: "🔔" } }] }] });
        await env.TT_KV.put("mm_callpanel", m.id);
      }
      log.push("staff ok");
    }
    await env.TT_KV.put("mm_layout_v2", new Date().toISOString());
    return { layout2: log };
  } catch (e) {
    if (String(e.message) === "BUDGET" || /discord 429/.test(e.message)) return { layout2: ["continua…", ...log] };
    throw e;
  }
}

/* ---------- arrumação v3: volta a separar em categorias (como antes), sem misturar ---------- */
export async function layoutV3(env) {
  if (await env.TT_KV.get("mm_layout_v3")) return { layout3: "já feito" };
  let budget = 30; const log = [];
  const call = async (...a) => { if (budget-- <= 0) throw new Error("BUDGET"); await new Promise(r => setTimeout(r, 350)); return api(env, ...a); };
  try {
    const ch = await call(`/guilds/${GUILD}/channels`);
    const C = re => ch.find(c => c.type === 4 && re.test(c.name));
    const FA = re => ch.filter(c => c.type !== 4 && re.test(c.name));
    const ensure = async (name, re) => {
      let c = C(re);
      if (!c) { c = await call(`/guilds/${GUILD}/channels`, "POST", { name, type: 4 }); ch.push(c); log.push("+ " + name); }
      else if (c.name !== name) { await call(`/channels/${c.id}`, "PATCH", { name }); c.name = name; log.push(name); }
      return c;
    };
    const move = async (c, cat) => { if (c.parent_id !== cat.id) { await call(`/guilds/${GUILD}/channels`, "PATCH", [{ id: c.id, parent_id: cat.id, lock_permissions: false }]); c.parent_id = cat.id; log.push("→ " + c.name); } };

    const stats = C(/SERVER STATS/i), info = C(/SERVER INFO/i), voice = C(/◈ VOICE/i), arch = C(/ARQUIVO/i);
    const general = await ensure("◈ GENERAL", /COMMUNITY|◈ GENERAL/i);
    const important = await ensure("◈ IMPORTANT", /◈ IMPORTANT/i);
    const socials = await ensure("◈ SOCIALS", /◈ SOCIALS/i);
    const editing = await ensure("◈ EDITING", /◈ EDITING/i);
    const resources = await ensure("◈ RESOURCES", /◈ RESOURCES/i);

    const plan = [[important, [/level-ups/, /・support/]], [socials, [/・socials/, /new-videos/, /legends/]],
                  [general, [/global-chat/, /chat-br/, /・media/, /server-logs/]], [editing, [/your-edits/, /edit-battles/]],
                  [resources, [/useful-links/, /sfx-audio/]]];
    const pos = [];
    for (const [cat, list] of plan) {
      const chans = list.flatMap(re => FA(re)).filter(c => c.parent_id !== arch?.id || /socials/.test(c.name));
      for (const c of chans) await move(c, cat);
      chans.forEach((c, i) => pos.push({ id: c.id, position: i }));
    }
    [stats, info, important, socials, general, editing, resources, voice, arch].filter(Boolean).forEach((c, i) => pos.push({ id: c.id, position: i }));
    await call(`/guilds/${GUILD}/channels`, "PATCH", pos);
    await env.TT_KV.put("mm_layout_v3", new Date().toISOString());
    return { layout3: log };
  } catch (e) {
    if (String(e.message) === "BUDGET" || /discord 429/.test(e.message)) return { layout3: ["continua…", ...log] };
    throw e;
  }
}

/* ---------- nomes das categorias no estilo "emoji | Nome" ---------- */
const CAT_NAMES = [[/SERVER INFO|Server Info/i, "📌 | Server Info"], [/IMPORTANT/i, "⭐ | Important"], [/SOCIALS/i, "🌐 | Socials"],
  [/◈ GENERAL|\| General/i, "💬 | General"], [/◈ EDITING|\| Editing/i, "🎬 | Editing"], [/RESOURCES/i, "📦 | Resources"],
  [/◈ VOICE|\| Voice/i, "🔊 | Voice Channels"], [/ARQUIVO/i, "🗄️ | Arquivo"]];
export async function catNames(env) {
  if (await env.TT_KV.get("mm_catnames_v1")) return {};
  const cats = (await api(env, `/guilds/${GUILD}/channels`)).filter(c => c.type === 4);
  const log = [];
  try {
    for (const [re, name] of CAT_NAMES) {
      const c = cats.find(x => re.test(x.name));
      if (c && c.name !== name) { await api(env, `/channels/${c.id}`, "PATCH", { name }); log.push(name); await new Promise(r => setTimeout(r, 400)); }
    }
  } catch (e) { if (/discord 429/.test(e.message)) return { cats: ["continua…", ...log] }; throw e; }
  await env.TT_KV.put("mm_catnames_v1", "1");
  return { cats: log };
}

/* ---------- canais de voz: meio termo com o Lofix (nomes "Zone" + limite de pessoas) ---------- */
const VOICE_PLAN = [[/・Staff/, "🔒・Staff", 0], [/Lounge|Voice Call #1|Voice Call$/, "📞・Voice Call", 10],
  [/Edit Room|Editing Zone #1/, "✇・Editing Zone #1", 10], [/Editing Zone #2/, "✇・Editing Zone #2", 10],
  [/Game Room|Gaming Zone/, "🎮・Gaming Zone", 5], [/Cinema|Movie Zone/, "🎥・Movie Zone", 10]];
export async function voiceV5(env) {
  if (await env.TT_KV.get("mm_voice_v5")) return {};
  const ch = await api(env, `/guilds/${GUILD}/channels`);
  const voice = ch.find(c => c.type === 4 && /Voice/i.test(c.name));
  if (!voice) return { voice: "sem categoria" };
  const log = [], pos = [];
  try {
    for (const [re, name, limit] of VOICE_PLAN) {
      const c = ch.find(x => x.type === 2 && re.test(x.name)); if (!c) continue;
      if (c.parent_id !== voice.id) {                                   // Editing Zone #2 volta do arquivo, com as permissões da categoria
        await api(env, `/guilds/${GUILD}/channels`, "PATCH", [{ id: c.id, parent_id: voice.id, lock_permissions: true }]); log.push("→ " + name);
      }
      const patch = {};
      if (c.name !== name) patch.name = name;
      if ((c.user_limit || 0) !== limit) patch.user_limit = limit;
      if (Object.keys(patch).length) { await api(env, `/channels/${c.id}`, "PATCH", patch); log.push(name); await new Promise(r => setTimeout(r, 400)); }
      pos.push({ id: c.id, position: pos.length });
    }
    await api(env, `/guilds/${GUILD}/channels`, "PATCH", pos);
  } catch (e) { if (/discord 429/.test(e.message)) return { voice: ["continua…", ...log] }; throw e; }
  await env.TT_KV.put("mm_voice_v5", "1");
  return { voice: log };
}

/* ---------- v6: pergunta no onboarding "tem redes sociais?" → cargo 🤝 Creator → vê o suporte de parcerias ---------- */
const snow = (k = 0) => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(k));
export async function onboardV6(env) {
  if (await env.TT_KV.get("mm_onboard_v6")) return {};
  const log = [];
  const ch = await api(env, `/guilds/${GUILD}/channels`);
  const roles = await api(env, `/guilds/${GUILD}/roles`);
  const C = re => ch.find(c => c.type === 4 && re.test(c.name));
  const F = re => ch.find(c => c.type !== 4 && re.test(c.name));
  const support = F(/・support/), verify = F(/creator-verify/), chat = F(/global-chat/);
  if (!support || !verify) throw new Error("canais faltando");

  // 1) cargo
  let cr = roles.find(r => r.name === "🤝 Creator");
  if (!cr) { cr = await api(env, `/guilds/${GUILD}/roles`, "POST", { name: "🤝 Creator", color: 0xD9A900, hoist: false, mentionable: false, permissions: "0" }); log.push("+ cargo Creator"); }

  // 2) categorias: ✅ | Verify (logo abaixo do stats) e 🎫 | Support (logo abaixo do Server Info)
  const mkCat = async (name, re) => { let c = C(re); if (!c) { c = await api(env, `/guilds/${GUILD}/channels`, "POST", { name, type: 4 }); ch.push(c); log.push("+ " + name); } return c; };
  const vCat = await mkCat("✅ | Verify", /\| Verify$/);
  const sCat = await mkCat("🎫 | Support", /\| Support$/);
  for (const [c, cat] of [[verify, vCat], [support, sCat]]) if (c.parent_id !== cat.id) {
    await api(env, `/guilds/${GUILD}/channels`, "PATCH", [{ id: c.id, parent_id: cat.id, lock_permissions: false }]); c.parent_id = cat.id; log.push("→ " + c.name);
  }

  // 3) onboarding: tira o support dos canais padrão e adiciona a pergunta
  const ob = await api(env, `/guilds/${GUILD}/onboarding`);
  const Q = "Você tem redes sociais? · Do you create content?";
  const hidden = c => { const o = (c && c.permission_overwrites || []).find(o => o.id === GUILD); return !!o && (BigInt(o.deny) & 1024n) !== 0n; };
  const byId = Object.fromEntries(ch.map(c => [c.id, c]));
  const publicId = id => byId[id] && !hidden(byId[id]) && !(byId[id].parent_id && hidden(byId[byId[id].parent_id]) && !(byId[id].permission_overwrites || []).some(o => o.id === GUILD && BigInt(o.allow) & 1024n));
  const ids = new Set(ch.map(c => c.id));                                   // tira canais que não existem mais (ex.: plugins)
  const prompts = (ob.prompts || []).map(p => ({ ...p, options: p.options.map(o => ({ ...o, channel_ids: (o.channel_ids || []).filter(id => ids.has(id)) })) }));
  if (!prompts.some(p => p.title === Q)) {
    prompts.unshift({ id: snow(1), type: 0, title: Q, single_select: true, required: false, in_onboarding: true, options: [
      { id: snow(2), title: "Sim, tenho YouTube/TikTok/Instagram", description: "Libera o suporte para parcerias", emoji: { name: "🎬" }, role_ids: [cr.id], channel_ids: [] },
      { id: snow(3), title: "Não, vim pra curtir a comunidade", description: "Chat, memes, calls e edits", emoji: { name: "🍿" }, role_ids: [], channel_ids: chat ? [chat.id] : [] }] });
  }
  await api(env, `/guilds/${GUILD}/onboarding`, "PUT", { prompts, enabled: ob.enabled, mode: ob.mode,
    default_channel_ids: (ob.default_channel_ids || []).filter(id => id !== support.id && publicId(id)) });
  log.push("onboarding");

  // 4) support: só 🤝 Creator, staff e bots veem
  const mods = roles.filter(r => /ADM|Moderador/i.test(r.name)).map(r => r.id);
  const bots = (await api(env, `/guilds/${GUILD}/members?limit=1000`)).filter(m => m.user.bot).map(m => m.user.id);
  const V = 1024n | 2048n | 16384n | 65536n;                                 // ver, enviar, embed, histórico
  const ow = [{ id: GUILD, type: 0, allow: "0", deny: "1024" },
    ...[cr.id, ...mods].map(id => ({ id, type: 0, allow: String(V), deny: "0" })),
    ...bots.map(id => ({ id, type: 1, allow: String(V), deny: "0" }))];
  await api(env, `/channels/${support.id}`, "PATCH", { permission_overwrites: ow });
  await api(env, `/channels/${sCat.id}`, "PATCH", { permission_overwrites: ow.filter(o => o.type === 0) });
  log.push("support privado");

  // 5) ordem: stats, verify, info, support, resto
  const cats = ch.filter(c => c.type === 4).sort((a, b) => a.position - b.position);
  const head = [C(/SERVER STATS/i), vCat, C(/Server Info/i), sCat].filter(Boolean);
  const order = [...head, ...cats.filter(c => !head.includes(c))];
  await api(env, `/guilds/${GUILD}/channels`, "PATCH", order.map((c, i) => ({ id: c.id, position: i })));
  await env.TT_KV.put("mm_onboard_v6", "1");
  return { onboard: log };
}

/* ---------- v7: tutorials e overlays voltam do arquivo pro 📦 | Resources ---------- */
export async function restoreV7(env) {
  if (await env.TT_KV.get("mm_restore_v7")) return {};
  const ch = await api(env, `/guilds/${GUILD}/channels`);
  const res = ch.find(c => c.type === 4 && /Resources/i.test(c.name));
  if (!res) return { restore: "sem Resources" };
  const log = [];
  for (const re of [/・tutorials/, /・overlays/]) {
    const c = ch.find(x => x.type !== 4 && re.test(x.name));
    if (c && c.parent_id !== res.id) {   // lock_permissions: pega as permissões públicas do Resources
      await api(env, `/guilds/${GUILD}/channels`, "PATCH", [{ id: c.id, parent_id: res.id, lock_permissions: true }]); log.push("→ " + c.name);
    }
  }
  const kids = ["useful-links", "sfx-audio", "tutorials", "overlays"].map(n => ch.find(c => c.type !== 4 && c.name.includes(n))).filter(Boolean);
  await api(env, `/guilds/${GUILD}/channels`, "PATCH", kids.map((c, i) => ({ id: c.id, position: i })));
  await env.TT_KV.put("mm_restore_v7", "1");
  return { restore: log };
}
