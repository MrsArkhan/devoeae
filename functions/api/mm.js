// POST /api/mm   → Interactions Endpoint do Master Mind (botões e formulário das batalhas)
// GET  /api/mm   → checagem periódica (GitHub Actions): anuncia vencedores das batalhas encerradas
import { verify, handle, tick, bumpTick, statsTick, layoutOnce, layoutV2, layoutV3, catNames, voiceV5, onboardV6, restoreV7 } from "../_mm.js";

export async function onRequestPost(ctx) {
  const body = await ctx.request.text();
  if (!(await verify(ctx.request, body))) return new Response("bad signature", { status: 401 });
  return handle(ctx.env, JSON.parse(body), ctx);
}

export async function onRequestGet(ctx) {
  const r = {};
  try { Object.assign(r, await tick(ctx.env)); } catch (e) { r.battles = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await bumpTick(ctx.env)); } catch (e) { r.bump = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await layoutOnce(ctx.env)); } catch (e) { r.layout = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await layoutV2(ctx.env)); } catch (e) { r.layout2 = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await layoutV3(ctx.env)); } catch (e) { r.layout3 = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await catNames(ctx.env)); } catch (e) { r.cats = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await voiceV5(ctx.env)); } catch (e) { r.voice = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await onboardV6(ctx.env)); } catch (e) { r.onboard = String(e.message || e).slice(0, 400); }
  try { Object.assign(r, await restoreV7(ctx.env)); } catch (e) { r.restore = String(e.message || e).slice(0, 300); }
  try { Object.assign(r, await statsTick(ctx.env)); } catch (e) { r.stats = String(e.message || e).slice(0, 300); }
  return new Response(JSON.stringify(r), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
