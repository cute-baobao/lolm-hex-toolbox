import { compare, normalizeMatch } from './match.mjs';
import { demos } from './demo.mjs';

const $ = id => document.getElementById(id);
const ui = Object.fromEntries([
  'history', 'history-count', 'history-context', 'history-status', 'connection-state',
  'next-page', 'dashboard', 'page-context', 'page-status', 'source-badge', 'import-json',
  'sync-dialog', 'session-cookie', 'roles', 'sync-status', 'role-form', 'link-form',
  'role-mode', 'link-mode', 'role-nick', 'open-sync', 'match-link',
].map(id => [id, $(id)]));
const state = {
  source: 'demo', entries: [], match: null, index: -1, chosen: null, role: null,
  next: '', seenCursors: new Set(), notes: new Map(), tab: 'review', connected: false,
  viewVersion: 0, sessionController: new AbortController(), dialogController: null,
};

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]);
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Shanghai',
});
const val = value => Number.isFinite(value) ? number.format(value) : '—';
const result = won => won === true ? '胜利' : won === false ? '失败' : '胜负未知';
const resultClass = won => won === true ? 'win' : won === false ? 'loss' : 'neutral';
const kda = values => values.map(val).join(' / ');
const pick = match => match?.teams.flatMap(team => team.players).find(player => player.slot === match.perspective);
const matchTime = value => Number.isFinite(value) && value > 0 && value <= 8640000000000 ? dates.format(value * 1000) : '';

function portrait(name, image, extra = '') {
  return '<span class="portrait ' + extra + '" aria-hidden="true"><span>' +
    escapeHTML(name?.slice(0, 2) || '符文') + '</span>' + (image ? '<img src="' + escapeHTML(image) + '" alt="">' : '') + '</span>';
}

document.addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement) event.target.hidden = true;
}, true);

function entryFor(match) {
  const player = pick(match);
  const team = match.teams.find(group => group.players.includes(player));
  return {
    match, hero: player?.hero || '符文大乱斗', image: player?.portrait, won: team?.won,
    kda: player ? [player.kills, player.deaths, player.assists] : null,
    timeLabel: match.time,
  };
}

function setStatus(node, message = '', error = false) {
  node.textContent = message;
  node.classList.toggle('error', error);
  if (node === ui['page-status']) node.hidden = !message;
}

function renderHistory() {
  ui['history-context'].textContent = state.role
    ? [state.role.nick, state.role.area].filter(Boolean).join(' · ')
    : { demo: '演示记录', import: '本地导入', live: '掌盟单局' }[state.source];
  ui['history-count'].textContent = state.entries.length + ' 局';
  ui.history.innerHTML = state.entries.map((entry, index) =>
    '<button type="button" class="history-item" data-entry="' + index + '" aria-pressed="' + (state.index === index) + '">' +
    portrait(entry.hero, entry.image) +
    '<span class="history-body"><strong>' + escapeHTML(entry.hero) + '</strong><span>' +
    escapeHTML([entry.timeLabel || matchTime(entry.time), entry.kda ? kda(entry.kda) : ''].filter(Boolean).join(' · ')) +
    '</span></span><span class="result ' + resultClass(entry.won) + '">' + result(entry.won) + '</span></button>',
  ).join('');
  ui['next-page'].hidden = !state.next;
  ui['connection-state'].textContent = state.connected ? '掌盟会话已使用' : '未连接掌盟';
  ui['connection-state'].previousElementSibling.classList.toggle('online', state.connected);
}

function showMatch(index, match) {
  state.index = index;
  state.match = match;
  state.chosen = match.perspective;
  state.tab = 'review';
  setStatus(ui['page-status']);
  renderHistory();
  renderDashboard();
}

function setCollection(source, entries, role = null, next = '') {
  state.viewVersion++;
  state.source = source;
  state.entries = entries;
  state.role = role;
  state.next = next;
  state.seenCursors.clear();
  state.notes.clear();
  state.index = -1;
  state.match = null;
  state.chosen = null;
  setStatus(ui['history-status']);
  setStatus(ui['page-status']);
  renderHistory();
  renderDashboard();
}

function loadDemo() {
  setCollection('demo', demos.map(payload => entryFor(normalizeMatch(payload))));
  showMatch(0, state.entries[0].match);
}

