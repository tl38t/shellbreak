/* 天壳 / SHELLBREAK — 纯只读经济速率表。
 * tick 的结算仍由 economy.js 唯一负责；这里复用同一组内部公式计算每秒净流量。
 */
(function (root) {
  'use strict';
  var SB = root.SB || (root.SB = {});
  var SOCIAL = SB.economySocial;
  var P = SB.economyInternals;
  var bankMul = P.bankMul, baseMul = P.baseMul, coldSeasonMul = P.coldSeasonMul;
  var coralFarmMul = P.coralFarmMul, coralPactMul = P.coralPactMul;
  var cultureRate = P.cultureRate, faithRate = P.faithRate, foodRate = P.foodRate;
  var foodUse = P.foodUse, fuelRate = P.fuelRate, furnaceBoostMul = P.furnaceBoostMul;
  var gatherMul = P.gatherMul, globalMul = P.globalMul, globalMulX = P.globalMulX, ironFlow = P.ironFlow;
  var autoDrillOutputMul = P.autoDrillOutputMul;
  var activeSiltpit = P.activeSiltpit;
  var isCold = P.isCold, libraryLevel = P.libraryLevel, luxuryPactMul = P.luxuryPactMul;
  var merchantGeneMul = P.merchantGeneMul, metalCraftEfficiencyMul = P.metalCraftEfficiencyMul;
  var minerPactMul = P.minerPactMul, quarryPactMul = P.quarryPactMul, furnaceEffMul = P.furnaceEffMul, scholarPactMul = P.scholarPactMul, obsSciMul = P.obsSciMul, steelRate = P.steelRate;
  var toolMul = P.toolMul, upgSum = P.upgSum, warmBurningNow = P.warmBurningNow;
  /* 2026-11-05：费率随破壳系数变化，保温开关这一行必须读 economy.warmRate（与 warmRelief 同源）。 */
  var warmRate = P.warmRate;
  var warmEff = P.warmEff;
  /* ERA10 市政（2026-10-20）：发射场读数与 tick 同源（三座合计等级 / 节律 / 每级耗流）。 */
  var launchRunLvl = P.launchRunLvl, launchNodeMode = P.launchNodeMode, launchMaterialPer = P.launchMaterialPer;
  var launchCycleOf = P.launchCycleOf, launchHydroPer = P.launchHydroPer;
  /* ERA11 探针 / 暗物质（2026-11-23 · spec §3.1/§4）：与 tick 2f/2f2 同源。 */
  var launchProbeMode = P.launchProbeMode, launchModeOf = P.launchModeOf, darkmatterOutMul = P.darkmatterOutMul;
  var solarRingDarkRate = P.solarRingDarkRate;
  /* 2026-12-04：θ 行要报暗物质档扣掉的 200/s，判据必须与 tick 2f2 同源（P 里取，不读 SB.economy）。 */
  var solarRingDarkFlowing = P.solarRingDarkFlowing;
  /* ERA2-7 扩卡（2026-10-22）：科技产出读数（启蒙沙龙卡把 15% 科技转市政点，与 tick 同源）。 */
  var sciOut = P.sciOut;
  /* 水体污染（2026-11-02）：三处乘区必须与 tick 同源 ——
   *   pollutionCoralMul       → 珊瑚行
   *   pollutionHappyBurnMul   → 奢侈品需求 D
   *   luxuryOutMul            → 商人奢侈品产出 S（通关奖励 +50%）
   * ⚠️ 这三个都是「读挑战状态算乘区」的纯函数，可安全放进 rates（不写存档、不掷骰）。 */
  var pollutionCoralMul = P.pollutionCoralMul, pollutionHappyBurnMul = P.pollutionHappyBurnMul;
  var pollutionEmitRate = P.pollutionEmitRate, pollutionCleanup = P.pollutionCleanup;
  /* ⚠️ 用包一层而不是直接 `var luxuryOutMul = SB.economy.luxuryOutMul`：本文件虽在
   *   economy.js 之后加载（index.html 302/303），但那个「晚了也照样跑」的加载顺序
   *   曾经改过一次（见 index.html 市政那段注）。包一层，顺序变了也只是乘区退化为 1，
   *   不是整页 ReferenceError。 */
  function luxuryOutMul(s) { return (SB.economy && SB.economy.luxuryOutMul) ? SB.economy.luxuryOutMul(s) : 1; }

  /* ══ 速率分项收集（2026-10-29 · 用户「点顶栏材料，只显示数值」）═════════════════
   * 面板要回答「这一行每秒是怎么算出来的」，而**绝不能另写一套公式**（面板撒谎家族：
   * 两套算式各自演化，最后玩家看到 +450/s、库存却在掉）。做法是给每个加项/乘区包一层
   * part()：它原样返回自己算出来的那个数（生产路径上一个字节都不变），只有 _DTL 打开时
   * 才顺手记一条 {l,v,b,m,d}。rates() 的返回值 = 这些 part 的和（积）⇒「分项 === 净值」
   * 是结构保证，不是巧合；拆项公式与结算公式永远同一处，改一处两处一起变。
   * ⚠️ 包进去的必须是**同一个表达式、同一个乘法顺序**：把 base × 乘区拆成列表时，按源码
   *    原有的书写顺序排（例如 coral 是 gatherMul→斧→珊瑚林→契→寒流→全局→卡→公司），
   *    顺序一换浮点末位就变，而 rates 是全游戏读数的唯一源。
   * ⚠️ _DTL 恒为 null ⇒ 不分配收集数组。乘区列表字面量仍会在参数位求值（每次 rates()
   *    十来个短数组），这是可接受的代价：面板要的是「同一处公式」，不是零分配。 */
  var _DTL = null;
  function part(key, label, base, muls, detail) {
    var v = base, i;
    if (muls) { for (i = 0; i < muls.length; i++) v *= muls[i][1]; }
    if (_DTL) {
      var a = _DTL[key] || (_DTL[key] = []);
      a.push({ l: label, v: v, b: base, m: muls || null, d: detail || null });
    }
    return v;
  }

  /* 速率分项的唯一出口：跑一遍 rates()，把它顺手记的账一起交出来。
   * ⚠️ 收集器由**调用方**开关，不放在 rates() 里清 —— ai-strategy 会拿探针状态反复调
   *    rates()（同一 tick 几十次），rates 自己清会把账记到别的状态上去。 */
  function rateParts(s) {
    var prev = _DTL, got = null, rate = null;
    _DTL = {};
    try { rate = rates(s); } finally { got = _DTL; _DTL = prev; }
    return { rate: rate, parts: got || {} };
  }

  function rates(s) {
    var lg = SB.prestige ? SB.prestige.legacy() : null;
    var cold = isCold(s) ? coldSeasonMul(s) : 1;
    var j = SB.folk.effJobs(s);   // ERA8 B7：合并人类 + 机器人×1.2（剔除 scribe/scholar）
    /* 传 dt=1，即「一秒窗口」的流量。tick 传的是真实 dt，同一个函数两种窗口，
     * 于是「面板显示的速率」天然等于「实际每秒结算」，不会各写一套公式。 */
    var fc = ironFlow(s, cold, 1);
    /* 破冰祭坛（原燃料消耗方）已于 2026-10-07 撤除，燃料净值不再扣祭坛一份。 */
    var burn = 0;
    var Tr = SB.tech ? SB.tech.mul(s) : null;
    /* 市政卡/政体的平坦加成：与 tick 同源（同一个 SB.civic.flow）。
     * ⚠️ rates() 是纯读数，**绝不能调用有副作用的 civics 函数**（那会在玩家盯着面板时
     *    偷偷记账）；flow 只读 s.gov / s.cards（逐槽）且纯读，是安全的。
     * ⚠️ 2026-10-14 更正：这里原先写「flow 只读 s.gov / s.card」——**错了**。
     *    flow（civics.js）自 2026-09-29 多槽升维起就是**逐槽遍历 s.cards**，
     *    s.card 只是第 0 号槽镜像。照旧注释理解会以为「卡装在 1 号及以后不生效」，
     *    进而写出「为省事先读 s.card」的错误逻辑。 */
    var cv = SB.civic && SB.civic.flow ? SB.civic.flow(s) : null;
    /* ⚠️ 每加一项 `cv` 字段都要配 `|| 0`（2026-09-27 踩到）：civic.flow 只在**政体/卡片
     *    真的带那个键时**才往 out 里写，其余时候返回 `{}`（没装卡时就是空对象）。
     *    写成 `+ (cv ? cv.kelp : 0)` 看起来对，但空对象是 truthy ⇒ cv.kelp 是 undefined
     *    ⇒ 1.375 + undefined = NaN ⇒ 面板上藻食速率直接显示 NaN，整条食物线没人看得懂。
     *    这类断链不抛错、不报警，只能靠 e2e 里「rates() 全项都有穷」那一条兜住。 */
    /* ⚠️ 暖石顶回（relief）必须并进面板路（2026-09-30 补）。
     *    tick 走 foodRate(s, cold, warmRelief(s, dt))，面板原先走 foodRate(s, cold) ⇒
     *    拨开关时顶栏速率纹丝不动，而实账真的在顶 —— 又一个「面板撒谎」。
     *    用户报的原话就是症状：「开关暖石产出完全没区别」。
     *    这里取 warmBurningNow（纯查询、无副作用）算 relief，**不能调 warmRelief**
     *    （它有副作用：会烧石、会置 warmBurning ⇒ 渲染路径里调 = 玩家盯着面板就偷烧一 tick）。 */
    var relief = warmBurningNow(s) ? SB.CFG.WARM_RELIEF : 0;
    /* ⚠️ 汽轮机暖石消耗（第三路）必须并进暖石净速率：否则面板上暖石一直是涨的，
     *    实际库存却被汽轮机按「运行座数 × hydroWarm × warmEff」每秒烧掉 ——
     *    正是用户报的「明明是正的却一直在消耗」。与 steelFlow 第 1003 行同源同式（dt=1）。 */
    var _turL = Math.max(0, (s.lvl.hydroturbine || 0) - (s.turbineStop || 0));
    /* ⚠️ 一次算好热液能三个数（产钢 / 净消耗 / 总生产）：steelRate 内部会跑 hydroAlloc，
     *    在 return 里连写三次等于每秒多跑两遍流分配，而 rates() 本来就重。 */
    var _sr = steelRate(s);
    /* 研究所原料消耗与 tick 共用相同库存开工率，净速率不能只显示生产端。 */
    var _thetaIn = SB.economy.thetaInputRates(s);
    /* 核聚变会把核热厂铀耗翻倍；速率面板需与 economy-tick 的直扣公式保持一致。 */
    var _fissionUraniumMul = (s.techs && s.techs.nuclear_fusion) ? 2 : 1;
    /* ⚠️ 2026-10-16 用户拍板：砂矿坑（鱼骨/深层矿井）建筑等级对**所有矿工/采石工产出**生效，
     *   含暖石、钛以及以后新增的矿工伴生矿物（此前只乘了 stone/silt，暖石/钛被排除）。
     *   只按运行中的砂矿坑计数，必须与 economy-tick.js 的 _siltPit 同值同源，保证面板===结算。
     *   ⚠️ 任何新增矿工伴生矿物，都必须在 rates() 与 tick() 两侧都乘它，否则又变面板撒谎。 */
    var mineBonus = SB.economy.siltPitMul(s);
    /* ERA8 市政（2026-10-18）：星际物流网卡 planetOutMul ×1.3 罩异星建筑（瑞亚/泰坦）各行，装卡才 >1。
     *   必须在 return 对象**之前**声明（对象字面量里不能写 var——上一次落点就是踩了这个）。 */
    var _planetMulR = (SB.civic ? SB.civic.cardPlanetOutMul(s) : 1)
      * (1 + (Tr ? Tr.alienOutMul : 0)) * P.starAlienOutputMul(s);   // ERA9 行星际快速物流：异星建筑产出 +20%（与星际物流网卡 ×1.3 加算）
    var _rheaMulR = SB.economy.rheaMul(s);
    /* ERA9：发射场库存耗料净速率（uranium/strongProp/thinafilm/tiplate），与 tick 2f 同判据
     *   （hydro 满供 + 库存够才扣）。_sr.europaRate 即 hydroAlloc 的 europaRate（dt=1），与 tick 同源。
     * ERA10（2026-10-20 · 用户 ERA10 表「绝热材料」）：节点模式（launchMode='node' 且已完成
     *   《绝热材料》）节点耗料按铀 5 + 强工质引擎 3 + θ薄膜 3 + 钛合金板 30 /秒/级（星屑树不再减少节点材料消耗）；
     *   每座场独立走周期，完成时按该场启用等级发射；总帆/节点速率为「启用等级总和 ÷ 节律」。
     *   ⚠️ 本段必须与 tick 2f 逐字同构：模式门（科技门）、各类耗料量、满供判据（含 tiplate）、
     *      节律（CFG.LAUNCH_CYCLE + Tr.launchCycle，矢量控制 −2s）。漏一路就是面板撒谎。 */
    var _elR = launchRunLvl(s);
    /* 2026-11-21 竣工自动停机：pct>=1 后发射场全停 ⇒ 面板的耗料/产出速率必须同步归零，
     * 否则玩家会看到「停着还在扣铀」。判据与 tick 2f / hydroAlloc 同源（economy.dysonFull）。
     * ⚠️ 只归零**速率**，不动 _elR 本身：下面 part 的算式说明还要用它写「N 级 ÷ 节律」。 */
    var _elStopR = (SB.economy && SB.economy.dysonFull) ? SB.economy.dysonFull(s) : false;
    /* ERA11：探针模式竣工后仍发射（与 tick 2f 同判据）⇒ 探针档不因竣工停机而速率归零。 */
    var _probeR = launchProbeMode(s);
    var _elRunR2 = (_elStopR && !_probeR) ? 0 : _elR;
    var _nodeR = launchNodeMode(s);
    var _cycR = launchCycleOf(s);
    var _elHydNeedR = _elRunR2 * launchHydroPer(s);
    var _elCostsR = launchMaterialPer(s);
    var _elUUnitR = _elCostsR.uranium, _elSpUnitR = _elCostsR.strongProp;
    var _elTfUnitR = _elCostsR.thinafilm, _elTpUnitR = _elCostsR.tiplate;
    var _elRunR = (_sr.europaRate >= _elHydNeedR - 1e-6)
      && (s.res.uranium || 0) >= _elRunR2 * _elUUnitR
      && (s.res.strongProp || 0) >= _elRunR2 * _elSpUnitR && (s.res.thinafilm || 0) >= _elRunR2 * _elTfUnitR
      && (!_elTpUnitR || (s.res.tiplate || 0) >= _elRunR2 * _elTpUnitR);
    var _elURate = _elRunR ? _elRunR2 * _elUUnitR : 0;
    var _elSpRate = _elRunR ? _elRunR2 * _elSpUnitR : 0;
    var _elTfRate = _elRunR ? _elRunR2 * _elTfUnitR : 0;
    var _elTpRate = _elRunR ? _elRunR2 * _elTpUnitR : 0;
    /* 产出速率（/秒）：满供满料时 = 启用等级总和 ÷ 节律（每场独立累加周期）。 */
    var _elOutRate = _elRunR ? _elRunR2 / _cycR : 0;
    var _elSailRate = (_nodeR || _probeR) ? 0 : _elOutRate;
    var _elNodeRate = _nodeR ? _elOutRate : 0;
    var _elProbeRate = _probeR ? _elOutRate : 0;
    /* ── ERA9-GEEK（2026-10-21 · 用户报 bug）：「珊瑚明明在减少，速率却写 +450/s」。 ──
     * GEEK 运转时在 shell.tickShell ③段**直扣**四样库存（藻食/金属(silt)/石头/珊瑚），
     * 而 rates() 一直只写产出、一分没减 ⇒ 面板 = 毛产，不是净额。珊瑚是唯一「毛产 < 500」
     * 的那一样，于是只有它露馅（20.9k/328.4k 一路掉、面板还绿着 +450/s）；藻食/金属/石头
     * 毛产远大于消耗、库存还在满仓，肉眼看不出，其实同样每秒少报 1500/500/500。
     * ⚠️ 判据必须与 shell.js ③段**逐字同构**，否则从「少报」直接变成「停摆时照扣」：
     *   tick 是 `hydroOK && 四样库存都 >= 本 tick 消耗` 才扣（dt 窗口），这里 dt=1 同式取每秒量。
     *   hydroOK 取 _sr.geekRate > 0（steelRate 透传的 hydroAlloc.geekRate，与 tick 判 geekDraw 同源）。
     * ⚠️ 这四笔是**扣**不是产，不许乘 globalMul/冷季等任何乘区——乘了会变成
     *   「科技越高、GEEK 每份料吃得越多」。 */
    var _gkKelpRate = 0, _gkSiltRate = 0, _gkStoneRate = 0, _gkCoralRate = 0;
    if ((s.geek && s.geek.geekOn) && (SB.wonder && SB.wonder.owned(s).wonder_geek)) {
      /* 与 shell.js ③段逐字同构：两阶段改造都已完成 ⇒ 无活可干，自动停、不扣料。
       * ⚠️ 这份「是否还在改造」的判断是面板不撒谎的关键——不然改造做完后面板还一直显示 −500/s。 */
      /* ⚠️ 2026-11-04：改调 shell.geekActive 这个**单一落点**。本处原先自己写了一份表达式，
       *   与 shell/economy 各一份 —— 三份副本漂移过一次，就是「面板显示的扣料与实际不符」。
       *   这里只读不写：返回 false 表示没活干，面板不该显示在扣料。 */
      var _geekActive = !!(SB.shell && SB.shell.geekActive) && SB.shell.geekActive(s);
      var _gkKNeed = SB.CFG.GEEK_KELP || 0, _gkMNeed = SB.CFG.GEEK_METAL || 0;
      var _gkSNeed = SB.CFG.GEEK_STONE || 0, _gkCNeed = SB.CFG.GEEK_CORAL || 0;
      if (_geekActive && _sr.geekRate > 0
          && (s.res.kelp || 0) >= _gkKNeed && (s.res.silt || 0) >= _gkMNeed
          && (s.res.stone || 0) >= _gkSNeed && (s.res.coral || 0) >= _gkCNeed) {
        _gkKelpRate = _gkKNeed; _gkSiltRate = _gkMNeed;
        _gkStoneRate = _gkSNeed; _gkCoralRate = _gkCNeed;
      }
    }
    /* 科技这一行的拆项口径（2026-10-29）：括号内是「这一秒的毛产出」，括号外那串
     * 政策卡/政体/公司/学者契/全局/遗产乘区对括号内**每一项**都生效，老潮石碑加在遗产
     * 之后、挑战之前。为了能按项拆开显示，这里先把括号与末尾乘区各算一次：
     * 拆开后每项各自乘它们 ⇒ 与「先加后乘」在浮点上可能差 1e-16 量级（第 17 位有效
     * 数字），显示到两位小数无差，而每项自己的数仍是真的。 */
    var _sciBr = 1 + libraryLevel(s) * SB.BLD.sciRatio * (SB.civic ? SB.civic.libraryMul(s) : 1)
      + (s.lvl.institute || 0) * (SB.BLD.instituteSci + upgSum(s, 'instituteSci')) * (SB.civic ? SB.civic.universityMul(s) : 1)
      /* 2026-09-30 ERA4：雕版印刷机给学者 +30%（pressSci），与图书馆/研究所同一括号相加。 */
      + upgSum(s, 'pressSci')
      /* ERA6（2026-10 实装）：科研所每级 +10% 科技产出（researchLabSci，与上面同括号相加）。 */
      + (s.lvl.researchlab || 0) * SB.BLD.researchLabSci
      /* ERA6：温水藻场升级解锁后，每级（× 藻场等级）额外 +0.5 科技/s（待标定口径）。 */
      + upgSum(s, 'algalfarmSci') * (s.lvl.kelp || 0);
    var _sciTail = (SB.civic ? SB.civic.cardSciOutMul(s) : 1) * (SB.civic ? SB.civic.govSciOutMul(s) : 1)
      * ((SB.companyMul) ? SB.companyMul(s, 'sci') : 1) * scholarPactMul(s) * globalMul(s)
      * (lg ? lg.relicScienceMul * (1 + lg.shopScienceBonus) : 1);
    var _sciCM = (SB.challenges ? SB.challenges.scienceCultureMul(s) : 1);
    return {
      kelp:    part('kelp', '采集', foodRate(s, cold, relief))
             + part('kelp', '口粮消耗', -foodUse(s))
             + part('kelp', '政策卡', cv ? (cv.kelp || 0) : 0)
             + part('kelp', '研究所原料', -_thetaIn.kelp)
             + part('kelp', 'GEEK 改造', -_gkKelpRate),
      /* ⚠️ 2026-09-27 删骨材：这一项原先还减 `bc`（工坊把珊瑚转骨材那一笔）。
       *    那条加工线整体作废 ⇒ 珊瑚再没有加工消耗，净额就是采集者的产出。
       *    ⚠️ 别顺手把变量 `bc` 加回来——它已经被一起删了，加回引用会直接 ReferenceError。 */
      /* 工具按职业落点：斧只放大珊瑚匠，镐只放大采石工 + 矿工（tick 同式）。
       * ⚠️ 2026-09-30 ERA4：珊瑚林是**职业专精**乘区（研究所→学者同构），
       *    乘在珊瑚匠这一行、与工具乘区**独立相乘** —— 它不是被删掉的 gatherMul 全局轴。 */
      coral:   part('coral', '珊瑚匠',
                 (j.coralwright || 0) * SB.UNIT.coral,
                 [['采集', gatherMul(s)],
                  ['珊瑚匠斧', toolMul(s, 'coralwright')],
                  ['珊瑚林', coralFarmMul(s)],
                  ['珊瑚契', coralPactMul(s)],
                  ['寒流季', cold],
                  ['全局产出', globalMulX(s)],
                  ['政策卡', (SB.civic && SB.civic.cardResOutMul ? SB.civic.cardResOutMul(s, 'coral') : 1)],
                  ['公司', SOCIAL.companyMul(s, 'coral')],
                  /* 水体污染（2026-11-02）：赤潮起珊瑚匠 −45%/−70%/−95%。
                   * ⚠️ 与 tick 的珊瑚行同乘这**一个**函数（economy.pollutionCoralMul）。 */
                  ['水体污染', pollutionCoralMul(s)]])
               + part('coral', 'GEEK 改造', -_gkCoralRate),
      /* 与 tick 同源：金属只来自矿工，且同样吃 siltMul（砂矿坑加成）。tick 那边
       * 把 siltpit 自动产出删了之后，这里若还留着「+ lvl.siltpit × SB.UNIT.silt」，
       * 面板就会凭空多报一份金属——「面板撒谎」家族的标准成因（tick 路 === 面板路）。 */
      /* ⚠️ 减掉的那份 fc 是**扣**不是产，不乘 globalMul —— 乘了会变成「灯塔让 furnace
       *    每转一份白扣两份原料」。产出那一段与 tick 的 miner 行逐字同式（含 globalMul）。 */
      silt:    part('silt', '矿工',
                 (j.miner || 0) * SB.UNIT.silt,
                 [['砂矿坑', mineBonus],
                  ['矿脉升级', 1 + upgSum(s, 'mineSilt')],
                  ['阿尔巴达', (s.wonders && s.wonders.wonder_albada) ? (1 + (s.pop || 0) * 0.01) : 1],
                  ['采集', gatherMul(s)],
                  ['矿工镐', toolMul(s, 'miner')],
                  ['寒流季', cold],
                  ['全局产出', globalMulX(s)],
                  ['矿工契', minerPactMul(s)],
                  ['奇观矿脉', (SB.wonder ? SB.wonder.mineMul(s) : 1)]])
               + part('silt', '热泉炉耗料', -fc * (Tr ? Tr.bldEff : 1)
                   * (SB.faith && SB.faith.furnaceMetalUseMul ? SB.faith.furnaceMetalUseMul(s) : 1))
               + ((s.upgrades && s.upgrades.upg_crustmine)
                 ? part('silt', '地壳钻井伴生', (j.miner || 0) * 0.05,
                     [['砂矿坑', mineBonus], ['矿脉升级', 1 + upgSum(s, 'mineSilt')],
                      ['阿尔巴达', (s.wonders && s.wonders.wonder_albada) ? (1 + (s.pop || 0) * 0.01) : 1],
                      ['采集', gatherMul(s)], ['矿工镐', toolMul(s, 'miner')], ['寒流季', cold],
                      ['全局产出', globalMulX(s)], ['矿工契', minerPactMul(s)],
                      ['奇观矿脉', (SB.wonder ? SB.wonder.mineMul(s) : 1)], ['自动钻机', autoDrillOutputMul(s)]]) : 0)
               + part('silt', 'GEEK 改造', -_gkSiltRate),
      /* ⚠️ 2026-09-30 ERA4 · 钛（深层矿井 upg_deepmine 上线后才有产出）：
       *    与上面 silt/warmstone 同源同式（同一批 gatherMul・toolMul(miner)・cold・globalMul），
       *    只是多一道「装了深层矿井才产」的门。装的是**买断升级**（s.upgrades），不是建筑等级。 */
      titanium: ((s.upgrades && s.upgrades.upg_deepmine)
                 ? part('titanium', '矿工',
                     (j.miner || 0) * SB.UNIT.titanium,
                     [['砂矿坑', mineBonus],
                      ['采集', gatherMul(s)],
                      ['矿工镐', toolMul(s, 'miner')],
                      ['寒流季', cold],
                      ['全局产出', globalMulX(s)],
                      ['矿工契', minerPactMul(s)],
                      ['奇观矿脉', (SB.wonder ? SB.wonder.mineMul(s) : 1)],
                      ['科技乘区', 1 + (Tr ? Tr.titaniumMul : 0)],
                      ['自动钻机', autoDrillOutputMul(s)]])
                 : 0)
                 /* ERA9（2026-10-19）：马尔斯工造中心每级 +2 钛/秒（与 tick 的 mars 块逐字同构，含星际物流网乘区）。 */
                 + part('titanium', '马尔斯工造中心',
                     (s.lvl.mars_workshop || 0) * (SB.BLD.marsTitanium || 0),
                     [['全局产出', globalMulX(s)], ['星际物流', _planetMulR]])
                 + part('titanium', '研究所原料', -_thetaIn.titanium),
      /* ERA9（2026-10-19）：马尔斯工造中心每级 +3 钛金板件/秒（craft 资源，无上限，与 tick 同式相加）。
         ERA10（2026-10-21）：戴森节点钛合金板耗料通过 _elTpRate 计入，数值取 launchMaterialPer。 */
      tiplate:  part('tiplate', '马尔斯工造中心',
                  (s.lvl.mars_workshop || 0) * (SB.BLD.marsTiplate || 0),
                  [['全局产出', globalMulX(s)], ['星际物流', _planetMulR]])
                + part('tiplate', '发射场耗料', -_elTpRate),
      /* ERA9（2026-10-19）：发射场库存耗料与 tick 2f 同判据；断料/断流时 0（面板===结算）。
         ERA10（2026-10-21）：节点模式使用 launchMaterialPer 扣除铀/引擎/薄膜/钛板；sunSailRate/dysonNodeRate 为
         当前模式的产出速率（/秒，满供满料才非 0）——戴森面板与发射场建筑行读这两键。 */
      strongProp: part('strongProp', '发射场耗料', -_elSpRate),
      thinafilm: part('thinafilm', '发射场耗料', -_elTfRate),
      /* 帆/节点两行不是「库存」，而是「本秒发射进度」：按 启用等级总和 ÷ 节律 算。
       * 乘积拆不成 base×乘区（那是除法），所以把算式本身写进 d（只有数字与单位）。 */
      sunSailRate: part('sunSailRate', '太阳帆发射', _elSailRate, null,
        _elStopR ? '已竣工停机' : (_elR + ' 级 ÷ ' + _cycR + 's')),
      dysonNodeRate: part('dysonNodeRate', '节点建造', _elNodeRate, null,
        _elStopR ? '已竣工停机' : (_elR + ' 级 ÷ ' + _cycR + 's')),
      /* ERA11 探针发射进度（/秒）：竣工后照常发射（与 tick 2f 同源，不受 _elStopR 归零）。 */
      probeRate: part('probeRate', '探针发射', _elProbeRate, null, (_elR + ' 级 ÷ ' + _cycR + 's')),
      /* ERA7（2026-10-17 · spec §2）：铀 —— 与 tick 的 uranium 行逐字同构（同一批
       *   mineBonus・gatherMul・toolMul・cold・globalMul），门=科技 autodrill（面板路与结算路同源）。 */
      uranium: ((s.techs && s.techs.autodrill)
                 ? part('uranium', '矿工',
                     (j.miner || 0) * SB.UNIT.uranium,
                     [['砂矿坑', mineBonus],
                      ['采集', gatherMul(s)],
                      ['矿工镐', toolMul(s, 'miner')],
                      ['寒流季', cold],
                      ['全局产出', globalMulX(s)],
                      ['矿工契', minerPactMul(s)],
                      ['奇观矿脉', (SB.wonder ? SB.wonder.mineMul(s) : 1)],
                      ['自动钻机', autoDrillOutputMul(s)]])
                 : 0)
      /* ERA8：瑞亚星矿井每级 +0.25 铀/秒（与 tick 的 rheamine 铀行同式相加；含星际物流网乘区）。 */
               + part('uranium', '瑞亚星矿井',
                   (s.lvl.rheamine || 0) * (SB.BLD.rheamineUranium || 0),
                   [['全局产出', globalMulX(s)], ['星际物流', _planetMulR], ['板块加固', _rheaMulR]])
               + part('uranium', '核聚变厂耗料', -(s.lvl.fissionplant || 0) * (SB.BLD.fissionUranium || 0) * _fissionUraniumMul)
               + part('uranium', '研究所原料', -_thetaIn.uranium)
               + part('uranium', '发射场耗料', -_elURate),
      /* ERA8（2026-10-18 · spec §4 瑞亚星矿井）：石梁/硬化珊瑚行，与 tick 的 rheamine 块
       *   逐字同构（吃 globalMul + 星际物流网乘区）。⚠️ 这两项此前 rates 无键（只能工坊造、速率恒 0），
       *   矿井上线后必须有键，否则 renderRes 拿到的 rate 是 undefined（面板撒谎家族）。 */
      stoneBeam:  part('stoneBeam', '瑞亚星矿井',
                    (s.lvl.rheamine || 0) * (SB.BLD.rheamineBeam || 0),
                    [['全局产出', globalMulX(s)], ['星际物流', _planetMulR], ['板块加固', _rheaMulR]]),
      hardCoral:  part('hardCoral', '瑞亚星矿井',
                    (s.lvl.rheamine || 0) * (SB.BLD.rheamineCoral || 0),
                    [['全局产出', globalMulX(s)], ['星际物流', _planetMulR], ['板块加固', _rheaMulR]]),
      /* stone / warmstone：与 tick 同源（同一个 gatherMul・cold 乘子）。
       * ⚠️ 暖石是矿工**伴生**产物（唯一来源 = 矿工人数 × 矿工乘子），没有别的建筑单独产它；
       *    2026-10-16 起**也吃砂矿坑等级加成**（mineBonus，与 stone/silt 同式）——矿脉设施现放大一切
       *    矿工伴生产出（含暖石/钛及未来新增）。"矿工几个人"仍决定保温法能不能烧，只是基准随矿坑等级上浮。
       * ⚠️ 2026-10-05：stone 与 tick 的采石工行**逐字同式**（含砂矿坑 ×(1+级数×siltBonus)）——
       *    面板路漏掉这个乘区就是「面板撒谎」，见上面 silt 那条的同源警告。 */
      stone:   part('stone', '采石工',
                 (j.quarrier || 0) * SB.UNIT.stone,
                 /* ⚠️ 2026-10-30 修：此处原写 `globalMul(s)`，而 tick 的采石工行用 `_gmx`
                  *    （= globalMulX，含《大统一方程》的 unifiedMul）⇒ 研究完该科技后面板
                  *    石头产出比实际进账少一截（「面板撒谎」家族）。全表其余产出行
                  *    （coral/silt/warmstone/titanium/…）早已是 globalMulX，本行是唯一漏网的。 */
                 [['砂矿坑', mineBonus],
                  ['采集', gatherMul(s)],
                  ['采石镐', toolMul(s, 'quarrier')],
                  ['寒流季', cold],
                  ['全局产出', globalMulX(s)],
                  ['采石契', quarryPactMul(s)]])
               + part('stone', '重核聚变耗石', -_sr.fissionStoneRate)
               + part('stone', 'GEEK 改造', -_gkStoneRate),
      /* 暖石的净速率要减掉**开关正在烧的**那一份：不减的话面板上写着暖石在涨，
       * 玩家开着他以为只是在攒，实际有一路正在往火里扔。
       * 判据直接取 warmBurningNow（与 tick 里的 warmRelief 同源），不在这里重写条件，
       * 否则同一秒的显示会和实际结算对不上。
       * ⚠️ 2026-09-28 补减「熔炉正在吃的那一份」：铁器改成金属+暖石之后，暖石有了
       *    第二个去处。不减的话，玩家会看到暖石一路在涨（伴生 > 保温消耗）而实际有
       *    一路正在被炉子吃掉——同一个「面板撒谎」的坑，只是这次是两口消耗。
       *    ⚠️ 这里复用 fc（本秒转出的份数），与 tick 里扣 warmstone 的那一行同源。 */
      warmstone: part('warmstone', '矿工伴生',
                 (j.miner || 0) * SB.UNIT.warmstone,
                 [['砂矿坑', mineBonus],
                  ['矿脉升级', 1 + upgSum(s, 'mineWarm')],
                  ['阿尔巴达', (s.wonders && s.wonders.wonder_albada) ? (1 + (s.pop || 0) * 0.01) : 1],
                  ['采集', gatherMul(s)],
                  ['矿工镐', toolMul(s, 'miner')],
                  ['寒流季', cold],
                  ['全局产出', globalMulX(s)],
                  ['科技乘区', 1 + (Tr ? Tr.warmMul : 0)],
                  ['矿工契', minerPactMul(s)],
                  ['挑战', (SB.challenges ? SB.challenges.warmstoneMul(s) : 1)],
                  ['奇观矿脉', (SB.wonder ? SB.wonder.mineMul(s) : 1)]])
                 + part('warmstone', '保温开关', -(warmBurningNow(s) ? warmRate(s) : 0))
                 + part('warmstone', '熔炉耗料', -fc * ((Tr ? Tr.bldEff : 1)) * warmEff(s))
                 + part('warmstone', '汽轮机耗料', -_turL * SB.UNIT.hydroWarm * warmEff(s)),
      /* ⚠️ `iron` 记的是**消耗掉的原料份数**，不是产出的精铁量 —— 沿用原有口径。
       *    铁是「一进一出」的中间资源，净额可能比看起来还负（这里没有把金属那一侧的
       *    消耗减掉，与改造之前一致）。改这一行前先读铁器产出那段的量纲注。 */
      iron:    part('iron', '熔炉转料',
                 fc,
                 [['全局产出', globalMulX(s)],
                  ['铁矿升级', 1 + upgSum(s, 'ironBonus')],
                  ['热泉炉加成', furnaceBoostMul(s)],
                  ['热泉炉效率', furnaceEffMul(s)],
                  ['冶炼', P.smeltingOutMul(s)],
                  [SB.i18n && SB.i18n.t ? SB.i18n.t('ui.resource.detail.factor.metal_recipe') : '', metalCraftEfficiencyMul('craft_iron')],
                  ['国家物流', (SB.wonder && SB.wonder.nationalLogisticsMul ? SB.wonder.nationalLogisticsMul(s) : 0) + 1],
                  ['炉火礼赞', (SB.faith && SB.faith.furnaceIronOutputMul ? SB.faith.furnaceIronOutputMul(s) : 1)]])
               + part('iron', '研究所原料', -_thetaIn.iron),
      /* ERA3 热液能系统（2026-10-05 flow 模型）：steelRate 非变异版，与 tick 的 steelFlow 同式（dt=1）。
       *   steel = 工坊实际产钢速率；hydro = 本 tick **实际消耗**（工坊吃 + 钻机吃），作顶栏速率行（−M/s）。
       *   ⚠️ 顶栏热液能**主数**是 s.res.hydro（tick 写的供给快照），速率行才是这里的消耗 —— 二者分工见 render.js。 */
      steel:   part('steel', '热液工坊产钢', _sr.steelBase,
                 [[SB.i18n && SB.i18n.t ? SB.i18n.t('ui.resource.detail.factor.metal_recipe') : '', _sr.steelCraftMul]]),
      hydro:   part('hydro', '工坊与钻机耗流', _sr.hydro),
      /* ⚠️ hydroSupply = 热液能**总生产**（供给侧 /s，恒 ≥0）。与上一行 hydro（净消耗，取负）
       *    是两个不同口径，别合并：顶栏速率行要「这行每秒怎么变」⇒ 读 hydro；
       *    尤里卡「热液能产出 10/s」要「汽轮机造出来多少」⇒ 读这个。 */
      hydroSupply: part('hydroSupply', '汽轮机产出', _sr.hydroSupply),
      /* 水体污染存量净变（/s）= 脏源排放 − 净化（2026-11-02）。
       * ⚠️ 只读快照：emit 取 _sr 上透传的同一份 hydroAlloc 结果（pollutionEmitRate 内部
       *   只做加法，不再跑一次 hydroAlloc）；clean 走 pollutionCleanup（含保护区/卡/奇观）。
       * ⚠️ 非挑战周目两枝都恒 0 ⇒ 面板这一行不显示（不要给它加「基游戏也显示」的门）。 */
      pollution: part('pollution', '脏源排放', pollutionEmitRate(s, _sr))
               + part('pollution', '净化设施', -pollutionCleanup(s)),
      /* ⚠️ 市政卡的 `cv.science` 那一份也乘（与 tick 的 4b 步同式）；
       *    ⚠️ 括号位置：乘区要裹住**两个加项**，不能只裹 scholar 那一段。 */
      /* ⚠️ 与上面 tick 里那一行**逐字同构**（含 institute 那一项、以及大图书馆
       *    libraryLevel / 政策卡 libraryMul 那两处）——
       *    面板路与结算路漏掉任何一路，玩家都会看到「写着 +50%、进账没变」。 */
      /* 2026-10-29 拆项：括号里的四项各自成一笔，末尾乘区（_sciTail）与挑战（_sciCM）
       * 乘在**每一项**上 —— 与上面那行的「先加后乘」只差浮点末位（见 _sciBr 上头那段注）。
       * 拆项后仍然只有一份口径来源：_sciBr / _sciTail 都是从同一批乘区读出来的。 */
      science: part('science', '学者',
                 (j.scholar || 0) * SB.UNIT.sci * P.starOrbitalJobMul(s),
                 [['图书馆·研究所·科研所', _sciBr],
                  ['观测站', obsSciMul(s)],
                  ['切削器', SB.wonder ? SB.wonder.cutterSciMul(s) : 1],
                  ['卫星', 1 + (s.lvl.satellite || 0) * (SB.BLD.satelliteScholar || 0)],
                  ['旅行者1号', SB.wonder ? SB.wonder.voyagerScholarMul(s) : 1],
                  ['哈\'利法', (SB.wonder && SB.wonder.khalifaScholarMul ? SB.wonder.khalifaScholarMul(s) : 1)],
                  ['王座', SB.wonder ? SB.wonder.throneSciMul(s) : 1],
                  ['科技乘区', Tr ? Tr.sci : 1],
                  ['政策·政体·公司·全局·遗产', _sciTail],
                  ['挑战', _sciCM]])
               + part('science', '政策卡', (cv ? (cv.science || 0) : 0) * _sciTail * _sciCM)
               + part('science', '商人副产', ((s.civics && s.civics.market) ? (j.merchant || 0) * (SB.BLD.marketJobSci || 0) : 0) * _sciTail * _sciCM)
               + part('science', '学校', ((s.lvl.school || 0) > 0 ? (s.pop || 0) * (s.lvl.school || 0) * (SB.BLD.schoolMermanSci || 0) : 0) * _sciTail * _sciCM)
               + part('science', '老潮石碑', (lg ? lg.oldTideSteleScienceRate : 0) * _sciCM),
      /* 地热（RESS.fuel）：只剩 fuelRate 一路，恒 0（热泉井已删，整条线待重设）。
       * 祭坛 row 也留着但 burn 恒 0（2026-10-07 祭坛已撤除）。 */
      fuel:    part('fuel', '采集', j.craft > 0 ? fuelRate(s, cold) : 0)
               + part('fuel', '祭坛', -burn),
      /* 工艺燃料（RESS.rocketFuel）：2026-10-29 用户拍板「换到右边去，数值不动」——
       *   泰坦星气云采集站每级 +5/秒 + 萨图恩 effect.fuelBonus 30/秒 的原落点是 RESS.fuel
       *   （内部名地热，显示门挂已删除的热泉井 ⇒ 永不显示、无消耗端、300 上限），
       *   改为直接进工艺资源 rocketFuel（显示名「燃料」），数值一字不改。
       *   ⚠️ 与 tick 的 _fuelOut 逐字同构（含星际物流网乘区），漏一路就是面板撒谎。 */
      rocketFuel: part('rocketFuel', '泰坦气云采集站',
                   (s.lvl.titancloud || 0) * (SB.BLD.titancloudFuel || 0),
                   [['星际物流', _planetMulR]])
               + part('rocketFuel', '奇观加成', SB.wonder ? SB.wonder.wonderFuelBonus(s) : 0),
      /* ERA8：θ生物金属产线（thetaRate 与 thetaFlow 同式不扣料，开工率按当前库存现算）。 */
      thetaMetal: (function () {
        /* 2026-11-24：传 _sr（steelRate 的 hydroAlloc 快照）——恒星锻炉暗物质档「缺料退回 θ」
         * 面板读的 ring 行与 tick 的 thetaFlow 共用同一份满供判据，避免面板说停了实际在产。
         * ⚠️ 2026-12-04 补漏（玩家报「暗物质生产不生效」的第二个成因）：暗物质档在烧时
         *   原 θ 产出归零（ring 项变 0），扣掉的 200/s 却没人报 ⇒ 面板显示「θ 不增不减」，
         *   玩家只看到 θ 无声消失。现在把这一笔作为独立分项扣上，与 2f2 同源判据。
         * ⚠️ 尾秒：tick 侧是 `_on = min(dt, θ/need)`，所以「这一秒实际能扣多少」= min(200, θ)。
         *   直接写 −200 会在 θ≈0 的稳态下撒谎（面板 −200、实际 −2）；这里按同一口径折算。 */
        var thetaParts = SB.economy.thetaRateParts(s, _sr);
        var _forgeOn = solarRingDarkFlowing ? solarRingDarkFlowing(s, _sr) : false;
        var _thetaHave = Math.max(0, (s.res && s.res.thetaMetal) || 0);
        var _thetaNeedR = SB.CFG.RING_THETA || 200;
        return part('thetaMetal', '生物材料研究所', thetaParts.base,
                    [[SB.i18n && SB.i18n.t ? SB.i18n.t('ui.resource.detail.factor.metal_recipe') : '', thetaParts.craftMul]])
          + part('thetaMetal', SB.i18n && SB.i18n.t ? SB.i18n.t('building.solar_ring.name') : '', thetaParts.ring)
          + (_forgeOn ? part('thetaMetal', '恒星锻炉·暗物质档', -Math.min(_thetaNeedR, _thetaHave)) : 0);
      }())
        + ((s.upgrades && s.upgrades.upg_crustmine)
          ? part('thetaMetal', '地壳钻井伴生', (j.miner || 0) * 0.005,
              [['砂矿坑', mineBonus], ['矿脉升级', 1 + upgSum(s, 'mineSilt')],
               ['阿尔巴达', (s.wonders && s.wonders.wonder_albada) ? (1 + (s.pop || 0) * 0.01) : 1],
               ['采集', gatherMul(s)], ['矿工镐', toolMul(s, 'miner')], ['寒流季', cold],
               ['全局产出', globalMulX(s)], ['矿工契', minerPactMul(s)],
               ['奇观矿脉', (SB.wonder ? SB.wonder.mineMul(s) : 1)], ['自动钻机', autoDrillOutputMul(s)],
               ['星炉献礼', (SB.faith && SB.faith.thetaOutputMul ? SB.faith.thetaOutputMul(s) : 1)]]) : 0),
      /* ERA11/12 暗物质（2026-11-23 · spec §3.1/§4）：与 tick 2f2 逐字同构。
       * 探针：累计枚数 × 单枚产率 × 船团/透孔仪乘区；星环档：满供满料时的暗物质率（函数已判门）。 */
      darkmatter: (function () {
        var dmMul = darkmatterOutMul(s), total = 0;
        if ((s.probes || 0) > 0) {
          total += part('darkmatter', '深空探针', (s.probes || 0) * (SB.CFG.PROBE_DARK || 0.005),
            [['船团与透孔仪', dmMul]]);
        }
        var _ring = solarRingDarkRate(s, _sr);
        if (_ring > 0) {
          /* 与 tick 2f2 的 `_on = min(dt, θ/need)` 同口径：θ 只够烧半秒时，
           * 面板这一秒就只该报半秒的量（否则又是「面板比实账高」）。 */
          var _onFrac = Math.min(1, Math.max(0, (s.res && s.res.thetaMetal) || 0) / (SB.CFG.RING_THETA || 200));
          total += part('darkmatter', '恒星锻炉·太阳星环', _ring * _onFrac);
        }
        return total;
      }()),
      /* ERA6→ERA7：星空探索每秒产出。基础文明推力 + 星空观测站升级（upg_starscope）+ 太空建筑运行座数贡献，
       *   读 economy.starRate（与 tick 同口径；太空建筑的「开几座」开关在此生效）。 */
      starExplore: part('starExplore', '星空槽累积', SB.economy.starRate(s)),
      /* ⚠️ 与 tick 同源：同一个 cultureRate 函数（书手 + 议事厅）。
       *    别在这里另写 `j.scribe * SB.UNIT.culture`——那两份算式会各自演化。
       *    商人副产（中世纪集市解锁2）同样补进面板路，与 tick 4c' 同式。 */
      /* ⚠️ 启蒙沙龙卡（sciToCivic 0.15）：科技产出的 15% 转为市政点，计入累计市政产出（意识形态门槛）。
       *   与 tick 同源——都用 P.sciOut(s) × 挑战乘区，保证面板===结算。 */
      culture: part('culture', '书手与议事厅', cultureRate(s) * _sciCM)
               + part('culture', '商人副产', ((s.civics && s.civics.market) ? (j.merchant || 0) * (SB.BLD.marketJobCulture || 0) * globalMul(s) : 0) * _sciCM)
               + part('culture', '启蒙沙龙', ((SB.civic && SB.civic.cardSciToCivic) ? SB.civic.cardSciToCivic(s) : 0) * sciOut(s) * _sciCM),
      /* ⚠️ 2026-10-05 补漏（用户报「信仰怎么不体现每秒出率」· bug 不是标定）：
       *   faithRate 一直存在于 tick（`addRes(s,'faith',faithRate(s)*dt)`），
       *   但 rates() 的返回对象**漏了 faith 这个键** ⇒ renderRes 里 `rate['faith']||0` = 0
       *   ⇒ 顶栏信仰行永远不显示 `/s`，而实账在涨 —— 又一个「面板撒谎」。
       *   判据：凡 tick 里 addRes/add 的资源，rates() 必须有同名键（单源铁律）。
       *   faithRate 内部自带 resUnlocked(s,'faith') 门控（神学前恒 0），不会提前漏出行。 */
      faith:   part('faith', '神殿与祭祀', faithRate(s)),
      /* ⚠️ luxury 净速率（陆地贸易，2026-09-28）：产能(baseMul) − 实际消耗 min(产能, 需求)。
       *   与 tick 同式——tick 里 S 用 baseMul、消耗用 min(S,D)*dt。
       *   断供时实际烧=产能（烧光），净=0（不再累积）；充裕时净=产能−需求（盈余累积）。
       *   大巴扎（S 侧）与王国潮道（D 侧）2026-09-30 接进两条路——漏一路就是「面板撒谎」。
       * ⚠️ 2026-10-06：需求 D 的入参改成 `happyMech(s)`（剥掉政体/奇观/卡的幸福度加成），
       *   与 tick 的 `_D` 同源。此前这里与 tick 一致（都用 s.happy 之外的口径）纯属巧合——
       *   tick 早用 `_Hmech` 而此处用 `s.happy`，两者在「有政体/卡加成」时**读数不同**
       *   ⇒ 顶栏显示的净速率与真实扣费对不上。加成不该让居民变贵（见 happyMech 注释）。 */
      luxury: (function () {
        var S = part('luxury', '商人产出',
          (j.merchant || 0) * SB.UNIT.luxury,
          [['商人工具', toolMul(s, 'merchant')],
           ['海潮基准', baseMul(s)],
           [SB.i18n && SB.i18n.t ? SB.i18n.t('tech.unified_field.name') || '大统一方程' : '大统一方程',
             SB.economy.unifiedMul ? SB.economy.unifiedMul(s) : 1],
           [SB.civic && SB.civic.galacticCouncilAllOutMul
             ? (SB.i18n && SB.i18n.t ? SB.i18n.t('civic.data.galactic_council.name') || '银河议会' : '银河议会') : '',
             SB.civic && SB.civic.galacticCouncilAllOutMul ? SB.civic.galacticCouncilAllOutMul(s) : 1],
           /* 2026-09-29 马具 +50%、寡头 +20%，与 tick 同式 */
           ['政体', SB.civic ? SB.civic.govLuxuryMul(s) : 1],
           /* 马镫工坊升级 +50%（与马具独立相乘 ⇒ +100%） */
           ['马镫工坊', 1 + upgSum(s, 'luxuryMul')],
           /* 2026-10-05 奢侈品契 +3%/级（与 tick 的 _lp 同一个函数） */
           ['奢侈品契', luxuryPactMul(s)],
           [SB.i18n && SB.i18n.t ? SB.i18n.t('ui.veil.gene.node.longevity.name') : '', merchantGeneMul(s)],
           /* 2026-09-30 ERA4：银行每级商人产出 +10% */
           ['银行', bankMul(s)],
           /* 大巴扎：每名鲛人 +1% 奢侈品获取 */
           ['大巴扎', SB.wonder ? SB.wonder.bazaarLuxMul(s) : 1],
           [SB.i18n && SB.i18n.t ? SB.i18n.t('policy.card.overtime.name') || '延长工时' : '延长工时',
             SB.civic && SB.civic.cardJobOutMul ? SB.civic.cardJobOutMul(s) : 1],
           /* 水体污染通关奖励 +50%（2026-11-02）：跨周目永久，与上面各项独立相乘。
            * ⚠️ economy-social.happySupply / economy.js 的 _S / 本行 三处必须同一个函数，
            *   e2e 有一条断言钉「happySupply === tick 毛产出」。 */
           ['挑战·水体污染', luxuryOutMul(s)]]);
        if (S <= 0) return 0;
        /* ⚠️ 2026-10-14 双修：① 需求换 luxDemandMul 净系数（增耗三项 − 居民减耗单括号抵消）；
         *   ② **补齐此前漏乘的政体/奇观两项**（商贸同盟 0.7 / 共鸣议事堂 0.9）——
         *      旧式只有 (1−luxSaveAll)×(1+tenement)，与 tick 的 _D 不同式，
         *      装政体/奇观后顶栏净速率与真实扣费对不上（面板撒谎家族）。 */
        var D = (s.pop || 0) * SOCIAL.happyCost(SOCIAL.happyMech(s))
          * SOCIAL.luxDemandMul(s)
          * (SB.civic ? SB.civic.govHappyConsumeMul(s) : 1)
          * (SB.wonder ? SB.wonder.happyConsumeMul(s) : 1)
          /* ⚠️ 2026-10-28 补乘：《节能减耗》card_saving 的 happyConsumeMul ×1.5 原先只活在
           *   economy-social.happyBurn 里，本行与 economy.js 的 _D 都漏了 ⇒ 面板撒谎。
           *   三处（本行 / economy.js _D / economy-social.happyBurn）必须同乘这一个乘区。 */
          * ((SB.civic && SB.civic.cardHappyConsumeMul) ? SB.civic.cardHappyConsumeMul(s) : 1)
          /* 水体污染（2026-11-02）：每名死者永久抬高幸福消耗（墓地限额内 0.3%、超限 3%）。
           * ⚠️ 第四处同源：economy-social.happyBurn（实账）/ economy.js 的 _D（tick 计价）/
           *   本行（面板）/ economy-social.happyCost 的调用方 —— 少一处就是面板撒谎。 */
          * pollutionHappyBurnMul(s);
        return S + part('luxury', '人口消耗', -Math.min(S, D));
      })()
    };
  }

  SB.economyRateParts = SB.economyRateParts || {};
  SB.economyRateParts.rates = rates;
  /* 分项出口（2026-10-29）：给「点材料看数值」面板用。与 rates 是**同一次计算**，
   * 不是第二份公式 —— 见 part() 与 rateParts() 上头的注。 */
  SB.economyRateParts.rateParts = rateParts;
})(typeof window !== 'undefined' ? window : globalThis);
