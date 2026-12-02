// POST /api/mm-setup {token}  → guarda o token do Master Mind no KV.
// Só aceita um token que o próprio Discord confirma ser do bot Master Mind (APP_ID). Depois posta o painel uma vez.
import { APP_ID, GUILD, BATTLE_CH, COMMANDS, api, panel, setupLevelRoles } from "../_mm.js";

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: {
  "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" } });

export async function onRequestPost(ctx) {
  let b = {}; try { b = JSON.parse(await ctx.request.text()); } catch (_) {}
  const env = ctx.env;
  if (b.token) {
    const r = await fetch("https://discord.com/api/v10/users/@me", { headers: { authorization: "Bot " + b.token } });
    const me = r.ok ? await r.json() : null;
    if (!me || !me.bot || me.id !== APP_ID) return json({ ok: false, why: "token inválido" }, 403);
    await env.TT_KV.put("mm_token", b.token);
  }
  if (!(await env.TT_KV.get("mm_token"))) return json({ ok: false, why: "sem token" }, 400);
  try { await api(env, `/applications/${APP_ID}/guilds/${GUILD}/commands`, "PUT", COMMANDS); } catch (_) {}
  if (b.reposition) { try { return json({ ok: true, roles: await setupLevelRoles(env, true) }); } catch (e) { return json({ ok: false, why: String(e.message || e).slice(0, 300) }); } }
  if (b.roles && !(await env.TT_KV.get("mm_level_roles"))) {      // uma vez só
    try { return json({ ok: true, roles: await setupLevelRoles(env) }); } catch (e) { return json({ ok: false, why: String(e.message || e).slice(0, 300) }); }
  }
  let posted = null;
  if (!(await env.TT_KV.get("mm_panel"))) {
    try { const m = await api(env, `/channels/${BATTLE_CH}/messages`, "POST", panel()); await env.TT_KV.put("mm_panel", m.id); posted = m.id; }
    catch (e) { return json({ ok: true, saved: true, panel: false, why: String(e.message || e).slice(0, 300) }); }
  }
  return json({ ok: true, saved: !!b.token, panel: posted || (await env.TT_KV.get("mm_panel")) });
}

export async function onRequestOptions() {
  return new Response(null, { headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type" } });
}