const insight = (label, value, footer = '') => '<div class="metric"><span>' + label +
  '</span><strong>' + value + '</strong><small>' + footer + '</small></div>';

function gear(player) {
  if (!player.equipment.length) return '<p class="muted">掌盟未返回装备记录。</p>';
  return '<ul class="gear-list">' + player.equipment.map((item, i) => {
    const name = escapeHTML(item.name || (item.id && item.id !== '0' ? '装备 #' + item.id : '装备 ' + (i + 1)));
    return '<li>' + (item.icon ? '<img src="' + escapeHTML(item.icon) + '" alt="">' : '<span class="gear-icon" aria-hidden="true">◇</span>') + name + '</li>';
  }).join('') + '</ul>';
}

function runes(player) {
  if (!player.buffs.length) return '<p class="muted">掌盟未返回可展示的符文卡。</p>';
  return '<ul class="runes">' + player.buffs.map((buff, i) => '<li>' +
    (buff.icon ? '<img src="' + escapeHTML(buff.icon) + '" alt="">' : '<span class="rune-icon" aria-hidden="true">✧</span>') +
    '<span><strong>' + escapeHTML(buff.name || '符文卡 ' + (i + 1)) + '</strong>' +
    (buff.description ? '<small>' + escapeHTML(buff.description) + '</small>' : '') + '</span></li>').join('') + '</ul>';
}

const threatNames = {
  armor: '护甲前排', resist: '魔抗前排', shield: '频繁叠盾', healing: '持续回血', dive: '切后排',
};
const damageTypes = [['unknown', '未确认'], ['physical', '主要为物理'], ['magic', '主要为法术'], ['mixed', '混合输出']];
function noteKey(player) { return state.index + ':' + player.slot; }
function getNotes(player) { return state.notes.get(noteKey(player)) ?? { damage: 'unknown', threats: [] }; }

function contextForm(player) {
  const notes = getNotes(player);
  const safe = escapeHTML;
  return '<section class="panel context-panel"><div class="panel-head"><h2>补充实战线索</h2></div>' +
    '<p class="muted">按回放或本局印象选择。线索只用于当前对局分析。</p>' +
    '<label class="field" for="damage-type">你这局的主要伤害</label><select id="damage-type">' +
    damageTypes.map(([key, name]) => '<option value="' + key + '"' + (notes.damage === key ? ' selected' : '') + '>' + name + '</option>').join('') +
    '</select><fieldset><legend>你遇到的对手威胁</legend><div class="chips">' +
    Object.entries(threatNames).map(([key, name]) => '<label><input type="checkbox" data-threat="' + key + '"' +
      (notes.threats.includes(key) ? ' checked' : '') + '><span>' + safe(name) + '</span></label>').join('') +
    '</div></fieldset></section>';
}

