import type { WallTrack } from '../layout.ts';

const TITLES = ['夜航', '浮光', '山海之间', '雨后的街', '未寄出的信', '凌晨四点', '低空飞行', '回声', '白昼梦', '慢速'];
const ARTISTS = ['林间风', '南岸', '第七日', '无声合唱', '远山', '潮汐', '琥珀', '木星电台'];

export const FIXTURE_2000: readonly WallTrack[] = Array.from({ length: 2000 }, (_, index) => ({
  id: `qq:fixture-${index}`,
  title: TITLES[index % TITLES.length],
  artist: ARTISTS[index % ARTISTS.length],
  platform: index % 9 === 0 ? 'netease' : 'qq',
}));
