const heroNames = new Map([
  ['10103', '卡萨丁'], ['10022', '烬'], ['10064', '拉莫斯'], ['10033', '布里茨'],
  ['10035', '莫德凯撒'], ['10024', '辛德拉'], ['10017', '卡兹克'], ['10045', '崔丝塔娜'],
  ['10083', '墨菲特'], ['10037', '亚索'],
]);

export const HEX_ARAM = '符文大乱斗';

export function text(value, limit = 200) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim().slice(0, limit)
    : '';
}

export function stat(value) {
  if (typeof value === 'string' && /^\d[\d,]*(\.\d+)?%?$/.test(value.trim())) {
    value = Number(value.trim().replace(/[, %]/g, ''));
  }
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

const firstStat = (...values) => values.map(stat).find(value => value !== null) ?? null;
const array = value => Array.isArray(value) ? value : [];
const firstText = (...values) => values.map(value => text(value)).find(Boolean) ?? '';

export function outcome(value) {
  if ([1, '1', true, 'true', 'win', '胜利', '胜'].includes(value)) return true;
  if ([0, '0', false, 'false', 'lose', '失败', '负', '战败'].includes(value)) return false;
  return null;
}

export function viewHero(id, name, catalog) {
  return text(name) || catalog?.get(id)?.name || heroNames.get(id) || (id ? '英雄 #' + id : '未知英雄');
}

export function imageUrl(value) {
  if (typeof value !== 'string' || value.length > 500) return '';
  try {
    const url = new URL(value);
    if (url.origin === 'https://game.gtimg.cn' && !url.username && !url.password &&
        /^\/images\/(lgamem|lol)\/[a-zA-Z0-9_/.%-]+\.(png|jpe?g|webp|gif)$/i.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch { /* Ignore malformed asset URLs. */ }
  return '';
}

function card(value) {
  if (typeof value === 'string' || typeof value === 'number') {
    return { name: text(value), description: '', icon: '' };
  }
  return {
    name: firstText(value?.name, value?.buffName, value?.title, value?.id),
    description: text(value?.desc || value?.description || value?.buffDesc, 1000),
    icon: imageUrl(value?.icon || value?.iconUrl || value?.iconURL),
  };
}

function equipment(raw) {
  const items = array(raw.equipment || raw.equipments);
  const ids = array(raw.equipIds || raw.equipmentIds);
  const icons = array(raw.equipIcons);
  const names = array(raw.equipNames || raw.equipmentNames);
  return Array.from({ length: Math.min(12, Math.max(items.length, ids.length, icons.length, names.length)) }, (_, i) => ({
    name: firstText(items[i]?.name, names[i], typeof items[i] === 'string' ? items[i] : ''),
    icon: imageUrl(items[i]?.icon || icons[i]?.icon || icons[i]?.url || icons[i]),
    id: text(items[i]?.id || ids[i]),
  })).filter(item => item.name || item.icon || (item.id && item.id !== '0'));
}

function player(raw, slot, catalog) {
  const personal = array(raw.playData).find(row => text(row?.type) === '1') ?? {};
  const heroId = firstText(raw.heroID, raw.heroId, raw.hero_id, raw.championId);
  return {
    slot,
    heroId,
    hero: viewHero(heroId, raw.heroName || raw.championName, catalog),
    portrait: imageUrl(raw.heroURL || raw.heroUrl || raw.heroIcon || raw.heroAvatar) || catalog?.get(heroId)?.image ||
      (/^\d{4,8}$/.test(heroId) ? 'https://game.gtimg.cn/images/lgamem/act/lrlib/img/HeadIcon/H_S_' + heroId + '.png' : ''),
    nick: firstText(raw.playerNick, raw.roleName, raw.name),
    kills: firstStat(raw.kill, raw.kills),
    deaths: firstStat(raw.death, raw.deaths),
    assists: firstStat(raw.assist, raw.assists),
    score: firstStat(raw.grade, raw.score, raw.rating),
    gold: firstStat(raw.gold, raw.money, raw.totalMoney, personal.money),
    damage: firstStat(raw.playerDmgtoHero, personal.playerDmgtoHero, raw.damage),
    taken: firstStat(raw.playerRcvDmgFromall, personal.playerRcvDmgFromall, raw.damageTaken),
    participation: firstStat(raw.PlayerPartRate, personal.PlayerPartRate, raw.participation),
    equipment: equipment(raw),
    buffs: array(raw.hexbuffs).slice(0, 20).map(card).filter(entry => entry.name || entry.icon),
  };
}

export function normalizeMatch(payload, target = {}, catalog) {
  if (payload?.result != null && String(payload.result) !== '0') {
    throw new Error('这份 JSON 包含掌盟错误响应，无法作为战绩读取。');
  }
  const raw = payload?.data ?? payload;
  if (!Array.isArray(raw?.battleTab?.teamData) || raw.battleTab.teamData.length !== 2) {
    throw new Error('需要包含 battleTab.teamData 的掌盟符文大乱斗单局详情。');
  }
  const mode = text(raw.head?.gameModeName);
  if ((mode && !mode.includes(HEX_ARAM)) || (!mode && !target.knownHex)) {
    throw new Error('这份单局详情未标记为符文大乱斗。');
  }
  const identities = [];
  const camp = text(raw.battleTab.myCamp);
  const teams = raw.battleTab.teamData.map((team, teamIndex) => {
    const players = array(team?.teamPlayer).slice(0, 12)
      .filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry))
      .map((entry, index) => {
        const slot = teamIndex + '-' + index;
        identities.push({
          slot, camp: text(team?.camp), nick: firstText(entry.playerNick, entry.roleName, entry.name),
          identifiers: [entry.roleUuid, entry.userId, entry.uuid, entry.roleId, entry.playerId].map(id => text(id, 500)).filter(Boolean),
          isMe: [true, 1, '1'].includes(entry.isMe),
        });
        return player(entry, slot, catalog);
      });
    return {
      name: text(team?.teamName) || ['蓝方', '红方'][teamIndex],
      won: outcome(team?.win),
      gold: stat(team?.money),
      players,
    };
  });
  if (teams.some(team => !team.players.length)) throw new Error('详情缺少一方阵容。');
  const ids = [target.userId, target.uuid].filter(Boolean);
  const friendly = camp ? identities.filter(entry => entry.camp === camp) : identities;
  const expectedNick = text(target.nick).normalize('NFC');
  const exactIds = identities.filter(entry => entry.identifiers.some(id => ids.includes(id)));
  const marked = friendly.filter(entry => entry.isMe);
  const exactNick = expectedNick ? friendly.filter(entry => entry.nick.normalize('NFC') === expectedNick) : [];
  const selected = [exactIds, marked, exactNick, friendly].find(group => group.length === 1)?.[0];
  return {
    time: text(raw.head?.gameStart),
    duration: text(raw.head?.gameTimeString),
    perspective: selected?.slot ?? null,
    teams,
  };
}

export function compare(playerValue, teammates, field) {
  const values = teammates.map(entry => entry[field]).filter(Number.isFinite).sort((a, b) => a - b);
  if (!Number.isFinite(playerValue) || values.length < 2) return null;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 === 0 ? (values[mid - 1] + values[mid]) / 2 : values[mid];
  return { median, count: values.length, change: median > 0 ? (playerValue - median) / median : null };
}