function review(player, team) {
  const allies = team.players.filter(other => other !== player);
  const damage = compare(player.damage, allies, 'damage');
  const gold = compare(player.gold, allies, 'gold');
  const deaths = compare(player.deaths, allies, 'deaths');
  const notes = getNotes(player);
  const lines = [];
  const lowDamage = damage?.change != null && damage.change < -0.15;
  if (lowDamage) {
    let explain = '比有数据的 ' + damage.count + ' 名队友的伤害中位数低 ' + val(-damage.change * 100) + '%。';
    if (gold?.change != null && gold.change < -0.15) explain += '经济也偏低，可先看团战前的成装进度。';
    else if (gold?.change != null) explain += '经济差距相对较小，可回看这些经济在团战中是否转成了有效输出。';
    if (deaths && player.deaths >= deaths.median + 2) explain += '死亡多于队友中位数，可核对开战站位和实际输出时间。';
    lines.push(['伤害差距', explain]);
  } else if (damage?.change != null) {
    lines.push(['伤害对照', '队友伤害中位数为 ' + val(damage.median) + '，来自 ' + damage.count + ' 名有数据的队友。英雄职责与阵容会影响横向比较。']);
  } else {
    lines.push(['伤害数据有限', '队友伤害样本不足，先查看已有的经济、死亡和参团数据，或回看关键团战。']);
  }

  const checks = [];
  if (notes.damage === 'physical' && notes.threats.includes('armor')) checks.push('核对打护甲前排时是否已有护甲穿透，以及首件穿透完成前打过几次关键团战');
  if (notes.damage === 'magic' && notes.threats.includes('resist')) checks.push('核对打魔抗前排时是否已有足够法术穿透，以及首件穿透的成装时间');
  if (notes.threats.includes('shield')) checks.push('回看关键技能是否打在护盾期间，以及当前版本是否有适合该英雄的破盾装备');
  if (notes.threats.includes('healing')) checks.push('核对回血目标身上的重伤覆盖，以及能否调整集火时机');
  if (notes.threats.includes('dive')) checks.push('查看被切前能否换站位、保留位移，或用防御装换来更多输出时间');
  if (checks.length) lines.push(['针对装与团战', '根据你的实战线索，' + checks.join('；') + '。']);
  else lines.push(['针对装与团战', player.equipment.length
    ? '右侧可看终局装备。补充伤害类型和敌方威胁，再核对关键团战前已成装的装备。'
    : '装备信息缺失。补充敌方威胁后，可用回放核对装备和团战时机。']);

  const enemy = state.match.teams.find(group => group !== team);
  const defensePattern = /护盾|治疗|回血|护甲|魔抗|减伤|生命回复|生命偷取/;
  const enemyCards = enemy.players.flatMap(member => member.buffs.filter(buff =>
    buff.name && defensePattern.test(buff.name + ' ' + buff.description),
  ).map(buff => member.hero + '的「' + buff.name + '」')).slice(0, 3);
  let runeReview = player.buffs.length
    ? '已读到 ' + player.buffs.length + ' 张卡。回看它们的触发条件是否符合主要输出方式，以及打前排或被突进时各触发了几次。'
    : '当前视角缺少符文卡。可切到对方英雄查看已返回的卡，或用回放核对关键卡的触发。';
  if (enemyCards.length) {
    runeReview += '对方卡牌中提到防御或续航的有' + enemyCards.join('、') + '。可以回看这些效果是否覆盖了你的输出时机。';
  }
  lines.push(['符文卡联动', runeReview]);

  return lines.map(([label, description], i) => '<article class="finding"><span class="finding-icon" aria-hidden="true">' +
    ['↗', '◇', '✧'][i] + '</span><div><h3>' + escapeHTML(label) + '</h3><p>' + escapeHTML(description) + '</p></div></article>').join('');
}

function charts(player, team) {
  const measured = team.players.filter(member => Number.isFinite(member.damage)).sort((a, b) => b.damage - a.damage);
  const max = Math.max(...measured.map(member => member.damage), 1);
  const missing = team.players.length - measured.length;
  return '<section class="panel chart-panel"><div class="panel-head"><h2>队内输出</h2><span>对英雄伤害</span></div>' +
    (measured.length ? measured.map(member =>
      '<div class="bar-row' + (member === player ? ' selected' : '') + '"><span>' + escapeHTML(member.hero) +
      '</span><meter min="0" max="' + max + '" value="' + member.damage + '" aria-label="' + escapeHTML(member.hero) +
      ' 对英雄伤害"></meter><strong>' + val(member.damage) + '</strong></div>').join('') :
      '<p class="muted">本方没有可用的伤害记录。</p>') +
    (missing ? '<p class="muted chart-note">' + missing + ' 名本方玩家缺少伤害数据。</p>' : '') + '</section>';
}

function coverage(match) {
  const players = match.teams.flatMap(team => team.players);
  return players.filter(player => player.buffs.length).length + ' / ' + players.length + ' 人有符文卡记录';
}

