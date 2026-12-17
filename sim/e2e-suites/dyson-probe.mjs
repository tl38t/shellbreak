/* e2e suite: 「戴森竣工后探针仍可发 / 帆与节点仍停」——2026-12-04 玩家反馈的回归锁。
 *
 * 背景：2026-11-21 上了「戴森双达标 ⇒ 三座发射场自动全停」（玩家反馈 A），判据是
 *   `economy.dysonFull(s)`，落在**五处**：tick 2f / rates / hydroAlloc(europaL) /
 *   launchStatus / UI 发射场行。
 *   2026-11-23 加 ERA11 探针模式时，玩家拍板「戴森球造好之后还能不能发射」⇒ 能，探针
 *   是竣工停机门的**唯一例外**。但实装只在 tick / rates / launchStatus / UI 四处加了例外，
 *   漏了 hydroAlloc 的 europaL ⇒ 竣工后 europaRate 恒 0 ⇒ tick 2f 的满供门恒假。
 *   症状（2026-12-04 玩家实测）：竣工后切探针模式，面板写着「1 级 ÷ 600s」却永远不出一枚，
 *   探针不出 ⇒ 暗物质链断 ⇒ ERA11/12 卡死。上游四处例外形同虚设。
 *
 * 【本套件要锁什么】不是「函数存在」，是**竣工态下真跑 tick 的行为**：
 *   ① 竣工 + 探针模式（已学《深空探索》）⇒ 按 600s 节律真的发探针、真扣三样料；
 *   ② 竣工 + 帆/节点模式 ⇒ 一枚不发、一分料不扣、rates 三速率全 0；
 *   ③ 竣工 + launchMode='probe' 但**没学**《深空探索》（改档）⇒ 仍按停机走；
 *   ④ 竣工 + 探针 + 缺铀 ⇒ 缺料徽标照常工作（launchStatus 返回 uranium，不再无条件 null）；
 *   ⑤ 五处同源的结构判据：hydroAlloc 的 europaL 必须带探针例外（就是这次漏的那一处）；
 *   ⑥ UI 读数出口（renderParts.launchInfo）必须按模式读槽位 —— 2026-12-04 同批反馈里
 *      「探针进度条恒 0%、没有倒计时」的现场。
 *
 * ⚠️ 数值（600s / 4 热液 / 10000 铀每枚）来自 CFG/UNIT，改配置时这里跟着改；
 *    但**语义断言**（谁停谁不停）是玩家拍板的设计，不许为了好看改期望。 */

import fs from 'node:fs';
import path from 'node:path';

