import type { GestureId, Mode } from '../../shared/protocol.ts';
import type { Category } from './ui/assets';

/** Fake community feed until there is a real backend. */

/** Community filters = the Customize categories (Figma 06 chips). */
export type CommunityFilter = Exclude<Category, 'presentation'>;

export const FILTERS: { id: CommunityFilter | 'all' | 'following' | 'saved'; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'following', label: '팔로잉' },
  { id: 'saved', label: '저장됨' },
  { id: 'health', label: '건강' },
  { id: 'activity', label: '운동' },
  { id: 'sleep', label: '수면' },
  { id: 'daily', label: '일상 편의' },
  { id: 'entertainment', label: '엔터테인먼트' },
];

export const CATEGORY_NAME: Record<Category, string> = {
  health: '건강 관리',
  activity: '운동 및 활동',
  sleep: '수면 관리',
  daily: '일상 편의',
  entertainment: '엔터테인먼트',
  presentation: '발표',
};

export interface CommunityPost {
  id: string;
  handle: string;
  avatarColor: string;
  title: string;
  tags: string[];
  description: string;
  likes: number;
  downloads: number;
  filter: CommunityFilter;
  /** Thumbnail icon; defaults to the filter's. */
  thumb?: Category;
  /** One-line summary for compact cards. */
  summary: string;
  mode: Mode;
  /** What the mode's script does on each gesture it listens for (ring.on), for the apply screen's test card. */
  scriptGestures?: Partial<Record<GestureId, string>>;
}

/** The community post a saved mode came from, if any. */
export const postForMode = (mode: Mode) => POSTS.find((p) => savedModeId(p) === mode.id || p.mode.id === mode.id);

/** Id a community mode is saved under, so adding it again replaces the copy. */
export const savedModeId = (post: CommunityPost) => `c-${post.id}`;

const DOUBLE_FLICK = `// 한 번 튕기면 다음 슬라이드, 빠르게 두 번 튕기면 처음 슬라이드로
let timer = null;
ring.on('flick', () => {
  if (timer) {
    clearTimeout(timer);
    timer = null;
    actions.key('home', [], '처음 슬라이드');
    return;
  }
  timer = setTimeout(() => {
    timer = null;
    actions.key('right', [], '다음 슬라이드');
  }, 350);
});`;

const RHYTHM = `// 링을 빠르게 내리치면(가속도 급변) 스페이스 = 노트 치기
let last = 0;
ring.onSample((s) => {
  const g = Math.sqrt(s.x * s.x + s.y * s.y + s.z * s.z) / 1024;
  if (g > 1.8 && s.t - last > 120) {
    last = s.t;
    actions.key('space', [], '노트 치기');
  }
});`;

const CAT = `// 손을 흔들 때마다 고양이에게 간식! 5번 모으면 알림
let snacks = 0;
ring.on('shake', () => {
  snacks += 1;
  log('snacks', snacks);
  if (snacks % 5 === 0) {
    actions.notify('냥이가 배불러요 🐱', '간식 ' + snacks + '개를 먹었어요', '배부름 알림');
  }
});`;