function roster(match) {
  return '<div class="team-rosters">' + match.teams.map(team =>
    '<section class="panel roster-panel"><div class="panel-head"><h2>' + escapeHTML(team.name) +
    '</h2><span class="result ' + resultClass(team.won) + '">' + result(team.won) +
    '</span></div><div class="table-scroll" tabindex="0" role="region" aria-label="' + escapeHTML(team.name) +
    '阵容数据"><table><thead><tr><th scope="col">英雄</th><th scope="col">K / D / A</th><th scope="col">伤害</th><th scope="col">经济</th><th scope="col">符文卡</th></tr></thead><tbody>' +
    team.players.map(player => '<tr><th scope="row"><button type="button" class="table-player" data-perspective="' + player.slot +
      '" aria-label="复盘 ' + escapeHTML(player.hero) + '">' + portrait(player.hero, player.portrait) +
      '<span><strong>' + escapeHTML(player.hero) + '</strong><small>' + escapeHTML(player.nick) + '</small></span></button></th><td>' +
      kda([player.kills, player.deaths, player.assists]) + '</td><td>' + val(player.damage) + '</td><td>' +
      val(player.gold) + '</td><td>' + (player.buffs.length ? player.buffs.map(buff => escapeHTML(buff.name || '未标名')).join('、') : '—') +
      '</td></tr>').join('') + '</tbody></table></div></section>').join('') + '</div>';
}

function renderDashboard() {
  ui['source-badge'].textContent = { demo: '演示数据', import: '本地 JSON', live: '掌盟数据' }[state.source];
  ui['source-badge'].dataset.source = state.source;
  ui['page-context'].textContent = '英雄联盟手游 · 国服符文大乱斗';
  const match = state.match;
  if (!match) {
    ui.dashboard.innerHTML = '<section class="panel empty"><span aria-hidden="true">◇</span><h2>选择一场对局</h2><p>从对局记录打开详情，或导入掌盟详情 JSON。</p></section>';
    return;
  }

  const options = match.teams.map(team => '<optgroup label="' + escapeHTML(team.name) + '">' +
    team.players.map(player => '<option value="' + player.slot + '"' + (state.chosen === player.slot ? ' selected' : '') + '>' +
      escapeHTML(player.hero + (player.nick ? ' · ' + player.nick : '')) + '</option>').join('') + '</optgroup>').join('');
  const selector = '<div class="perspective"><label for="perspective">复盘视角</label><select id="perspective">' +
    (state.chosen === null ? '<option value="" selected disabled>选择一位玩家</option>' : '') + options + '</select></div>';

  const team = match.teams.find(group => group.players.some(member => member.slot === state.chosen));
  const player = team?.players.find(member => member.slot === state.chosen);
  const meta = [match.time, match.duration ? '时长 ' + match.duration : ''].filter(Boolean).map(escapeHTML).join(' · ');
  const banner = '<section class="match-banner"><div class="match-info">' + portrait(player?.hero, player?.portrait, 'feature-portrait') +
    '<div><div class="match-meta"><span class="result ' + resultClass(team?.won) + '">' + result(team?.won) +
    '</span><span>' + meta + '</span></div><h2>' + escapeHTML(player?.hero || '选择复盘视角') + '</h2>' +
    '<p>' + (player ? escapeHTML(player.nick || team.name) + ' <span>·</span> ' + kda([player.kills, player.deaths, player.assists]) :
      '从双方阵容选择要查看的玩家。') + '</p></div></div>' + selector + '</section>';

  const badge = '<span class="coverage">' + coverage(match) + '</span>';
  const tabs = '<div class="section-nav"><div class="switch-group"><button class="switch" type="button" data-tab="review" aria-pressed="' +
    (state.tab === 'review') + '">赛后分析</button><button class="switch" type="button" data-tab="roster" aria-pressed="' +
    (state.tab === 'roster') + '">双方阵容</button></div>' + badge + '</div>';

  if (state.tab === 'roster' || !player) {
    ui.dashboard.innerHTML = banner + tabs + roster(match);
    return;
  }

  const damage = compare(player.damage, team.players.filter(other => other !== player), 'damage');
  const damageChange = damage?.change != null
    ? '<span class="' + (damage.change < 0 ? 'loss' : 'win') + '">' + (damage.change >= 0 ? '+' : '') +
      val(damage.change * 100) + '%</span> 对比队友中位数'
    : '同局队友对照';
  const metrics = '<div class="metrics">' + insight('对英雄伤害', val(player.damage), damageChange) +
    insight('获得经济', val(player.gold), '终局总经济') + insight('承受伤害', val(player.taken), '来自所有来源') +
    insight('参团率', player.participation == null ? '—' : val(player.participation) + '%', '本局击杀参与') + '</div>';

  ui.dashboard.innerHTML = banner + metrics + tabs +
    '<div class="review-grid"><div class="review-column"><section class="panel findings-panel"><div class="panel-head">' +
    '<h2>本局复盘</h2><span>供回放核对</span></div><div id="findings">' + review(player, team) +
    '</div></section>' + charts(player, team) + '</div><div class="review-column"><section class="panel build-panel">' +
    '<div class="panel-head"><h2>终局装备与符文卡</h2></div><h3>装备</h3>' + gear(player) +
    '<h3>符文卡</h3>' + runes(player) + '</section>' + contextForm(player) + '</div></div>';
}

