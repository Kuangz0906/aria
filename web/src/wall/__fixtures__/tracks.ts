import type { WallTrack } from '../layout.ts';

const TITLES = ['夜航', '浮光', '山海之间', '雨后的街', '未寄出的信', '凌晨四点', '低空飞行', '回声', '白昼梦', '慢速'];
const ARTISTS = ['林间风', '南岸', '第七日', '无声合唱', '远山', '潮汐', '琥珀', '木星电台'];
const BROKEN_COVER = 'http://127.0.0.1:9/broken-cover.jpg';

function coverUrl(index: number): string {
  if (index % 17 === 0) return BROKEN_COVER;
  const hue = (index * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="hsl(${hue},62%,44%)"/><text x="64" y="78" font-size="46" font-family="sans-serif" fill="#ffffff" text-anchor="middle">${index}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const FIXTURE_2000: readonly WallTrack[] = Array.from({ length: 2000 }, (_, index) => {
  const platform = index % 9 === 0 ? 'netease' : 'qq';
  const playlistId = platform === 'qq' ? 'qq:fixture' : 'netease:fixture';
  return {
    id: `qq:fixture-${index}`,
    title: TITLES[index % TITLES.length],
    artist: ARTISTS[index % ARTISTS.length],
    platform,
    coverUrl: coverUrl(index),
    playable: true,
    playlistIds: [playlistId],
    playlistOrders: { [playlistId]: index },
  };
});