export const POSTS: CommunityPost[] = [
  {
    id: 'rhythm',
    handle: 'hyeonseo',
    avatarColor: '#8e6fd1',
    title: '리듬게임 컨트롤러',
    tags: ['Game', '컨트롤러', 'ios', '버전2'],
    description: '손목을 내리치는 순간을 잡아서 노트를 칩니다. 기울이면 좌우 레인 이동.',
    likes: 1200,
    downloads: 1280,
    filter: 'entertainment',
    summary: '기울여서 레인 이동, 내리쳐서 노트',
    mode: {
      id: 'rhythm',
      name: '리듬게임 컨트롤러',
      description: '손목을 내리치면 노트를 치고, 기울이면 레인을 옮겨요.',
      category: 'game',
      author: '@hyeonseo',
      builtin: false,
      permissions: ['keyboard'],
      tags: ['Game', '컨트롤러', 'ios', '버전2'],
      bindings: [
        { gesture: 'tilt_left', action: { type: 'key', key: 'left' }, label: '왼쪽 레인' },
        { gesture: 'tilt_right', action: { type: 'key', key: 'right' }, label: '오른쪽 레인' },
      ],
      script: RHYTHM,
    },
  },
  {
    id: 'youtube',
    handle: 'jiwoo',
    avatarColor: '#d1736f',
    title: '유튜브/ 미디어 재생 컨트롤러',
    tags: ['youtube', '컨트롤러'],
    description: '밥 먹으면서 손을 흔들어 멈추고, 기울여서 10초 앞뒤로 이동해요.',
    likes: 356,
    downloads: 940,
    filter: 'entertainment',
    summary: '흔들어 재생/정지, 기울여 10초 이동',
    mode: {
      id: 'youtube',
      name: '유튜브 컨트롤러',
      description: '흔들어서 재생/정지, 기울여서 10초 이동, 튕겨서 전체화면.',
      category: 'media',
      author: '@jiwoo',
      builtin: false,
      permissions: ['keyboard'],
      tags: ['youtube', '컨트롤러'],
      bindings: [
        { gesture: 'shake', action: { type: 'key', key: 'k' }, label: '재생/정지' },
        { gesture: 'tilt_left', action: { type: 'key', key: 'j' }, label: '10초 뒤로' },
        { gesture: 'tilt_right', action: { type: 'key', key: 'l' }, label: '10초 앞으로' },
        { gesture: 'flick', action: { type: 'key', key: 'f' }, label: '전체화면' },
      ],
    },
  },
  {
    id: 'cat',
    handle: 'jiwon',
    avatarColor: '#d1a96f',
    title: '귀여운 미니 고양이 게임',
    tags: ['cat', 'game', 'mac'],
    description: '손을 흔들어 고양이에게 간식을 주세요. 다섯 번마다 맥에 알림이 떠요.',
    likes: 167,
    downloads: 610,
    filter: 'entertainment',
    summary: '흔들어서 고양이에게 간식 주기',
    scriptGestures: { shake: '간식 주기' },
    mode: {
      id: 'cat',
      name: '미니 고양이 게임',
      description: '흔들어서 간식 주기, 튕겨서 쓰다듬기.',
      category: 'game',
      author: '@jiwon',
      builtin: false,
      permissions: ['notify'],
      tags: ['cat', 'game', 'mac'],
      bindings: [{ gesture: 'flick', action: { type: 'notify', title: '골골골… 😺', body: '고양이가 좋아해요' }, label: '쓰다듬기' }],
      script: CAT,
    },
  },
  {
    id: 'ppt',
    handle: 'minjae',
    avatarColor: '#5f8f80',
    title: 'PPT 발표 리모컨 (더블 튕기기)',
    tags: ['PPT', 'Keynote', '발표'],
    description: '튕기면 다음 장, 빠르게 두 번 튕기면 처음 장으로. 기울여서 앞뒤 이동도 돼요.',
    likes: 982,
    downloads: 720,
    filter: 'daily',
    thumb: 'presentation',
    summary: '제스처로 PPT 슬라이드 넘기기',
    scriptGestures: { flick: '다음 장 · 두 번이면 처음 장' },
    mode: {
      id: 'ppt',
      name: 'PPT 발표 리모컨',
      description: '튕기기 한 번은 다음 장, 두 번은 처음 장. 기울여서 앞뒤로.',
      category: 'presentation',
      author: '@minjae',
      builtin: false,
      permissions: ['keyboard'],
      tags: ['PPT', 'Keynote', '발표'],
      bindings: [
        { gesture: 'tilt_left', action: { type: 'key', key: 'left' }, label: '이전 슬라이드' },
        { gesture: 'tilt_right', action: { type: 'key', key: 'right' }, label: '다음 슬라이드' },
        { gesture: 'shake', action: { type: 'key', key: 'b' }, label: '화면 검게' },
      ],
      script: DOUBLE_FLICK,
    },
  },
  {
    id: 'spotify',
    handle: 'seojun',
    avatarColor: '#4fa86b',
    title: '스포티파이 스타일 음악 리모컨',
    tags: ['music', 'spotify', '운동'],
    description: '운동 중에 기울여서 곡 넘기기, 튕겨서 볼륨 업. 화면 볼 필요 없어요.',
    likes: 298,
    downloads: 505,
    filter: 'entertainment',
    summary: '튕겨서 다음 곡, 흔들어 일시정지',
    mode: {
      id: 'spotify',
      name: '음악 리모컨',
      description: '기울여서 이전/다음 곡, 흔들어서 재생/정지, 튕겨서 볼륨 업.',
      category: 'media',
      author: '@seojun',
      builtin: false,
      permissions: ['media'],
      tags: ['music', 'spotify', '운동'],
      bindings: [
        { gesture: 'tilt_left', action: { type: 'media', command: 'previous' }, label: '이전 곡' },
        { gesture: 'tilt_right', action: { type: 'media', command: 'next' }, label: '다음 곡' },
        { gesture: 'shake', action: { type: 'media', command: 'play_pause' }, label: '재생/정지' },
        { gesture: 'flick', action: { type: 'media', command: 'volume_up' }, label: '볼륨 올리기' },
      ],
    },
  },
  {
    id: 'zoom',
    handle: 'dahye',
    avatarColor: '#6f9fd1',
    title: 'Zoom 음소거 토글',
    tags: ['zoom', '회의', '재택'],
    description: '회의 중 손가락만 튕기면 마이크 음소거/해제. 흔들면 비디오 켜고 끄기.',
    likes: 221,
    downloads: 433,
    filter: 'daily',
    thumb: 'presentation',
    summary: '튕겨서 Zoom 음소거 켜고 끄기',
    mode: {
      id: 'zoom',
      name: 'Zoom 음소거 토글',
      description: '튕겨서 음소거 토글(⌘⇧M), 흔들어서 비디오 토글(⌘⇧V).',
      category: 'custom',
      author: '@dahye',
      builtin: false,
      permissions: ['keyboard'],
      tags: ['zoom', '회의', '재택'],
      bindings: [
        { gesture: 'flick', action: { type: 'key', key: 'm', modifiers: ['command', 'shift'] }, label: '음소거 토글' },
        { gesture: 'shake', action: { type: 'key', key: 'v', modifiers: ['command', 'shift'] }, label: '비디오 토글' },
      ],
    },
  },
  {
    id: 'focus',
    handle: 'haneul',
    avatarColor: '#c48a5a',
    title: '포커스 모드',
    tags: ['집중', '뽀모도로', 'notion'],
    description: '튕기면 집중 시작 알림과 함께 메모 앱이 열려요. 흔들면 휴식 알림.',
    likes: 530,
    downloads: 268,
    filter: 'health',
    summary: '튕겨서 집중 시작, 흔들어 휴식 알림',
    mode: {
      id: 'focus',
      name: '포커스 모드',
      description: '튕겨서 집중 시작(메모 앱 열기 + 알림), 흔들어서 휴식 알림.',
      category: 'custom',
      author: '@haneul',
      builtin: false,
      permissions: ['notify', 'app'],
      tags: ['집중', '뽀모도로', 'notion'],
      bindings: [
        { gesture: 'flick', action: { type: 'notify', title: '집중 시작', body: '25분 동안 한 가지에만 집중해요' }, label: '집중 시작 알림' },
        { gesture: 'tilt_right', action: { type: 'open_app', app: 'Notes' }, label: '메모 열기' },
        { gesture: 'shake', action: { type: 'notify', title: '휴식 시간', body: '5분 쉬고 와요 ☕' }, label: '휴식 알림' },
      ],
    },
  },
  {
    id: 'scroll',
    handle: 'yejin',
    avatarColor: '#a06fd1',
    title: '누워서 웹툰 넘기기',
    tags: ['웹툰', '스크롤', '침대'],
    description: '손을 살짝 기울여서 위아래로 스크롤. 튕기면 클릭.',
    likes: 83,
    downloads: 199,
    filter: 'daily',
    summary: '기울여서 스크롤, 튕겨서 클릭',
    mode: {
      id: 'scroll',
      name: '웹툰 스크롤러',
      description: '기울여서 스크롤, 튕겨서 클릭.',
      category: 'custom',
      author: '@yejin',
      builtin: false,
      permissions: ['mouse'],
      tags: ['웹툰', '스크롤', '침대'],
      bindings: [
        { gesture: 'tilt_left', action: { type: 'mouse', op: 'scroll_up' }, label: '위로 스크롤' },
        { gesture: 'tilt_right', action: { type: 'mouse', op: 'scroll_down' }, label: '아래로 스크롤' },
        { gesture: 'flick', action: { type: 'mouse', op: 'click' }, label: '클릭' },
      ],
    },
  },
  {
    id: 'breath',
    handle: 'calm',
    avatarColor: '#6fb1d1',
    title: '호흡 가이드',
    tags: ['호흡', '스트레스', '알림'],
    description: '답답할 때 손을 흔들면 4-7-8 호흡 안내가 맥에 떠요. 튕기면 한 번 더.',
    likes: 744,
    downloads: 860,
    filter: 'health',
    summary: '흔들면 4-7-8 호흡 안내 알림',
    mode: {
      id: 'breath',
      name: '호흡 가이드',
      description: '흔들어서 호흡 안내, 튕겨서 다시 보기.',
      category: 'custom',
      author: '@calm',
      builtin: false,
      permissions: ['notify'],
      tags: ['호흡', '스트레스'],
      bindings: [
        { gesture: 'shake', action: { type: 'notify', title: '숨 고르기', body: '4초 들이쉬고 · 7초 멈추고 · 8초 내쉬기' }, label: '호흡 안내' },
        { gesture: 'flick', action: { type: 'notify', title: '한 번 더', body: '천천히, 어깨 힘을 빼고' }, label: '다시 안내' },
      ],
    },
  },
  {
    id: 'sets',
    handle: 'runner',
    avatarColor: '#d1a46f',
    title: '운동 세트 카운터',
    tags: ['운동', '홈트', '타이머'],
    description: '한 세트가 끝날 때마다 손가락을 튕기면 세트 수를 세고, 3세트마다 휴식 알림을 띄워요.',
    likes: 615,
    downloads: 702,
    filter: 'activity',
    summary: '튕길 때마다 세트 수 기록',
    scriptGestures: { flick: '세트 기록' },
    mode: {
      id: 'sets',
      name: '운동 세트 카운터',
      description: '튕겨서 세트 기록, 3세트마다 휴식 알림.',
      category: 'custom',
      author: '@runner',
      builtin: false,
      permissions: ['notify'],
      tags: ['운동', '홈트'],
      bindings: [],
      script: `// 튕길 때마다 세트 +1, 3세트마다 휴식 알림
let sets = 0;
ring.on('flick', () => {
  sets += 1;
  actions.notify(sets + '세트 완료', sets % 3 === 0 ? '1분 쉬어요' : '좋아요, 계속!', '세트 기록');
});`,
    },
  },
  {
    id: 'sleep',
    handle: 'sleepy',
    avatarColor: '#7b6fd1',
    title: '꿀잠 루틴',
    tags: ['수면', '루틴', '음악'],
    description: '누워서 손을 왼쪽으로 기울이면 음악을 멈추고, 흔들면 "잘 자요" 알림과 함께 볼륨을 줄여요.',
    likes: 761,
    downloads: 530,
    filter: 'sleep',
    summary: '기울여 음악 끄고 잠들기',
    mode: {
      id: 'sleep',
      name: '꿀잠 루틴',
      description: '기울여서 음악 정지, 흔들어서 볼륨 줄이기.',
      category: 'media',
      author: '@sleepy',
      builtin: false,
      permissions: ['media', 'notify'],
      tags: ['수면', '루틴'],
      bindings: [
        { gesture: 'tilt_left', action: { type: 'media', command: 'play_pause' }, label: '음악 정지' },
        { gesture: 'shake', action: { type: 'media', command: 'volume_down' }, label: '볼륨 줄이기' },
        { gesture: 'flick', action: { type: 'notify', title: '잘 자요 🌙', body: '내일 아침에 봐요' }, label: '잘 자요 알림' },
      ],
    },
  },
];