/* 粗剥注释（与本项目其他静态判据同款）：这几个文件里到处是「探针模式是唯一例外」
 * 这类注记，不剥就会把注释判成代码 —— 静态 grep 假警报同样算 bug。 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

export function run({ SB, check, noop, ROOT }) {
  console.log('\n=== 戴森竣工后：探针仍可发 / 帆与节点仍停（2026-12-04）===');

  const fr = () => SB.state.freshRun(false);
  const near = (a, b, eps) => Math.abs(a - b) < (eps === undefined ? 1e-6 : eps);
  const f3 = v => (typeof v === 'number' ? (Math.abs(v) < 1e-9 ? '0' : v.toFixed(4)) : String(v));

  /* 竣工稳态夹具：帆 20000 / 节点 2000（双超上限 ⇒ pct=1）、三座发射场各 1 级、
   * 原料充足、热液能供得上。dysonDone / dysonPopupSeen 预置 = 只测「竣工之后」的稳态，
   * 不掺 2g 的弹窗与成就记账（那是 era10-content ⑦ 的活）。 */
  const full = (mode, extraTechs) => {
    const s = fr();
    s.lvl.hydroturbine = 20; s.res.warmstone = 1e6;   // 供上热液能（发射场最低优先级，取剩流）
    s.lvl.europa_launch = 1;
    s.res.uranium = 1e6; s.res.strongProp = 1e6;
    s.res.thinafilm = 1e6; s.res.tiplate = 1e6;
    s.sunSails = 20000; s.dysonNodes = 2000;
    s.dysonDone = true; s.dysonPopupSeen = true;
    s.launchMode = mode;
    (extraTechs || []).forEach(id => { s.techs[id] = true; });
    return s;
  };
  const PROBE_TECH = ['deep_space'];

  /* ---------------- ① 竣工 + 探针模式：照常发射、照常扣料 ---------------- */
  {
    const s = full('probe', PROBE_TECH);
    /* 一整个周期（600s）走一拍：节律 600 ⇒ 恰好 1 枚。
     * 用 dt=600 而不是 600 次 dt=1，是为了**同时**验证「竣工门不再挡在周期累加之前」——
     * 若 2f 整段被 skip，_padProc 停在 0，这一拍发不出任何东西。 */
    SB.economy.tick(s, 600, noop);
    check('竣工 + 探针模式：600 秒发 1 枚探针（探针是竣工停机门的唯一例外）',
      s.probes === 1,
      'probes=' + s.probes);
    check('竣工 + 探针模式：帆与节点一枚不加（探针不混进戴森库存）',
      s.sunSails === 20000 && s.dysonNodes === 2000,
      'sails=' + s.sunSails + ' nodes=' + s.dysonNodes);
    check('竣工 + 探针模式：三样料真扣（铀 10000 / 引擎 6000 / 薄膜 6000 每枚）',
      near(1e6 - s.res.uranium, 10000, 1e-3) &&
      near(1e6 - s.res.strongProp, 6000, 1e-3) &&
      near(1e6 - s.res.thinafilm, 6000, 1e-3),
      '铀Δ=' + f3(1e6 - s.res.uranium) + ' 引擎Δ=' + f3(1e6 - s.res.strongProp) +
      ' 薄膜Δ=' + f3(1e6 - s.res.thinafilm));
    check('竣工 + 探针模式：探针持续产暗物质（已在轨的按枚累加，不随模式切换停）',
      (s.res.darkmatter || 0) > 0,
      'darkmatter=' + f3(s.res.darkmatter || 0));

    /* 面板同源：rates 的探针档必须有速率，帆/节点档必须为 0。
     * 这条单独跑一次 rates（s 已经被上一拍扣过料，但 1 秒口径仍够发）。 */
    SB.economy.tick(s, 1, noop);
    const r = SB.economy.rates(s);
    check('竣工 + 探针模式：rates 探针 1/600 每秒，帆/节点速率为 0（面板 !== 结算就是撒谎）',
      near(r.probeRate, 1 / 600, 1e-9) && near(r.sunSailRate, 0) && near(r.dysonNodeRate, 0),
      'probe=' + f3(r.probeRate) + ' sail=' + f3(r.sunSailRate) + ' node=' + f3(r.dysonNodeRate));

    /* hydroAlloc 就是这次漏掉的第五处：竣工 + 探针必须拿到 4/级 的热液流，
     * 否则 tick 的 `europaRate >= need` 恒假，上面那条行为断言在真实主循环里永远不成立
     * （本套件用 dt=600 单拍时，s._hydroFlow 也是 tick 内刚算的，同样会露假）。 */
    const flow = SB.economy.hydroAlloc(s, 1);
    check('竣工 + 探针模式：hydroAlloc 仍给发射场分热液流（europaRate = 1 级 × 4）',
      !!flow && near(flow.europaRate, 4, 1e-6),
      'europaRate=' + f3(flow && flow.europaRate));
  }

  /* ---------------- ② 竣工 + 帆 / 节点：仍旧全停 ---------------- */
  {
    const sSail = full('sail');
    SB.economy.tick(sSail, 600, noop);
    check('竣工 + 帆模式：600 秒一枚不发、铀一分不扣（停机纪律没被探针例外带坏）',
      sSail.sunSails === 20000 && sSail.res.uranium === 1e6,
      'sails=' + sSail.sunSails + ' U=' + sSail.res.uranium);

    const sNode = full('node', ['adiabatic']);
    SB.economy.tick(sNode, 600, noop);
    check('竣工 + 节点模式：600 秒一个节点不发、钛板一分不扣',
      sNode.dysonNodes === 2000 && sNode.res.tiplate === 1e6,
      'nodes=' + sNode.dysonNodes + ' 钛板=' + sNode.res.tiplate);

    const r = SB.economy.rates(sNode);
    check('竣工 + 节点模式：rates 三速率全 0（含探针档）',
      near(r.probeRate, 0) && near(r.sunSailRate, 0) && near(r.dysonNodeRate, 0),
      'probe=' + f3(r.probeRate) + ' sail=' + f3(r.sunSailRate) + ' node=' + f3(r.dysonNodeRate));

    const flow = SB.economy.hydroAlloc(sSail, 1);
    check('竣工 + 帆模式：hydroAlloc 的 europaL 归零（不占热液流）',
      !!flow && near(flow.europaRate, 0),
      'europaRate=' + f3(flow && flow.europaRate));
  }

  /* ---------------- ③ 科技门：launchMode 被写坏也不能凭空产探针 ---------------- */
  {
    const s = full('probe');                    // 故意不学 deep_space
    SB.economy.tick(s, 600, noop);
    check('竣工 + launchMode=probe 但没学《深空探索》（改档）：一枚不发、料不扣',
      (s.probes || 0) === 0 && s.res.uranium === 1e6,
      'probes=' + (s.probes || 0) + ' U=' + s.res.uranium);
    check('没学科技时 launchProbeMode 恒假、launchModeOf 归一到 sail',
      SB.economy.launchProbeMode(s) === false && SB.economy.launchModeOf(s) === 'sail',
      'probe=' + SB.economy.launchProbeMode(s) + ' mode=' + SB.economy.launchModeOf(s));
  }

  /* ---------------- ④ 竣工 + 探针：缺料徽标照常工作 ---------------- */
  {
    const s = full('probe', PROBE_TECH);
    s.res.uranium = 0;                           // 断铀
    const st = SB.economy.launchStatus(s, 'europa_launch');
    check('竣工 + 探针 + 缺铀：launchStatus 报 uranium（不再因竣工而无条件 null）',
      !!st && st.lack === 'uranium',
      st ? ('lack=' + st.lack + ' ratio=' + f3(st.ratio)) : 'null');

    const sStop = full('sail');
    check('竣工 + 帆模式：launchStatus 仍返回 null（停机不是缺料，别弹红字）',
      SB.economy.launchStatus(sStop, 'europa_launch') === null,
      'status=' + JSON.stringify(SB.economy.launchStatus(sStop, 'europa_launch')));
  }

  /* ---------------- ⑤ UI 读数出口：探针模式必须读 probe 槽 ---------------- */
  {
    /* 2026-12-04 同一批玩家反馈的第二半：进度条只按「节点/帆」两档读计时余数，
     * 探针余数存在第三格 ⇒ 600 秒里进度恒 0%（切换前跑过帆还会冻结在假值上）。
     * 判据走生产函数 renderParts.launchInfo（不在这里复制一份算式）。 */
    const LI = SB.ui && SB.ui.renderParts && SB.ui.renderParts.launchInfo;
    const s = full('probe', PROBE_TECH);
    s.probes = 3;
    SB.economy.tick(s, 300, noop);
    const info = LI ? LI(s, 'europa_launch') : null;
    check('UI launchInfo：探针模式读 probe 槽（600s 周期走到一半 ⇒ 50%，不是 0%）',
      !!info && info.mode === 'probe' && info.cycle === 600 && info.pct === 50 &&
      info.count === 3 && info.stopped === false,
      info ? ('mode=' + info.mode + ' pct=' + info.pct + ' count=' + info.count +
        ' stopped=' + info.stopped) : 'launchInfo 缺失');
    const sStop = full('sail');
    const infoStop = LI ? LI(sStop, 'europa_launch') : null;
    check('UI launchInfo：竣工 + 帆 ⇒ stopped=true 且进度归零（倒计时不能永远冻在某个秒数）',
      !!infoStop && infoStop.stopped === true && infoStop.pct === 0,
      infoStop ? ('stopped=' + infoStop.stopped + ' pct=' + infoStop.pct) : 'launchInfo 缺失');
  }

  /* ---------------- ⑥ 结构判据：五处同源，hydroAlloc 那处就是漏过的 ---------------- */
  {
    const tickSrc = stripComments(fs.readFileSync(path.join(ROOT, 'src/economy-tick.js'), 'utf8'));
    const rateSrc = stripComments(fs.readFileSync(path.join(ROOT, 'src/economy-rates.js'), 'utf8'));
    const econSrc = stripComments(fs.readFileSync(path.join(ROOT, 'src/economy.js'), 'utf8'));
    const uiSrc = stripComments(fs.readFileSync(path.join(ROOT, 'src/ui/render-pane-village.js'), 'utf8'));

    check('economy-tick 2f 的停机门带探针例外（!_dysonFull || _probeMode）',
      /if \(_el > 0 && \(!_dysonFull \|\| _probeMode\)\)/.test(tickSrc),
      'tick 2f gate');
    check('economy-rates 的 _elRunR2 带探针例外（_elStopR && !_probeR）',
      /_elRunR2 = \(_elStopR && !_probeR\) \? 0 : _elR/.test(rateSrc),
      'rates launch rows');
    /* ⚠️ 这一行是 2026-12-04 修的 bug 本体：漏了它，上游四处例外全部形同虚设
     *   （europaRate 恒 0 ⇒ tick 满供门恒假）。e2e 里断言的是**全文含这行**，不是「含 launchProbeMode」。 */
    check('economy.hydroAlloc 的 europaL 带探针例外（2026-12-04 漏掉的那一处）',
      /europaL = \(dysonFull\(s\) && !launchProbeMode\(s\)\) \? 0 : launchRunLvl\(s\)/.test(econSrc),
      'hydroAlloc europaL');
    check('economy.launchStatus 的竣工早退带探针例外（缺料提示不许静默）',
      /if \(dysonFull\(s\) && !launchProbeMode\(s\)\) return null;/.test(econSrc),
      'launchStatus early return');
    check('UI 发射场行的停机徽标带探针例外（否则「已竣工·自动停机」与耗料清单二选一撒谎）',
      /if \(_lpStopped && SB\.economy\.launchProbeMode && SB\.economy\.launchProbeMode\(s\)\) _lpStopped = false;/.test(uiSrc),
      'render-pane-village _lpStopped');
  }
}
