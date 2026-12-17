/* 天壳 / SHELLBREAK — 跨周目商店自动升级器
 *
 * 买了树上的 perk 节点（轮回自转 / 星屑自转）后拨开开关，
 * 按配置目录顺序（B 口径：SB.TIDE_TREE / SB.STAR_PERKS 数组顺序，
 * 与两页 9 棵树的渲染顺序逐字一致）逐节点购买**有限节点**（n !== Infinity）。
 * 递归补齐前置；所有门槛与扣费走 prestige.perkState/buyPerk 与
 * starPerkState/buyStarPerk 的正式 API，不另写一份成本算式。
 *
 * ⚠️ 与 auto-research.js 同构：只挂在线逻辑泵，离线不替玩家花点。
 * ⚠️ 有限节点不把无限节点当前置（config-catalog.js 核对命中 0），故跳过无限节点
 *    不会造成后继永远锁死；递归补前置时若真撞上无限前置，仍按 1 级补齐以解锁。
 */
(function (root) {
  'use strict';
  var SB = root.SB || (root.SB = {});
  var MAX_PER_PUMP = 24;          // 单次在线泵最多购买次数，避免极端配置长循环占主线程
  var MAX_LEVELS_PER_NODE = 100;  // 单节点硬上限（有限节点实际最多 4 级），仅防脏配置死循环

  function flag(m, field) {
    return !!(m && m[field] && m[field] === true);
  }
  function unlocked(m, kind) {
    if (kind !== 'tide' && kind !== 'star') return false;
    /* 买断事实源 = 树 perk 等级（meta.perks / meta.starPerks），与 auto-research.js 同款：
     * 不读当局 s.perk 快照，老档没镜像也能判对。 */
    var has = kind === 'tide'
      ? !!(m && m.perks && m.perks.autoTreeTide > 0)
      : !!(m && m.starPerks && m.starPerks.starAutoTree > 0);
    return has && flag(m, kind === 'tide' ? 'autoTreeOnTide' : 'autoTreeOnStar');
  }

  /* 递归买到 target 级。ctx = { getState, buy, count, max }。
   * ⚠️ 前置无进展必须退出（ai-player investStardust 同款守卫）：否则前置买不起时
   *    while 会永远重进，把在线泵卡死。 */
  function buyTo(id, target, ctx) {
    var guard = 0, st;
    while (guard++ < MAX_LEVELS_PER_NODE && ctx.count < ctx.max) {
      st = ctx.getState(id);
      if (!st || st.done || st.lv >= target) return;
      if (st.locked) {
        var prereqs = st.prerequisites || [];
        if (!prereqs.length) return;
        var before = [];
        for (var pi = 0; pi < prereqs.length; pi++) {
          var prior = ctx.getState(prereqs[pi]);
          before.push(prior ? prior.lv : -1);
        }
        for (var pj = 0; pj < prereqs.length; pj++) buyTo(prereqs[pj], 1, ctx);
        st = ctx.getState(id);
        if (!st || st.locked) return;
        var noProgress = prereqs.every(function (pid, idx) {
          var cur = ctx.getState(pid);
          return cur && cur.lv <= before[idx];
        });
        if (noProgress) return;
        continue;
      }
      if (!st.afford || !isFinite(st.next) || st.next <= 0) return;
      if (!ctx.buy(id)) return;
      ctx.count++;
    }
  }

  function treeTick(s, m, kind) {
    if (!unlocked(m, kind) || !SB.prestige) return 0;
    var tide = kind === 'tide';
    if (!tide && !SB.prestige.starPerkState) return 0;
    if (tide && !SB.prestige.perkState) return 0;
    if (!SB.game || !SB.game.run) return 0;
    /* 只在线且有活动局时投入：轮回点/星屑虽在 meta，但效果 applyPerk 要落到当局 s.perk，
     * 没有活动局则买了也不生效（与 autoResearch 的在线门同一精神）。 */
    if (!SB.game.run()) return 0;
    var defs = tide ? (SB.TIDE_TREE || []) : (SB.STAR_PERKS || []);
    var ctx = {
      count: 0,
      max: MAX_PER_PUMP,
      getState: tide ? function (id) { return SB.prestige.perkState(id); }
        : function (id) { return SB.prestige.starPerkState(id); },
      buy: tide ? function (id) { return SB.prestige.buyPerk(id); }
        : function (id) { return SB.prestige.buyStarPerk(id); }
    };
    for (var i = 0; i < defs.length && ctx.count < ctx.max; i++) {
      var p = defs[i];
      if (!p || p.n === Infinity) continue;
      buyTo(p.id, p.n || 1, ctx);
    }
    if (ctx.count > 0 && SB.game.markDirty) SB.game.markDirty();
    return ctx.count;
  }

  function tick(s, m, emit) {
    if (!s || !m) return { tide: 0, star: 0 };
    return { tide: treeTick(s, m, 'tide'), star: treeTick(s, m, 'star') };
  }

  SB.autoTree = { tick: tick, _treeTick: treeTick, _buyTo: buyTo, unlocked: unlocked, MAX_PER_PUMP: MAX_PER_PUMP };
})(typeof window !== 'undefined' ? window : globalThis);
