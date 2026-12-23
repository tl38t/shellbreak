/* 天壳 / SHELLBREAK — 科技树玩法层
 *
 * 三件事，与文明6 一一对应：
 *   1. **尤里卡（揭示）** —— 条件达成 ⇒ 节点从「未知」变成「可见」，并把差多少摊开。
 *      ⚠️ 2026-09-26 用户再次确认：**不折算**——不做 Civ6 原版「灵光一闪」白送部分进度那种事。
 *      这是**定案，不是待办**：条件是达成 ⇒ 整项从「未知」变「可研究」，科技该多少还是多少。
 *      ⚠️【2026-09-26 同日补：这条现在真的是门禁了】用户看到截图里「尤里卡写着 0/60，
 *      科技内容却已经亮着、按钮还能点」，指出这不对。于是「达成过」被拆成一本独立的
 *      台账（state.eurekaMet），canStudy 拿它当第四条门禁，渲染也拿它决定亮不亮内容。详见
 *      discover / metOf。**改这两处之前先读它们上面那段注释**——没达成过的科技现在
 *      既看不见名字、也买不了。
 *      以后别把它当成「还没做完的功能」顺着补上（首次拍板见 docs/TECH_TREE_v0.2.md §8，
 *      二次确认见 docs/TECH_TREE_v0.3.md §11）。
 *   2. **研究（投科技）** —— 即时扣费：科技够就点一下立刻掌握（用户拍板，沿用旧手感）。
 *      条件是「已揭示」+「前置科技已掌握」+「本纪元内」。
 *   3. **纪元推进** —— 本纪元关键节点（key）全部掌握 ⇒ 进入下一纪元，
 *      **下一纪元的尤里卡条件此刻才转为可见**。这就是「循环往复」的那道闸门。
 *
 * 奇迹装置（破冰祭坛）锁在纪元五，见 habitat.unlocked 的 era 判定。
 *
 * ⚠️ 尤里卡条件与 requiredTech 不能指向同一件东西（详见 techs.js 里 smelt 那条注释）：
 *    条件指建筑 → 建筑又被锁在该科技后面 ⇒ 永远建不起来，且看起来像「只是慢」。
 */