async function api(action, input, options = {}) {
  const cookie = ui['session-cookie'].value.trim();
  if (!cookie) throw new Error('请先在「同步掌盟」中输入掌盟 Cookie。');
  const signals = [state.sessionController.signal];
  if (options.dialog) signals.push(options.dialog.signal);
  const signal = AbortSignal.any(signals);
  const response = await fetch('/api/' + action, {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, cookie }),
  });
  const output = await response.json();
  if (!response.ok) throw new Error(output.error || '掌盟请求失败。');
  if (signal.aborted) throw new DOMException('', 'AbortError');
  state.connected = true;
  return output;
}

async function selectEntry(index) {
  const entry = state.entries[index];
  if (!entry) return;
  const version = ++state.viewVersion;
  if (entry.match) {
    showMatch(index, entry.match);
    return;
  }
  if (!entry.detail) {
    setStatus(ui['page-status'], '掌盟没有返回该局详情链接。', true);
    return;
  }
  setStatus(ui['page-status'], '正在读取单局详情…');
  try {
    const match = await api('detail', { detail: entry.detail, nick: state.role?.nick, uuid: state.role?.uuid });
    if (version !== state.viewVersion) return;
    entry.match = match;
    showMatch(index, match);
  } catch (error) {
    if (version === state.viewVersion && error.name !== 'AbortError') {
      setStatus(ui['page-status'], error.message, true);
      if (!ui['session-cookie'].value.trim()) ui['sync-dialog'].showModal();
    }
  }
}

function dialogAction(button, message, task) {
  state.dialogController?.abort();
  const controller = new AbortController();
  state.dialogController = controller;
  setStatus(ui['sync-status'], message);
  button.disabled = true;
  return task(controller).catch(error => {
    if (!controller.signal.aborted) setStatus(ui['sync-status'], error.message, true);
  }).finally(() => {
    button.disabled = false;
    renderHistory();
  });
}

function clearCookie() {
  state.sessionController.abort();
  state.dialogController?.abort();
  state.sessionController = new AbortController();
  state.viewVersion++;
  state.connected = false;
  ui['session-cookie'].value = '';
  ui.roles.replaceChildren();
  if (state.source === 'live') loadDemo();
  renderHistory();
  setStatus(ui['sync-status'], '已清除掌盟会话和当前页面中保留的掌盟战绩。');
}

ui.history.addEventListener('click', event => {
  const button = event.target.closest('[data-entry]');
  if (button) void selectEntry(Number(button.dataset.entry));
});

ui['next-page'].addEventListener('click', async () => {
  const role = state.role;
  const cursor = state.next;
  if (!role || !cursor || state.seenCursors.has(cursor)) return;
  ui['next-page'].disabled = true;
  setStatus(ui['history-status'], '正在读取下一页…');
  try {
    const page = await api('list', { scene: role.scene, cursor });
    if (state.role !== role) return;
    state.seenCursors.add(cursor);
    state.next = state.seenCursors.has(page.next) ? '' : page.next;
    const ids = new Set(state.entries.flatMap(entry => entry.detail ? [JSON.stringify(entry.detail)] : []));
    let added = 0;
    for (const entry of page.matches) {
      const key = entry.detail ? JSON.stringify(entry.detail) : '';
      if (key && ids.has(key)) continue;
      if (key) ids.add(key);
      state.entries.push(entry);
      added++;
    }
    renderHistory();
    setStatus(ui['history-status'], added ? '新增 ' + added + ' 局' : '这页没有更多符文大乱斗。');
    if (!state.match && added) void selectEntry(state.entries.length - added);
  } catch (error) {
    if (state.role === role && error.name !== 'AbortError') setStatus(ui['history-status'], error.message, true);
  } finally {
    ui['next-page'].disabled = false;
  }
});

