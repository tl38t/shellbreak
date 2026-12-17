/* e2e suite: 「太阳星环暗物质档」——2026-12-04 玩家报「暗物质生产不生效」的回归锁。
 *
 * 背景（玩家截图 40 级环 + 恒星锻炉已开 + 档位已启动，暗物质几乎不动）：
 *   ① RING_DARK 是与环等级无关的固定 0.01/s ⇒ 从 1 级升到 40 级速率一动都不动，
 *      玩家「升了级却毫无变化」的体感就来自这里。用户拍板「要跟等级走」。
 *   ② 暗物质档的 θ 门是**整拍判定**（θ ≥ 200 才产），扣料却按 dt 走 ⇒ 产量由拍长决定：
 *      同样 600 游戏秒、θ=300，dt=1 产 0.07、dt=60 产 3.00（43 倍），离线补算 dt=8 白送。
 *   ③ rates 的 θ 行只加自产、不报暗物质档扣掉的 200/s ⇒ 面板写「θ 不增不减」，
 *      实际 θ 在狂掉（玩家只看到数字无声消失）。渲染层还会把 |r|<0.005 的行整条藏掉。
 *   ④ 暗物质显示门只挂 deep_space，而恒星锻炉造价含 30 暗物质、暗物质又只有探针
 *      （需 deep_space）与锻炉档两条源 ⇒ 先点《恒星冶炼》的玩家看不到也拿不到。
 *
 * 【本套件锁什么】全是行为断言：
 *   ① 产率随环等级线性（1 / 10 / 40 级）；
 *   ② 与 dt 无关（θ=充足时 dt=1/8/60 三档产量一致）；
 *   ③ θ 不足一整秒时按「可支撑时长」结算，不再整拍丢失；
 *   ④ rates 的 θ 行在档位运行时含 −RING_THETA（面板不再撒谎）；
 *   ⑤ 恒星冶炼（未学深空探索）时暗物质可见；
 *   ⑥ 结构判据：UI 运行态文案的判据必须走 economy.solarRingDarkFlowing（剥注释后正则）。
 *
 * ⚠️ 数值一律从 CFG 现取，不硬编码 —— 标定（RING_DARK / RING_THETA）是用户的旋钮。
 *    语义断言（跟等级、dt 无关、面板必须报扣料）是设计，不许迁就现状改。 */

import fs from 'node:fs';
import path from 'node:path';

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

