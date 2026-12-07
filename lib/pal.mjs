import { HEX_ARAM, imageUrl, normalizeMatch, outcome, stat, text, viewHero } from './match.mjs';

const ORIGIN = 'https://mlol.qt.qq.com';
const DETAIL_PAGE = '/lolmzmgamedetail/page/hex-aram/index.html';
const HERO_CATALOG = 'https://game.gtimg.cn/images/lgamem/act/lrlib/js/heroList/hero_list.js';
const API = {
  search: '/go/customize_search/search_type_keyword',
  list: '/go/lgame_battle_info/battle_list',
  detail: '/go/lgame_battle_info/detail_v2',
};

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function required(value, label, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new RequestError(400, '请提供有效的' + label + '。');
  }
  return value.trim();
}

function cookieHeader(value) {
  const cookie = required(value, '掌盟 Cookie', 8192).replace(/^Cookie:\s*/i, '');
  if (!/^[\x20-\x7e]+$/.test(cookie) || !cookie.split(';').filter(part => part.trim())
    .every(part => /^\s*[^\s=;]+=[^;]*$/.test(part)) || !cookie.includes('=')) {
    throw new RequestError(400, '请粘贴单行的掌盟 Cookie，例如 name=value; name2=value2。');
  }
  return cookie;
}

export function detailLink(value, strict = true) {
  try {
    const url = new URL(value);
    if (url.origin !== 'https://lolm.qq.com' || url.username || url.password ||
        (strict && url.pathname !== DETAIL_PAGE)) return null;
    const guid = url.searchParams.get('guid');
    const izoneareaid = url.searchParams.get('izoneareaid');
    if (!guid || !izoneareaid) return null;
    return { guid, izoneareaid, scene: url.searchParams.get('scene') || '', userId: url.searchParams.get('userId') || '' };
  } catch {
    return null;
  }
}

function candidate(entry) {
  try {
    const intent = new URL(entry.lgameIntent);
    if (intent.protocol !== 'qtpage:' || intent.hostname !== 'lgame' || intent.pathname !== '/battle') return null;
    const scene = text(intent.searchParams.get('scene'), 2048);
    if (!scene) return null;
    const description = text(entry.userDesc);
    const [area, suffix] = description.split('|', 2).map(part => part.trim());
    const reportedName = /(?:游戏昵称|角色名)[：:]\s*(.+)$/.exec(description)?.[1];
    return {
      scene, area,
      nick: text(reportedName || suffix || entry.gameName || entry.roleName || entry.userName),
      uuid: text(entry.userId || intent.searchParams.get('uuid'), 500),
    };
  } catch {
    return null;
  }
}

async function readUpstreamJson(response) {
  if (!response.body) throw new RequestError(502, '掌盟返回了空响应。');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let data = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(data + decoder.decode());
    size += value.length;
    if (size > 4 * 1024 * 1024) {
      await reader.cancel();
      throw new RequestError(502, '掌盟响应超出可读取大小。');
    }
    data += decoder.decode(value, { stream: true });
  }
}