$('open-sync').addEventListener('click', () => {
  setStatus(ui['sync-status']);
  ui['sync-dialog'].showModal();
});
$('close-sync').addEventListener('click', () => ui['sync-dialog'].close());
ui['sync-dialog'].addEventListener('close', () => {
  if (!ui['sync-dialog'].open) state.dialogController?.abort();
});
$('clear-cookie').addEventListener('click', clearCookie);
$('load-demo').addEventListener('click', loadDemo);

for (const mode of ['role', 'link']) {
  ui[mode + '-mode'].addEventListener('click', () => {
    state.dialogController?.abort();
    const roleMode = mode === 'role';
    ui['role-mode'].setAttribute('aria-pressed', String(roleMode));
    ui['link-mode'].setAttribute('aria-pressed', String(!roleMode));
    ui['role-form'].hidden = !roleMode;
    ui['link-form'].hidden = roleMode;
    setStatus(ui['sync-status']);
  });
}

ui['role-form'].addEventListener('submit', event => {
  event.preventDefault();
  ui.roles.replaceChildren();
  void dialogAction($('search-role'), '正在搜索掌盟角色…', async controller => {
    const { roles } = await api('search', { nick: ui['role-nick'].value }, { dialog: controller });
    setStatus(ui['sync-status'], roles.length ? '请确认你的角色和区服。' : '没有找到角色。可以核对昵称，或使用单局详情链接。');
    for (const role of roles) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'role-choice';
      button.textContent = [role.nick || '未命名角色', role.area].filter(Boolean).join(' · ');
      button.addEventListener('click', () => {
        void dialogAction(button, '正在读取符文大乱斗战绩…', async active => {
          const { matches, next } = await api('list', { scene: role.scene }, { dialog: active });
          setCollection('live', matches, role, next);
          ui['sync-dialog'].close();
          if (matches.length) void selectEntry(Math.max(0, matches.findIndex(entry => entry.detail)));
          else setStatus(ui['page-status'], next ? '这页没有符文大乱斗。可以继续加载更早的战绩。' : '掌盟最近战绩中没有符文大乱斗。');
        });
      });
      ui.roles.append(button);
    }
  });
});

ui['link-form'].addEventListener('submit', event => {
  event.preventDefault();
  void dialogAction($('load-link'), '正在读取单局详情…', async controller => {
    const match = await api('detail', { url: ui['match-link'].value.trim() }, { dialog: controller });
    ui['match-link'].value = '';
    setCollection('live', [entryFor(match)]);
    showMatch(0, match);
    ui['sync-dialog'].close();
  });
});

$('import-button').addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    ui['import-json'].click();
  }
});
ui['import-json'].addEventListener('change', async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error('请导入不超过 4 MB 的单局 JSON。');
    let parsed;
    try { parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
    catch { throw new Error('文件不是有效的 JSON。'); }
    const match = normalizeMatch(parsed);
    setCollection('import', [entryFor(match)]);
    showMatch(0, match);
  } catch (error) {
    setStatus(ui['page-status'], error.message, true);
  } finally {
    input.value = '';
  }
});

ui.dashboard.addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]');
  const playerButton = event.target.closest('[data-perspective]');
  if (tab) {
    state.tab = tab.dataset.tab;
    renderDashboard();
    ui.dashboard.querySelector('[data-tab="' + state.tab + '"]')?.focus();
  } else if (playerButton) {
    state.chosen = playerButton.dataset.perspective;
    state.tab = 'review';
    renderDashboard();
    $('perspective')?.focus();
  }
});

ui.dashboard.addEventListener('change', event => {
  if (event.target.id === 'perspective') {
    state.chosen = event.target.value;
    renderDashboard();
    $('perspective')?.focus();
  } else if (event.target.id === 'damage-type' || event.target.dataset.threat) {
    const team = state.match?.teams.find(group => group.players.some(player => player.slot === state.chosen));
    const player = team?.players.find(member => member.slot === state.chosen);
    if (!player) return;
    state.notes.set(noteKey(player), {
      damage: $('damage-type').value,
      threats: Array.from(ui.dashboard.querySelectorAll('[data-threat]:checked'), node => node.dataset.threat),
    });
    $('findings').innerHTML = review(player, team);
  }
});

loadDemo();