export function run({ SB, check, noop, ROOT }) {
  console.log('\n=== 太阳星环暗物质档（2026-12-04：跟随等级 / dt 无关 / 面板不撒谎）===');

  const CFG = SB.CFG;
  const PER_LVL = CFG.RING_DARK;                 // 每级每秒
  const HYDRO_NEED = CFG.RING_HYDRO;             // 100
  const THETA_NEED = CFG.RING_THETA;             // 200
  const near = (a, b, eps) => Math.abs(a - b) < (eps === undefined ? 1e-6 : eps);
  const f4 = v => (typeof v === 'number' ? v.toFixed(4) : String(v));

  /* 夹具：蒸馏塔 300 座 ⇒ 300 热液/秒（远超 100）；暖石管够；压舱仓 500 级把暗物质上限抬到
   * 5000+，避免封顶把断言吃掉（这个世界里默认上限只有 10，测 600 秒会立刻打满）。 */
  function mk(o) {
    o = o || {};
    const s = SB.state.freshRun(false);
    s.lvl.hydroturbine = 300;
    s.res.warmstone = 1e9;
    s.lvl.solar_ring = o.ring == null ? 40 : o.ring;
    s.upgrades.upg_stellar_forge = true;
    s.solarRingOn = o.on !== false;
    s.res.thetaMetal = o.theta == null ? 1e6 : o.theta;
    s.lvl.ballast = 500;
    return s;
  }
  const hf = s => SB.economy.hydroAlloc(s, 1);

  /* ---------------- ① 产率随等级 ---------------- */
  for (const ring of [1, 10, 40]) {
    const s = mk({ ring });
    const r = SB.economy.solarRingDarkRate(s, hf(s));
    check('暗物质产率随环等级线性（' + ring + ' 级 ⇒ ' + f4(PER_LVL * ring) + '/s）',
      near(r, PER_LVL * ring), 'got=' + f4(r));
  }

  /* ---------------- ② 与 dt 无关（θ 充足）---------------- */
  {
    const total = 600;
    const run = (chunk) => {
      const s = mk({ theta: 1e6 });
      const n = Math.round(total / chunk);
      for (let i = 0; i < n; i++) SB.economy.tick(s, chunk, noop);
      return s.res.darkmatter;
    };
    const a = run(1), b = run(8), c = run(60);
    check('θ 充足时暗物质产量与拍长无关（dt=1 / 8 / 60 三档一致）',
      near(a, b, 1e-4) && near(a, c, 1e-4),
      'dt1=' + f4(a) + ' dt8=' + f4(b) + ' dt60=' + f4(c));
    const want = SB.economy.solarRingDarkRate(mk({ theta: 1e6 }), hf(mk({ theta: 1e6 }))) * total;
    check('总量 === 速率 × 600s（' + f4(want) + '）', near(a, want, 1e-3), 'got=' + f4(a));
  }

  /* ---------------- ③ θ 不足一整秒：按可支撑时长结算 ---------------- */
  {
    const theta = THETA_NEED * 0.75;   // 只够烧 0.75 秒
    const s = mk({ theta });
    const rate = SB.economy.solarRingDarkRate(s, hf(s));
    SB.economy.tick(s, 1, noop);
    check('θ 不足一整秒时仍产出（0.75 秒的量，不再整拍丢失）',
      near(s.res.darkmatter, rate * 0.75, 1e-6), 'got=' + f4(s.res.darkmatter) + ' want=' + f4(rate * 0.75));
    check('尾秒 θ 恰好烧到 0（不扣成负数）', s.res.thetaMetal >= -1e-9 && s.res.thetaMetal < 1e-6,
      'theta=' + f4(s.res.thetaMetal));

    const s2 = mk({ theta });
    SB.economy.tick(s2, 60, noop);     // 一整分钟一拍
    check('同一份额的 θ，单拍 60 秒与逐秒产量相同（dt 无关的第二处）',
      near(s2.res.darkmatter, rate * 0.75, 1e-6), 'got=' + f4(s2.res.darkmatter));
  }

  /* ---------------- ④ rates 的 θ 行必须报扣料 ---------------- */
  {
    const s = mk({ theta: 1e6 });
    const r = SB.economy.rates(s);
    check('档位运行时 θ 行 === −RING_THETA（面板不许写「不增不减」）',
      near(r.thetaMetal, -THETA_NEED, 1e-6), 'got=' + f4(r.thetaMetal));
    const parts = (SB.economyRateParts && SB.economyRateParts.rateParts)
      ? (SB.economyRateParts.rateParts(s).parts.thetaMetal || []) : [];
    check('θ 分项里有「恒星锻炉·暗物质档」负项（玩家能点开看清 200 是怎么掉的）',
      parts.some(p => String(p.l).indexOf('锻炉') >= 0 && p.v < 0),
      parts.map(p => p.l + '=' + f4(p.v)).join(' | '));

    const sOff = mk({ on: false });
    check('开关关闭时 θ 行回到自产（不含 −RING_THETA）',
      SB.economy.rates(sOff).thetaMetal > 0, 'got=' + f4(SB.economy.rates(sOff).thetaMetal));

    const sDry = mk({ theta: 0 });
    check('θ 烧空时 θ 行回到自产、暗物质停',
      SB.economy.rates(sDry).thetaMetal > 0 &&
      SB.economy.solarRingDarkRate(sDry, hf(sDry)) === 0);
  }

  /* ---------------- ⑤ 可见性：恒星冶炼也算数 ---------------- */
  {
    const s = SB.state.freshRun(false);
    s.techs.stellar_smelting = true;
    check('只学了《恒星冶炼》⇒ 暗物质行可见（否则「看不到 ⇒ 买不起锻炉」是死锁）',
      SB.economy.resUnlocked(s, 'darkmatter') === true);

    const t = SB.state.freshRun(false);
    check('两样都没学 ⇒ 仍隐藏',
      SB.economy.resUnlocked(t, 'darkmatter') === false);

    const u = SB.state.freshRun(false);
    u.techs.deep_space = true;
    check('只学《深空探索》⇒ 可见（原路径未破）',
      SB.economy.resUnlocked(u, 'darkmatter') === true);
  }

  /* ---------------- ⑥ 结构：UI 运行态的判据与引擎同源 ---------------- */
  {
    const uiSrc = stripComments(fs.readFileSync(path.join(ROOT, 'src/ui/render-pane-village.js'), 'utf8'));
    check('巢穴卡片运行态走 economy.solarRingDarkFlowing（不许自己比库存）',
      /SB\.economy\.solarRingDarkFlowing\(s, _ringHF\)/.test(uiSrc), 'render-pane-village ring-state');
    check('运行态文案带 ring-state 类（视图层可定位、可断言）',
      /ring-state is-run/.test(uiSrc) && /ring-state is-lack/.test(uiSrc), 'ring-state classes');
  }
}
