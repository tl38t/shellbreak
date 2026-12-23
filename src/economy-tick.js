/* 天壳 / SHELLBREAK — 每帧资源与人口结算。
 * 纯结算流程拆自 economy.js；常量和共享公式从 economyInternals 读取。
 */
(function (root) {
  'use strict';
  var SB = root.SB || (root.SB = {});
  var CFG = SB.CFG, UNIT = SB.UNIT, BLD = SB.BLD, SOCIAL = SB.economySocial;
  var P = SB.economyInternals;
  var addRes = P.addRes, algaeCropMul = P.algaeCropMul, bankMul = P.bankMul;
  var baseMul = P.baseMul, coldSeasonMul = P.coldSeasonMul, coralFarmMul = P.coralFarmMul;
  var coralPactMul = P.coralPactMul, cultureRate = P.cultureRate, faithRate = P.faithRate;
  var foodRate = P.foodRate, foodUse = P.foodUse, fuelRate = P.fuelRate;
  var furnaceBoostMul = P.furnaceBoostMul, gatherMul = P.gatherMul, globalMul = P.globalMul;
  /* ERA10（2026-10-20）：globalMulX = globalMul × unifiedMul（大统一方程轴）。
   * 科技/市政/信仰三行**继续用 globalMul**（用户表明文排除）；其余产横行切 _gmx。 */
  var globalMulX = P.globalMulX;
  var autoDrillOutputMul = P.autoDrillOutputMul;
  var activeSiltpit = P.activeSiltpit;
  /* ERA10 市政（2026-10-20）：发射场三座合计等级 / 制造节律 / 每级热液耗——全部走 economy 的
   * 单一落点（rates 同源），绝不在本文件再写一份「求和 + 节律 + 耗流」的公式。 */
  var launchBids = P.launchBids, launchRunLvl = P.launchRunLvl, launchActiveLvl = P.launchActiveLvl;
  var launchProcOf = P.launchProcOf;
  var setLaunchProc = P.setLaunchProc, launchNodeMode = P.launchNodeMode, launchMaterialPer = P.launchMaterialPer;
  var launchCycleOf = P.launchCycleOf, launchHydroPer = P.launchHydroPer;
  /* ERA11 探针模式 + 暗物质产量乘区（2026-11-23 · spec §3.1/§4）。 */
  var launchProbeMode = P.launchProbeMode, launchModeOf = P.launchModeOf, darkmatterOutMul = P.darkmatterOutMul;
  var solarRingDarkRate = P.solarRingDarkRate, solarRingDarkThetaNeed = P.solarRingDarkThetaNeed;
  /* 2026-11-21 竣工自动停机：dysonFull = 双达标（pct>=1）⇒ 发射场全停的唯一判据；
   * dysonPct 供 2g 竣工/半程判定用。两者都从 internals 取（不在本文件重算公式）。 */
  var dysonFull = P.dysonFull, dysonPct = P.dysonPct;
  var ironFlow = P.ironFlow, isCold = P.isCold, isFull = P.isFull;
  var libraryLevel = P.libraryLevel, luxuryPactMul = P.luxuryPactMul;
  var metalCraftEfficiencyMul = P.metalCraftEfficiencyMul;
  var minerPactMul = P.minerPactMul, quarryPactMul = P.quarryPactMul, furnaceEffMul = P.furnaceEffMul, scholarPactMul = P.scholarPactMul, obsSciMul = P.obsSciMul, resUnlocked = P.resUnlocked;
  var seasonTurn = P.seasonTurn, steelFlow = P.steelFlow, toolMul = P.toolMul;
  var upgSum = P.upgSum, warmCap = P.warmCap, warmEff = P.warmEff, warmRelief = P.warmRelief;
  /* 水体污染（2026-11-02）：存量积分 + 死亡掷骰。两者都从 internals 取（不是 SB.economy 本体）——
   * 本文件只解构 P，挂在 SB.economy 上的函数它拿不到（thetaFlow 首跑 e2e 崩过的同款坑）。 */
  var pollutionSettle = P.pollutionSettle, pollutionRollDeath = P.pollutionRollDeath;

  function tr(key, params, fallback) {
    var value = SB.i18n && SB.i18n.t ? SB.i18n.t(key, params) : '';
    return value || fallback || '';
  }

  function tick(s, dt, emit, opts) {
    /* ⚠️ 2026-11-03：这里原本是 `if (s.broken) return;` —— 那时破壳＝本局终点。
     *   ERA10（轨道发射场 → 戴森球 → 星图 → 星空槽）全部长在破壳之后，而建造要钢铁、
     *   θ金属、强工质这些**生产出来**的资源 ⇒ 破壳后经济必须继续跑，否则壳外内容根本玩不动。
     *   破壳后真正该停的东西由各自模块自己判，不要再用「破壳」当「本局终止」：
     *     · 削壳      —— shell.tickShell 首行 `if (s.broken) return 0`（壳已归零，无壳可削）
     *     · 天穹钻机  —— economy.hydroAlloc 的 `!s.broken && shell > 0`
     *     · 挑战限制  —— challenges.active() 的 `!s.broken`（破壳 = 这一天挑战结束）
     *   本局真正的终点只有一个：玩家主动轮回（askResetRun → doBreak → nextCycle）。 */
    s.t += dt;
    /* 换季判定必须排在读 cold 之前：冰封期是「这一季中没中」的状态，
     * 先换季再取 cold，否则开局那一 tick 会带着上一季的 frozen 跑。 */
    var _seasonChanged = seasonTurn(s);

    var cold = isCold(s) ? coldSeasonMul(s) : 1;
    var j = SB.folk.effJobs(s);   // ERA8 B7：合并人类 + 机器人×1.2（剔除 scribe/scholar）
    /* ⚠️【ERA4 天壳观测站的壳厚快照】把本 tick 开场时的冰壳厚度冻住，供 obsSciMul 两侧共用。
     *    为什么必须冻：削壳发生在本函数第 8 步（`SB.shell.tickShell`），
     *    而科技产出在第 4 步就算完了 —— 若不冻，同一秒内「结算用削前、面板用削后」，
     *    两边差一点点却天天存在，正是 `面板 === 结算` 这条铁律要拦的那一种。
     *    ⚠️ 这不是业务数据，不参与存档语义（读不回来就回落 s.shell，见 obsSciMul）。 */
    s._shellSnap = s.shell;
    /* ⚠️【happy 快照 · 与壳厚同一纪律】把本 tick 开场时的幸福度冻住，供 globalMul/happyMul
     *    两侧共用。为什么必须冻：本函数下面的恒温器会改 s.happy（断供时按 K·(S−D) 下滑），
     *    而**生产各行用的是 tick 开头缓存的 `_gm`**（即开场 happy 的乘区）。若 rates() 在 tick
     *    之后才读 s.happy（已被恒温器改小），面板会拿到「下滑后的 happyMul」而实账用的是
     *    「下滑前的」—— 这正是此前 5 条「面板石头/科技/市政点速率与 tick 不同源」红的根因
     *    （实账 0.96、面板 0.8832 = 0.96 × 0.92，0.92 正是 happy 掉到 −0.0001 那档乘区）。
     *    冻快照后 rates() 与 tick() 的生产共用同一份 happy 基准，面板 === 结算。
     *    ⚠️ 同样不参与存档语义（obsSciMul 那条同理）：读回旧档没有 _happySnap 时回落 s.happy。 */
    s._happySnap = s.happy;

    /* ⚠️ 2026-09-30 性能：tick 内聚合乘区缓存。
     *   globalMul / gatherMul 在一个 tick 内被重复调用多次（实测满档 globalMul 10 次、
     *   gatherMul 4 次），每次都遍历 TECHS/UPGRADES/TOOLS/CIVICS/WONDERS 全表。
     *   这些值在一个 tick 内恒定不变（自动解锁只在 game.js 实时泵里发生，tick 内部不写
     *   techs/civics/upg/wonder/tools；s.pop 虽在 tick 内会因生死变化，但上述乘区都不依赖
     *   pop），故在 tick 开头算一次、后面复用即可。纯性能优化，数学结果逐位不变
     *   （e2e「面板 == 实账」与「rates 各项」两条不变式守着）。
     *   ⚠️ 只有**同参同值**的调用才缓存（globalMul/gatherMul）；toolMul 按职业分四档、
     *   upgSum 按 key 分四档，每个都是唯一参数，缓存只是避免重复遍历，等价。 */
    var _gm = globalMul(s);
    /* ERA10（2026-10-20）：非科技/市政/信仰产横行共用的大统一方程轴缓存（与 _gm 同口径：
     * tick 内 s.techs/s.res 不变——科技研究发生在 tick 外的游戏主循环，res.science/civic
     * 虽在 tick 内增长，但 unifiedMul 只读 log10 档位，一拍内不会跨档 ⇒ 缓存安全）。
     * ⚠️ 科技行（4b/4c'）与市政行（商人副产）必须继续用 _gm——用户表把这两样排除在外。 */
    var _gmx = globalMulX(s);
    var _gather = gatherMul(s);
    var _tCW = toolMul(s, 'coralwright');
    var _tQ = toolMul(s, 'quarrier');
    var _tM = toolMul(s, 'miner');
    var _tMer = toolMul(s, 'merchant');
    var _uSilt = upgSum(s, 'mineSilt');
    var _uWarm = upgSum(s, 'mineWarm');
    /* ⚠️ 2026-10-05 新增 perk 乘区的每 tick 缓存（与 _gm/_gather 同口径：
     *   tick 内 s.perk 不会被改 —— 买 perk 走 prestige.buyPerk，只写 meta.perks 与本局
     *   s.perk，而那发生在 tick 之外的游戏主循环里，故一个 tick 内恒定，可安全缓存）。
     * ⚠️ 别把这些改成惰性求值：minerPactMul/quarryPactMul 会被矿工/采石工那几行各调一次，
     *    不缓存等于每 tick 多跑几遍 —— 虽然纯函数不产生副作用，但与本段既有纪律不一致。 */
    var _cp = coralPactMul(s);
    var _mp = minerPactMul(s);
    var _qp = quarryPactMul(s);
    var _ac = algaeCropMul(s);
    var _fb = furnaceBoostMul(s);
    var _fe = furnaceEffMul(s);
    var _sp = scholarPactMul(s);
    var _lp = luxuryPactMul(s);
    var _uInst = upgSum(s, 'instituteSci');
    var _uLux = upgSum(s, 'luxuryMul');
    /* ERA4（2026-09-30）：三条新乘区在 tick 这一侧也先算一次 —— 与 rates 侧读同一批函数，
     * 不允许在 tick 里另写一份算式（「面板 === 结算」那条铁律）。 */
    var _coralFarm = coralFarmMul(s);
    var _bank = bankMul(s);
    var _obs = obsSciMul(s);
    var _uPress = upgSum(s, 'pressSci');              // 雕版印刷机：学者 +30%
    var _cutter = SB.wonder ? SB.wonder.cutterSciMul(s) : 1;  // 天壳切削器：科技 +%（观测站等级）
    var _cv = SB.civic && SB.civic.flow ? SB.civic.flow(s) : null;
    /* ERA5（2026-10-02）：科技乘区在 tick 开头算一次（与 globalMul/gatherMul 同口径的
     *   每 tick 缓存），供下面的暖石/钛产出行读 warmMul / titaniumMul。rates 侧读 Tr（同函数）。 */
    var _T = SB.tech ? SB.tech.mul(s) : null;
    /* ⚠️ 2026-10-16 用户拍板：运行中的砂矿坑放大所有矿工/采石工产出（含暖石/钛/未来伴生矿物）。
     *   与 rates() 的 mineBonus 同源同值；stone/silt/暖石/钛四条产出行都必须乘它。 */
    var _siltPit = SB.economy.siltPitMul(s);
    /* 自动化钻探：每座开启矿井只翻倍自身份额，总加成按开启 / 总矿井数折算。 */
    var _adMul = autoDrillOutputMul(s);

    /* 1) 材料线两条入口。采集者产的是藻食（食物线，见 foodRate），不产材料。
     * 珊瑚 = 猫国 wood，原作 **只有 woodcutter 职业能产、没有产木材的建筑**，
     * 2026-09-25 用户拍板把「礁口采石场」建筑改回「珊瑚匠」职业，此处同构落地。
     * 【2026-09-26 金属归位】矿砂（silt id，显示名「金属」）同样改回**职业产出**：
     * 猫国 minerals 只由 miner 职业产（0.05/tick），mine 建筑不产矿、只给
     * mineralsRatio +0.2/级 —— 本行的 siltpit 自动产出是当年救断线的权宜，
     * 矿工职业上线后它就成了「建了砂坑凭空冒金属」，已删。
     * （旧注释「minerals 的对应物是 geologist」是错的：geologist 产煤。） */
    /* 工具按**职业**落点：斧只乘珊瑚匠，镐只乘采石工 + 矿工 ——
     * 买斧头石头不能涨、买镐珊瑚不能涨（2026-09-27 用户纠正）。
     * ⚠️ tick 与 rates 两处必须同式，否则「面板显示的值和实际进账不同」。 */
    if (j.coralwright > 0) {
      addRes(s, 'coral', j.coralwright * SB.UNIT.coral
        * _gather * _tCW * _coralFarm * _cp * cold * _gmx
        * (SB.civic && SB.civic.cardResOutMul ? SB.civic.cardResOutMul(s, 'coral') : 1)
        * SOCIAL.companyMul(s, 'coral') * dt);
    }
    /* ⚠️ 2026-09-30 ERA4 · 钛：装了深层矿井(upg_deepmine) 后矿工伴生钛。
     *    门读的是 `s.upgrades`（买断升级），不是建筑等级 —— 与 rates.titanium 同一门同一式。 */
    if (j.miner > 0 && s.upgrades && s.upgrades.upg_deepmine) {
      addRes(s, 'titanium', j.miner * SB.UNIT.titanium * _siltPit * _gather * _tM * cold * _gmx * (1 + (_T ? _T.titaniumMul : 0)) * _mp * (SB.wonder ? SB.wonder.mineMul(s) : 1) * _adMul * dt);
    }
    /* ERA7（2026-10-17 · spec §2）：铀 —— 矿工伴生（0.002/秒/人，暖石 0.05 的 1/25，稀有度对齐）。
     *   门=科技《自动化钻探》（s.techs.autodrill，spec 拍的是科技门，与钛的升级门不同源）。
     *   乘区照钛那行同族：砂矿坑（矿脉设施放大一切伴生产出）+ 采集 + 矿镐 + 季节 + 全产；
     *   ⚠️ 与 rates 的 uranium 行逐字同构，漏一路就是面板撒谎。 */
    if (j.miner > 0 && s.techs && s.techs.autodrill) {
      addRes(s, 'uranium', j.miner * SB.UNIT.uranium * _siltPit * _gather * _tM * cold * _gmx * _mp * (SB.wonder ? SB.wonder.mineMul(s) : 1) * _adMul * dt);
    }
    /* ERA7（2026-10-17 · 2026-10-21 调整）：核热厂每级耗铀 0.35/秒（fissionUranium）。
     *   ⚠️ 直接消耗（不进 hydroAlloc 流）；铀是带上限普通资源，扣到 0 止。
     *   ⚠️ addRes 对负数早退（v <= 0 直接忽略），故此处用直接减法并 Math.max(0,…) 钳底。 */
    if (s.lvl.fissionplant > 0) {
      /* ERA9（2026-10-19 · 核聚变 nuclear_fusion）：铀耗 ×2（读 s.techs.nuclear_fusion 直读，无通用 mul 键）。 */
      var _nfu = (s.techs && s.techs.nuclear_fusion) ? 2 : 1;
      s.res.uranium = Math.max(0, (s.res.uranium || 0) - s.lvl.fissionplant * (SB.BLD.fissionUranium || 0) * dt * _nfu);
    }
    /* 采石工产石头、矿工产金属（silt 这个 id）并**伴生暖石**。
     * 矿工是两条 addRes 而不是一条：暖石若淹死在金属那一行里，将来调 SB.UNIT.warmstone
     * 容易顺手以为它跟金属同量级，实际它是副产品（SB.UNIT.warmstone 0.05 vs SB.UNIT.silt 0.09）。
     * ⚠️ 两条都乘了 gatherMul —— 礁石平台/深潜是「采集」倍率，矿工手持的也是采集工具，
     *    与珊瑚匠同理；别把它当成加工倍率塞进 T.craft 那条线。
     * ⚠️ 金属那条乘 _siltPit（1 + 砂矿坑级数 × SB.BLD.siltBonus）——对标猫国 mine 的
     *    mineralsRatio；**2026-10-16 起暖石也乘同一乘子**（矿脉设施放大一切矿工伴生产出，含暖石/钛），与 rates() 的 mineBonus 同源。
     * ⚠️ 青铜镐绑的是 **quarrier + miner 两个职业**，而矿工产两行（金属 + 暖石），
     *    所以金属与暖石这两处都得算上 miner 那套工具 —— 只乘金属会让暖石漏掉。 */
    if (j.quarrier > 0) {
      /* ⚠️ 2026-10-05 用户拍板：采石工也吃**砂矿坑**的 +20%/级（复用 siltBonus）。
       *    改前采石工是四家采集职业里**唯一没有建筑级乘区**的（矿工有砂矿坑、
       *    珊瑚匠/采集者都没有），而它的绝对产出 SB.UNIT.stone 0.30 却是除珊瑚匠外最高 ——
       *    「基数大但没有放大器」这条不对称让采石工在同一人口预算下永远弱于矿工
       *    （矿工 0.09 金属 + 0.05 暖石，却有 ×(1+0.2×级数) 可以一路涨）。
       *    【为什么复用 siltBonus 而不是新开 stoneBonus】两个乘区会变成两个旋钮，
       *    而「采石场」这个建筑已经被用户 2026-09-25 删掉（见 config.js:1551），
       *    采石线目前**根本没有专属建筑** ⇒ 新字段没有任何建筑能读它，必然变成死键。
     *    复用之后语义是「砂矿坑 = 矿脉设施，金属/石头/暖石/钛同源」——2026-10-16 起
     *    所有矿工伴生产出都乘砂矿坑等级（见 _siltPit，与 rates() 的 mineBonus 同源）。 */
      addRes(s, 'stone', j.quarrier * SB.UNIT.stone * _siltPit
        * _gather * _tQ * cold * _gmx * _qp * dt);
    }
    if (j.miner > 0) {
      var mine = _tM;
      /* ERA3 矿场倍率（2026-09-29；暖石值于 2026-10-17 调整）：鱼骨矿井(upg_fishbonemine) 金属 +50%/暖石 +400%，
       *   阿尔巴达热液大学(wonder_albada) 矿场产出 +人口数%。三条独立乘区，与砂矿坑 per-level 相加。 */
      var fishSilt = 1 + _uSilt;
      var fishWarm = 1 + _uWarm;
      var popMul = (s.wonders && s.wonders.wonder_albada) ? (1 + (s.pop || 0) * 0.01) : 1;
      addRes(s, 'silt', j.miner * SB.UNIT.silt * _siltPit * fishSilt * popMul
        * _gather * mine * cold * _gmx * _mp * (SB.wonder ? SB.wonder.mineMul(s) : 1) * dt);
      addRes(s, 'warmstone', j.miner * SB.UNIT.warmstone * _siltPit * fishWarm * popMul
        * _gather * mine * cold * _gmx * (1 + (_T ? _T.warmMul : 0)) * _mp
        * (SB.challenges ? SB.challenges.warmstoneMul(s) : 1) * (SB.wonder ? SB.wonder.mineMul(s) : 1) * dt);
      if (s.upgrades && s.upgrades.upg_crustmine) {
        var _crustMul = _siltPit * fishSilt * popMul * _gather * mine * cold * _gmx * _mp
          * (SB.wonder ? SB.wonder.mineMul(s) : 1) * _adMul;
        addRes(s, 'silt', j.miner * 0.05 * _crustMul * dt);
        addRes(s, 'thetaMetal', j.miner * 0.005 * _crustMul * dt
          * (SB.faith && SB.faith.thetaOutputMul ? SB.faith.thetaOutputMul(s) : 1));
      }
    }

    // 2) 加工（2026-09-28 起改为**建筑自动**：熔炉建成就转，不再要匠人）
    /* ⚠️ 两样原料都按**同一份数**扣：fc 是「转了几份」，每份吃 1 金属 + 1 暖石、吐 1 精铁。
     *    ⚠️ 精铁产出是 `fc` 本身而不是 `fc × SB.UNIT.iron` —— 这个 1:1 是**沿袭**原有写法
     *       （改驱动方式之前也是这么算的），本轮只动「谁驱动 / 加哪种原料」，
     *       不动产出的量纲（量的标定留到那一步，见 ironFlow 上方那条 ⚠️④）。 */
    var fc = ironFlow(s, cold, dt);
    if (fc > 0) {
      /* ⚠️ 扣的两样原料用**未乘**的 fc（原料是按份扣的，灯塔不该让玩家少扣一份）；
       *    吐出来的精铁则乘 gm —— 与 rates.iron 那一行保持同一个 expr，别各写一套。 */
      /* ⚠️ 原料按 **bldEff 折扣**扣：同产出只耗 e× 原料（效率，不是产出）。未乘 gm —— 灯塔不该让玩家少扣一份原料。 */
      var _e = (_T ? _T.bldEff : 1);
      s.res.silt -= fc * _e * (SB.faith && SB.faith.furnaceMetalUseMul ? SB.faith.furnaceMetalUseMul(s) : 1);
      /* ⚠️ 暖石实扣乘 warmEff（refine/specfuel 降耗），与 ironFlow 门控同乘子 ⇒ 面板===结算。 */
      s.res.warmstone -= fc * _e * warmEff(s);
      addRes(s, 'iron', fc * _gmx * (1 + upgSum(s, 'ironBonus')) * _fb * _fe * SB.economy.smeltingOutMul(s)
        * metalCraftEfficiencyMul('craft_iron')
        * (1 + (SB.wonder && SB.wonder.nationalLogisticsMul ? SB.wonder.nationalLogisticsMul(s) : 0))
        * (SB.faith && SB.faith.furnaceIronOutputMul ? SB.faith.furnaceIronOutputMul(s) : 1));
    }

    // 2b) ERA3 热液能 → 钢（热液汽轮机产热液能、热液工坊吃能产钢；比例降产）
    steelFlow(s, dt);

    /* 2b-2) 水体污染存量结算（2026-11-02 · docs/challenge-ocean-pollution-design.md v11）。
     * ⚠️ 必须紧跟在 steelFlow 之后：排放量来自 hydroAlloc 的两枝脏源，而 hydroAlloc
     *   每个 tick 只在 steelFlow 里跑一次，`s._hydroFlow` 就是那一份快照 —— 晚于任何
     *   改写热液分配的段落都会读到别的快照（三处同源铁律）。
     * ⚠️ 为什么放在**这里**而不是第 7 步人口段：第 7 步在 `skipFoodPop` 路径下会被整段
     *   跳过（离线/高速走 integrateFoodPop），而污染存量是**确定性积分**，离线也必须
     *   一次算完。概率性的死亡掷骰才是必须放进 0.1s 微步的那一半（见第 7 步末）。
     * ⚠️ 非挑战周目 pollutionSettle 首行即 return 0，连乘区都走不到。 */
    pollutionSettle(s, dt, s._hydroFlow);

    // 2c) ERA8 θ生物金属（生物材料研究所：耗 藻食/精铁/钛/铀 ⇒ 产 θ；开工率=最紧原料）。
    //     ⚠️ 在 steelFlow 之后调：hydroAlloc 的 labDraw（研究所耗流）已在同一 tick 分配好。
    //     2026-11-24：第三参传 s._hydroFlow —— 恒星锻炉暗物质档「缺料退回 θ」与 2f2 的
    //     solarRingDarkRate 共用同一份快照，保证「停 θ ⟺ 产暗物质」不出现两边都不产。
    SB.economy.thetaFlow(s, dt, s._hydroFlow);

    // 2d) ERA8 瑞亚星矿井（星海区在地开采）：每级 石梁/硬化珊瑚/铀 三行，吃 globalMul。
    //     石梁/硬化珊瑚是无上限 craft 资源（capOf 恒 Infinity），addRes 直进不钳。
    //     ⚠️ 与 rates 的 stoneBeam/hardCoral/uranium 三行逐字同构（面板===结算）。
    //     ERA8→ERA9 市政（2026-10-18 / 2026-10-19）：星际物流网卡 planetOutMul ×1.3 罩异星建筑三行（装卡才 >1），
    //       另加 ERA9 行星际快速物流 interlog 的 alienOutMul +20%（与网卡乘区加算，与 rates._planetMulR 同口径）。
    var _planetMul = (SB.civic ? SB.civic.cardPlanetOutMul(s) : 1)
      * (1 + (_T ? _T.alienOutMul : 0)) * SB.economyInternals.starAlienOutputMul(s);
    var _rheaMul = SB.economy.rheaMul(s);
    if (s.lvl.rheamine > 0) {
      var _rl = s.lvl.rheamine;
      addRes(s, 'stoneBeam', _rl * (SB.BLD.rheamineBeam || 0) * _gmx * _planetMul * _rheaMul * dt);
      addRes(s, 'hardCoral', _rl * (SB.BLD.rheamineCoral || 0) * _gmx * _planetMul * _rheaMul * dt);
      addRes(s, 'uranium', _rl * (SB.BLD.rheamineUranium || 0) * _gmx * _planetMul * _rheaMul * dt);
    }
    // 2e) ERA9 马尔斯工造中心（星海区在地制造）：每级 钛金板件/钛，吃 globalMul + 星际物流网（与 rheamine 同口径）。
    //     计入 lvlSum 异星建筑总等级（techs 已含 mars_workshop）；吃 alienOutMul（行星际快速物流 +20%，rates 侧加算）。
    if (s.lvl.mars_workshop > 0) {
      var _ml = s.lvl.mars_workshop;
      addRes(s, 'tiplate', _ml * (SB.BLD.marsTiplate || 0) * _gmx * _planetMul * dt);
      addRes(s, 'titanium', _ml * (SB.BLD.marsTitanium || 0) * _gmx * _planetMul * dt);
    }

    // 3) 燃料（排在祭坛消耗之前，先产后烧）。这一行是唯一原本就乘了 dt 的，
    //    修单位时保持不动——它现在只是「铁律」的一个 conform 例子。
    /* ⚠️ 2026-10-29 用户拍板「换到右边去，数值就这样不动」：这两个出口的落点从
     *   `RESS.fuel`（内部名**地热**）改到 `RESS.rocketFuel`（显示名**燃料**，工艺资源）。
     *   【为什么要换】它们一直是「燃料 +5/秒 / +30/秒」的文案来源，但写进的是 fuel ——
     *   那条线的显示门挂在**已删除的热泉井**上（`RESS.fuel.unlock={build:'geyser'}`）⇒
     *   `resUnlocked` 恒 false ⇒ 资源格永不出现；且 fuel 没有任何消耗端、上限只有 300 ⇒
     *   两个出口产进一个看不见、30 秒就满的池子。玩家视角就是「加了燃料产出但没生效」。
     *   换成工艺燃料后，同一笔产出落在玩家库存里看得见的那份「燃料」上，并直接给
     *   火箭引擎（200）/强工质火箭引擎（500）/轨道卫星（100）供料。
     *   【数值未动】泰坦星气云采集站每级 +5/秒（BLD.titancloudFuel）、萨图恩
     *   effect.fuelBonus 30/秒（wonder.wonderFuelBonus 出口）——用户明说「数值就这样不动」。
     *   ⚠️ 这意味着 ERA7-9 的火箭线从「手工堆暖石」变成「靠建筑白拿」，换算当量
     *      1 燃料 = 100 暖石 ⇒ 泰坦站 3 级 = 1500 暖石/秒。属**标定面**，未改，待用户复核。 */
    var _fuelOut = (s.lvl.titancloud || 0) * (SB.BLD.titancloudFuel || 0) * _planetMul
      + (SB.wonder ? SB.wonder.wonderFuelBonus(s) : 0);
    if (_fuelOut > 0) addRes(s, 'rocketFuel', _fuelOut * dt);
    /* ⚠️ 地热（`RESS.fuel`）**单独一条，绝不并进上面那行**：fuelRate 属于另一条待重设的线
     *   （热泉井删掉后它恒 0），将来重设地热线时在这一行接回；并进 rocketFuel 就等于把
     *   地热偷偷记成工艺燃料。 */
    var _geoOut = fuelRate(s, cold);
    if (_geoOut > 0) addRes(s, 'fuel', _geoOut * dt);

    // 2f) 三座发射场的进度各自按周期前进；等级只决定周期完成时发射多少帆/节点。
    //     所有发射场每运行 1 秒，每级耗铀 0.5、strongProp 0.3、thinafilm 0.3、hydro 4（帆模式）。
    //     缺料/断流时计时暂停、不清零；hydro 耗流由 hydroAlloc 统一分配。
    /* ── ERA10（2026-10-20 · 用户 ERA10 表「绝热材料」解锁1）三处改口径 ──
     * ① **模式切换**：完成《绝热材料》后 s.launchMode 可在 'sail'（太阳帆，默认）/ 'node'
     *    （戴森球节点）间切（UI 在发射场建筑行出切换钮，科技门控两侧同源）。
     *    节点模式每级每秒耗铀 5、强工质火箭引擎 3、θ金属自适应薄膜 3、钛合金板 30、热液能 4；材料不受星屑减耗。
     * ② **每座场独立计时**：该场启用至少一级时余数 += dt，不乘启用等级；周期完成时按本场启用等级发射。
     *    停用整座场时保留余数并暂停；三座场不共用进度，建筑等级不改变百分比速度。
     * ③ **节律可被科技压**：_cyc = max(1, CFG.LAUNCH_CYCLE + T.launchCycle)，
     *    《空间矢量控制》−2s ⇒ 10s→8s；帆/节点同吃。钳下限 1 防 0/负节律。 */
    var _el = launchRunLvl(s);
    /* 竣工自动停机（2026-11-21 · 玩家反馈 A「达标自动全停」）：双达标后整段跳过 ——
     * 不扣料、不占热液能流、不推进周期余数。判据走 economy.dysonFull（与
     * rates / hydroAlloc / launchStatus / UI 同源，五处只此一份公式）。
     * ⚠️ 竣工判定**不留在**这个块里（见下面 2g）：pct 已满时本段进不来，
     *   判定留在块内会让「pct 满、旗未置」的档永久卡在「已停机、未竣工」。 */
    var _dysonFull = dysonFull(s);
    /* ERA11（2026-11-23 · spec §3.1）：探针模式**竣工后仍可继续发射**——戴森球造好后玩家
     * 拍板「造好之后可以继续发射」，探针独立于戴森竣工门。帆/节点维持原停机纪律。
     * ⚠️ 探针科技门未过（或 launchMode 被写坏）时 launchProbeMode 恒假 ⇒ 仍按原停机走。 */
    var _probeMode = launchProbeMode(s);
    if (_el > 0 && (!_dysonFull || _probeMode)) {
      var _elHydroNeed = _el * launchHydroPer(s);
      /* 满供判据：hydroAlloc 给到足额 europaRate（最低优先级，剩流够才满）。与 hydroAlloc 同源 ⇒ 面板===结算。 */
      var _elRunning = (s._hydroFlow && s._hydroFlow.europaRate >= _elHydroNeed - 1e-6);
      /* 模式科技门：没完成对应科技恒按低优先模式走（防改档把 launchMode 写坏后凭空产）。 */
      var _nodeMode = launchNodeMode(s);
      var _mode = launchModeOf(s);
      var _cyc = launchCycleOf(s);
      var _elCosts = launchMaterialPer(s);
      var _uNeed = _el * _elCosts.uranium * dt;
      var _spNeed = _el * _elCosts.strongProp * dt, _tfNeed = _el * _elCosts.thinafilm * dt;
      var _tpNeed = _el * _elCosts.tiplate * dt;
      if (_elRunning && (s.res.uranium || 0) >= _uNeed
        && (s.res.strongProp || 0) >= _spNeed && (s.res.thinafilm || 0) >= _tfNeed
        && (!_tpNeed || (s.res.tiplate || 0) >= _tpNeed)) {
        s.res.uranium -= _uNeed;
        s.res.strongProp -= _spNeed;
        s.res.thinafilm -= _tfNeed;
        if (_tpNeed) s.res.tiplate -= _tpNeed;
        var _launchIds = launchBids();
        for (var _li = 0; _li < _launchIds.length; _li++) {
          var _lid = _launchIds[_li], _padLvl = launchActiveLvl(s, _lid);
          if (!_padLvl) continue;
          var _padProc = launchProcOf(s, _lid, _mode) + dt;
          var _padCycles = Math.floor(_padProc / _cyc);
          if (_padCycles > 0) {
            _padProc -= _padCycles * _cyc;
            if (_probeMode) s.probes = (s.probes || 0) + _padCycles * _padLvl;
            else if (_nodeMode) s.dysonNodes = (s.dysonNodes || 0) + _padCycles * _padLvl;
            else s.sunSails = (s.sunSails || 0) + _padCycles * _padLvl;
          }
          setLaunchProc(s, _lid, _mode, _padProc);
        }
      }
    }

    /* ── 2f2) ERA11/12 暗物质产出（2026-11-23 · spec §3.1/§4）──────────────────
     * 两条源，都吃同一条 darkmatterOutMul（船团跨轮回 +10%/座 × 透孔仪 +30%）：
     *   ① 探针：每枚每秒 CFG.PROBE_DARK，按本局累计枚数 s.probes 持续产（像太阳帆供热那样
     *      「已在轨的一直产」，不随发射模式切换而停）；轮回清零见 freshRun。
     *   ② 太阳星环暗物质档：装了恒星锻炉 upg_stellar_forge 且 s.solarRingOn=true 时，
     *      改烧热液能 + θ 产暗物质（原 θ 产出停）；热液/θ 的扣减见 2f3，守恒见 rates 同构。
     * ⚠️ addRes 自动记 s.got.darkmatter 台账（单轮回累计，cond gathered{n} 读它）。 */
    var _dmMul = darkmatterOutMul(s);
    if ((s.probes || 0) > 0 && _dmMul > 0) {
      addRes(s, 'darkmatter', (s.probes || 0) * (SB.CFG.PROBE_DARK || 0.005) * _dmMul * dt);
    }
    var _ringDark = solarRingDarkRate(s, s._hydroFlow);
    if (_ringDark > 0) {
      /* 满供才扣 θ（与 solarRingDarkRate 的同源判据：rate>0 ⟺ 热液满供且 θ 有余）；
       * 原 θ 产出由 thetaFlow 的 solarRingOut 决定——暗物质档开启时不额外产原 θ
       * （改在 rates 的 thetaMetal 行按开关归零）。
       * ⚠️ 2026-12-04：按「θ 还能支撑多久」结算，不再整拍判定。
       *   旧写法 `_ringTheta = need*dt` + 整拍门 ⇒ θ 不足 200 就整拍不产，而 dt 越大
       *   单拍能烧的 θ 越多 ⇒ 产量由拍长决定（dt=1 在线 0.07 vs dt=60 离线 3.00，差 43 倍）。
       *   _on = min(dt, θ/need)：扣料与产出同乘 _on ⇒ 与 dt 严格无关，尾秒只烧剩下的那点。 */
      var _need = solarRingDarkThetaNeed(s) || 0;
      var _have = _need > 0 ? Math.max(0, (s.res.thetaMetal || 0)) / _need : 0;
      var _on = Math.min(dt, _have);
      if (_on > 0) {
        s.res.thetaMetal = Math.max(0, (s.res.thetaMetal || 0) - _need * _on);
        addRes(s, 'darkmatter', _ringDark * _on);
      }
    }

    /* ── 2g) 戴森竣工 / 半程判定（2026-11-21 从 2f 的 running 块移出）────────────
     * 【为什么必须独立】A 方案「达标自动全停」生效后，2f 在 pct>=1 时整段被跳过；
     *   判定若仍挂在里面就再也进不来 ⇒ 老档 / 崩溃中断档「帆与节点都满了、dysonDone
     *   却为 false」会卡死在「已停机、未竣工」，挑战 goal{dyson} 永不成立。
     * 【口径没变】仍是「pct>=1 置一次 dysonDone + 三条结局记账 + 通关弹窗」，
     *   只是从「发出最后一轮帆的那一拍」改成「每拍都查、看到就置」。
     *   dysonDone 自守卫 ⇒ 排行榜 / 成就天然只报一次。
     * 【弹窗】仍受 dysonPopupSeen 与 opts.deferBreakUI 两条既有门控（离线补算只挂 pending）。 */
    if (!s.dysonDone && dysonPct(s) >= 1) {
      s.dysonDone = true;
      s.dysonLaunchSitesReady = ((s.lvl && s.lvl.europa_launch) || 0) >= 11
        && ((s.lvl && s.lvl.terra_launch) || 0) >= 11
        && ((s.lvl && s.lvl.enceladus_launch) || 0) >= 11;
      /* 2026-10-26 排行榜「最快建立戴森球」：dysonDone 一次性守卫天然只报一次。
       * 离线挂起 / 弹窗已看不影响上榜（与 dysonEnd 成就同落点）。 */
      if (SB.rank) SB.rank.submitRun([{ key: 'dyson', value: s.wallT }]);
      /* 2026-10-24 双结局成就（docs/ACHV_DESIGN_v0.3.md §四·3）：与本块两个互斥弹窗
       * 同判据——已掌握《飞升虚境》⇒「虚境飞升」（乱码结局线），否则 ⇒「控星之人」。
       * 判据读 s.civics（永久掌握），不是 s.cards。同一玩家可两周目各拿一条
       * （各周目重新学该市政即可）。解锁挂在 dysonDone 置位处而非弹窗处：
       * 离线挂起 / 弹窗已看过都不影响成就到账。 */
      if (SB.achv && SB.achv.unlockOnce && SB.game && SB.game.meta) {
        if (s.civics && s.civics.ascend_void) SB.achv.unlockOnce('voidEnd', SB.game.meta());
        else SB.achv.unlockOnce('dysonEnd', SB.game.meta());
      }
      if (!s.dysonPopupSeen) {
        /* ERA10 市政《飞升虚境》（2026-10-20 用户表）：已掌握该市政 ⇒ 走**乱码结局**弹窗，
         * 否则走普通竣工弹窗。两个弹窗互斥（同一次竣工只该弹一个）。
         * ⚠️ 判据读 s.civics（已完成市政），不是 s.cards —— 飞升是永久掌握的。
         * ⚠️ e2e / headless 无 DOM 时 SB.ui.render 不存在，必须走存在判（原代码就是
         *    `SB.ui && SB.ui.render &&` 三重短路，别在这一行丢掉保护）。 */
        var _R = (SB.ui && SB.ui.render) ? SB.ui.render : null;
        if (opts && opts.deferBreakUI) {
          /* 离线补算内联弹窗会被紧接着的「离线结算」窗（共用 #modal）覆盖，
           * 且 dysonPopupSeen 一旦置位就永不重播 ⇒ 离线时只挂 pending 旗，
           * 结算窗关闭后再播（game.js fireDysonPending），与破壳 UI 同款延迟处理。 */
          s.dysonPopupPending = true;
        } else if (_R) {
          s.dysonPopupSeen = true;
          if (s.civics && s.civics.ascend_void && _R.showAscendVoid) _R.showAscendVoid(s);
          else if (_R.showDysonComplete) _R.showDysonComplete(s);
        }
      }
    }
    /* 2026-10-24 成就「半程星环」（docs/ACHV_DESIGN_v0.3.md §四·7）：进度 50% 即发，
     * 不等竣工。seen 旗让重复 tick 零成本（进度只涨不跌，旗只是省得每拍重算）。
     * ⚠️ 2026-11-21 一并移出 running 块（与竣工判定同理由）；检查范围反而变大：
     *   原来只有「这一拍真发射了」才查，现在每拍都查，停机/暂停都不会漏阈值。 */
    if (!s.halfDysonSeen && dysonPct(s) >= 0.5) {
      s.halfDysonSeen = true;
      if (SB.achv && SB.achv.unlockOnce && SB.game && SB.game.meta)
        SB.achv.unlockOnce('halfDyson', SB.game.meta());
    }

    // 4) 科技
    /* 复用 tick 开头算好的 _T（与 globalMul/gatherMul 同口径的每 tick 缓存），避免重复遍历全表。 */
    var Tt = _T;
    /* ⚠️ 潮纹馆（2026-09-27 用户拍板）：不再是 `+0.05/级/秒` 的绝对产能，改成
     *    「每级 ×(1+lvl×sciRatio)」乘区，**只乘在学者产出上**。
     *    ⚠️ 括号位置是口径：乘区必须裹住 `j.scholar * SB.UNIT.sci` 这一项、且落在 library 项
     *    原来的位置上——写成 `(j.scholar*SB.UNIT.sci + ...) * (1+lvl*sciRatio)` 会把数值一起放大。
     *    ⚠️ scholar 为 0 时这项恒 0 ⇒ 潮纹馆完全无效，这是口径不是 bug（用户原话「加在学者的产出上」）。
     *    ⚠️ 下方 rates().science 必须与这里逐字同构（单位铁律：dt=1 时两者要相等）。 */
    /* ⚠️ 2026-09-28 研究所（institute）接在这里：`SB.BLD.instituteSci` 每级把学者产出
     *    再 ×(1+0.50)，与 library 的 `sciRatio` 同位置**相加**进同一个括号。
     *    ⚠️ 括号位置与 library 那条是同一个口径：乘区必须裹住 `j.scholar * SB.UNIT.sci`
     *        这一项，写成 `(j.scholar*SB.UNIT.sci + ...) * (1+...)` 会把数值一起放大。
     *    ⚠️ 这一行与下面 rates().science **必须逐字同构**（dt=1 时两者要相等）。
     *    ⚠️ 两处都要读 institute：只改这里 ⇒ 面板写 +50%、实际进账没变；
     *        只改 rates ⇒ 面板与结算打架。e2e「研究所的科技加成」两条各钉一路。
     * ⚠️ 2026-09-28 大图书馆与政策卡《历史记录》接在这里：
     *    · 图书馆那一项换成 `libraryLevel(s)`（真实等级 **+ 大图书馆虚级**）⇒
     *      「只加效果、不提高建筑所需材料」落在这一处：虚级只在这里被当成等级用。
     *    · 再乘 `libraryMul(s)`（政策卡《历史记录》的「图书馆效果翻倍」）。
     *      ⚠️【括号只裹图书馆那一份】`+ institute * instituteSci` 那一项在乘区**之外**
     *        ——翻倍的是「图书馆的效果」，不是研究所的。用户 2026-09-28 明确选了这一档。 */
    /* ⚠️ 2026-10-07 补漏（用户报「轮回遗产写着 +1.03/s 科技、实际不进账」）：
     *   tick 的科技三行（学者 / 市政卡 cv.science / 商人副产）都漏了 legacy 乘区
     *   （relicScienceMul 纪念奇观 +1%/座、shopScienceBonus 潮纹屏障 +10%/级），
     *   旧日潮纹碑石的固定速率（oldTideSteleScienceRate）更是**整条没有**——
     *   只在 rates() 有 ⇒ 面板撒谎家族。补齐后与 rates().science 逐字同构：
     *   乘区 ×1、平加项 ×dt（rates 是每秒口径，tick 是每 tick 口径）。 */
    var _lgSci = SB.prestige ? SB.prestige.legacy() : null;
    var _lgSciMul = _lgSci ? _lgSci.relicScienceMul * (1 + _lgSci.shopScienceBonus) : 1;
    var _challengeSciCulture = SB.challenges ? SB.challenges.scienceCultureMul(s) : 1;
    /* ERA7（2026-10-17 · spec §5）：轨道卫星每级学者产出 +25%（乘区挂学者线，与 _obs/_cutter 并列）。
     *   ⚠️ 与 rates().science 的对应位置逐字同构，漏一路就是面板撒谎。 */
    var _satScholar = 1 + (s.lvl.satellite || 0) * (SB.BLD.satelliteScholar || 0);
    /* ERA8（2026-10-18 · spec §4 旅行者1号巡航档）：星空进度 ≥25% 后学者产出 ×1.10
     *   （voyagerScholarMul，未满档恒 1）。与 _satScholar 独立相乘；rates 同位置逐字同构。
     * ERA8 市政奇观：哈'利法宇宙望远镜满档学者 ×1.10（khalifaScholarMul，与旅行者独立叠加）。 */
    var _voySch = (SB.wonder ? SB.wonder.voyagerScholarMul(s) : 1)
      * (SB.wonder && SB.wonder.khalifaScholarMul ? SB.wonder.khalifaScholarMul(s) : 1);
    s.res.science += (j.scholar * SB.UNIT.sci * P.starOrbitalJobMul(s)
      * (1 + libraryLevel(s) * SB.BLD.sciRatio * (SB.civic ? SB.civic.libraryMul(s) : 1)
        + (s.lvl.institute || 0) * (SB.BLD.instituteSci + _uInst) * (SB.civic ? SB.civic.universityMul(s) : 1)
        + _uPress
        /* ERA6（2026-10 实装）：科研所每级 +10% 科技产出（researchLabSci，与 library/institute 同括号相加）。 */
        + (s.lvl.researchlab || 0) * SB.BLD.researchLabSci
        /* ERA6：温水藻场升级（upg_warmalgalfarm）解锁后，每级（× 藻场等级）额外 +0.5 科技/s。
         *   ⚠️ 本作无独立「温水藻场」建筑，按「藻场等级」兑现（待标定口径，用户可调）。 */
        + (SB.economy ? SB.economy.upgSum(s, 'algalfarmSci') : 0) * (s.lvl.kelp || 0))
      * _obs * _cutter * _satScholar * _voySch * (SB.wonder ? SB.wonder.throneSciMul(s) : 1) * (Tt ? Tt.sci : 1) * (SB.civic ? SB.civic.cardSciOutMul(s) : 1) * (SB.civic ? SB.civic.govSciOutMul(s) : 1) * (SB.companyMul ? SB.companyMul(s, 'sci') : 1) * _sp * _gm
      * _lgSciMul * dt
      + (_lgSci ? _lgSci.oldTideSteleScienceRate : 0) * dt) * _challengeSciCulture;

    /* 启蒙沙龙卡（sciToCivic 0.15）：科技产出的 15% 转为市政点，且计入累计市政产出（意识形态门槛）。
     * 与 rates().culture 同源——都用 SB.economyInternals.sciOut(s) × 挑战乘区，保证面板===结算。
     * ⚠️ 这是**附加**产出：科技本身不减少，只是额外把 15% 科技量转成市政点（含 lifetimeCulture）。 */
    {
      var _salonFrac = (SB.civic && SB.civic.cardSciToCivic) ? SB.civic.cardSciToCivic(s) : 0;
      if (_salonFrac > 0) {
        var _salonAmt = P.sciOut(s) * _challengeSciCulture * dt;
        if (_salonAmt > 0) {
          s.res.culture = (s.res.culture || 0) + _salonAmt;
          s.lifetimeCulture = (s.lifetimeCulture || 0) + _salonAmt;
        }
      }
    }

    /* 4b) 市政点的两条来源（书手 + 议事厅）与市政卡/政体的平坦加成。
     * 【为什么平坦加成走 SB.civic.flow 而不是塞进 tick 里】它们来源是玩家在市政页上的
     *    选择（政体 +5/s 藻食、神秘主义卡 +0.3/s 科技），属于市政模块；经济层只负责
     *    「把它们变成资源」，不替市政模块决定给多少。取不到就当没有，绝不参与运算。 */
    /* ⚠️ 2026-10-13 性能：cultureRate 是纯读函数，下面两行用的是同一个值 ⇒ 只算一次
     *   （离线补算每 tick 白跑一遍，sim/_hoist-probe.mjs 实测 ~1µs/tick）。 */
    var _cult = cultureRate(s) * _challengeSciCulture;
    addRes(s, 'culture', _cult * dt);
    /* ⚠️ 意识形态「累计市政产出 ≥ X」必须查累计量而非存量：市政点采纳时被消费
     *    （civics.js 采纳分支 s.res.culture -= c.cost），存量会归零 ⇒ 必须单独累计追踪。 */
    s.lifetimeCulture = (s.lifetimeCulture || 0) + _cult * dt;
    var cv = _cv;
    if (cv) {
      /* ⚠️ 市政卡的平坦加成也是「产出」，同样吃灯塔的 +1% —— 与 rates 那两行同式
       *    （那里是 `(cv ? (cv.kelp || 0) : 0)` 各项各自乘）。 */
      if (cv.kelp) addRes(s, 'kelp', cv.kelp * _gmx * dt);
      if (cv.science) s.res.science += cv.science * (SB.civic ? SB.civic.cardSciOutMul(s) : 1) * (SB.civic ? SB.civic.govSciOutMul(s) : 1) * (SB.companyMul ? SB.companyMul(s, 'sci') : 1) * _gm * _lgSciMul * _challengeSciCulture * dt;
    }

    /* 4c) 商人产奢侈品（2026-09-28 用户规格 · 市政《对外贸易》解锁职业商人）。
     * ⚠️【此刻没有开销渠道，这是刻意的】用户明说「贸易系统与幸福度系统（这两个我们
     *    之后设计）」⇒ 本轮只铺资源线。等贸易规则落地，改动**只在这一行**加扣量，
     *    不必去翻别处。
     * ⚠️【乘 globalMul 与 cultureRate 同待遇】它是职业产出、不是加工产物，
     *    所以吃灯塔的全资源乘区（与 science / culture 那两行一致）。
     * ⚠️ 别漏 dt —— 本文件那条「写进资源池必须 × dt」的铁律就是被这行守着的。 */
    /* 4c) 幸福度恒温器 + 奢侈品产消（陆地贸易，2026-09-28 落地）。
     * ⚠️ 产出与消耗合在一处：luxury 既是 happy 的燃料，又有真实 sink（此前零消费端）。
     * 贸易供给 S = 商人产能（baseMul，不含 happy，防自激）；
     * 需求 D = 人口 × happyCost(H)（随 H 升变贵）；实际烧掉 = min(S, D)。
     * 恒温器 dH/dt = K·(S − D)：产能 > 需求 ⇒ H 升（欢欣），< ⇒ H 掉（动荡），自动收敛到均衡 H*。
     *   ⚠️ 上一版写成 supply=实际烧掉量，导致 supply−demand ≤ 0 恒成立 ⇒ H 永远只掉不升
     *      （数学上永远到不了正档）。改用「商人产能 S」作供给才正确。
     * ⚠️ 无贸易产能（商人=0）⇒ 民生轴中性（H=0 安定），不惩罚——与「神学前信仰不生效」同源：
     *    贸易系统不存在时，幸福度不应凭空扣全产。 */
    {
      /* 政体（2026-09-29）：寡头统治 +20% 奢侈品产出。与马具 toolMul **独立相乘**
       * （工具是职业乘区、政体是制度乘区），且**不含 happyMul**（防自激，见 happyMul 注）。 */
      /* ERA4（2026-09-30）：奇观「王国大交易所」的幸福度 +1 —— 与政体那条**同一类**：
       *    它是**常驻偏移量**，必须一并剥掉再算机制值，否则每帧累进 ⇒ 幸福度无限上漂。
       * （偏移量/供给/需求/收敛 全部抽到 SB.economy.happyStep 单一真源，见 economy.js，下方直接调用。） */
      /* ⚠️ 2026-10-05 用户拍板（方案 A）：删掉 `if (_S <= 0) { s.happy = _gb; }` 那条断供分支。**
       *   【它是什么 bug】同一个状态量有**两条更新规则**：else 分支是积分器
       *   （`H += K·(S−D)·dt`，连续演进），而断供分支是**一次性赋值** `s.happy = _gb`。
       *   `_gb` 是政体/奇观的**偏移量**、通常为 0 ⇒ **玩家把商人拉到 0 的瞬间，
       *   攒了几小时的幸福度一秒蒸发**。用户报「商人拉到 0 之后幸福度也直接清空了」。
       *   两条罪状：① 同一状态量两条语义不同的更新路径；② 注释自称「无民生不惩罚」，
       *   而它的实际效果恰恰是**惩罚玩家已攒的进度**（与意图相反）。
       * 【删掉之后为什么自洽】`_S = 0` 时自然落进积分器：
       *   · `Math.min(_S, _D) = 0` ⇒ **不烧任何奢侈品**（断供时库存不会被扣成负数）；
       *   · `H += K·(0 − D)·dt` ⇒ 幸福度**按恒定速率下滑**到 `HAPPY_FLOOR` 停住；
       *   · 再雇回商人 ⇒ 供给恢复 ⇒ H**重新爬升**（不是从 0 重新开始）。
       *   ⇒ 「断供 = 慢慢崩」而不是「断供 = 归零」，恒温器语义全程统一。
       * ⚠️【这让 2026-09-28 那条「贸易系统不存在时不惩罚」的设计前提失效 —— 而那个前提
       *    已经被同日的另一个改动作废：显示门从 `{job:'merchant'}` 改成 `{civic:'trade'}`
       *    （完成对外贸易就常显，商人一个都没有也显示）。那条设计的前提是
       *    「商人=0 时这条线根本不存在」，现在玩家看得见它、也看得见自己缺商人，
       *    断供就该有代价。**别把 `if (_S <= 0)` 加回来。** */
      {
        /* ⚠️ 政体幸福度是**偏移量**不是收敛增量：先剥掉上一帧偏移得纯机制值，
         *    用机制值算需求/收敛，最后加回偏移。否则每帧把 bonus 累进 _H，
         *    幸福度会无限上漂（与「happy 是状态量」冲突）。换政体瞬间即跳新偏移，符合直觉。 */
        /* 恒温器逻辑已抽成 SB.economy.happyStep(s, dt) 单一真源（见 economy.js）：
         * 在线逐 tick 与离线半解耦积分器共用同一份，保证 happy 轨迹逐位一致（面板===结算）。
         * skipHappy：离线半解耦路径下，幸福度由 integrateFoodPop 在 0.1s 微步内自行推进
         * （与食物同栅格重采样），避免在 tick 里整块推进一次导致 happy 整段偏旧；此时此处让位。 */
        if (!(opts && opts.skipHappy)) SB.economy.happyStep(s, dt);
      }
      /* 4c') 商人副产（2026-09-30 · 市政《中世纪集市》解锁2）：每名商人同时产出
       *   科学 +0.05/秒、市政点（culture）+0.05/秒。市政**完成即生效**（这是解锁2，
       *   不是政策卡——没有「装卡」这道闸）。走 globalMul，与学者/书手同待遇。
       *   ⚠️ 放在 4c 块里（商人=0 时这段也是 0，不多算）；直接 +=，与本块 cv 段同款。 */
      if (s.civics && s.civics.market && j.merchant) {
        /* ERA5（2026-09-30 · 中世纪集市解锁2）：每名商人 +0.05 科技/s、+0.05 市政点/s，
         *   走 globalMul 与学者/书手同待遇（与 4c' 主注释一致）。
         *   ⚠️ 学校加成已于 2026-10-21 从「每商人」改为「每名鲛人」（见下方 4c'' 独立块），此处移除旧耦合。 */
        s.res.science += j.merchant * (SB.BLD.marketJobSci || 0) * (SB.civic ? SB.civic.cardSciOutMul(s) : 1) * (SB.civic ? SB.civic.govSciOutMul(s) : 1) * (SB.companyMul ? SB.companyMul(s, 'sci') : 1) * _gm * _lgSciMul * _challengeSciCulture * dt;
        s.res.culture += j.merchant * (SB.BLD.marketJobCulture || 0) * _gm * _challengeSciCulture * dt;
      }
      /* 4c'') 学校（ERA5 · 2026-10-21 改）：每名鲛人 +schoolMermanSci 科技/s（每级），
       *   与学者/商人同乘区（cardSciOutMul·govSciOutMul·companyMul·globalMul·legacy·challenge）。
       *   ⚠️ 不再门控「中世纪集市 / 商人>0」——学校对全人口 s.pop 生效，与职业无关。
       *   ⚠️ 与 rates().science 内的学校项逐字同构（漏一路 = 面板撒谎）。 */
      if ((s.lvl.school || 0) > 0 && (s.pop || 0) > 0) {
        s.res.science += (s.pop || 0) * (s.lvl.school || 0) * (SB.BLD.schoolMermanSci || 0)
          * (SB.civic ? SB.civic.cardSciOutMul(s) : 1) * (SB.civic ? SB.civic.govSciOutMul(s) : 1)
          * (SB.companyMul ? SB.companyMul(s, 'sci') : 1) * _gm * _lgSciMul * _challengeSciCulture * dt;
      }
    }

    /* 4d) 信仰（2026-09-28 用户规格 · 市政《神学》解锁的资源线与建筑「神庙」）。
     * ⚠️【神学前恒为 0，这是门控不是漏接】2026-09-30 修：faithRate 内部读 resUnlocked(s,'faith')
     *    （⇔ s.civics.theology），神学前直接 return 0 ⇒ 信仰不增长、全产加成也不触发。
     *    完成《神学》后才有基础产出（人口 × FAITH_PER_POP），神庙乘区叠加上去。
     *    与面板 faith 行 gate 同一条 unlock 判定，不再出现「后台偷偷攒信仰」的口径漏洞。
     * ⚠️ 别漏 dt —— 与上面 luxury 那行同一条铁律。 */
    addRes(s, 'faith', faithRate(s) * dt);

    // 5) 口粮（产/增/省/储四件事都在这里汇合）
    /* 暖石开关：它必须在 foodRate 之前算——烧掉多少决定了这一 tick 顶住多少，
     * 反过来「这一 tick 顶住了多少」又决定了下一 tick 还烧不烧（石不够就顶不住）。
     * 【warmBurning 是本帧的瞬时标记，不是存档字段】见第 8 步末尾的清位。 */
    s.warmBurning = false;
    if (!(opts && opts.skipFoodPop)) {
    var warm = warmRelief(s, dt);
    addRes(s, 'kelp', foodRate(s, cold, warm) * dt);
    s.res.kelp -= foodUse(s) * dt;
    if (s.res.kelp < 0) {
      s.res.kelp = 0;
      s.famine += dt / 0.1; // 保持旧口径：60 个 0.1 秒步长后饿死
      if (s.famine >= 60 && s.pop > (SB.challenges && SB.challenges.playing(s, 'last_generation') ? 0 : 1)) {
        s.pop--; s.famine = 0; s.famineDeaths++;
        SB.folk.reconcile(s);   // 减员后超额职业位退回闲置池
        SB.folk.reconcileRobot(s);   // B7：robotbay 降级后机器人超额退回（防御性）
        if (emit) emit(tr('ui.log.famine.death', null, '藻食耗尽，有人饿死了。'));
      }
    } else s.famine = 0;

    /* 6) 生育（两道门：口粮 + 住房）
     * 【2026-09-26 第二次改判：软容量 → 真硬上限，见 economy.popCap 的注】
     * 上一版是「只要有余粮就一直生，超住只减速」——实测那点减速（每超 1 人 +5%）
     * 几乎不起作用：上限 0 也能 41 分钟养到 18 人，而屏幕上却写着
     * 「族民 7（人口上限 2）」，玩家读到的只能是 bug。
     * 现在住满即停，原因由 UI 写出来（旧版拆硬墙怕的是「原因读不出来」，不是墙本身）。
     * ⚠️ 停摆时把 _grow 归零（不攒进度）：否则「盖好住房那一瞬间白送一个人」，
     *   而且玩家能卡准——先攒满进度条再点建造。归零也让 UI 的「停摆」态名副其实。 */
    if (!isFull(s) && !(SB.challenges && SB.challenges.playing(s, 'last_generation')) && s.res.kelp > SB.CFG.GROW_KEEP) {
      s._grow += dt;
      var growNeed = SB.economy ? SB.economy.growthDuration(s) : SB.CFG.GROW_NEED;
      if (s._grow >= growNeed) { s._grow = 0; s.pop++; if (emit) emit(tr('ui.log.population.birth', null, '生育：一名族民降生。')); }
    } else s._grow = 0;
    s.peak = Math.max(s.peak, s.pop);
    /* ERA7（2026-10）：政策卡《公摊面积》取下后 +0.5/人口建筑 消失 ⇒ 人口上限可能跌破当前人口。
     * ERA10 流浪泰拉（2026-10-31 用户拍）：水舱停用 = 断电，上限**立刻**降，人口**缓慢**降。
     * ⚠️ 旧实现直接 `s.pop = cap`（瞬间蒸发），玩家读到的只能是「凭空少人」。
     * 现在按整数秒结算：每秒离开 max(1, 超额×CFG.POP_OVER_LEAVE) 人，见 config.js 该常量注。
     * ⚠️ 用累加器 `_overT` 而不是每 tick 直接减：tick 的 dt 有 0.1 / 1 / 补算多种，
     *   按 tick 减会让 0.1 步长变成 10 倍速；`while` 保证大 dt（离线补算）也不会漏结算。
     * ⚠️ 减员后必须走 folk.trimJobsToPop：只钳 pop 不收回岗位 ⇒ idle = pop − Σjobs 变负
     *   （2026-10-27 用户报过的「闲置 −3」就是这条路径）。 */
    var _capNow = SB.economy ? SB.economy.popCap(s) : Infinity;
    if (s.pop > _capNow) {
      s._overT = (s._overT || 0) + dt;
      var _lostPop = 0;
      while (s.pop > _capNow && s._overT >= 1) {
        s._overT -= 1;
        var _excess = s.pop - _capNow;
        var _leave = Math.max(1, Math.round(_excess * (SB.CFG.POP_OVER_LEAVE || 0)));
        if (_leave > _excess) _leave = _excess;
        s.pop -= _leave;
        _lostPop += _leave;
      }
      if (_lostPop > 0) {
        if (SB.folk && SB.folk.trimJobsToPop) SB.folk.trimJobsToPop(s);
        if (emit) emit(tr('ui.log.population.cap_reduced', { peopleLost: _lostPop }, '人口上限下降：' + _lostPop + ' 名族民离开（超出上限）。'));
      }
    } else s._overT = 0;

    // 7) 冻伤（仅冰封期）
    if (cold < 1) {
      s.coldTicks += dt;
      var perStepRisk = SB.CFG.FREEZE_CHANCE * (1 - warmCap(s) * 2) * 0.1
        * (1 - (SB.veilFx && SB.veilFx.geneFreezeCut ? SB.veilFx.geneFreezeCut() : 0));
      var risk = perStepRisk > 0 ? 1 - Math.pow(1 - perStepRisk, dt / 0.1) : 0;
      /* ⚠️ 2026-09-28：这里原本**裸调 Math.random**，于是每次跑 e2e 的整局时长都在抖
       *    （实测 7.79h / 8.22h 交替出现）—— 时长不可复现就没法拿来标定。
       *    economy.js 第 54 行那条「随机源走 SB.rng 而不裸调 Math.random」的纪律
       *    一直**只有注释没有实现**，缺的就是这一句。补上后模拟可复现；
       *    生产侧没有 SB.rng 时仍走 Math.random，玩家看到的随机性一点没变。 */
      if (s.pop > (SB.challenges && SB.challenges.playing(s, 'last_generation') ? 0 : 1) && risk > 0 && (SB.rng ? SB.rng() : Math.random()) < risk) {
        s.pop--; s.frostDeaths++;
        SB.folk.reconcile(s);   // 减员后超额职业位退回闲置池
        SB.folk.reconcileRobot(s);   // B7：robotbay 降级后机器人超额退回（防御性）
        if (emit) emit(tr('ui.log.frostbite.death', null, '冰封期冻死了一名族民。'));
      }
    }

    } // 闭合 if (!(opts && opts.skipFoodPop))：food/pop 段整体交给 integrateFoodPop 接管

    /* 7b) 水体污染死亡（2026-11-02）。
     * ⚠️ 两种 dt 都要到这里：常规 tick（dt=0.1~1）走本行；离线/高速因为 skipFoodPop 跳过
     *   上面整段，改由 offline-scheduler.foodAdvanceMicro 每 0.1s 微步掷（两处同函数、
     *   同 `1−(1−p)^dt` 折算，所以步长怎么变人口损失口径都不变）。
     * ⚠️ 每 tick 对**整个人口**只掷一次、最多死 1 人（用户定案 Q）：概率**不乘人口数**。
     *   写成 `pop × p` 会让 30 人时死亡率 30 倍，玩家读到的是「一秒钟全灭」。
     * ⚠️ 顺序：排在冻伤之后。两条死亡线都改 s.pop、常规周目保留最后一人，
     *   顺序本身不影响结果，但**写死**才不会以后插入新死亡源时被悄悄改序。
     * ⚠️ emit 签名两种：tick 的 emit(msg) 单参；离线那个是 emit(msg, at)。pollutionRollDeath
     *   用 `arguments` 判 at，所以这里只传两个参数是对的。 */
    pollutionRollDeath(s, dt, emit);

    // 8) 天壳推进（基础削壳 + 祭坛削壳）
    SB.shell.tickShell(s, dt, emit, opts);
    /* ⚠️ 星空槽（starExplore）的累积**不放这里**：它按「真实帧时」推进
     *   （game.loop 里 `elapsed * speed * adMul()`；离线由 drainCatchUp 按真实离线秒另算），
     *   而本函数吃的是逻辑步长 dt —— 放这里会变成两套口径、倍速与离线各算一遍。
     *   ⇒ 累积只由 SB.shell.tickStar 在 game.js 的两个入口推进（内部自己判壳厚/已破壳）。
     *   ⚠️ 2026-11-03 更正：本条注释此前写的是「economy.tick 在 s.broken 时顶部直接早退，
     *     放这里是死代码」。那句早退已删，破壳后本函数照跑；上面这条口径理由才是它不在本函数里的原因。 */

    /* ERA4（2026-10-01）：换季那一发资源不在 tick 里直接发——tick 中途状态半更新，
     * 此刻读 rates() 拿到的数值口径是脏的。只置标记，由 game 主循环在 tick 返回后、
     * 状态已自洽的时机调用 seasonGrant 发放（见 seasonGrant 注）。 */
    if (_seasonChanged && s.civics && s.civics.explore && (s.lvl.caravanserai || 0) >= 1)
      s._seasonGrantPending = true;
    if (SB.war && SB.war.tick) SB.war.tick(s, dt, emit, opts);
  }

  /* 每种资源的**净**速率（/秒），给 UI 显示总获得速率用。
   * ⚠️ 不是另写一套公式：逐项复用 tick 里的同款算式（含加工的 min(速率, 库存) 上限、
   * 祭坛烧燃料、口粮消耗），保证「面板显示的速率」与「实际结算」永不脱节。
   * 此前 UI 完全不显示速率，玩家只能看数字涨跌猜产线是否为正——尤其是
   * 热泉炉把矿砂转成精铁这类「一进一出」的中间资源，
   * 净值可能是负的（转出 > 产出），不显示根本无从发现。 */
  SB.economyTickParts = SB.economyTickParts || {};
  SB.economyTickParts.tick = tick;
})(typeof window !== 'undefined' ? window : globalThis);
