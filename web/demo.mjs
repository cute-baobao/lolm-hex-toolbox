const roster = [
  [10103, '卡萨丁', 6, 9, 16, 28420, 14110, 30190, 62, ['法术觉醒', '技能循环', '连环爆破']],
  [10022, '烬', 11, 5, 17, 48960, 16200, 21750, 79, ['攻击强化', '利刃华尔兹']],
  [10064, '拉莫斯', 3, 8, 24, 24640, 12570, 53980, 76, ['坚韧不屈', '巨人来袭']],
  [10033, '布里茨', 4, 6, 19, 41260, 13560, 37520, 65, ['冰霜之触']],
  [10045, '崔丝塔娜', 12, 6, 13, 56200, 16540, 22630, 71, ['火力全开', '攻击强化']],
  [10083, '墨菲特', 10, 5, 24, 42280, 17400, 59510, 83, ['坚韧不屈', '巨人来袭']],
  [10024, '辛德拉', 12, 6, 18, 54980, 16520, 20570, 73, ['连环爆破', '法术觉醒']],
  [10035, '莫德凯撒', 5, 8, 14, 37640, 15310, 50980, 46, ['坚韧不屈']],
  [10017, '卡兹克', 10, 5, 17, 48130, 16590, 24130, 66, ['技能循环']],
  [10037, '亚索', 4, 12, 18, 39570, 14900, 32150, 54, []],
];

const builds = [
  ['时光之杖', '卢登的回声', '灭世者之帽', '中娅沙漏'],
  ['无尽之刃', '疾射火炮', '凡性的提醒'],
  ['荆棘之甲', '兰顿之兆'],
  ['基克的聚合', '守护之誓'],
  ['无尽之刃', '幻影之舞', '饮血剑'],
  ['自然之力', '荆棘之甲'],
  ['卢登的回声', '灭世者之帽'],
  ['振奋盔甲', '兰顿之兆'],
  ['赛瑞尔达的怨恨', '德拉克萨的暮刃'],
  ['破败王者之刃', '无尽之刃'],
];

function createDemo(index, picked, won, time, duration) {
  const players = roster.map(([heroID, heroName, kill, death, assist, damage, gold, taken, participation, names], n) => ({
    heroID, heroName, kill, death, assist, isMe: n === picked,
    playData: [{
      type: '1', money: gold + index * (n + 1) * 53, playerDmgtoHero: damage + index * (6 - n) * 1630,
      playerRcvDmgFromall: taken, PlayerPartRate: participation,
    }],
    equipNames: builds[n],
    hexbuffs: names.map(name => ({ name })),
  }));
  return {
    head: { gameModeName: '符文大乱斗', gameStart: time, gameTimeString: duration },
    battleTab: {
      myCamp: '1',
      teamData: [
        { camp: '1', teamName: '蓝色方', win: won ? 1 : 0, teamPlayer: players.slice(0, 5) },
        { camp: '2', teamName: '红色方', win: won ? 0 : 1, teamPlayer: players.slice(5) },
      ],
    },
  };
}

export const demos = [
  createDemo(0, 0, false, '11-29 21:46', '18:42'),
  createDemo(1, 1, true, '11-29 21:12', '16:32'),
  createDemo(2, 4, true, '11-28 23:08', '20:06'),
];