export function createPalClient(transport = fetch) {
  let catalogRequest;
  let catalogExpiresAt = 0;

  function heroCatalog() {
    if (Date.now() >= catalogExpiresAt) {
      catalogExpiresAt = Date.now() + 60_000;
      catalogRequest = (async () => {
        const response = await transport(HERO_CATALOG, { redirect: 'error', signal: AbortSignal.timeout(2500) });
        if (!response.ok) {
          await response.body?.cancel();
          return new Map();
        }
        const data = await readUpstreamJson(response);
        const heroes = new Map(Object.values(data.heroList ?? {}).map(hero =>
          [text(hero?.heroId), { name: text(hero?.name), image: imageUrl(hero?.avatar) }],
        ).filter(([id, hero]) => id && hero.name));
        if (heroes.size) catalogExpiresAt = Date.now() + 3_600_000;
        return heroes;
      })().catch(() => new Map());
    }
    return catalogRequest;
  }

  async function send(route, cookie, payload, method = 'POST') {
    const url = new URL(API[route], ORIGIN);
    if (method === 'GET') url.search = new URLSearchParams(payload).toString();
    const headers = { Accept: 'application/json', 'User-Agent': 'lolapp/12.8.1 (Android)', Cookie: cookie };
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const signal = AbortSignal.timeout(15000);

    let response;
    try {
      response = await transport(url, {
        method, headers, redirect: 'error', signal,
        body: method === 'POST' ? JSON.stringify(payload) : undefined,
      });
    } catch {
      throw new RequestError(502, signal.aborted ? '掌盟接口请求超时。' : '连接掌盟失败。请确认本机可以访问 mlol.qt.qq.com。');
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        throw new RequestError(403, '掌盟拒绝了请求。请确认 Cookie 有效且该账号拥有查看战绩的权限。');
      }
      if (response.status === 429) throw new RequestError(429, '掌盟请求过于频繁，请稍后再试。');
      throw new RequestError(502, '掌盟接口暂时不可用（HTTP ' + response.status + '）。');
    }

    let envelope;
    try {
      envelope = await readUpstreamJson(response);
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new RequestError(502, signal.aborted ? '读取掌盟响应超时。' : '掌盟响应不是可读取的 JSON，请检查登录状态。');
    }

    if (!envelope || typeof envelope !== 'object' || envelope.result == null) {
      throw new RequestError(502, '掌盟接口返回了未识别的数据格式。');
    }
    const result = String(envelope.result);
    if (route === 'list' && (result === '100' || [true, 1, '1', 'true'].includes(envelope.private_status))) {
      throw new RequestError(403, '掌盟限制了这位角色的战绩访问，请使用该角色本人有权限的会话。');
    }
    if (result !== '0') {
      const code = /^-?\d{1,10}$/.test(result) ? '（结果码 ' + result + '）' : '';
      throw new RequestError(422, '掌盟未返回战绩数据' + code + '。请检查 Cookie、角色和对局权限。');
    }
    return envelope;
  }

  return {
    async search(input) {
      const cookie = cookieHeader(input.cookie);
      const nick = required(input.nick, '手游角色昵称', 80).replace(/[#＃]\d+$/, '').trim();
      if (!nick) throw new RequestError(400, '请输入手游角色昵称。');
      const { data } = await send('search', cookie, {
        keyWord: nick, searchType: '1', page: '0', pageSize: '10', gameId: 'lgame',
      }, 'GET');
      if (data?.userList != null && !Array.isArray(data.userList)) {
        throw new RequestError(502, '掌盟返回了未识别的角色列表。');
      }
      return { roles: (data?.userList ?? []).slice(0, 30).map(candidate).filter(Boolean) };
    },

    async list(input) {
      const cookie = cookieHeader(input.cookie);
      const scene = required(input.scene, '角色标识');
      const body = { scene, params: '', wins: '1' };
      if (input.cursor) body.next = required(input.cursor, '翻页游标');
      const envelope = await send('list', cookie, body);
      if (!Array.isArray(envelope.data)) throw new RequestError(502, '掌盟返回了未识别的战绩列表。');

      const matches = envelope.data.flatMap(entry => {
        if (!text(entry?.game_type).includes(HEX_ARAM)) return [];
        const detail = detailLink(entry.intent, false);
        const heroId = text(entry.heroid ?? entry.heroID ?? entry.heroId);
        return [{
          detail: detail ? { ...detail, scene: detail.scene || scene } : null,
          heroId,
          time: stat(entry.time),
          hero: viewHero(heroId, entry.heroName),
          image: imageUrl(entry.avatar),
          won: outcome(entry.win_flag) ?? outcome(entry.gameResultTitle),
          kda: [entry.kill, entry.death, entry.assist].map(stat),
        }];
      });

      if (matches.some(match => match.hero.startsWith('英雄 #'))) {
        const heroes = await heroCatalog();
        for (const match of matches) {
          if (match.hero.startsWith('英雄 #')) match.hero = viewHero(match.heroId, '', heroes);
          match.image ||= heroes.get(match.heroId)?.image || '';
        }
      }
      const next = text(envelope.next, 2048);
      return { matches, next: next === '-1' || next === input.cursor ? '' : next };
    },

    async detail(input) {
      const cookie = cookieHeader(input.cookie);
      const fromLink = input.url ? detailLink(input.url) : null;
      if (input.url && !fromLink) throw new RequestError(400, '请粘贴含对局参数的掌盟符文大乱斗详情链接。');
      const fields = fromLink ?? input.detail;
      const body = {
        guid: required(fields?.guid, '对局 GUID', 512),
        izoneareaid: required(fields?.izoneareaid, '区服标识', 100),
        scene: required(fields?.scene, '角色标识'),
      };
      const envelope = await send('detail', cookie, body);
      try {
        const target = {
          knownHex: true, userId: text(fields.userId, 500),
          uuid: text(input.uuid, 500), nick: text(input.nick),
        };
        const match = normalizeMatch(envelope, target);
        if (match.teams.some(team => team.players.some(player => player.hero.startsWith('英雄 #')))) {
          const heroes = await heroCatalog();
          return normalizeMatch(envelope, target, heroes);
        }
        return match;
      } catch (error) {
        throw new RequestError(422, error.message);
      }
    },
  };
}