/** Most-liked posts first. */
export const TOP_POSTS = [...POSTS].sort((a, b) => b.likes - a.likes);

export const postCategory = (p: CommunityPost): Category => p.thumb ?? p.filter;

/** Filter chip + search query over the feed (shared by the mobile and PC community screens). */
export function filterPosts(
  posts: CommunityPost[],
  { filter, query, saved, follows }: { filter: string; query: string; saved: { has: (id: string) => boolean }; follows: { has: (h: string) => boolean } },
): CommunityPost[] {
  const q = query.trim().toLowerCase();
  return posts.filter((p) => {
    if (filter === 'saved' && !saved.has(p.id)) return false;
    if (filter === 'following' && !follows.has(p.handle)) return false;
    if (filter !== 'all' && filter !== 'saved' && filter !== 'following' && p.filter !== filter) return false;
    if (!q) return true;
    return [p.title, p.summary, p.description, p.handle, ...p.tags].some((s) => s.toLowerCase().includes(q));
  });
}

/** Sort orders. The feed has no dates; its curated order stands in for "newest". */
export type PostSort = 'popular' | 'recent' | 'downloads' | 'likes';
export const POST_SORTS: { id: PostSort; label: string }[] = [
  { id: 'popular', label: '인기순' },
  { id: 'recent', label: '최신순' },
  { id: 'downloads', label: '가져오기 많은 순' },
  { id: 'likes', label: '좋아요 많은 순' },
];

export function sortPosts(posts: CommunityPost[], sort: PostSort): CommunityPost[] {
  if (sort === 'recent') return [...posts].sort((a, b) => POSTS.indexOf(a) - POSTS.indexOf(b));
  const score = (p: CommunityPost) => (sort === 'popular' ? p.likes + p.downloads : p[sort]);
  return [...posts].sort((a, b) => score(b) - score(a));
}
