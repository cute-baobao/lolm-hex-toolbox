import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, normalizeMatch } from '../lib/match.mjs';
import { createPalClient } from '../lib/pal.mjs';
import { createApp } from '../server.mjs';
import { demos } from '../web/demo.mjs';

const officialDetail = 'https://lolm.qq.com/lolmzmgamedetail/page/hex-aram/index.html?' +
  'guid=test-game&izoneareaid=42&scene=scene%2B%2F%3D&userId=role-2';
const cookie = 'test_session=synthetic-value';

test('partial stats preserve unknowns, real zeros and the correct personal data row', () => {
  const payload = structuredClone(demos[0]);
  const players = payload.battleTab.teamData[0].teamPlayer;
  players[0].playData = [
    { type: '2', playerDmgtoHero: 888 },
    { type: 1, playerDmgtoHero: '0', money: '1,002', PlayerPartRate: '42%' },
  ];
  delete players[0].hexbuffs;
  delete players[1].playData;
  const match = normalizeMatch({ result: '0', data: payload });
  const [first, second] = match.teams[0].players;
  assert.equal(match.perspective, '0-0');
  assert.equal(first.damage, 0);
  assert.equal(first.gold, 1002);
  assert.equal(first.participation, 42);
  assert.equal(second.damage, null);
  assert.deepEqual(first.buffs, []);
  assert.equal(match.teams[0].won, false);
  assert.deepEqual(compare(0, [second, { damage: 20 }, { damage: 40 }], 'damage'),
    { count: 2, median: 30, change: -1 });
  assert.equal(compare(0, [second, { damage: 20 }], 'damage'), null);
  payload.head.gameModeName = '排位赛';
  assert.throws(() => normalizeMatch(payload), /未标记为符文大乱斗/);
});

test('mocked PAL search, paginated list and detail work through the local HTTP server', async t => {
  const requests = [];
  const mock = async (address, options) => {
    const url = new URL(address);
    if (url.hostname === 'game.gtimg.cn') {
      assert.equal(options.headers, undefined);
      return Response.json({ heroList: { example: { heroId: 11000, name: '测试英雄' } } });
    }
    assert.equal(url.origin, 'https://mlol.qt.qq.com');
    assert.equal(options.headers.Cookie, cookie);
    assert.equal(options.redirect, 'error');
    const input = options.body ? JSON.parse(options.body) : null;
    requests.push([url.pathname, input]);
    if (url.pathname.endsWith('search_type_keyword')) {
      assert.equal(url.searchParams.get('gameId'), 'lgame');
      assert.equal(url.searchParams.get('keyWord'), '测试昵称');
      return Response.json({ result: 0, data: { userList: [
        { lgameIntent: 'qtpage://lgame/battle?scene=scene%2B%2F%3D&uuid=role-2', userDesc: 'QQ 区 | 游戏昵称：测试昵称' },
        { lgameIntent: 'qtpage://lol/battle?scene=pc-role' },
      ] } });
    }
    if (url.pathname.endsWith('battle_list')) {
      assert.equal(input.scene, 'scene+/=');
      assert.equal(input.params, '');
      if (input.next) {
        assert.equal(input.next, 'next-1');
        return Response.json({ result: 0, next: '-1', data: [] });
      }
      return Response.json({ result: 0, next: 'next-1', data: [
        { game_type: '排位赛', intent: officialDetail },
        { game_type: '符文大乱斗', intent: officialDetail, heroid: '11000', win_flag: 0 },
      ] });
    }
    assert.deepEqual(input, { guid: 'test-game', izoneareaid: '42', scene: 'scene+/=' });
    const detail = structuredClone(demos[0]);
    detail.battleTab.teamData[0].teamPlayer[1].userId = 'role-2';
    return Response.json({ result: 0, data: detail });
  };

  const app = createApp(createPalClient(mock));
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.close(resolve)));
  const origin = 'http://127.0.0.1:' + app.address().port;
  const post = async (action, input, source = origin) => {
    const response = await fetch(origin + '/api/' + action, {
      method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, cookie }),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.ok(!JSON.stringify(data).includes(cookie));
    return [response.status, data];
  };

  const [searchStatus, { roles }] = await post('search', { nick: '测试昵称#123' });
  assert.equal(searchStatus, 200);
  assert.deepEqual(roles, [{ scene: 'scene+/=', area: 'QQ 区', nick: '测试昵称', uuid: 'role-2' }]);
  const [listStatus, page] = await post('list', { scene: roles[0].scene });
  assert.equal(listStatus, 200);
  assert.equal(page.matches.length, 1);
  assert.equal(page.matches[0].hero, '测试英雄');
  assert.equal(page.matches[0].won, false);
  const [nextStatus, next] = await post('list', { scene: roles[0].scene, cursor: page.next });
  assert.equal(nextStatus, 200);
  assert.deepEqual(next, { matches: [], next: '' });

  const [detailStatus, match] = await post('detail', { detail: page.matches[0].detail, uuid: roles[0].uuid });
  assert.equal(detailStatus, 200);
  assert.equal(match.perspective, '0-1');
  assert.equal(JSON.stringify(match).includes('role-2'), false);
  const [linkStatus] = await post('detail', { url: officialDetail });
  assert.equal(linkStatus, 200);

  const [urlStatus] = await post('detail', { url: officialDetail.replace('lolm.qq.com', 'example.com') });
  assert.equal(urlStatus, 400);
  const [originStatus] = await post('search', { nick: '测试昵称' }, 'https://example.com');
  assert.equal(originStatus, 403);
  assert.equal(requests.length, 5);
});

test('the client respects access restrictions and never returns upstream error text', async () => {
  const privateClient = createPalClient(async () => Response.json({
    result: 100, data: [{ game_type: '符文大乱斗' }], msg: 'sensitive payload',
  }));
  await assert.rejects(privateClient.list({ scene: 'private-role', cookie }),
    error => error.status === 403 && !error.message.includes('sensitive payload'));

  const expiredClient = createPalClient(async () => new Response('', { status: 401 }));
  await assert.rejects(expiredClient.search({ nick: '测试昵称', cookie }),
    error => error.status === 403 && error.message.includes('Cookie'));
});