(function (root) {
  'use strict';
  var SB = root.SB || (root.SB = {});

  function isEnglishLocale() {
    return !!(SB.i18n && SB.i18n.isEnabled && SB.i18n.isEnabled() &&
      SB.i18n.getLocale && SB.i18n.getLocale() === 'en-US');
  }
  function translatedLocaleEnabled() {
    return !!(SB.i18n && SB.i18n.isEnabled && SB.i18n.isEnabled() &&
      SB.i18n.getLocale && SB.i18n.getLocale() !== 'zh-CN');
  }
  function hasLocaleKey(key) {
    var locale = SB.i18n && SB.i18n.getLocale ? SB.i18n.getLocale() : 'zh-CN';
    var dictionary = root.ShellbreakLocales && root.ShellbreakLocales[locale];
    return !!(dictionary && typeof dictionary[key] === 'string');
  }
  function tr(key, params, fallback) {
    var value = translatedLocaleEnabled() && hasLocaleKey(key) && SB.i18n.t
      ? SB.i18n.t(key, params) : '';
    return value || fallback || '';
  }
  function localizedName(key, fallback) {
    return tr(key, null, fallback);
  }

  function byId(id) {
    var T = SB.TECHS || [];
    for (var i = 0; i < T.length; i++) if (T[i].id === id) return T[i];
    return null;
  }
  function byEra(n) {
    var T = SB.TECHS || [], out = [];
    for (var i = 0; i < T.length; i++) if (T[i].era === n) out.push(T[i]);
    return out;
  }

  /* ══ 树的几何（文明 6 式横卷）═════════════════════════════════════
   * 用户 2026-09-26 两次纠正都指向同一件事：他要的「文明 6 那种科技树」不是
   * 带「第 N 层」小标题的竖排列表 —— 列表里层一和层二读起来是**上下并列**，
   * 玩家看不出先后；文明 6 是把节点摆成 (列, 行) 的横卷，列 = 推进方向，
   * 前置到本项之间画连线，图比视口宽，靠横向滚动看后面的纪元。
   *
   *   x（列）= **数据里的 `layer`**（techs.js 里声明）；同一时代保留层级间距，
   *                并把该时代最早实际层级归一到本地第 0 列；跨时代只留紧凑像素间距。
   *                逻辑列仍是 0 起点，换算在 colOf() 里。
   *   y（行）= 由下面 layout() 自动分配：同一列不许撞行，**其余尽量紧凑**
   *            —— 行是排版的产物，不是形状。形状必须落在数据里，只写在注释里的
   *            「层」已经骗过一次人（2026-09-26 那次就是形状只在注释里，面板照旧平铺）。
   *
   * ⚠️ 两个坑：
   *   ① 列基准（eraBase）按每个时代实际占用的列数累加；像素间隔另走 eraOffset，
   *      所以
   *      给任一纪元改 layer，后面所有纪元的位置都会平移 —— 改之前先跑 e2e 的
   *      「几何」一节，它把各纪元的列区间和层号都钉住了。
   *   ② 节点只渲染**已揭示**的。未揭示的节点不上图，于是连线也只在两端都可见时才画，
   *      否则会画出一条指向空气、而空气过一会儿又变成别的节点的线。 */
  /* ⚠️ W/H 是节点卡片的像素尺寸，改它等于改树里所有格子的大小；
   *    COL/ROW 是列/行之间留的空隙。
   *
   *    H 的来历（**真实浏览器量出来的，别凭手感改**）：一张卡最多要装四行 ——
   *      名字 18 + 效果（最多两行）26+2 + 尤里卡条件 14+2 + 进度条 3+3 + 研究按钮 20
   *      + 卡片内边距 4/5  =  99，实测最挤的一张（书写：两行效果 + 进度条）**102px**。
   *    76 那版装不下：`.technode` 是 flex 列 + overflow:hidden，超出的部分不是「溢出可见」，
   *    而是被 flex-shrink **压扁** —— 效果行与条件行拦腰截断，就是用户 2026-09-26 报的
   *    「这里显示不全」。106 = 实测 102 + 4px 余量（不同节点的「关键」标签与字体
   *    亚像素渲染会差一两像素）。改小它，e2e 的「卡片高够装四行」会立刻红。 */
  var GEO = { W: 156, H: 106, COL: 94, ROW: 20, PADX: 46, PADY: 52, ERAPAD: 30 };
  /* 桌面树卡片按确认稿横向加宽；卡间距仍为 54px，窄屏继续沿用紧凑几何。 */
  var DESKTOP_GEO = { W: 255, H: 100, COL: 54, ROW: 20, PADX: 46, PADY: 52, ERAPAD: 30 };
  var COL_PITCH = GEO.W + GEO.COL;
  var ROW_PITCH = GEO.H + GEO.ROW;
  var layoutCache = {}, layoutCacheTechs = null;

  function isDesktopTreeViewport() {
    return !!(root.matchMedia && root.matchMedia('(min-width: 761px)').matches);
  }

  /* 列号 = 时代逻辑基准 + (layer − 本时代最早实际 layer)。
   * layer 仍决定时代内部的先后和列距，但数据里从 layer 3 起步的时代不会因此
   * 在开头留下两列空白。x 用相同的本地层级偏移，再加 eraOffset；横幅和锚点也共用
   * eraOffset，保证都与该时代的首个实际节点对齐。 */
  function colOf(t, eraBase, minL) {
    return (eraBase[t.era] || 0) + (t.layer || 1) - (minL[t.era] || 1);
  }

  /* 科技树与市政树共用的行序整理器：列由数据层级决定，行只服从图的依赖关系。
   * preferred 是每列的初始阅读顺序；pinnedRow 只给科技树保留少量明确锚点。
   * 多轮前/后向重心扫描后，选择交叉数最低的一版，避免两张树各自长出不同算法。 */
  function orderGraphRows(nodes, columns, edges) {
    var byId = Object.create(null), colNodes = Object.create(null), orders = Object.create(null);
    var rows = Object.create(null), parents = Object.create(null), children = Object.create(null);
    var nodeIndex = Object.create(null), i, n, c, key;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i]; byId[n.id] = n; nodeIndex[n.id] = i;
      key = '$' + n.col; (colNodes[key] = colNodes[key] || []).push(n);
    }
    for (i = 0; i < columns.length; i++) {
      c = columns[i]; key = '$' + c;
      colNodes[key] = colNodes[key] || [];
      colNodes[key].sort(function (a, b) {
        var ap = typeof a.preferred === 'number' ? a.preferred : 0;
        var bp = typeof b.preferred === 'number' ? b.preferred : 0;
        return ap - bp || (a.id < b.id ? -1 : a.id > b.id ? 1 : nodeIndex[a.id] - nodeIndex[b.id]);
      });
      orders[key] = colNodes[key].map(function (node) { return node.id; });
    }
    for (i = 0; i < edges.length; i++) {
      n = edges[i];
      if (!byId[n.from] || !byId[n.to]) continue;
      (parents[n.to] = parents[n.to] || []).push(n.from);
      (children[n.from] = children[n.from] || []).push(n.to);
    }

    function pinned(node) { return typeof node.pinnedRow === 'number' && node.pinnedRow >= 0; }
    function placeColumn(column) {
      var k = '$' + column, list = colNodes[k] || [], ids = orders[k] || [];
      var fixedRows = Object.create(null), fixed = [], free = [], rr, node;
      for (var ci = 0; ci < list.length; ci++) if (pinned(list[ci])) fixed.push(list[ci]);
      fixed.sort(function (a, b) {
        return a.pinnedRow - b.pinnedRow || nodeIndex[a.id] - nodeIndex[b.id];
      });
      for (ci = 0; ci < fixed.length; ci++) {
        node = fixed[ci]; rr = Math.floor(node.pinnedRow);
        while (fixedRows['$' + rr]) rr++;
        fixedRows['$' + rr] = node.id; rows[node.id] = rr;
      }
      for (ci = 0; ci < ids.length; ci++) if (!pinned(byId[ids[ci]])) free.push(ids[ci]);
      var freeRows = [];
      for (rr = 0; freeRows.length < free.length; rr++) if (!fixedRows['$' + rr]) freeRows.push(rr);
      for (ci = 0; ci < free.length; ci++) rows[free[ci]] = freeRows[ci];
      ids = ids.slice();
      ids.sort(function (a, b) { return rows[a] - rows[b] || nodeIndex[a] - nodeIndex[b]; });
      orders[k] = ids;
    }
    function restoreRows() {
      for (var ci = 0; ci < columns.length; ci++) placeColumn(columns[ci]);
    }
    function copyOrders(source) {
      var copy = Object.create(null);
      for (var ci = 0; ci < columns.length; ci++) {
        var k = '$' + columns[ci]; copy[k] = source[k].slice();
      }
      return copy;
    }
    function edgeY(edge, x) {
      var a = rows[edge.from], b = rows[edge.to];
      return a + (b - a) * (x - edge.fromCol) / (edge.toCol - edge.fromCol);
    }
    function crossingCount() {
      var count = 0;
      for (var ei = 0; ei < edges.length; ei++) {
        var ea = edges[ei];
        for (var ej = ei + 1; ej < edges.length; ej++) {
          var eb = edges[ej];
          var left = Math.max(ea.fromCol, eb.fromCol), right = Math.min(ea.toCol, eb.toCol);
          if (right <= left) continue;
          var startDelta = edgeY(ea, left) - edgeY(eb, left);
          var endDelta = edgeY(ea, right) - edgeY(eb, right);
          if (startDelta * endDelta < -0.0001) count++;
        }
      }
      return count;
    }
    function sweepColumn(column, forward) {
      var k = '$' + column, ids = orders[k].slice(), free = [], orderIndex = Object.create(null);
      for (var ii = 0; ii < ids.length; ii++) orderIndex[ids[ii]] = ii;
      for (ii = 0; ii < ids.length; ii++) {
        var id = ids[ii], neighbors = forward ? parents[id] : children[id], sum = 0, count = 0;
        if (neighbors) for (var ni = 0; ni < neighbors.length; ni++) {
          var neighbor = byId[neighbors[ni]];
          if ((forward && neighbor.col < column) || (!forward && neighbor.col > column)) {
            sum += rows[neighbor.id]; count++;
          }
        }
        if (!pinned(byId[id])) free.push({ id: id, score: count ? sum / count : rows[id], prior: orderIndex[id] });
      }
      free.sort(function (a, b) {
        return Math.abs(a.score - b.score) > 0.0001 ? a.score - b.score : a.prior - b.prior;
      });
      var next = [], fi = 0;
      for (ii = 0; ii < ids.length; ii++) next.push(pinned(byId[ids[ii]]) ? ids[ii] : free[fi++].id);
      orders[k] = next;
      placeColumn(column);
    }

    restoreRows();
    var bestOrders = copyOrders(orders), bestCrossings = crossingCount();
    for (var pass = 0; pass < 12; pass++) {
      var forward = pass % 2 === 0;
      for (i = 0; i < columns.length; i++) {
        var columnIndex = forward ? i : columns.length - 1 - i;
        sweepColumn(columns[columnIndex], forward);
      }
      var crossings = crossingCount();
      if (crossings < bestCrossings) { bestCrossings = crossings; bestOrders = copyOrders(orders); }
    }
    orders = bestOrders;
    restoreRows();
    return { rows: rows, crossings: bestCrossings };
  }
  SB.treeLayout = SB.treeLayout || {};
  SB.treeLayout.orderRows = orderGraphRows;

  function layout(desktop) {
    if (desktop == null) desktop = isDesktopTreeViewport();
    var G = desktop ? DESKTOP_GEO : GEO;
    var colPitch = G.W + G.COL, rowPitch = G.H + G.ROW;
    var cacheKey = desktop ? 'desktop' : 'mobile';
    var T = SB.TECHS || [];
    if (layoutCacheTechs !== T) { layoutCache = {}; layoutCacheTechs = T; }
    if (layoutCache[cacheKey]) return layoutCache[cacheKey];
    var byEra = {}, maxL = {}, minL = {}, e, i, t;
    var colNodes = Object.create(null), byId = Object.create(null), indexById = Object.create(null);
    for (i = 0; i < T.length; i++) {
      t = T[i];
      (byEra[t.era] = byEra[t.era] || []).push(t);
      maxL[t.era] = Math.max(maxL[t.era] || 1, t.layer || 1);
      minL[t.era] = Math.min(minL[t.era] == null ? Infinity : minL[t.era], t.layer || 1);
      byId[t.id] = t;
      indexById[t.id] = i;
    }
    /* 各时代把最早实际层级归一到本地第 0 列；时代分隔另用 G.ERAPAD 像素控制，
     * 不为缺失的前置层级和时代边界浪费整列空间。 */
    var eraBase = {}, eraOffset = {}, base = 0, xOffset = 0, blocks = [];
    for (e = 1; e <= 12; e++) {
      if (!byEra[e]) break;
      var span = maxL[e] - minL[e] + 1;
      eraBase[e] = base;
      eraOffset[e] = xOffset;
      blocks.push({ era: e, x0: base, cols: span, start: base, offset: xOffset });
      base += span;
      xOffset += span * colPitch + (byEra[e + 1] ? G.ERAPAD : 0);
    }
    var columns = [], col, key;
    for (i = 0; i < T.length; i++) {
      t = T[i];
      col = colOf(t, eraBase, minL);
      key = '$' + col;
      (colNodes[key] = colNodes[key] || []).push(t);
      if (columns.indexOf(col) < 0) columns.push(col);
    }
    columns.sort(function (a, b) { return a - b; });

    /* 行序先沿用原阅读顺序，再交给科技 / 市政共用的依赖图排序器。
     * 具名 treeRow 继续作为固定锚点；布局只改上下位置，不触碰科技规则。 */
    var graphNodes = [], graphEdges = [], cells = {};
    for (i = 0; i < columns.length; i++) {
      col = columns[i]; key = '$' + col;
      var columnNodes = colNodes[key];
      columnNodes.sort(function (a, b) {
        var ar = typeof a.treeRow === 'number' && a.treeRow >= 0;
        var br = typeof b.treeRow === 'number' && b.treeRow >= 0;
        if (ar !== br) return ar ? -1 : 1;
        if (ar && a.treeRow !== b.treeRow) return a.treeRow - b.treeRow;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : indexById[a.id] - indexById[b.id];
      });
      for (var oi = 0; oi < columnNodes.length; oi++) {
        var initialNode = columnNodes[oi];
        graphNodes.push({ id: initialNode.id, col: col, preferred: oi,
          pinnedRow: typeof initialNode.treeRow === 'number' ? initialNode.treeRow : null });
      }
    }
    for (i = 0; i < T.length; i++) {
      t = T[i];
      if (!t.reqs || !t.reqs.length) continue;
      col = colOf(t, eraBase, minL);
      for (var r = 0; r < t.reqs.length; r++) {
        var parent = byId[t.reqs[r]];
        if (!parent) continue;
        var parentCol = colOf(parent, eraBase, minL);
        graphEdges.push({ from: parent.id, to: t.id, fromCol: parentCol, toCol: col });
      }
    }
    var rowLayout = orderGraphRows(graphNodes, columns, graphEdges), rows = rowLayout.rows;

    for (i = 0; i < T.length; i++) {
      t = T[i]; col = colOf(t, eraBase, minL);
      var row = rows[t.id];
      cells[t.id] = {
        id: t.id, era: t.era, layer: t.layer || 1, col: col, row: row,
        x: G.PADX + eraOffset[t.era] + ((t.layer || 1) - minL[t.era]) * colPitch,
        y: G.PADY + row * rowPitch
      };
    }
    var maxRight = 0, maxRow = 0;
    for (var k in cells) {
      maxRight = Math.max(maxRight, cells[k].x + G.W);
      if (cells[k].row > maxRow) maxRow = cells[k].row;
    }
    var w = G.PADX + maxRight;
    var h = G.PADY * 2 + maxRow * rowPitch + G.H;

    /* 连线：从前置节点的右腰出发、到本节点的左腰，走一条三次贝塞尔。
     * 两端都必须在 cells 里（数据写错 id 时这里会静默少一条线，于是有断言盯着）。 */
    var edges = [];
    for (i = 0; i < T.length; i++) {
      t = T[i];
      if (!t.reqs || !t.reqs.length) continue;
      var to = cells[t.id];
      if (!to) continue;
      for (var r = 0; r < t.reqs.length; r++) {
        var from = cells[t.reqs[r]];
        if (!from) continue;
        var x1 = from.x + G.W, y1 = from.y + G.H / 2;
        var x2 = to.x, y2 = to.y + G.H / 2;
        var dx = Math.max(40, (x2 - x1) / 2);
        edges.push({
          from: t.reqs[r], to: t.id, done: false,
          d: 'M' + x1 + ' ' + y1 + ' C' + (x1 + dx) + ' ' + y1 + ' ' + (x2 - dx) + ' ' + y2 +
             ' ' + x2 + ' ' + y2
        });
      }
    }
    var result = {
      geo: G, pitch: { col: colPitch, row: rowPitch }, w: w, h: h, cells: cells, edges: edges, blocks: blocks,
      crossings: rowLayout.crossings,
      colOf: function (id) { return cells[id] ? cells[id].col : -1; },
      rowOf: function (id) { return cells[id] ? cells[id].row : -1; }
    };
    layoutCache[cacheKey] = result;
    return result;
  }

  /* 某个纪元在长卷里的锚点 x —— 点纪元按钮时把横向滚动落在这里。
   *
   * ⚠️ 值是时代像素偏移，**不是**纪元横幅的 left（那还要 + PADX）。差别就是这一下：
   *    横滚的目标是**画布坐标 − 视口左内边距**，于是滚过去之后纪元横幅恰好落在
   *    x = PADX 处 —— 与「长卷最左边没有死区」是同一条边距。纪元一的锚点因此是 0，
   *    也就是「点纪元一 = 回到开面板时的位置」，不需要为它写特例。
   * ⚠️ 用 blocks 的 offset 而不是「该纪元节点的最小列」：标题轨道与跳转锚点共用同一基准；
   *    取节点最小列会在「某纪元第一个节点的 layer 不是 1」时错位。 */
  function eraAnchorX(era, desktop) {
    var L = layout(desktop == null ? isDesktopTreeViewport() : desktop);
    for (var i = 0; i < L.blocks.length; i++) {
      if (L.blocks[i].era === era) return L.blocks[i].offset;
    }
    return 0;
  }

  // ── 尤里卡条件判定 ────────────────────────────────────────────────
  /* ── 一趟 discover 内共享的 rates() 快照（2026-11-17，性能） ──
   * 为什么需要：`case 'rate'` 要跑一遍完整 rates()（20+ 乘区 × 遍历已解锁的卡/政策/奇观/
   *   特权），而 discover 会逐科技调 condMet。同一份状态在一趟扫描内**完全不变**，
   *   却要为每个 rate 类条件各算一次 —— 实测占补算每步 78% 的 rates 调用来自这里。
   *
   * ⚠️ 为什么只在 discover 趟内共享，**不做成全局缓存**：condMet 同时被渲染（metOf）、
   *   canStudy（studyBlocked）、panelOpen 逐帧调用，那些调用之间 s.res 在变而 techVer 不变，
   *   全局缓存会让面板显示过期的达成状态（正是 2026-11-03「面板正常但按钮灰」那类事故的形状）。
   *
   * 趟内为什么安全：discover 是纯扫描，不推进时间、不写 s.res；唯一可能改变 rates 的写点
   *   是「免费项揭示即掌握」（`s.techs[id]=true`），而那一行必带 `s.techVer++`
   *   （tech.js 里标注的 tech.mul 缓存契约）⇒ 正好被下面的失效键捕获，会自动重算。
   * 与 `settleFree` 的关系：它在 discover 之外单独跑（只认 free 项、最多 1 个），不共享，
   *   保持原样 —— 少一个共享点就少一处「将来改了忘同步」的风险。 */
  var _dscSnap = null;
  function ratesForCond(s) {
    if (!SB.economy || !SB.economy.rates) return null;
    var sp = _dscSnap;
    if (sp && sp.s === s) {
      var ver = s.techVer | 0;
      if (!sp.rt || sp.ver !== ver) { sp.rt = SB.economy.rates(s); sp.ver = ver; }
      return sp.rt;
    }
    return SB.economy.rates(s);
  }

  function ascensionMetaNow() {
    return (SB.game && SB.game.meta) ? SB.game.meta() : null;
  }
  function ascensionPathName(id) {
    /* 2026-12-10 补 'vo'：虚境升华开放后，任何带 path 的条件（pathOpened / ascensionInvestment）
     * 一旦指向它，旧码会把 id 原样印成「vo」—— i18n 缺词时的回退必须仍是中文名。 */
    var fallback = id === 'si' ? '硅基承续' : id === 'gn' ? '生命织章' : id === 'vo' ? '虚境升华' : id;
    return tr('ui.veil.path.name.' + id, null, fallback);
  }
  function ascensionPathInvestment(path) {
    return SB.veilFx && SB.veilFx.ascensionPathInvestment
      ? Math.max(0, Number(SB.veilFx.ascensionPathInvestment(path)) || 0) : 0;
  }
  function ascensionTotalSpent(meta) {
    var spent = Number(meta && meta.veil && meta.veil.spentPoints);
    return isFinite(spent) && spent > 0 ? spent : 0;
  }
  function armadaCountThisAscension(s, meta) {
    return SB.prestige && SB.prestige.armadaCountThisAscension
      ? SB.prestige.armadaCountThisAscension(s, meta) : 0;
  }

  function conditionRequirement(s, c) {
    var need = Number(c && c.n) || 0;
    if (c && c.t === 'gathered' && c.r === 'stardust'
        && SB.challenges && SB.challenges.veilRequirementMul)
      need *= SB.challenges.veilRequirementMul(s);
    return need;
  }

  function generationGate(s, c) {
    if (!c || !SB.challenges || !SB.challenges.playing(s, 'last_generation')) return c;
    if (c.t === 'job' || c.t === 'rate')
      return Object.assign({}, c, { n: c.t === 'job' ? Math.max(1, Math.ceil(c.n / 2)) : c.n / 2 });
    return c;
  }
  function condMet(s, c) {
    c = generationGate(s, c);
    if (!c) return true;
    if ((c.t === 'gov' || c.t === 'govWildSlots' || c.t === 'govId')
        && SB.challenges && SB.challenges.bypassGovernmentGates && SB.challenges.bypassGovernmentGates(s)) return true;
    var i, n;
    switch (c.t) {
      case 'default': return true;
      case 'all':
        for (i = 0; i < (c.of || []).length; i++) if (!condMet(s, c.of[i])) return false;
        return true;
      case 'built': return (s.lvl[c.b] || 0) >= c.n;
      case 'total':
        n = 0;
        for (var k in s.lvl) n += s.lvl[k];
        return n >= c.n;
      case 'res': return s.res[c.r] >= c.n;
      case 'gathered': return (s.got && s.got[c.r] || 0) >= conditionRequirement(s, c);
      case 'rate': {
        /* rates() 不算便宜（要跑一遍完整算式），判定与文案共用同一次结果，
         * 免得每帧重复算两遍还可能算出两个不同的数。
         * 2026-11-17：趟内共享见 ratesForCond —— 一趟 discover 只算一次（按 techVer 失效）。 */
        var _rt = ratesForCond(s);
        return !!_rt && (_rt[c.r] || 0) >= c.n;
      }
      case 'pop': return !!(SB.challenges && (SB.challenges.playing(s, 'last_generation') || SB.challenges.ignorePopulationGates(s))) || s.pop >= c.n;
      case 'job': return !!(SB.challenges && SB.challenges.ignorePopulationGates(s)) || (s.jobs[c.j] || 0) >= c.n;
      case 'techs': return techCount(s) >= c.n;
      /* `tech` —— **是否已掌握某一项具体科技**（2026-09-27 为市政的鼓舞条件新加）。
       * ⚠️ 为什么不加在 `techs`（那是「已掌握多少个」的计数）：市政《神秘主义》的
       *    鼓舞要求原话是「完成科技海潮占卜」，指向**那一项**，不是「总数 ≥ N」。
       *    用计数表达会把「随便学够 N 项」当成达成，玩家永远读不懂自己差什么。 */
      case 'tech': return !!(s.techs && s.techs[c.id]);
      /* `wonder` —— **已经建成几座奇观**（2026-09-28 市政《戏剧与诗歌》的尤里卡条件）。
       * ⚠️ 走 `SB.wonder.count` 而不是直接读 `s.wonders`：wonder.js 的纪律③要求
       *    「效果只从 wonder.js 出」，尤里卡虽然不是效果，但同样不该在别处冒出
       *    第二个 s.wonders 读取点——那条纪律就是为了防止「加了奇观忘了接线」。 */
      case 'wonder': {
        var wc = (SB.wonder && SB.wonder.count) ? SB.wonder.count(s) : 0;
        return wc >= c.n;
      }
      case 'coef': return SB.shell.breakCoef(s) >= c.n;
      /* `shell` —— **破壳达到 n**：已削掉的比例 brokenRatio = 1 − rOf ≥ n。
       * ⚠️ 与 `coef`（破壳系数，会涨的）不是同一概念。《天壳地质学》当前取 0.25
       *    （2026-11-05 用户纠正：削掉四分之一就能研究，不是 75%）。
       *    autoRate 削到 FLOOR_AT=0.25 停手 ⇒ brokenRatio 精确收在 0.75；
       *    钻机再从那里削到 1（破壳后 rOf=0）。
       * ⚠️ 因此 **n 的上限是 0.75**：再高就只有建好钻机才能达成，而钻机的前置科技链
       *    要过《天壳地质学》⇒ 循环依赖死锁。改这个数前先证「数学上可能吗」。 */
      case 'shell': {
        if (!SB.shell || !SB.shell.brokenRatio) return false;
        return SB.shell.brokenRatio(s) >= (c.n || 0);
      }
      /* `wonders` —— **指定一组奇观全部建成**（s.wonders[id] 为真）。与 `wonder`（建成几座）
       *    不同：用户要的是「天壳切削器 + 高压热机管道两座都建成」，必须逐座查 owned()。
       *    ⚠️ 走 SB.wonder.owned 而不是散读 s.wonders（纪律③延伸，防第二个读取点）。 */
      case 'wonders': {
        var _ws = c.ids || [], _k;
        for (_k = 0; _k < _ws.length; _k++) {
          if (!(SB.wonder && SB.wonder.owned(s)[_ws[_k]])) return false;
        }
        return true;
      }
      case 'eraTechs': return eraTechCount(s, c.era) >= c.n;
      /* ERA11（2026-11-21 · spec §4）：已开启一条飞升路径 = meta.veil.paths.opened 非空。
       * ⚠️ 读 meta 层（飞升路径是跨周目状态，掀幕清档后仍在），不是局内 s。 */
      case 'pathOpened': {
        var m = ascensionMetaNow(), opened = m && m.veil && m.veil.paths && m.veil.paths.opened;
        return c.id ? !!(opened && opened.indexOf(c.id) >= 0) : !!(opened && opened.length > 0);
      }
      case 'armadaAscension': return armadaCountThisAscension(s, ascensionMetaNow()) >= (c.n || 0);
      case 'ascensionInvestment': return ascensionPathInvestment(c.path) >= (c.n || 0);
      case 'ascensionSpent': return ascensionTotalSpent(ascensionMetaNow()) >= (c.n || 0);
      /* ERA12《星海边疆》：天灾系统的击败标记由 war.js 维护。 */
      case 'cataclysm': {
        var crisis = SB.war && SB.war.crisisOf ? SB.war.crisisOf(s) : null;
        return !!crisis && (c.n === 75 ? SB.war.remainingPercent(s) <= 75 : crisis.defeated === true);
      }
      /* 升维隐藏前置：建成现实透孔仪后累计飞升 10 次；进度由 state.js 单源计算。 */
      case 'ascendReady': {
        var ascendMeta = ascensionMetaNow();
        var ascendCount = SB.state && SB.state.ascendProgress
          ? SB.state.ascendProgress(s, ascendMeta) : 0;
        return ascendCount >= (c.n || 10);
      }
      /* `tools` —— **买齐一组指定工具**（2026-09-29 ERA3 学徒制尤里卡）。
       * ⚠️ 查的是 `s.tools[id]`（工坊买断后置真），与 toolMul 同源：工具买了才生效。
       *   ids 是数组，全部为真才算达成（「买齐三件铁制工具」）。 */
      case 'tools': {
        var _ids = c.ids || [], _k;
        for (_k = 0; _k < _ids.length; _k++) if (!(s.tools && s.tools[_ids[_k]])) return false;
        return true;
      }
      /* `gov` —— **启用指定槽位档的政体**（2026-09-29 ERA3 城堡尤里卡）。
       * ⚠️ 比的是政体**总槽数**（2026-10-22 政体槽位按职能分化后，wild 槽不再等于总槽数；
       *   autocracy/oligarchy/classical_republic 仍为 3 总槽、theo_state/egal/federal 仍为 7 总槽）。 */
      case 'gov': {
        var _g = (SB.civic && SB.civic.govById) ? SB.civic.govById(s.gov) : null;
        var _gt = 0; if (_g && _g.slots) for (var _gk in _g.slots) _gt += _g.slots[_gk];
        return !!(s.gov && _g && _gt >= (c.wild || 3));
      }
      /* `govWildSlots` —— **启用任意 N 槽政体**（ERA7 市政《现代思潮》《竞技体育》的 boost 条件）。
       * ⚠️ 与 `gov` 同口径：比**总槽数**（2026-10-22 槽位分化后 wild 槽数不再等于总槽数）。 */
      case 'govWildSlots': {
        var _gw = (SB.civic && SB.civic.govById) ? SB.civic.govById(s.gov) : null;
        var _gwt = 0; if (_gw && _gw.slots) for (var _gwk in _gw.slots) _gwt += _gw.slots[_gwk];
        return !!(s.gov && _gw && _gwt >= (c.n || 7));
      }
      /* `govId` —— **采用某条特定政体**（ERA9 市政《繁荣一统》《共同命运》《神圣之路》的鼓舞
       *   「使用政体：星际联邦 / 星海共同体 / 寰宇教会」）。与 `gov`/`govWildSlots`（只比槽位数）不是一回事：
       *   这里比政体 id 本身。采用即成立，没采用 = 0。 */
      case 'govId': {
        var _gid = (SB.civic && SB.civic.govById) ? SB.civic.govById(c.id) : null;
        return !!(s.gov && _gid && s.gov === c.id);
      }
      /* `anyWonders` —— **指定奇观列表里建成任意一座（OR 语义）**（ERA7 市政《星球村》的 boost 条件
       *    「总物流站 **或** 全国快速物流通道任一建成」）。
       * ⚠️ 与 `wonders`（指定列表**全部**建成，AND 语义）一字之差、语义相反：星球村要的是「任一座」，
       *    不能用 wonders（那会变成「两座都建好」）。同样走 SB.wonder.owned（纪律③，防第二读取点）。 */
      case 'anyWonders': {
        var _aws = c.ids || [], _ak;
        for (_ak = 0; _ak < _aws.length; _ak++) {
          if (SB.wonder && SB.wonder.owned(s)[_aws[_ak]]) return true;
        }
        return false;
      }
      /* `upgrade` —— **已安装某件工坊升级**（2026-09-29 ERA3 金属精炼尤里卡）。
       * ⚠️ 查 `s.upgrades[id]`（workshop.upgradeBuy 置真）；与 unlockBuild 不同，
       *   这条指向工坊制品而非建筑，避免「尤里卡查自己解锁的建筑」那种死锁。 */
      case 'upgrade': return !!(s.upgrades && s.upgrades[c.id]);
      /* `religion` —— **已建立宗教**（ERA4 市政《归正会》的鼓舞条件）。
       * ⚠️ 宗教状态存 s.religionName（玩家命名即建立，见 state.js）；空串 = 未建立。 */
      case 'religion': return !!(s.religionName);
      /* `civic` —— **已完成某项市政**（ERA6 层级理论/神恩与威权/权责对等 的鼓舞条件「完成意识形态」）。
       * ⚠️ 查 s.civics[id]（research 置位），与 reqs 同源；reqs 已要求该市政，这里只作揭示门控。 */
      case 'civic': return !!(s.civics && s.civics[c.id]);
      /* `card` —— **已装备某项政策卡**（ERA10 市政《虚境探索》鼓舞 = 已装备「轮回之终末」）。
       * ⚠️ 判 s.cards（槽里当下的选择，可卸），不是 s.civics（已完成，永久）：
       *    「装备」这件事玩家随时能改，鼓舞条件就该跟着当下的装备状态走。
       * ⚠️ 三处登记缺一不可（condMet / condShort / condText）——漏 condShort 会让
       *    市政面板的「还差什么」显示成空白（条件文案的默认分支），玩家不知道要装哪张卡。 */
      case 'card': return !!(s.cards && s.cards.indexOf(c.id) >= 0);
      case 'campaignStage': return !!(s.war && s.war.campaignStage >= (c.n || 1));
      case 'warPower': return !!(s.war && Number(s.war.power) >= (c.n || 0));
      /* `zoneLvl` —— **某个建筑分区的合计等级**（2026-09-30 ERA3 市政鼓舞）。
       * ⚠️ 分区归属唯一来源是 config 的 BUILD_ZONE_OF（已经挂在每座建筑的 .zone 上），
       *    这里逐座建筑对 zone 求和，不许另写一份「分区名 → 建筑 id 清单」——
       *    那是第二份事实来源，改分区（只动 BUILD_ZONE_OF）时它必然脱钩。
       *    《封建主义》鼓舞 = 生息区合计 100 级、《职业行会》鼓舞 = 工坊区合计 100 级。 */
      case 'zoneLvl': {
        var _zn = 0, _bi;
        for (_bi = 0; SB.BUILDINGS && _bi < SB.BUILDINGS.length; _bi++) {
          if (SB.BUILDINGS[_bi].zone === c.zone) _zn += (s.lvl[SB.BUILDINGS[_bi].id] || 0);
        }
        return _zn >= c.n;
      }
      /* `lifetimeCulture` —— **累计市政产出 ≥ n**（ERA6 意识形态市政的 boost 条件）。
       * ⚠️ 查累计量 s.lifetimeCulture（economy.js 在 culture 产出行同 dt 累加），
       *    不是存量 s.res.culture（采纳市政时被消费，存量会归零 ⇒ 不能用）。 */
      case 'lifetimeCulture': return (s.lifetimeCulture || 0) >= c.n;
      /* `cap` —— **资源上限 ≥ n**（ERA8 生物材料的尤里卡「藻食上限 >30k」）。
       * ⚠️ 读 economy.capOf（含海藻仓/压舱仓/扩容/奇观全部通道），不自己重算——
       *    那是第二份事实来源，改仓储线时它必然脱钩。economy 未加载时 false 静默降级。 */
      case 'cap':
        return (SB.economy && SB.economy.capOf) ? SB.economy.capOf(s, c.r) >= c.n : false;
      /* `starPct` —— **星空探索进度 % ≥ n**（ERA8 异星建筑工程的尤里卡「进度 >10%」）。
       * ⚠️ 进度 = 存量 / STAR_CAP（config.js CAP_BASE.starExplore），破壳前存量恒 0
       *    ⇒ 不达成（星空槽是破壳后资源，见 shell.tickStar），这是口径不是 bug。 */
      case 'starPct': {
        var _capPct = SB.challenges && SB.challenges.starCap ? SB.challenges.starCap(s) : (SB.CFG.STAR_CAP || 0);
        if (_capPct <= 0) return false;
        return ((s.res.starExplore || 0) / _capPct * 100) >= (c.n || 0);
      }
      /* `cycle` —— **轮回数 ≥ n**（ERA6 考古学 cycle≥3 / 文明构造 cycle≥7 的 boost 条件）。
       * ⚠️ 读 SB.game.meta().cycle（**合格轮回次数**，2026-11-06 起只在 prestige.doBreak 过
       *    资格门时 +1；软重置只涨 meta.runs，不再推高这个门槛）；未加载 game 时返回 false 静默降级。 */
      case 'cycle': {
        var _meta = (SB.game && SB.game.meta) ? SB.game.meta() : null;
        return !!_meta && (_meta.cycle || 0) >= c.n;
      }
      /* `oldFaith` —— **跨周目旧日信仰 ≥ n**（ERA8 市政《信仰回响》鼓舞 50k）。
       * ⚠️ 读 meta.oldFaith（本局剩余信仰的跨周目并账总量，state.js 旧日遗产账本），
       *    不是本局 s.res.faith（那是当轮存量，破壳才入账）。未加载 game 时静默降级 false。 */
      case 'oldFaith': {
        var _metaOf = (SB.game && SB.game.meta) ? SB.game.meta() : null;
        return !!_metaOf && ((_metaOf.oldFaith || 0) >= c.n);
      }
      /* `wonderEra` —— **第 c.era 纪元的已建奇观数 ≥ n**（ERA8 市政《社交网络》鼓舞「任意 era7 奇观」）。
       * ⚠️ 走 wonder.list() 的 era 字段过滤 + owned() 判建成；别用 condMet 'wonder'（那是全纪元总数）。 */
      case 'wonderEra': {
        if (!SB.wonder || !SB.wonder.list) return false;
        var _wOwned = SB.wonder.owned(s), _wCnt = 0, _wL = SB.wonder.list(), _wi;
        for (_wi = 0; _wi < _wL.length; _wi++)
          if (_wL[_wi].era === c.era && _wOwned[_wL[_wi].id]) _wCnt++;
        return _wCnt >= c.n;
      }
      /* `lvlSum` —— **指定建筑等级合计 ≥ n**（ERA8 市政《星际政治》鼓舞，用户拍 Q5：
       *   「真正别的星球上」= 瑞亚星矿井 + 泰坦气云采集站，不含轨道卫星/空间站）。
       * ⚠️ 与 zoneLvl（按分区）不同：这里按显式 id 列表，分区归属变化不影响语义。 */
      case 'lvlSum': {
        var _ls = 0, _li;
        for (_li = 0; _li < c.ids.length; _li++) _ls += (s.lvl[c.ids[_li]] || 0);
        return _ls >= c.n;
      }
      /* `geekEnceladus` —— **G.E.E.K 已完成恩克拉多斯星改造**（ERA9 科技《星球改造》的尤里卡前置）。
       * ⚠️ 读 s.geek.enceladusDone（G.E.E.K 运行态落地的恩克拉多斯进度完成旗）；G.E.E.K 运行态本轮未实装，
       *    故本条件当前恒 false（占位门控），等运行态落地后自然成立、terraform 随之解锁。 */
      case 'geekEnceladus': return !!(s.geek && s.geek.enceladusDone);
      /* `challenge` —— **挑战已进入（active）= 当前周目正在运行指定挑战**（ERA9 科技《严冬计划》尤里卡）。
       * ⚠️ 用户拍「挑战进入」= entered 语义（已开始，非已完成）：查 SB.challenges.active(s)
       *    的 id 是否匹配，不查 meta.challenges.completed（那是「完成」语义）。
       *    drift_terra 挑战本身是占位（challenges.js 加定义但无规则/奖励），故只有「进入」这一种可达成路径。 */
      case 'challenge': {
        return !!(s && s.challenge && s.challenge.id === c.id);
      }
      case 'geekTerra': return !!(s.geek && s.geek.terraDone);
      /* ERA10（2026-10-20）：`sunSails` —— 太阳帆累计 ≥ n（《绝热材料》尤里卡，用户表「制造超过50」）。
       * ⚠️ 读 s.sunSails（发射场每运行满 1 节律 +1，无限累积）；≥ 口径与 built/total 一致
       *    （严格大于则 n+1，一行可改）。 */
      case 'sunSails': return (s.sunSails || 0) >= c.n;
      /* ERA11（2026-11-23 · spec §3.1）：`probes` —— 深空探针累计发射 ≥ n 枚（《近光速航行》门槛）。
       * ⚠️ 读 s.probes（发射场探针模式每成功发射按启用等级累加，随轮回清零），与 sunSails 同构。 */
      case 'probes': return (s.probes || 0) >= c.n;
      /* ERA10（2026-10-20）：`dysonPct` —— 戴森球进度 ≥ n%（近恒星轨道/矢量控制/大统一三项尤里卡）。
       * ⚠️ 口径 = economy.dysonPct（min(帆/10000, 节点/1000)，**双达标取小**，用户拍 Q4）；
       *    必须走 SB.economy 单一读数（tick/面板/此处同源），不在这里重算公式。
       * ⚠️ −1e-9 浮点护栏：0.4×100 可能落在 39.999…，与 faithTier 的 +1e-9 同族。 */
      case 'dysonPct': {
        var _dp = (SB.economy && SB.economy.dysonPct) ? SB.economy.dysonPct(s) : 0;
        return _dp * 100 >= c.n - 1e-9;
      }
      /* 水体污染（2026-11-02）：两条解锁条件，读 economy 的污染状态。
       *   `pollution`        → 当前污染存量 ≥ n（五阶段阈值 1000/4万/16万/640万）
       *   `pollutionDeaths`  → 累计因污染死亡 ≥ n
       * ⚠️ 直接读 s.pollution / s.pollutionDeaths（两者都是存档字段，state-migrate 已补 0），
       *   不走 pollutionStage —— 阶段是**阈值换算的派生量**，拿它反推存量会丢精度，
       *   而且阶段表一改（标定）就会把所有解锁条件一起悄悄改掉。
       * ⚠️ 非挑战周目两个字段恒 0 ⇒ 条件恒不成立 ⇒ 这 5 条市政自然不揭示
       *   （与 challengeOnly 双保险：后者连列表都不显示，前者防「显示但点不动」）。 */
      case 'pollution': return (s.pollution || 0) >= c.n;
      case 'pollutionDeaths': return (s.pollutionDeaths || 0) >= (c.n || 1);
      default: return false;
    }
  }

  // 给 UI 用的「还差多少」文案。返回 null 表示已达成。
  function condShortZh(s, c) {
    c = generationGate(s, c);
    if (!c || c.t === 'default') return null;
    if ((c.t === 'gov' || c.t === 'govWildSlots' || c.t === 'govId')
        && SB.challenges && SB.challenges.bypassGovernmentGates && SB.challenges.bypassGovernmentGates(s))
      return { txt: '美好旧日挑战豁免政体门槛', now: 1, need: 1 };
    var now, n, k;
    switch (c.t) {
      case 'built': now = s.lvl[c.b] || 0;
        return { txt: '建成 ' + bName(c.b) + ' ' + now + ' / ' + c.n, now: now, need: c.n };
      case 'all': {
        var allOk = condMet(s, c);
        return { txt: allOk ? '组合条件已达成' : '需同时满足：' + (c.of || []).map(function (sub) { return condText(sub, s); }).join('；'), now: allOk ? 1 : 0, need: 1 };
      }
      case 'geekTerra': {
        var terraDone = !!(s.geek && s.geek.terraDone);
        return { txt: terraDone ? 'G.E.E.K 已完成泰拉改造' : '需 G.E.E.K 完成泰拉改造', now: terraDone ? 1 : 0, need: 1 };
      }
      case 'total':
        n = 0; for (k in s.lvl) n += s.lvl[k];
        return { txt: '建筑总级数 ' + n + ' / ' + c.n, now: n, need: c.n };
      case 'res': return { txt: '存量 ' + resName(c.r) + ' ' + Math.floor(s.res[c.r]) + ' / ' + c.n,
        now: Math.floor(s.res[c.r]), need: c.n };
      case 'gathered': {
        var gatheredNeed = conditionRequirement(s, c);
        return { txt: '累计产出 ' + resName(c.r) + ' ' + Math.floor(s.got && s.got[c.r] || 0) + ' / ' + gatheredNeed,
          now: Math.floor(s.got && s.got[c.r] || 0), need: gatheredNeed };
      }
      case 'rate': {
        var r = (SB.economy && SB.economy.rates) ? (SB.economy.rates(s)[c.r] || 0) : 0;
        return { txt: rateName(c.r) + ' ' + r.toFixed(2) + ' / 秒 · 需 ' + c.n, now: r, need: c.n };
      }
      case 'pop':
        if (SB.challenges && SB.challenges.playing(s, 'last_generation')) return null;
        if (SB.challenges && SB.challenges.ignorePopulationGates(s)) return null;
        return { txt: '人口 ' + s.pop + ' / ' + c.n, now: s.pop, need: c.n };
      /* ⚠️ 2026-10-04：原写死「匠人」是**显示 bug** —— job 型条件现存两处都不指匠人
       *    （techs.js 的 scholar ≥ 1 / merchant ≥ 5），却一直把「学者/商人条件」印成「匠人」。
       *    改用 jobName(c.j) 与下面 condText 的 case 统一；匠人职业本身已删除。 */
      case 'job':
        if (SB.challenges && SB.challenges.ignorePopulationGates(s)) return null;
        return { txt: jobName(c.j) + ' ' + (s.jobs[c.j] || 0) + ' 人 / ' + c.n, now: s.jobs[c.j] || 0, need: c.n };
      case 'techs': return { txt: '已掌握科技 ' + techCount(s) + ' / ' + c.n, now: techCount(s), need: c.n };
      /* ERA11/12 条件进度与 condMet 共用实际状态，展示当前值和目标值。 */
      case 'pathOpened': {
        var _po = ascensionMetaNow(), _opened = _po && _po.veil && _po.veil.paths && _po.veil.paths.opened;
        var _on = c.id ? !!(_opened && _opened.indexOf(c.id) >= 0) : !!(_opened && _opened.length > 0);
        return { txt: c.id
          ? tr('tech.condition.progress.ascension_path_required', { pathName: ascensionPathName(c.id) }, '已开启' + ascensionPathName(c.id) + '途径')
          : '已开启一条飞升路径', now: _on ? 1 : 0, need: 1 };
      }
      case 'armadaAscension': {
        var _armadas = armadaCountThisAscension(s, ascensionMetaNow());
        return { txt: tr('tech.condition.progress.armada_ascension', { current: _armadas, required: c.n },
          '本次飞升船团：' + _armadas + '/' + c.n + ' 座'), now: _armadas, need: c.n };
      }
      case 'ascensionInvestment': {
        var _pathSpent = ascensionPathInvestment(c.path), _pathName = ascensionPathName(c.path);
        return { txt: tr('tech.condition.progress.ascension_path_investment', {
          pathName: _pathName, current: _pathSpent, required: c.n
        }, _pathName + '实际投入：' + _pathSpent + '/' + c.n + ' 飞升点'), now: _pathSpent, need: c.n };
      }
      case 'ascensionSpent': {
        var _spent = ascensionTotalSpent(ascensionMetaNow());
        return { txt: tr('tech.condition.progress.ascension_spent', { current: _spent, required: c.n },
          '飞升点实际花费：' + _spent + '/' + c.n + ' 点'), now: _spent, need: c.n };
      }
      case 'cataclysm': {
        var crisis = SB.war && SB.war.crisisOf ? SB.war.crisisOf(s) : null;
        if (c.n === 75) {
          var remaining = SB.war.remainingPercent(s);
          return { txt: '≤ 75% · ' + remaining.toFixed(2) + '%', now: 100 - remaining, need: 25 };
        }
        var defeated = crisis && crisis.defeated === true ? 1 : 0;
        return { txt: tr('tech.condition.progress.cataclysm_defeated', { current: defeated, required: 1 },
          '击败终末天灾 ' + defeated + '/1'), now: defeated, need: 1 };
      }
      case 'ascendReady': {
        var ascendMeta = ascensionMetaNow();
        var ascendCount = SB.state && SB.state.ascendProgress
          ? SB.state.ascendProgress(s, ascendMeta) : 0;
        var ascendNeed = c.n || 10;
        return { txt: tr('tech.condition.progress.ascend_ready', { current: ascendCount, required: ascendNeed },
          '帷幕开启进度：' + ascendCount + '/' + ascendNeed), now: ascendCount, need: ascendNeed };
      }
      /* ERA10：太阳帆累计 / 戴森进度（与 condMet 同口径；dysonPct 走 economy 单源，不重算）。 */
      case 'sunSails': {
        var _ss = s.sunSails || 0;
        return { txt: '太阳帆 ' + _ss + ' / ' + c.n, now: _ss, need: c.n };
      }
      case 'probes': {
        var _pb = s.probes || 0;
        return { txt: '深空探针 ' + _pb + ' / ' + c.n, now: _pb, need: c.n };
      }
      case 'dysonPct': {
        var _dp2 = (SB.economy && SB.economy.dysonPct) ? SB.economy.dysonPct(s) : 0;
        var _pc = _dp2 * 100;
        return { txt: '戴森球进度 ' + _pc.toFixed(1) + '% / ' + c.n + '%', now: _pc, need: c.n };
      }
      /* 水体污染（2026-11-02）：与 condMet 同口径（同一个 s.pollution 字段）。
       * ⚠️ now 用 Math.floor 显示（存量是浮点，玩家不需要看到 1000.0000001）。 */
      case 'pollution': {
        var _polNow = s.pollution || 0;
        return { txt: '污染存量 ' + Math.floor(_polNow) + ' / ' + c.n, now: _polNow, need: c.n };
      }
      case 'pollutionDeaths': {
        var _pdn = s.pollutionDeaths || 0;
        return { txt: '因污染死亡 ' + _pdn + ' 人 / ' + (c.n || 1), now: _pdn, need: c.n || 1 };
      }
      case 'tech': return { txt: '掌握科技「' + techName(c.id) + '」', now: (s.techs && s.techs[c.id]) ? 1 : 0, need: 1 };
      case 'wonder': {
        var wonderN = (SB.wonder && SB.wonder.count) ? SB.wonder.count(s) : 0;
        return { txt: '已建成奇观 ' + wonderN + ' / ' + c.n, now: wonderN, need: c.n };
      }
      case 'coef': {
        var cf = SB.shell.breakCoef(s);
        return { txt: '破壳系数 ' + cf.toFixed(1) + ' / ' + c.n, now: cf, need: c.n };
      }
      case 'eraTechs': return { txt: eraName(c.era) + '科技 ' + eraTechCount(s, c.era) + ' / ' + c.n,
        now: eraTechCount(s, c.era), need: c.n };
      /* 三类新尤里卡（2026-09-29）的「还差多少」文案，与 condMet 同口径。 */
      case 'tools': {
        var _ids2 = c.ids || [], _miss = 0;
        for (var _m = 0; _m < _ids2.length; _m++) if (!(s.tools && s.tools[_ids2[_m]])) _miss++;
        return { txt: '买齐铁制工具（缺 ' + _miss + ' 件）', now: _ids2.length - _miss, need: _ids2.length };
      }
      case 'gov': {
        var _g2 = (SB.civic && SB.civic.govById) ? SB.civic.govById(s.gov) : null;
        var _gt2 = 0; if (_g2 && _g2.slots) for (var _gk2 in _g2.slots) _gt2 += _g2.slots[_gk2];
        var _ok = !!(s.gov && _g2 && _gt2 >= (c.wild || 3));
        return { txt: _ok ? '已启用三槽政体' : '需启用三槽政体（独裁/寡头/古典共和）', now: _ok ? 1 : 0, need: 1 };
      }
      /* govWildSlots / anyWonders 的「还差多少」，与 condMet 同口径。 */
      case 'govWildSlots': {
        var _gw2 = (SB.civic && SB.civic.govById) ? SB.civic.govById(s.gov) : null;
        var _cur = 0; if (_gw2 && _gw2.slots) for (var _gwk2 in _gw2.slots) _cur += _gw2.slots[_gwk2];
        var _need = c.n || 7;
        return { txt: _cur >= _need ? '已启用 ' + _need + ' 槽政体' : '需启用 ' + _need + ' 槽政体（教权国/平等主义/联邦制）', now: _cur, need: _need };
      }
      case 'govId': {
        var _gid2 = (SB.civic && SB.civic.govById) ? SB.civic.govById(c.id) : null;
        return { txt: '采用政体「' + (_gid2 ? _gid2.name : c.id) + '」', now: (s.gov === c.id ? 1 : 0), need: 1 };
      }
      case 'anyWonders': {
        var _aws2 = c.ids || [], _an = 0, _aw;
        for (_aw = 0; _aw < _aws2.length; _aw++) {
          if (SB.wonder && SB.wonder.owned(s)[_aws2[_aw]]) _an++;
        }
        return { txt: '建成奇观之一（' + _wNames(_aws2) + '）', now: _an, need: 1 };
      }
      case 'upgrade': {
        var _up = !!(s.upgrades && s.upgrades[c.id]);
        return { txt: '完成工坊升级「' + upgradeName(c.id) + '」', now: _up ? 1 : 0, need: 1 };
      }
      /* religion（ERA4 市政《归正会》）：已建立宗教。空串 = 未建立。 */
      case 'religion': {
        var _rel = !!(s.religionName);
        return { txt: _rel ? '已建立宗教' : '需建立宗教（给信仰命名）', now: _rel ? 1 : 0, need: 1 };
      }
      /* zoneLvl 的「还差多少」：分区合计等级现算（与 condMet 同一套遍历，别各写一份）。 */
      case 'zoneLvl': {
        var _zn2 = 0, _bj;
        for (_bj = 0; SB.BUILDINGS && _bj < SB.BUILDINGS.length; _bj++) {
          if (SB.BUILDINGS[_bj].zone === c.zone) _zn2 += (s.lvl[SB.BUILDINGS[_bj].id] || 0);
        }
        var _znName = c.zone;
        if (SB.BUILD_ZONES) for (var _zk = 0; _zk < SB.BUILD_ZONES.length; _zk++)
          if (SB.BUILD_ZONES[_zk].id === c.zone) _znName = SB.BUILD_ZONES[_zk].name;
        return { txt: _znName + '建筑合计等级 ' + _zn2 + ' / ' + c.n, now: _zn2, need: c.n };
      }
      /* lifetimeCulture / cycle 的「还差多少」，与 condMet 同口径。 */
      case 'lifetimeCulture': return { txt: '累计市政产出 ' + Math.floor(s.lifetimeCulture || 0) + ' / ' + c.n, now: s.lifetimeCulture || 0, need: c.n };
      /* cap / starPct 的「还差多少」，与 condMet 同口径（同一个 capOf / STAR_CAP）。 */
      case 'cap': {
        var _capV = (SB.economy && SB.economy.capOf) ? SB.economy.capOf(s, c.r) : 0;
        return { txt: resName(c.r) + '上限 ' + Math.floor(_capV) + ' / ' + c.n, now: Math.floor(_capV), need: c.n };
      }
      case 'starPct': {
        var _capS2 = SB.challenges && SB.challenges.starCap ? SB.challenges.starCap(s) : (SB.CFG.STAR_CAP || 0);
        var _pctNow = _capS2 > 0 ? (s.res.starExplore || 0) / _capS2 * 100 : 0;
        return { txt: '星空进度 ' + _pctNow.toFixed(1) + '% / ' + (c.n || 0) + '%', now: _pctNow, need: c.n || 0 };
      }
      case 'cycle': {
        var _meta2 = (SB.game && SB.game.meta) ? SB.game.meta() : null;
        var _cyc = _meta2 ? (_meta2.cycle || 0) : 0;
        return { txt: '轮回数 ' + _cyc + ' / ' + c.n, now: _cyc, need: c.n };
      }
      case 'oldFaith': {
        var _meta3 = (SB.game && SB.game.meta) ? SB.game.meta() : null;
        var _of = _meta3 ? (_meta3.oldFaith || 0) : 0;
        return { txt: '旧日信仰 ' + Math.floor(_of) + ' / ' + c.n, now: _of, need: c.n };
      }
      case 'wonderEra': {
        var _weCnt = 0, _weL = (SB.wonder && SB.wonder.list) ? SB.wonder.list() : [];
        var _weO = (SB.wonder && SB.wonder.owned) ? SB.wonder.owned(s) : {};
        for (var _wj = 0; _wj < _weL.length; _wj++)
          if (_weL[_wj].era === c.era && _weO[_weL[_wj].id]) _weCnt++;
        return { txt: eraName(c.era) + '奇观 ' + _weCnt + ' / ' + c.n, now: _weCnt, need: c.n };
      }
      case 'lvlSum': {
        var _lsN = 0, _lk;
        for (_lk = 0; _lk < c.ids.length; _lk++) _lsN += (s.lvl[c.ids[_lk]] || 0);
        return { txt: bName(c.ids[0]) + '等建筑合计等级 ' + _lsN + ' / ' + c.n, now: _lsN, need: c.n };
      }
      case 'shell': {
        var _br = (SB.shell && SB.shell.brokenRatio) ? SB.shell.brokenRatio(s) : 0;
        return { txt: '破壳达到 ' + (_br * 100).toFixed(0) + '%', now: _br, need: c.n };
      }
      case 'wonders': {
        var _wa = c.ids || [], _wn = 0, _wk;
        for (_wk = 0; _wk < _wa.length; _wk++) {
          if (SB.wonder && SB.wonder.owned(s)[_wa[_wk]]) _wn++;
        }
        return { txt: '建成奇观（' + _wNames(_wa) + '）', now: _wn, need: _wa.length };
      }
      case 'civic': return { txt: '完成市政「' + civicName(c.id) + '」', now: (s.civics && s.civics[c.id]) ? 1 : 0, need: 1 };
      /* ERA10（2026-10-20）：已装备指定政策卡（虚境探索 鼓舞 = 轮回之终末）。与 condMet 同口径。 */
      case 'card': {
        var _cd = !!(s.cards && s.cards.indexOf(c.id) >= 0);
        return { txt: (_cd ? '已装备' : '需装备') + '政策卡「' + policyName(c.id) + '」', now: _cd ? 1 : 0, need: 1 };
      }
      /* ⚠️ 2026-11-15 修复「新增军事科技卡片上尤里卡条件是空的」：
       *    tr() 在明确启用的 Steam/Electron 界面读取当前语言，TapTap/未知环境用 fallback；
       *    因此 fallback 不能传空串，否则简中路径会退化成空条件，树卡只剩「尤里卡 · 」+ 进度条，
       *    详情卡退化成占位「尤里卡条件」，追踪坞印一行空白。这里保留完整简中回退，
       *    已启用的英文与繁中再由 tr() 或外层 condShort() 读取对应词典。 */
      case 'campaignStage': {
        var _cs = s.war && s.war.campaignStage || 0;
        return { txt: tr('tech.condition.progress.campaign_stage', { current: _cs, required: c.n || 1 },
          '已吞并敌国 ' + _cs + ' / ' + (c.n || 1)), now: _cs, need: c.n || 1 };
      }
      case 'warPower': {
        var _wp = s.war && Number(s.war.power) || 0;
        return { txt: tr('tech.condition.progress.war_power', { current: Math.floor(_wp), required: c.n || 0 },
          '现有军力 ' + Math.floor(_wp) + ' / ' + (c.n || 0)), now: _wp, need: c.n || 0 };
      }
      /* geekEnceladus / challenge 的「还差多少」，与 condMet 同口径。 */
      case 'geekEnceladus': {
        var _gr = !!(s.geek && s.geek.enceladusDone);
        return { txt: _gr ? '星球重构机 已完成恩克拉多斯星改造' : '需 星球重构机 完成恩克拉多斯星改造', now: _gr ? 1 : 0, need: 1 };
      }
      case 'challenge': {
        var _entered = !!(s.challenge && s.challenge.id === c.id);
        var _cDef = (SB.challenges && SB.challenges.byId) ? SB.challenges.byId(c.id) : null;
        var _cNm = _cDef ? _cDef.name : c.id;
        return { txt: _entered ? ('已进入挑战「' + _cNm + '」') : ('需进入挑战「' + _cNm + '」'), now: _entered ? 1 : 0, need: 1 };
      }
    }
    return null;
  }

  function condShort(s, c) {
    var old = condShortZh(s, c);
    if (c && c.t === 'cataclysm' && c.n === 75) return old;
    if (!old || !translatedLocaleEnabled() || !c) return old;
    var key = '', params = {}, now = old.now, need = old.need, txt;
    switch (c.t) {
      case 'built': key = 'built'; params = { buildingName: bName(c.b), current: now, required: need }; break;
      case 'all': return { txt: tr('tech.condition.progress.all_needed', { conditions: (c.of || []).map(function (sub) { return condText(sub, s); }).join(isEnglishLocale() ? '; ' : '；') }, old.txt), now: now, need: need };
      case 'geekTerra': return { txt: tr(s.geek && s.geek.terraDone ? 'tech.condition.geek_terra.complete' : 'tech.condition.geek_terra.required', null, old.txt), now: now, need: need };
      case 'total': key = 'total_buildings'; params = { current: now, required: need }; break;
      case 'res': key = 'resource_stock'; params = { resourceName: resName(c.r), current: Math.floor(now), required: need }; break;
      case 'gathered': key = 'resource_gathered'; params = { resourceName: resName(c.r), current: Math.floor(now), required: need }; break;
      case 'rate': key = 'production_rate'; params = { outputName: rateOutputName(c.r), currentPerSecond: Number(now).toFixed(2), requiredPerSecond: need }; break;
      case 'pop': key = 'population'; params = { current: now, required: need }; break;
      case 'job': key = 'job_population'; params = { jobName: jobName(c.j), current: now, required: need }; break;
      case 'techs': key = 'technology_count'; params = { current: now, required: need }; break;
      /* ERA11 新 cond 英文：key 未登记时 tr 回退中文短文案（old.txt）。 */
      case 'pathOpened':
        if (c.id) return { txt: tr('tech.condition.progress.ascension_path_required', {
          pathName: ascensionPathName(c.id)
        }, old.txt), now: now, need: need };
        key = 'ascension_path_opened'; break;
      case 'armadaAscension':
        return { txt: tr('tech.condition.progress.armada_ascension', { current: now, required: need }, old.txt), now: now, need: need };
      case 'ascensionInvestment':
        return { txt: tr('tech.condition.progress.ascension_path_investment', {
          pathName: ascensionPathName(c.path), current: now, required: need
        }, old.txt), now: now, need: need };
      case 'ascensionSpent':
        return { txt: tr('tech.condition.progress.ascension_spent', { current: now, required: need }, old.txt), now: now, need: need };
      case 'cataclysm': key = 'cataclysm_defeated'; params = { current: now, required: need }; break;
      case 'ascendReady': key = 'ascend_ready'; params = { current: now, required: need }; break;
      case 'sunSails': key = 'solar_sails'; params = { current: now, required: need }; break;
      case 'probes': key = 'deep_space_probes'; params = { current: now, required: need }; break;
      case 'dysonPct': key = 'dyson_sphere'; params = { currentPercent: Number(now).toFixed(1), requiredPercent: need }; break;
      case 'pollution': key = 'pollution'; params = { current: Math.floor(now), required: need }; break;
      case 'pollutionDeaths': key = 'pollution_deaths'; params = { current: now, required: need }; break;
      case 'tech': key = 'technology'; params = { technologyName: techName(c.id) }; break;
      case 'wonder': key = 'wonder_count'; params = { current: now, required: need }; break;
      case 'coef': key = 'shellbreak_coefficient'; params = { current: Number(now).toFixed(1), required: need }; break;
      case 'eraTechs': key = 'era_technology_count'; params = { eraName: eraName(c.era), current: now, required: need }; break;
      case 'tools': key = 'iron_tools_missing'; params = { missingCount: (c.ids || []).length - now }; break;
      case 'gov':
      case 'govWildSlots': {
        var gov = SB.civic && SB.civic.govById ? SB.civic.govById(s.gov) : null;
        var slots = slotCount(gov && gov.slots), requiredSlots = c.t === 'gov' ? (c.wild || 3) : (c.n || 7);
        var active = !!(s.gov && gov && slots >= requiredSlots);
        txt = active
          ? tr('tech.condition.progress.government_slots_active', { slotCount: slots }, old.txt)
          : tr('tech.condition.progress.government_slots_needed', { slotCount: requiredSlots, governmentNames: governmentsWithSlots(requiredSlots) }, old.txt);
        return { txt: txt, now: slots, need: requiredSlots };
      }
      case 'govId': key = 'government_name'; params = { governmentName: governmentName(c.id, c.id) }; break;
      case 'anyWonders': key = 'any_wonder'; params = { wonderNames: _wNames(c.ids || []) }; break;
      case 'upgrade': key = 'workshop_upgrade'; params = { upgradeName: upgradeName(c.id) }; break;
      case 'religion': return { txt: tr(s.religionName ? 'tech.condition.religion.established' : 'tech.condition.religion.required', null, old.txt), now: now, need: need };
      case 'zoneLvl': key = 'zone_building_levels'; params = { zoneName: zoneName(c.zone), current: now, required: need }; break;
      case 'lifetimeCulture': key = 'lifetime_civic_points'; params = { current: Math.floor(now), required: need }; break;
      case 'cap': key = 'resource_capacity'; params = { resourceName: resName(c.r), current: Math.floor(now), required: need }; break;
      case 'starPct': key = 'star_exploration'; params = { currentPercent: Number(now).toFixed(1), requiredPercent: need }; break;
      case 'cycle': key = 'prestige_count'; params = { current: now, required: need }; break;
      case 'oldFaith': key = 'old_faith'; params = { current: Math.floor(now), required: need }; break;
      case 'wonderEra': key = 'era_wonder_count'; params = { eraName: eraName(c.era), current: now, required: need }; break;
      case 'lvlSum': key = 'related_building_levels'; params = { buildingName: bName(c.ids[0]), current: now, required: need }; break;
      case 'shell': key = 'shell_breakthrough'; params = { percent: ((c.n || 0) * 100).toFixed(0) }; break;
      case 'wonders': key = 'all_wonders'; params = { wonderNames: _wNames(c.ids || []) }; break;
      case 'civic': key = 'civic'; params = { civicName: civicName(c.id) }; break;
      case 'card': return { txt: tr(s.cards && s.cards.indexOf(c.id) >= 0 ? 'tech.condition.progress.policy_equipped' : 'tech.condition.progress.policy_needed', { policyName: policyName(c.id) }, old.txt), now: now, need: need };
      case 'campaignStage': key = 'campaign_stage'; params = { current: now, required: need }; break;
      case 'warPower': key = 'war_power'; params = { current: Math.floor(now), required: need }; break;
      case 'geekEnceladus': return { txt: tr(s.geek && s.geek.enceladusDone ? 'tech.condition.geek_enceladus.complete' : 'tech.condition.geek_enceladus.required', null, old.txt), now: now, need: need };
      case 'challenge': {
        var challenge = SB.challenges && SB.challenges.byId ? SB.challenges.byId(c.id) : null;
        params = { challengeName: challengeName(c.id, challenge && challenge.name || c.id) };
        return { txt: tr(s.challenge && s.challenge.id === c.id ? 'tech.condition.progress.challenge_entered' : 'tech.condition.progress.challenge_needed', params, old.txt), now: now, need: need };
      }
      default: return old;
    }
    return { txt: tr('tech.condition.progress.' + key, params, old.txt), now: now, need: need };
  }
  function slotCount(slots) {
    var count = 0;
    for (var key in (slots || {})) count += Number(slots[key]) || 0;
    return count;
  }
  function governmentsWithSlots(required) {
    var names = [], list = SB.GOVS || [];
    for (var i = 0; i < list.length; i++) if (slotCount(list[i].slots) >= required)
      names.push(governmentName(list[i].id, list[i].name));
    return names.join(', ');
  }

  function bName(id) {
    for (var i = 0; SB.BUILDINGS && i < SB.BUILDINGS.length; i++) {
      if (SB.BUILDINGS[i].id === id) {
        return SB.i18n && SB.i18n.buildingName
          ? SB.i18n.buildingName(id, SB.BUILDINGS[i].name)
          : localizedName('building.' + (id === 'rheamine' ? 'rhea_mine' : snakeCase(id)) + '.name', SB.BUILDINGS[i].name);
      }
    }
    return '未知建筑';
  }
  function upgradeName(id) {
    var upgrades = SB.UPGRADES || [];
    for (var i = 0; i < upgrades.length; i++) if (upgrades[i].id === id) {
      var key = 'upgrade.' + snakeCase(id) + '.name';
      if (!hasLocaleKey(key)) key = 'content.' + snakeCase(id) + '.name';
      return localizedName(key, upgrades[i].name);
    }
    return '未知工坊升级';
  }
  function techName(id) {
    var item = byId(id);
    return item ? localizedName('tech.' + id + '.name', item.name) : '未知科技';
  }
  function civicName(id) {
    var civics = SB.CIVICS || [];
    for (var i = 0; i < civics.length; i++)
      if (civics[i].id === id) return localizedName('civic.data.' + id + '.name', civics[i].name);
    return '未知市政';
  }
  /* ERA10（2026-10-20）：政策卡 id → 中文名（`card` 条件用；与 civicName 同构）。
   * ⚠️ 别用 SB.civic.policyById —— 那是 civic 模块内部函数、不保证已加载；
   *   条件文案在渲染期调用，而 SB.POLICIES 是数据表、加载顺序更早，读它最稳。 */
  function policyName(id) {
    var ps = SB.POLICIES || [];
    for (var i = 0; i < ps.length; i++)
      if (ps[i].id === id) return localizedName('policy.card.' + id + '.name', ps[i].name);
    return '未知政策卡';
  }
  /* `wonders` 条件的 id 列表 → 中文名列表。键是完整配置 id（wonder_xxx），
   * 面板不能把生 id 印给玩家（2026-10-07 截图里印成「shellcutter、presspipe」就是这病）。 */
  function _wNames(ids) {
    var out = [], i, w;
    for (i = 0; i < ids.length; i++) {
      w = (SB.wonder && SB.wonder.byId) ? SB.wonder.byId(ids[i]) : null;
      out.push(w ? localizedName('wonder.' + snakeCase(ids[i]).replace(/^wonder_/, '') + '.name', w.name) : '未知奇观');
    }
    return out.join(isEnglishLocale() ? ', ' : '、');
  }
  var RESOURCE_NAME_KEYS = {
    culture: 'resource.civic_points.name', silt: 'resource.metal.name',
    starExplore: 'resource.star_exploration.name', science: 'content.science.name',
    coral: 'content.coral.name', stone: 'content.stone.name', steel: 'content.steel.name',
    titanium: 'content.titanium.name', thetaMetal: 'content.theta_metal.name',
    rocketFuel: 'content.rocket_fuel.name', rocketEngine: 'content.rocket_engine.name',
    luxury: 'content.luxury.name', faith: 'content.faith.name', stardust: 'content.stardust.name',
    calendar: 'content.calendar.name', tidalRecord: 'content.tidal_record.name'
  };
  function resName(id) {
    var item = SB.RESS && SB.RESS[id], fallback = item ? item.name : '未知资源';
    var key = RESOURCE_NAME_KEYS[id] || 'resource.' + snakeCase(id) + '.name';
    if (!hasLocaleKey(key)) {
      var contentKey = 'content.' + snakeCase(id) + '.name';
      if (hasLocaleKey(contentKey)) key = contentKey;
    }
    return localizedName(key, fallback);
  }
  /* `rate` 类尤里卡条件的读数显示名。
   * ⚠️ rates() 里有些键**不是资源**，而是同一资源的另一种口径：
   *    `hydroSupply` = 热液能**总生产**，而 `hydro` = 净消耗（取负）。它不能进 SB.RESS
   *    （renderRes 按 `for (var k in RESS)` 遍历 ⇒ 加了就会在顶栏多出一行假资源），
   *    于是 resName 查不到会直接把键名 `hydroSupply` 印到面板上。这里只登记例外。 */
  function rateName(id) {
    if (id === 'hydroSupply') return '热液能总产出';
    return resName(id) + ' 产出';
  }
  function rateOutputName(id) {
    if (id === 'hydroSupply') return localizedName('resource.hydrothermal_energy.name', 'Hydrothermal Energy') + ' production';
    return resName(id) + ' production';
  }
  function eraName(n) {
    var E = SB.ERAS || [];
    var slugs = { 1: 'undercurrent', 2: 'coldfire', 3: 'sulfur_vent', 4: 'ocean_current', 5: 'shellbreak', 6: 'emergence', 7: 'stars', 8: 'exploration', 9: 'seeking_light', 10: 'starforging', 11: 'alpha' };
    for (var i = 0; i < E.length; i++) if (E[i].id === n)
      return localizedName('tech.era.' + slugs[n] + '.name', E[i].name);
    return n + ' 纪元';
  }
  function snakeCase(value) {
    return String(value || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  }
  function zoneName(id, fallback) {
    return localizedName('building.zone.' + id + '.name', fallback || id || '未知区域');
  }
  function governmentName(id, fallback) {
    var aliases = { theo_state: 'theocratic_government', star_sea_coop: 'starsea_cooperative' };
    return localizedName('government.data.' + (aliases[id] || id) + '.name', fallback || id || '未知政体');
  }
  function challengeName(id, fallback) {
    var aliases = { waterpollution: 'challenge.water_pollution.name', drift_terra: 'game.challenge.wandering_terra.name' };
    return localizedName(aliases[id] || ('challenge.' + id + '.name'), fallback || id || '未知挑战');
  }

  function techCount(s) {
    var n = 0;
    for (var k in s.techs) if (s.techs[k]) n++;
    return n;
  }
  function eraTechCount(s, era) {
    var n = 0, T = SB.TECHS || [];
    for (var i = 0; i < T.length; i++)
      if (T[i].era === era && s.techs[T[i].id]) n++;
    return n;
  }

  /* 揭示扫描。只扫「本纪元及更早」的科技：进入下一纪元才把下一纪元的条件转可见，
   * 这正是用户要的「显示下一个纪元的尤里卡条件」。
   * 返回本次新揭示的 id 列表（供播报，通常 0-2 个）。
   *
   * ⚠️【2026-09-26 一趟管两件事，**不许再合成一件事**】本函数现在同时记两本账：
   *   ① `eurekaMet` —— 尤里卡**达成过**的台账。达成一次就永久记着。
   *      为什么必须永久：rate 类条件（「科技产出 1/秒」这种）会随人力调走而回落，
   *      而用户的原话是「达到过**一次**就直接显示科技内容」。
   *      它现在是渲染（亮不亮出科技名称/效果）与 canStudy（能不能研究）的唯一判据。
   *   ② `eureka` —— 首次达成的**时机**，只用来决定「这一趟要不要播报」。
   *   过去这两件事由同一个键兼任，于是「已揭示」被 revealEra 在进纪元时整批刷成真，
   *   玩家看到的就是「条件写着 0/60，科技内容却已经摊在面前」——
   *   那正是用户 2026-09-26 截图里指出来的那个问题。 */
  function discover(s) {
    /* 趟内共享 rates 的作用域入口（见 ratesForCond）。包一层是为了让「共享只在本趟有效」
     * 这件事在结构上不可忘：任何出口都走 finally 复位，哪怕将来加了 early return。 */
    var prevSnap = _dscSnap;
    _dscSnap = { s: s, ver: (s.techVer | 0), rt: null };
    try { return discoverBody(s); } finally { _dscSnap = prevSnap; }
  }
  function discoverBody(s) {
    if (!s.eureka) s.eureka = {};
    if (!s.eurekaMet) s.eurekaMet = {};
    var T = SB.TECHS || [], got = [];
    /* ⚠️ 已掌握但缺 eureka 的节点必须先补揭示（2026-11-03 修「科技升不了」）。
     *   `state-migrate` 每次读档都 `out.eureka = {}`（刻意，见那里的注释），重建只走两条路：
     *     · `revealEra` —— 守卫 `!s.techs[id]`（已掌握不再揭示）
     *     · 本函数下面那一支 —— 守卫同为「已掌握跳过」
     *   两条都不管已掌握节点 ⇒ 它们的 eureka 标记**永久缺失**。
     *   单级科技无感（done 直接判 level >= max）；多级科技直接卡死：
     *     studyBlocked 先判 isRevealed ⇒ 报「未揭露」；
     *     而渲染侧 revealed 用 metOf（含 techs 兜底）⇒ 面板正常显示内容；
     *     ⇒ 玩家看到「内容都在、按钮灰着写等级 3/5、不告诉你为什么」。
     *   补写不进 got：这不是新揭示，不该播报。 */
    for (var _k = 0; _k < T.length; _k++) {
      if (s.techs[T[_k].id] && !s.eureka[T[_k].id]) s.eureka[T[_k].id] = 1;
    }
    for (var i = 0; i < T.length; i++) {
      var t = T[i];
      if (t.era > (s.era || 1)) continue;
      /* 已记过账的节点不必再算 cond：rate 类条件要跑一趟完整 rates() 算式，
       * 而本函数每秒（外加每次玩家动作后）都要跑，能省则省。 */
      if (!s.eurekaMet[t.id] && !condMet(s, t.cond)) continue;
      s.eurekaMet[t.id] = 1;                       // 台账：达成过就永久记着
      if (s.techs[t.id] || s.eureka[t.id]) continue;   // 已揭示/已掌握：不重复播报
      s.eureka[t.id] = 1;
      /* 免费项揭示即掌握。必须是「揭示 → 掌握」同时发生：
       * 结绳的 cost 是 0，而 canStudy 对 cost 为 0 的项直接返回 false
       * （`!t.cost` 那条守卫本意是挡「无成本项白送」，零成本科技同样被挡），
       * 于是它永远研究不了；可 scholarT 又拿它当 reqs，整条求知线断掉。 */
      if (t.free) { s.techs[t.id] = true; s.techVer = (s.techVer | 0) + 1; }   // ⚠️ tech.mul 缓存契约
      got.push(t);
    }
    return got;
  }

  /* 「尤里卡达成过」——渲染与 canStudy 共用的**唯一判据**。
   * 三档取或，每一档都有它非有不可的理由：
   *   ① 已掌握即铁证 —— 研究出来的科技必须看得见名字。老档尤其会走到这一格：
   *      它们是在这道门禁存在之前研究掉的，台账里可能一条都没有；
   *      漏了这一档，卡片会写「未揭露的科技」而右上角挂着「已掌握」，自相矛盾。
   *   ② 历史台账 eurekaMet —— rate 类条件会回落，但「达成过」不该被撤回。
   *   ③ 现算 condMet —— 台账由 discover 按秒补记，这一档让面板不必慢半拍。 */
  function metOf(s, t) {
    if (!s || !t) return false;
    if (s.techs[t.id]) return true;
    if (s.eurekaMet && s.eurekaMet[t.id]) return true;
    return condMet(s, t.cond);
  }

  function isRevealed(s, id) { return !!s.eureka && !!s.eureka[id]; }

  /* 免费项（目前只有结绳）的「揭示即掌握」，**独立于揭示扫描单独跑一遍**。
   *
   * 为什么不能只在 discover 的揭示分支里顺手置位：revealEra 也会把节点标记为已揭示
   * （进新纪元、读档迁移时都跑它），而它压根不走 discover 的分支。于是会出现
   * 「结绳已揭示、cond 也早已达成，就是不掌握」——学者职业永远解锁不了，
   * 科技这条产线从根上断掉，而且看起来只是「科技卡住了」。
   * 这一遍只认 cond 本身，谁揭示的、揭示了几回都不影响结果，所以是幂等的。 */
  function settleFree(s) {
    if (!s || !s.eureka) return 0;
    var T = SB.TECHS || [], n = 0;
    for (var i = 0; i < T.length; i++) {
      var t = T[i];
      if (!t.free || s.techs[t.id] || !s.eureka[t.id]) continue;
      if (condMet(s, t.cond)) { s.techs[t.id] = true; n++; }
    }
    if (n > 0) s.techVer = (s.techVer | 0) + 1;   // ⚠️ tech.mul 缓存契约
    return n;
  }

  /* ── 科研面板的开门（纪元一的开场，docs/TECH_TREE_v0.3.md §2.1）──
   * 门槛就是结绳的尤里卡条件本身（`built kelp n=5`），**读同一份数据不另算一遍**：
   * 若 UI 里另写一个「建了 5 座藻田」，改 cond 时就会漏改，于是出现
   * 「面板没开但 Tab 已亮」或「Tab 亮着但面板空着」这类看起来像 bug 的错位。
   * 树上没有结绳这个节点时一律放行——别把整棵树锁死在一个不存在的 id 上。 */
  function panelOpen(s) {
    var w = byId('writing');
    if (!w || !s) return true;
    return condMet(s, w.cond);
  }
  /* 开门时刻的叙事弹窗只播一次。状态本身是派生的（panelOpen），但「播过」必须记账：
   * 离线补算、重开周目、读档都会再次跨过第 5 座藻场这个阈值，靠派生值判断就会重播。 */
  function popupSeen(s) { return !!(s && s.techPopup); }
  function markPopupSeen(s) { if (s) s.techPopup = true; }

  /* 把某个纪元的科技整批转为「已揭示」——**进入纪元时的默认态**。
   *
   * 为什么必须这样：尤里卡揭示是「状态驱动」的（建成 X 才现身），而新纪元的
   * 条件几乎都是「再建一座 / 再攒一点」的增量。若进纪元时该纪元一项都不揭示，
   * 玩家看到的是一整页问号，而用户要的是「显示下一个纪元的尤里卡条件」——
   * 那句话的前提是**看得见**，条件达不达成是另一回事。
   *
   * 已达成条件的部分下一次 pump 的 discover() 会顺手掌握免费项；
   * 其余的在面板上明码标价：条件是什么、还差多少，全摊开。 */
  function revealEra(s, era, allBefore) {
    if (!s.eureka) s.eureka = {};
    var T = SB.TECHS || [], n = 0;
    for (var i = 0; i < T.length; i++) {
      var t = T[i];
      /* allBefore：连它之前那些「尤里卡没达成过」的节点一起转可见。
       * 不做这一步会把玩家永久锁死——canStudy 要求已揭示，
       * 而过去纪元的节点再也不会有新条件来触发揭示。
       * 例：纪元晋级时从未建过礁口巢，礁石术就永远藏在暗处，玩家只能干看着。
       * 已过去的纪元对玩家没有悬念，摊开比藏着好。 */
      if (t.era === era || (allBefore && t.era < era)) {
        if (!s.techs[t.id] && !s.eureka[t.id]) { s.eureka[t.id] = 1; n++; }
      }
    }
    return n;
  }
  /* 挑战专属科技的门（2026-11-02 泛化）：原先两处都硬编码 `s.challenge.id === 'drift_terra'`，
   * 加《装罐填埋》（只属水体污染）时若再抄一个 or，两处判据会各自演化。
   *   `challengeOnly: true`        → 旧语义，等价于 ['drift_terra']（既有 4 项科技不动）
   *   `challengeOnly: ['id', ...]` → 白名单，当前周目是其中之一才可研究
   * ⚠️ 只判「当前周目」不判「已通关」：挑战专属科技是**本局**的临时工具，
   *   通关后回到基游戏周目就该消失（与建筑 noChallenge 同一语义方向）。 */
  function challengeOnlyOk(s, t) {
    var co = t && t.challengeOnly;
    if (!co) return true;
    var cur = s && s.challenge && s.challenge.id;
    if (!cur) return false;
    if (co === true) return cur === 'drift_terra';
    if (typeof co === 'string') return cur === co;
    return co.indexOf(cur) >= 0;
  }
  /* 未发布科技门（2026-11-21 用户拍板）：CFG.UNRELEASED_TECHS 里的项**不可研究**，
   * 但名字显隐照旧走 metOf —— 飞升玩家开了路径 ⇒ pathOpened 尤里卡成立 ⇒ 看到名字，
   * 点研究才被挡。判据只落在 canStudy / studyBlocked 两个研究口，不碰 visOf/lit/metOf，
   * 所以「看得到名字、研究不了」正是预期表现，不是 UI 与研究各算各的错位。
   * ⚠️ 这是**发布开关**：将来推出这些科技时清空 CFG.UNRELEASED_TECHS 即可，本函数不用删。 */
  function unreleased(t) {
    var list = SB.CFG && SB.CFG.UNRELEASED_TECHS;
    return !!(t && list && list.indexOf(t.id) >= 0);
  }
  function challengeOnlyReason(t) {
    var co = t && t.challengeOnly;
    if (co === true || !co) return '仅限流浪泰拉挑战期间研究';
    /* ⚠️ 字符串**必须先包成数组**（2026-11-02 e2e 当场抓到）：裸写 `co.length` 对
     *   'waterpollution' 得到 14，于是按**字符**逐个查挑战 ⇒ 文案渲染成
     *   「仅限w / a / t / e / r…挑战期间研究」。civics / habitat 两处同族函数
     *   一开始就写了 `typeof co === 'string' ? [co] : co`，只有这里漏了。 */
    var list = (typeof co === 'string') ? [co] : co;
    var names = [];
    for (var i = 0; i < list.length; i++) {
      var c = (SB.challenges && SB.challenges.byId) ? SB.challenges.byId(list[i]) : null;
      names.push(c ? c.name : list[i]);
    }
    return '仅限' + names.join(' / ') + '挑战期间研究';
  }
  function reqsMet(s, t) {
    if (!t.reqs) return true;
    for (var i = 0; i < t.reqs.length; i++) if (!s.techs[t.reqs[i]]) return false;
    return true;
  }
  function known(s, id) { return !!s.techs[id]; }
  function techLevel(s, id) {
    if (!s || !s.techs || !s.techs[id]) return 0;
    var level = s.techLv && s.techLv[id];
    return typeof level === 'number' && isFinite(level) && level > 0 ? Math.floor(level) : 1;
  }
  function maxTechLevel(t) { return t && t.maxLevel > 0 ? Math.floor(t.maxLevel) : 1; }

  /* 能否研究。四条门禁缺一不可：已揭示 / 本纪元内 / 尤里卡达成过 / 前置已掌握。 */
  function canStudy(s, id) {
    var t = byId(id);
    if (!t) return false;
    if (techLevel(s, id) >= maxTechLevel(t) || (!isRevealed(s, id) && !metOf(s, t))) return false;
    if (t.era > (s.era || 1)) return false;      // 纪元闸门：不能跳纪元偷研究
    if (unreleased(t)) return false;             // 未发布科技：看得到名字但点不了研究
    if (!challengeOnlyOk(s, t)) return false;
    /* 尤里卡门禁（2026-09-26 用户拍板「灰掉，必须先达成尤里卡」）。
     * 它才是本文件顶部那条设计（条件达成 ⇒ 整项从「不可研究」变「可研究」）的**真正落实**：
     * 在此之前那只是纸面条款 —— revealEra 会在进纪元时把整批节点刷成「已揭示」，
     * 于是条件没达成的科技照样买得到。 */
    if (!metOf(s, t)) return false;
    if (!reqsMet(s, t)) return false;
    /* ⚠️ 必须与 study 的扣费同口 researchCost（2026-10-17 用户拍板实装折扣断链）：
     *   旧版裸读 t.cost ⇒ 建科研所后「科技点在折后价~原价之间」时本函数 false、
     *   而 studyBlocked（折扣口）判 null ⇒ 红点亮、点了没反应，且折扣从未让人更早买得起。 */
    if (!resCostMet(s, t)) return false;
    return SB.economy.enough(s.res.science, researchCost(s, t));
  }
  function studyBlocked(s, id) {
    var t = byId(id);
    if (!t) return null;
    if (techLevel(s, id) >= maxTechLevel(t)) return '已掌握';
    /* 挑战门排在**最前**（2026-11-02 调整，对齐 civics.blocked 的同一顺序）：
     *   「你在基游戏，这棵枝永远研究不了」是结构事实，「先达成尤里卡」是实现路径，
     *   后者对一个永远不会揭示的节点等于误导 —— 玩家会去攒尤里卡，攒完还是灰。
     *   ⚠️ 顺序也决定 UI 灰按钮的 title；改这里前先看 render-pane-research 的暗态分支。 */
    if (!challengeOnlyOk(s, t)) return challengeOnlyReason(t);
    /* ⚠️ 与渲染同源（2026-11-03）：原先只认 isRevealed（eureka 标记），可该标记在读档后
     *   对所有**已掌握**节点都是缺失的（见 discover 顶部那段）⇒ 多级科技升不了且不报原因。
     *   metOf 里含「已掌握 / 曾达成 / 现达成」三档，isRevealed 只是其中一档的标记。 */
    if (!isRevealed(s, id) && !metOf(s, t)) return '未揭露：先达成尤里卡条件';
    if (t.era > (s.era || 1)) return '纪元未到：属于 ' + eraName(t.era) + '，先推进当前纪元';
    if (unreleased(t)) return '尚未开放：该科技将在后续版本推出';
    /* 文案要指得出**该做什么**，不能只说「不行」：这句话会挂成灰按钮的 title，
     * 而卡片上条件行还写着进度，两者合起来才是完整的一句「你还差什么」。 */
    if (!metOf(s, t)) return '尤里卡未达成：达成条件后才能研究';
    if (!reqsMet(s, t)) return '缺少前置科技：' + t.reqs.map(function (r) { return byId(r).name; }).join('、');
    /* 材料门排在科技点门**之前**：材料是可以靠攒解决的确定门槛，科技点是主进度，
     * 先报材料玩家才知道该去开矿而不是干等。 */
    var _lack = resCostLack(s, t);
    if (_lack) {
      var _lackName = (SB.RESS && SB.RESS[_lack.r] && SB.RESS[_lack.r].name) || _lack.r;
      return '材料不足：' + _lackName + ' 现有 ' + SB.economy.fmtAmt(s.res[_lack.r] || 0) +
        ' / 需求 ' + SB.economy.fmtAmt(_lack.n);
    }
    if (!SB.economy.enough(s.res.science, researchCost(s, t))) return '科技点不足：现有 ' + SB.economy.fmtAmt(s.res.science) + ' / 需求 ' + SB.economy.fmtAmt(researchCost(s, t));
    return null;
  }

  /* 是否存在「当前即可研究」的科技（面板已开 + 有未掌握且 studyBlocked 为 null 的项）。
   * 供页签红点用，复用 studyBlocked 这唯一门禁，与节点「可研究」状态同源。 */
  function hasResearchable(s) {
    if (!s || !panelOpen(s)) return false;
    var T = SB.TECHS || [], i;
    for (i = 0; i < T.length; i++) {
      if (techLevel(s, T[i].id) >= maxTechLevel(T[i])) continue;
      if (studyBlocked(s, T[i].id) === null) return true;
    }
    return false;
  }

  /* ERA6（2026-10 实装）：科研所（researchlab）每级让研究科技消耗 −2%（researchLabSave），
   *   合计不超过 researchLabSaveMax（防成本翻负）。扣费与「够不够」判定共用此入口，避免按钮灰错。 */
  /* ── 科技的**额外资源造价**（2026-11-02 新增，为《装罐填埋》的「金属 4000」而开）──
   * 本作科技一直只收科技点；这是第一个还要掏库存的节点，所以单开一条通道而不是塞进 cost。
   * ⚠️ 四处必须同源，缺一处就是老毛病（按钮亮着点了没反应 / 没写却扣了）：
   *   ① canStudy 门禁 ② study 实扣 ③ studyBlocked 文案 ④ 详情面板的成本行。
   * ⚠️ 不吃科研所折扣（researchCost 那条折扣口只管科技点），也不吃任何难度乘区 ——
   *   它就是一个定量库存门槛，写清楚「多少金属」玩家才读得懂。 */
  function resCostList(t) {
    var rc = t && t.resCost, out = [];
    if (!rc) return out;
    for (var k in rc) if (rc[k] > 0) out.push({ r: k, n: rc[k] });
    return out;
  }
  function resCostMet(s, t) {
    var list = resCostList(t);
    for (var i = 0; i < list.length; i++) {
      if (!SB.economy.enough(s.res[list[i].r], list[i].n)) return false;
    }
    return true;
  }
  function resCostLack(s, t) {
    var list = resCostList(t);
    for (var i = 0; i < list.length; i++) {
      if (!SB.economy.enough(s.res[list[i].r], list[i].n)) return list[i];
    }
    return null;
  }
  function researchCost(s, t) {
    var disc = ((s.lvl && s.lvl.researchlab) || 0) * ((SB.BLD && SB.BLD.researchLabSave) || 0);
    if (!(typeof disc === 'number' && isFinite(disc))) disc = 0;
    if (SB.economySocial && SB.economySocial.companyTechCostSave) disc += SB.economySocial.companyTechCostSave(s);
    var cap = (SB.BLD && SB.BLD.researchLabSaveMax) || 0;
    disc = Math.min(cap, Math.max(0, disc));
    var level = techLevel(s, t.id);
    var challengeMul = SB.challenges && SB.challenges.researchCostMul ? SB.challenges.researchCostMul(s) : 1;
    return t.cost * Math.pow(t.costRatio || 1, level) * (1 - disc) * challengeMul
      * (SB.faith && SB.faith.techCostMul ? SB.faith.techCostMul(s) : 1)
      * (SB.voidFx && SB.voidFx.domainTechCostMul ? SB.voidFx.domainTechCostMul() : 1)
      * (SB.challenges ? SB.challenges.babelCost(s, 'paidCivic') : 1)
      * (SB.wonder && SB.wonder.researchCostMul ? SB.wonder.researchCostMul(s) : 1);
  }

  /* 即时扣费研究（用户拍板）。返回 true 表示本次真的掌握。 */
  function study(s, id, emit) {
    if (!canStudy(s, id)) return false;
    var t = byId(id);
    var oldLevel = techLevel(s, id);
    var paidPoints = researchCost(s, t);
    s.res.science -= paidPoints;
    if (SB.challenges) SB.challenges.recordStudy(s, 'paidTech', paidPoints);
    /* 额外资源造价（2026-11-02）：按 canStudy 已校验过的同一张表实扣。
     * ⚠️ 用 addRes 的负数版还是直扣？——直扣，与上面 science 同一种写法；
     *   这些资源没有「累计产出」账本（got）语义，不该记进累计。 */
    var _rcList = resCostList(t);
    for (var _ri = 0; _ri < _rcList.length; _ri++) s.res[_rcList[_ri].r] -= _rcList[_ri].n;
    s.techs[id] = true;
    if (!s.techLv) s.techLv = {};
    s.techLv[id] = oldLevel + 1;
    s.techVer = (s.techVer | 0) + 1;   // ⚠️ tech.mul 缓存契约
    if (SB.faith && SB.faith.awardOnTechnology) SB.faith.awardOnTechnology(s);
    /* 2026-10-24 成就「科技大成」（docs/ACHV_DESIGN_v0.3.md §四·8）：单周目全表掌握。
     * 判定收在 achv.checkTechAll（数全表，不维护第二本计数器），这里只转发。 */
    if (SB.achv && SB.achv.checkTechAll && SB.game && SB.game.meta)
      SB.achv.checkTechAll(s, SB.game.meta());
    if (emit) {
      var summary = localizedEffectSummary(t);
      emit(tr('tech.research.complete.log', {
        technologyName: techName(t.id), effectSummary: summary
      }, '研究完成：' + techName(t.id) + '（' + summary + '）'));
    }
    return true;
  }

  /* 与 mul() 的加区/乘区划分**必须是同一份名单**。
   * 之前 effectText 把所有 eff 键都按乘区打印，于是「藻食上限 +200」显示成
   * 「×201」——玩家照着读会以为这是个 201 倍乘区，实际是 +200 的仓储上限。 */
  /* ⚠️ `warm`（抗寒上限）已从这张名单里删掉（2026-09-26）：它最后一个生产者是
   *    纪元一层四的「保温法」，而用户规格里给保温法的兑现物是**暖石开关**，没有抗寒。
   *    保温法那项也就随之改成「没有 eff」——抗寒上限现在只剩建筑侧（保温巢/热泉炉等级）。
   * ⚠️ 删的时候必须同时改 economy.warmCap：那里读的是 T.warm，而 m.warm 没了之后
   *    T.warm 是 undefined，`数字 + undefined = NaN` ⇒ warmCap NaN ⇒ 顺着冰封风险
   *    污染整条结算链。这类「乘法表里的键删了、读的人没改」的断链不报任何错。
   * ⚠️ 2026-09-26 后续：冻伤出口又换了一次轴——从建筑侧（lvl.hearth，随骨材线一并删除）
   *    换成**消耗品侧**（economy 内部的 warmBurningNow：这一瞬间暖石在不在烧）。
   *    所以 warmCap 与这张乘区表**再无关系**，在本表加减任何键都不会再影响冻伤；
   *    反过来，以后想调冻伤要改 SB.CFG.WARM_FREEZE_CAP，别来这里找。 */
  /* ⚠️ ADD 这张名单是**唯一真源**：`mul()` 判断某个键是加区还是乘区时读的也是它
   *    （2026-09-28 起），effectText 的加法档判定也是它。之前 mul() 里另写了一份
   *    硬编码的键名列表 —— 两份名单各说一套时会出现「面板按加法显示、结算按乘法算」
   *    这种对不上的情况。⇒ **加一个加区键只改这里一处**，mul 的默认表另加。
   * ⚠️ `craftRatio`（工艺制作效率）2026-09-28 加入，生产者是 era2 第三层的「构架术」。
   *    它与 `craft`（加工产出 / 烟囱炉 +15%、壳铸 +30%）**不是同一个东西**：
   *    前者进 workshop.craftRatio（工坊造石梁那条线），后者进 economy 的精铁线。
   *    名字都带 craft，是本项目最容易误接的一对。 */
  var ADD = { coef: 1, house: 1, kelpCap: 1, season: 1, craftRatio: 1, warmMul: 1, titaniumMul: 1,
    scaffoldCostSave: 1, alienOutMul: 1, launchCycle: 1,
    workshopEff: 1,
    /* ERA10 的 workshopEff 折进基础加法轴；激光技术不再写此字段，
     * 激光快速雕版是只作用于潮纹记录的工坊升级（recipeCraft）。默认 0。 */
  };
  var LABEL = {
    gather: '采集产出', food: '藻食产出', sci: '科技产出', craft: '加工产出',
    fuel: '地热产出', smelt: '金属→精铁',
    farm: '采集者藻食产出', coef: '破壳系数',
    house: '人口上限', kelpCap: '藻食上限', craftRatio: '工艺制作效率',
    warmMul: '暖石产出', titaniumMul: '钛产出', scaffoldCostSave: '脚手架需求减免',
    alienOutMul: '异星建筑产出',
    steelMul: '钢产出', bldEff: '原料消耗',
    workshopEff: '工坊工艺效率', satStar: '卫星星空探索',
    biomatlabOut: '生物材料研究所产出', biomatlabEff: '生物材料研究所效率',
    launchCycle: '发射场制造节律'
  };
  /* ⚠️ 数据里的 `effectDesc`（2026-10-17 起）= **玩家向显式覆盖**：写了它就整条替代下面的自动生成。
   *    起因：用户 2026-10-17 反馈「热泉回流」的效果栏只印出「原料消耗 ×0.6」，
   *    读不出是**哪栋建筑**、**哪样原料**（bldEff 这个键名对玩家没有语义）。
   *    原先 effectDesc 只在 eff 为空时被调用方兜底取用（render-info / study 里那句
   *    `=== '（无直接效果）'`）——现在提前到入口 ⇒ 对原有 5 项（eff 全为 {}）输出**不变**，
   *    只是多了一条更早的出口。⇒ 以后「eff 键说不清」的科技写 effectDesc 即可。 */
  /* 挑战专属建筑角标（静态，不受当前周目限制）—— 用于「解锁建筑」等跨上下文列表。
   * 直接复用 render-common.challengeTagStatic（同源 tr + .co-tag 视觉），基游戏也要提示。 */
  function coBuildTagHtml(bid) {
    var list = SB.BUILDINGS || [], B = null, i;
    for (i = 0; i < list.length; i++) { if (list[i].id === bid) { B = list[i]; break; } }
    if (!B) return '';
    var rc = SB.ui && SB.ui.renderCommon && SB.ui.renderCommon.challengeTagStatic;
    return rc ? rc(B) : '';
  }
  function effectText(t) {
    if (t && t.effectDesc) return t.effectDesc;
    var e = t.eff || {}, out = [], k;
    for (k in e) {
      var nm = LABEL[k] || k, v = e[k];
      if (k === 'recipeCraft') {
        for (var _rid2 in v) {
          var _rn = (SB.workshop && SB.workshop.craftById) ? SB.workshop.craftById(_rid2) : null;
          out.push((_rn ? _rn.name : _rid2) + '制造效率 +' + (Math.round(v[_rid2] * 10000) / 100) + '%');
        }
      }
      else if (k === 'unlockBuild') out.push('解锁建筑 ' + e[k].map(function (b) { return bName(b) + coBuildTagHtml(b); }).join('、'));
      else if (k === 'unlockJob') out.push('解锁职业 ' + e[k].map(jobName).join('、'));
      else if (k === 'season') out.push('季节减产收窄 ' + Math.round(v * 100) + '%');
      else if (k === 'craftRatio') out.push(nm + ' +' + (Math.round(v * 10000) / 100) + '%');
      else if (k === 'alienOutMul') out.push(nm + ' +' + (Math.round(v * 10000) / 100) + '%');
      else if (ADD[k]) out.push(nm + ' +' + v);
      else out.push(nm + ' ×' + (1 + v));
    }
    return out.join('，') || '（无直接效果）';
  }

  function translatedTemplate(key, source, special) {
    if (!translatedLocaleEnabled() || !hasLocaleKey(key)) return '';
    var info = SB.ui && SB.ui.renderParts && SB.ui.renderParts.info;
    var params = info && info.englishTemplateParams
      ? info.englishTemplateParams(key, source, special) : (special || {});
    var value = tr(key, params || {}, '');
    return value && !/\{[A-Za-z0-9_]+\}/.test(value) ? value : '';
  }
  function localizedEffectSummary(t, includeUnlockDesc) {
    includeUnlockDesc = includeUnlockDesc !== false;
    if (!translatedLocaleEnabled()) {
      var source = effectText(t);
      if (source === '（无直接效果）') source = t.effectDesc || '无直接数值加成';
      if (includeUnlockDesc && t.unlockDesc) source += '；' + t.unlockDesc;
      return source;
    }
    var summary = '', key;
    if (t.effectDesc) summary = translatedTemplate('tech.' + t.id + '.effect_desc', t.effectDesc);
    if (!summary) {
      var e = t.eff || {}, out = [], k;
      var labelKeys = {
        gather: 'gathering_output', food: 'kelp_production', sci: 'research_point_production',
        craft: 'processing_output', fuel: 'geothermal_production', smelt: 'metal_to_iron',
        farm: 'gatherer_kelp_production', coef: 'shellbreak_coefficient', house: 'population_cap',
        kelpCap: 'kelp_storage_cap', craftRatio: 'workshop_crafting_efficiency', warmMul: 'warmstone_production',
        titaniumMul: 'titanium_production', scaffoldCostSave: 'scaffolding_requirement_reduction',
        alienOutMul: 'alien_building_output', steelMul: 'steel_production', bldEff: 'input_consumption',
        workshopEff: 'workshop_crafting_efficiency', satStar: 'satellite_star_exploration',
        biomatlabOut: 'biomaterials_lab_output', biomatlabEff: 'biomaterials_lab_efficiency',
        launchCycle: 'launch_cycle_time'
      };
      for (k in e) {
        var v = e[k];
        if (k === 'recipeCraft') {
          for (var recipeId in v) {
            var recipe = SB.workshop && SB.workshop.craftById ? SB.workshop.craftById(recipeId) : null;
            var recipeName = recipe && SB.i18n && SB.i18n.contentName
              ? SB.i18n.contentName(recipe.id, recipe.name) : (recipe ? recipe.name : recipeId);
            var recipeLine = translatedTemplate('tech.effect.recipe_crafting_efficiency', '', {
              recipeName: recipeName, percent: Math.round(v[recipeId] * 10000) / 100
            });
            if (recipeLine) out.push(recipeLine);
          }
        } else if (k === 'unlockBuild') {
          var buildingNames = (v || []).map(function (b) { return bName(b) + coBuildTagHtml(b); }).join(', ');
          var buildingLine = translatedTemplate('tech.effect.unlock_buildings', '', { buildingNames: buildingNames });
          if (!buildingLine) buildingLine = (isEnglishLocale() ? 'Unlocks buildings: ' : '解锁建筑：') + buildingNames;
          if (buildingLine) out.push(buildingLine);
        } else if (k === 'unlockJob') {
          var jobNames = (v || []).map(jobName).join(', ');
          var jobLine = translatedTemplate('tech.effect.unlock_jobs', '', { jobNames: jobNames });
          if (jobLine) out.push(jobLine);
        } else if (k === 'season') {
          var seasonLine = translatedTemplate('tech.effect.seasonal_penalty_reduction', '', {
            percent: Math.round(v * 100)
          });
          if (seasonLine) out.push(seasonLine);
        } else {
          key = labelKeys[k] ? 'tech.effect.label.' + labelKeys[k] : '';
          if (!key || !hasLocaleKey(key)) continue;
          var effectName = tr(key, null, '');
          var effectLine = ADD[k]
            ? tr('tech.effect.additive', { effectName: effectName,
              amount: (k === 'craftRatio' || k === 'alienOutMul')
                ? (Math.round(v * 10000) / 100) + '%' : v }, '')
            : tr('tech.effect.multiplier', { effectName: effectName, multiplier: 1 + v }, '');
          if (effectLine && !/\{[A-Za-z0-9_]+\}/.test(effectLine)) out.push(effectLine);
        }
      }
      summary = out.join(isEnglishLocale() ? '; ' : '；') || tr('tech.effect.none', null, '无直接效果。');
    }
    if (includeUnlockDesc && t.unlockDesc && hasLocaleKey('tech.' + t.id + '.unlock_desc')) {
      var unlock = translatedTemplate('tech.' + t.id + '.unlock_desc', t.unlockDesc);
      if (unlock) summary += (isEnglishLocale() ? '; ' : '；') + unlock;
    }
    return summary || tr('tech.effect.no_direct_numeric_bonus', null, '无直接数值加成。');
  }

  // ── 纪元推进 ─────────────────────────────────────────────────────
  function keysOf(era) {
    var T = byEra(era), out = [];
    for (var i = 0; i < T.length; i++) if (T[i].key) out.push(T[i]);
    return out;
  }
  function eraProgress(s) {
    var era = s.era || 1, ks = keysOf(era), done = 0;
    for (var i = 0; i < ks.length; i++) if (s.techs[ks[i].id]) done++;
    return { era: era, keysDone: done, keysTotal: ks.length, done: done >= ks.length };
  }
  /* 关键节点全清 ⇒ 进入下一纪元。返回被推进到的新纪元 id，未推进返回 0。 */
  function advanceEra(s, emit) {
    var p = eraProgress(s), E = SB.ERAS || [];
    /* E 按 id 顺序排列，下标 = id − 1，所以「下一个纪元」的下标就是当前 id。
     * 取 E[p.era - 1] 会拿回当前纪元自己，把 s.era 原地不动地写回去。 */
    /* 三重判据，顺序不能反：
     *   ----------------------------
     *   p.done  true ⇒ 推进。它**就是**触发条件，这里绝不能当成「不能推进」而 return——
     *     2026-09-25 就写反过这一条（`if (!s || p.done ...) return 0`），
     *     结果 key 全清后 s.era 永远原地不动，游戏停在纪元一，看起来像「科技加了个寂寞」。
     *   p.era >= E.length ⇒ 已是最后一纪元，没有下一站。
     *   ！p.done ⇒ 没清完，还没到推进的时候。 */
    if (!s || p.era >= E.length || !p.done) return 0;
    var next = E[p.era];
    if (!next || next.id !== p.era + 1) return 0;
    s.era = next.id;
    revealEra(s, next.id, true);
    /* 下一纪元的揭示不只是「把闸门打开」：这一批节点此刻就转可见（见 revealEra）。
     * 那些条件恰好已经达成的，下一次 pump 的 discover() 会立刻补上掌握。 */
    if (emit) emit(tr('tech.era.transition.log', {
      eraName: localizedEraField(next, 'name'),
      motto: localizedEraField(next, 'motto'),
      description: localizedEraField(next, 'description')
    }, '—— ' + next.name + '（' + next.motto + '）——' + next.desc));
    return next.id;
  }

  function localizedEraField(era, field) {
    var slugs = { 1: 'undercurrent', 2: 'coldfire', 3: 'sulfur_vent', 4: 'ocean_current',
      5: 'shellbreak', 6: 'emergence', 7: 'stars', 8: 'exploration', 9: 'seeking_light', 10: 'starforging', 11: 'alpha' };
    var slug = slugs[era.id];
    if (!slug) return era[field] || '';
    var key = field === 'description' && era.id === 5
      ? 'research.era.shellbreak.description' : 'tech.era.' + slug + '.' + field;
    if (!hasLocaleKey(key)) return era[field] || '';
    var params = era.id === 5 && field === 'description' ? { shellThicknessPercent: 25 } : null;
    return tr(key, params, era[field] || '');
  }

  /* 科技泵：揭示 →（若关键节点全清）推进纪元。
   * 这是游戏中唯一该调科技层的地方：
   *   ① 每帧的循环   → 按秒节流调用（cond 里有 rate 类，跑一次不便宜）
   *   ② 玩家动作后   → 建造/研究/雇佣立刻补一次（built/total/job 类条件靠动作改变）
   * 拆成两个函数是为了让 UI 能只问「还差什么」而不触发推进。返回揭示条数，供播报判断。 */
  function pump(s, emit) {
    if (!s || !SB.tech) return 0;
    var got = discover(s), i;
    /* 播报的**时机**（用户 2026-09-26：「尤里卡等解锁科技之后一起展示」）：
     * 科技页解锁（popupSeen）之前一条都不写 —— 那段时间玩家手里还没有科技页，
     * 「尤里卡：凿珊瑚 已达成」不指向任何他能看见的东西，纯噪声。
     * 攒下的那些由 flushEureka 在开门那一刻一次性摊开（见 game.js 的 maybeSciencePopup）。
     * ⚠️ 只管播报：discover 照常揭示，面板一开该亮的都是亮的。 */
    if (emit && popupSeen(s)) {
      for (i = 0; i < got.length; i++) emit(eurekaLine(got[i], s));
    }
    settleFree(s);          // 揭示路径不止 discover 一条，见那个函数上方的注释
    if (eraProgress(s).done) advanceEra(s, emit);
    return got.length;
  }

  /* 一条尤里卡播报的文案。
   * ⚠️ 默认条件（`{t:'default'}`，开局即揭示的那几项）没有「条件」可报，
   *    原先的拼法照样接一个破折号 ⇒ 打出「尤里卡：凿珊瑚 ——  已达成」这种半个句子
   *    （condText 对 default 返回空串，破折号后面就空了）。没有条件就别留那个破折号。 */
  function eurekaLine(t, s) {
    var c = condText(t.cond, s);
    return c
      ? tr('tech.eureka.log.with_condition', {
        technologyName: techName(t.id), conditionDescription: c
      }, '尤里卡：' + techName(t.id) + ' —— ' + c + ' 已达成')
      : tr('tech.eureka.log.no_condition', {
        technologyName: techName(t.id)
      }, '尤里卡：' + techName(t.id) + ' 已达成');
  }

  /* 开门那一刻把「已揭示」的整批摊开（用户要的「一起展示」）。
   * 按 SB.TECHS 原序（纪元 → 层）遍历，所以日志读起来是从早到晚那一条线，不是乱序。
   * 幂等性由**调用方**保证：只有 maybeSciencePopup 会调它，而那个入口被 s.techPopup 挡着
   * （老档迁移时 techPopup 直接记 true ⇒ 不会给玩了几小时的存档倒一屏尤里卡）。 */
  function flushEureka(s, emit) {
    if (!s) return 0;
    var T = SB.TECHS || [], n = 0;
    for (var i = 0; i < T.length; i++) {
      var t = T[i];
      if (t.era > (s.era || 1)) continue;      // 未来纪元的不报：它们此刻还没转可见
      if (!isRevealed(s, t.id)) continue;
      if (emit) emit(eurekaLine(t, s));
      n++;
    }
    return n;
  }

  /* 尤里卡条件的纯文案——**不碰状态**（不读 s，也不调 rates()）。
   * 播报是在游戏循环里同步发的，那里拿不到一个「稳定可读」的状态快照，
   * 让 condText 去读 s 只会把 UI 那套惰性求值带回循环里。 */
  function condTextZh(c, s) {
    if (!c || c.t === 'default') return '';
    switch (c.t) {
      case 'built': return '建成 ' + bName(c.b) + ' ×' + c.n;
      case 'total': return '建筑总级数 ' + c.n;
      case 'res': return resName(c.r) + ' 存量 ' + c.n;
      case 'gathered': return '累计产出 ' + resName(c.r) + ' ' + conditionRequirement(s, c);
      /* ERA11 新 cond 尤里卡文案。⚠️ ascendReady 是隐藏前置——文案不写明条件，只给进度意象。 */
      case 'pathOpened': return c.id
        ? tr('tech.condition.description.ascension_path_required', { pathName: ascensionPathName(c.id) },
          '开启' + ascensionPathName(c.id) + '途径')
        : '开启一条飞升路径';
      case 'armadaAscension': return tr('tech.condition.description.armada_ascension', { required: c.n },
        '在本次飞升中建成恒星际移民船团至少 ' + c.n + ' 座。');
      case 'ascensionInvestment': return tr('tech.condition.description.ascension_path_investment', {
        pathName: ascensionPathName(c.path), threshold: Math.max(0, (c.n || 0) - 1)
      }, '在' + ascensionPathName(c.path) + '中累计实际花费的飞升点超过 ' + Math.max(0, (c.n || 0) - 1) + ' 点。');
      case 'ascensionSpent': return tr('tech.condition.description.ascension_spent', {
        threshold: Math.max(0, (c.n || 0) - 1)
      }, '累计实际花费的飞升点超过 ' + Math.max(0, (c.n || 0) - 1) + ' 点。');
      case 'cataclysm': return tr('tech.condition.description.cataclysm_defeated', null,
        '击败终末天灾。');
      case 'ascendReady': return tr('tech.condition.description.ascend_ready', null,
        '帷幕完全拉开。');
      case 'sunSails': return '太阳帆累计 ' + c.n;
      case 'probes': return '深空探针累计 ' + c.n + ' 枚';
      case 'dysonPct': return '戴森球进度 ' + c.n + '%';
      case 'pollution': return '污染存量 ' + c.n;
      case 'pollutionDeaths': return '因污染死亡 ' + (c.n || 1) + ' 人';
      case 'rate': return rateName(c.r) + ' ' + c.n + '/秒';
      case 'pop': return '人口 ' + c.n;
      case 'job': return jobName(c.j) + ' ' + c.n + ' 人';
      case 'techs': return '已掌握科技 ' + c.n + ' 项';
      case 'tech': {
        return '掌握科技「' + techName(c.id) + '」';
      }
      case 'wonder': return '建成奇观 ' + c.n + ' 座';
      case 'coef': return '破壳系数 ' + c.n;
      case 'eraTechs': return eraName(c.era) + '科技 ' + c.n + ' 项';
      case 'shell': return '破壳 ' + ((c.n || 0) * 100) + '%';
      case 'tools': return '买齐铁制工具（' + (c.ids || []).length + ' 件）';
      case 'gov': return '启用三槽政体';
      case 'govWildSlots': return '启用 ' + (c.n || 7) + ' 槽政体';
      case 'govId': { var _gid3 = (SB.civic && SB.civic.govById) ? SB.civic.govById(c.id) : null; return '采用政体「' + (_gid3 ? _gid3.name : c.id) + '」'; }
      case 'anyWonders': return '建成奇观之一（' + _wNames(c.ids || []) + '）';
      case 'upgrade': return '完成工坊升级「' + upgradeName(c.id) + '」';
      case 'religion': return '建立宗教';
      case 'zoneLvl': {
        var _zoneName = '未知区域', _zones = SB.BUILD_ZONES || [];
        for (var _zi = 0; _zi < _zones.length; _zi++) {
          if (_zones[_zi].id === c.zone) { _zoneName = _zones[_zi].name; break; }
        }
        return _zoneName + '建筑合计等级 ' + c.n;
      }
      case 'wonders': return '建成奇观（' + _wNames(c.ids || []) + '）';
      case 'lifetimeCulture': return '累计市政产出 ' + c.n;
      case 'cycle': return '轮回数 ' + c.n + ' 周目';
      case 'civic': return '完成市政「' + civicName(c.id) + '」';
      case 'card': return '装备政策卡「' + policyName(c.id) + '」';
      /* 同上：中文走硬编码 fallback（与 zh-CN 词库逐字一致），英文由外层 condText() 覆盖。 */
      case 'campaignStage': return tr('tech.condition.description.campaign_stage', { required: c.n || 1 },
        '吞并 ' + (c.n || 1) + ' 个敌国');
      case 'warPower': return tr('tech.condition.description.war_power', { required: c.n || 0 },
        '军力达到 ' + (c.n || 0));
      /* ERA8 新条件类型的纯文案（不碰状态）。 */
      case 'cap': return resName(c.r) + '上限达到 ' + c.n;
      case 'starPct': return '星空探索进度 ' + (c.n || 0) + '%';
      case 'oldFaith': return '旧日信仰 ' + c.n + '（跨周目账本）';
      case 'wonderEra': return '建成任意 ' + eraName(c.era) + '奇观';
      case 'lvlSum': return bName(c.ids[0]) + '等建筑合计等级 ' + c.n;
      /* ERA9 新条件类型的纯文案（不碰状态）。 */
      case 'geekEnceladus': return '星球重构机 完成恩克拉多斯星改造';
      case 'geekTerra': return '星球重构机 完成泰拉改造';
      case 'all': return (c.of || []).map(function (sub) { return condText(sub, s); }).join(' 且 ');
      case 'challenge': {
        var _ctD = (SB.challenges && SB.challenges.byId) ? SB.challenges.byId(c.id) : null;
        return '进入挑战「' + (_ctD ? _ctD.name : c.id) + '」';
      }
    }
    return '';
  }
  function condText(c, s) {
    if (c && c.t === 'cataclysm' && c.n === 75) return SB.i18n.t('ui.crisis.scale.title') + ' ≤ 75%';
    c = generationGate(s, c);
    var old = condTextZh(c, s);
    if (!old || !translatedLocaleEnabled() || !c) return old;
    if ((c.t === 'pathOpened' && c.id) || c.t === 'armadaAscension'
        || c.t === 'ascensionInvestment' || c.t === 'ascensionSpent') return old;
    var key = '', params = {};
    switch (c.t) {
      case 'built': key = 'built'; params = { amount: c.n, buildingName: bName(c.b) }; break;
      case 'total': key = 'total_buildings'; params = { totalLevels: c.n }; break;
      case 'res': key = 'resource_stock'; params = { amount: c.n, resourceName: resName(c.r) }; break;
      case 'gathered': key = 'resource_gathered'; params = { amount: conditionRequirement(s, c), resourceName: resName(c.r) }; break;
      case 'pathOpened': key = 'ascension_path_opened'; break;
      case 'cataclysm': key = 'cataclysm_defeated'; break;
      case 'ascendReady': key = 'ascend_ready'; break;
      case 'sunSails': key = 'solar_sails'; params = { amount: c.n }; break;
      case 'probes': key = 'deep_space_probes'; params = { amount: c.n }; break;
      case 'dysonPct': key = 'dyson_sphere'; params = { percent: c.n }; break;
      case 'pollution': key = 'pollution'; params = { amount: c.n }; break;
      case 'pollutionDeaths': key = 'pollution_deaths'; params = { count: c.n || 1 }; break;
      case 'rate': key = 'production_rate'; params = { rate: c.n, outputName: rateOutputName(c.r) }; break;
      case 'pop': key = 'population'; params = { count: c.n }; break;
      case 'job': key = 'job_population'; params = { count: c.n, jobName: jobName(c.j) }; break;
      case 'techs': key = 'technology_count'; params = { count: c.n }; break;
      case 'tech': key = 'technology'; params = { technologyName: techName(c.id) }; break;
      case 'wonder': key = 'wonder_count'; params = { count: c.n }; break;
      case 'coef': key = 'shellbreak_coefficient'; params = { coefficient: c.n }; break;
      case 'eraTechs': key = 'era_technology_count'; params = { count: c.n, eraName: eraName(c.era) }; break;
      case 'shell': key = 'shell_breakthrough'; params = { percent: (c.n || 0) * 100 }; break;
      case 'tools': key = 'iron_tools'; params = { count: (c.ids || []).length }; break;
      case 'gov': key = 'government_slots'; params = { slotCount: c.wild || 3 }; break;
      case 'govWildSlots': key = 'government_slots'; params = { slotCount: c.n || 7 }; break;
      case 'govId': key = 'government_name'; params = { governmentName: governmentName(c.id, c.id) }; break;
      case 'anyWonders': key = 'any_wonder'; params = { wonderNames: _wNames(c.ids || []) }; break;
      case 'upgrade': key = 'workshop_upgrade'; params = { upgradeName: upgradeName(c.id) }; break;
      case 'religion': key = 'religion'; break;
      case 'zoneLvl': key = 'zone_building_levels'; params = { totalLevels: c.n, zoneName: zoneName(c.zone) }; break;
      case 'wonders': key = 'all_wonders'; params = { wonderNames: _wNames(c.ids || []) }; break;
      case 'lifetimeCulture': key = 'lifetime_civic_points'; params = { amount: c.n }; break;
      case 'cycle': key = 'prestige_count'; params = { count: c.n }; break;
      case 'civic': key = 'civic'; params = { civicName: civicName(c.id) }; break;
      case 'card': key = 'policy_card'; params = { policyName: policyName(c.id) }; break;
      case 'campaignStage': key = 'campaign_stage'; params = { required: c.n || 1 }; break;
      case 'warPower': key = 'war_power'; params = { required: c.n || 0 }; break;
      case 'cap': key = 'resource_capacity'; params = { resourceName: resName(c.r), capacity: c.n }; break;
      case 'starPct': key = 'star_exploration'; params = { percent: c.n || 0 }; break;
      case 'oldFaith': key = 'old_faith'; params = { amount: c.n }; break;
      case 'wonderEra': key = 'era_wonder'; params = { eraName: eraName(c.era) }; break;
      case 'lvlSum': key = 'related_building_levels'; params = { totalLevels: c.n, buildingName: bName(c.ids[0]) }; break;
      case 'geekEnceladus': return tr('tech.condition.geek_enceladus.description', null, old);
      case 'geekTerra': return tr('tech.condition.geek_terra.description', null, old);
      case 'all': key = 'all'; params = { conditionDescriptions: (c.of || []).map(function (sub) { return condText(sub, s); }).join('; ') }; break;
      case 'challenge': {
        var challenge = SB.challenges && SB.challenges.byId ? SB.challenges.byId(c.id) : null;
        key = 'challenge'; params = { challengeName: challengeName(c.id, challenge && challenge.name || c.id) }; break;
      }
      default: return old;
    }
    return tr('tech.condition.description.' + key, params, old);
  }
  function jobName(id) {
    for (var i = 0; SB.JOBS && i < SB.JOBS.length; i++) if (SB.JOBS[i].id === id) {
      var key = 'job.' + id + '.name';
      if (!hasLocaleKey(key)) key = 'job.name.' + id;
      return localizedName(key, SB.JOBS[i].name);
    }
    return '未知职业';
  }

  // ── 闭合效果词表 ─────────────────────────────────────────────────
  /* ⚠️ 唯一出口。economy.js / shell.js 一律读这里，不再各自散读 s.techs.X：
   *   散读的坏处是「加了科技但忘了接线」——研究完什么都没发生，还查不出来。
   * 乘区默认 1、加区默认 0，未掌握的键就默认等价于「无效果」。 */
  function mul(s) {
    /* ⚠️ 2026-10-13 性能：按 techVer 记忆化（离线补算诊断 sim/_hoist-probe.mjs 实测）。
     *   本函数每次全表扫 TECHS 并新建对象，而 economy.tick 一拍会经由 coldSeasonMul /
     *   foodRate / foodUse / ironFlow / steelFlow 间接调用 12 次（14.6µs/tick ≈ 全 tick 1/3）。
     *   缓存键 = s.techVer：s.techs 的**全部**写入点（study / settleFree / discover 免费项 /
     *   habitat 兜底 study / state.migrateRun）都必须自增它——新增写入点漏 bump = 乘区静默变旧，
     *   这条契约写在这里。ver 不变 ⇒ 同一 tick 内 12 次调用共享同一份结果，数学逐位一致。
     *   ⚠️ 返回对象已冻结：调用方一律只读，谁改写谁当场抛错（loud > silent）。 */
    var ver = s ? (s.techVer | 0) : -1;
    if (s && s._mulC && s._mulC.ver === ver) return s._mulC.m;
    var T = SB.TECHS || [], m = {
      gather: 1, food: 1, sci: 1, craft: 1, fuel: 1, smelt: 1, steelMul: 1, bldEff: 1,
      /* farm ——「种植」的藻食产出乘区（默认 1，种植给 +50%）。
       * 它**只作用于职业侧**（economy.foodRate 的 byJob），不碰建筑侧的藻场：
       * 「采集者变成农民」说的是那个人变能干了，不是那片藻田变能干了。
       * 与 food 的区别：food 是全局食物乘区（会连藻场一起放大），farm 只管采集者。 */
      farm: 1,
      /* ERA8（2026-10-18 · spec §2/§4）四个新乘区键。⚠️ 默认表与 ADD/LABEL 必须同时改，
       *   漏默认表 ⇒ m[k]===undefined 守卫把研究完的 eff 静默吞掉（构架术那条老教训）。 */
      workshopEff: 0,       // ERA10：全局工坊工艺制作效率（加法轴，折进 craftMul 的 _cr 基数）
      satStar: 1,           // 机器人技术：人造卫星星空探索（economy.starRate 卫星项乘区）
      biomatlabOut: 1,      // 纳米技术：生物材料研究所 θ产出（thetaFlow/thetaRate）
      biomatlabEff: 1,      // 纳米技术：生物材料研究所效率（同上，与 Out 独立相乘）
      coef: 0, house: 0, kelpCap: 0, season: 0, craftRatio: 0,
      warmMul: 0, titaniumMul: 0, scaffoldCostSave: 0,
      alienOutMul: 0,
      /* ERA10（2026-10-20）：launchCycle —— 发射场制造节律（秒）**加法**修正。
       * 《空间矢量控制》eff.launchCycle = −2 ⇒ 节律 10s→8s（帆/节点同吃）。
       * ⚠️ 默认表/ADD/LABEL 三处已同步；漏默认表 ⇒ m[k]===undefined 守卫静默吞 eff。 */
      launchCycle: 0,
      recipeCraft: {}        // 科技 eff.recipeCraft 聚合：{ recipeId: 加法系数 }，按配方折进 craftMul 的 _cr 基数（与卡片 craftRatioRecipes 同源加法轴）
    };
    for (var i = 0; i < T.length; i++) {
      var t = T[i], e = t.eff;
      if (!e || !s.techs[t.id]) continue;
      for (var k in e) {
        if (m[k] === undefined) continue;          // 未知键：忽略，不偷偷生效
        if (k === 'recipeCraft') {                 // 嵌套对象：按 recipeId 累加到 m.recipeCraft（与卡片 craftRatioRecipes 同源加法轴）
          var _rc = e[k];
          for (var _rid in _rc) m.recipeCraft[_rid] = (m.recipeCraft[_rid] || 0) + _rc[_rid];
          continue;
        }
        /* ⚠️ 加区/乘区看 ADD 而不是在这里重抄一份键名 —— 两份名单会走偏（见 ADD 那条注）。
         * ⚠️ 只在**默认表里**补 craftRatio 是不够的：这个 `m[k] === undefined` 的守卫
         *    是「未知键静默忽略」的闸门，漏补默认表 ⇒ 构架术研究完 craftRatio 恒为 0，
         *    工坊效率纹丝不动，且不报任何错。默认表与 ADD 要同时改。 */
        m[k] = ADD[k] ? m[k] + e[k] : m[k] * (1 + e[k]);
      }
    }
    if (s) { Object.freeze(m); s._mulC = { ver: ver, m: m }; }
    return m;
  }

  SB.tech = {
    byId: byId, byEra: byEra, condMet: condMet, condShort: condShort,
    discover: discover, isRevealed: isRevealed, revealEra: revealEra, settleFree: settleFree,
    metOf: metOf,
    metOf: metOf,
    panelOpen: panelOpen, popupSeen: popupSeen, markPopupSeen: markPopupSeen,
    reqsMet: reqsMet, known: known, level: techLevel, maxLevel: maxTechLevel,
    canStudy: canStudy, study: study, studyBlocked: studyBlocked, hasResearchable: hasResearchable, effectText: effectText,
    effectDisplayText: function (t) { return localizedEffectSummary(t, false); },
    /* researchCost（2026-10-17）：科技消耗的唯一折扣口（科研所 researchLabSave），供 UI 显示与门禁共用。 */
    researchCost: researchCost, resCostList: resCostList, resCostMet: resCostMet, resCostLack: resCostLack,
    keysOf: keysOf, eraProgress: eraProgress, advanceEra: advanceEra, pump: pump,
    eurekaLine: eurekaLine, flushEureka: flushEureka,
    mul: mul, techCount: techCount, eraTechCount: eraTechCount,
    layout: layout, geo: GEO, desktopGeo: DESKTOP_GEO, isDesktopTreeViewport: isDesktopTreeViewport,
    pitch: { col: COL_PITCH, row: ROW_PITCH }, eraAnchorX: eraAnchorX,
    bName: bName, resName: resName, eraName: eraName, jobName: jobName, condText: condText
  };
})(typeof window !== 'undefined' ? window : globalThis);
