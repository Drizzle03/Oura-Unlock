import type { Mode } from '../../../shared/protocol.ts';

const author = 'Oura Unlock';

export const BUILTIN_MODES: Mode[] = [
  {
    id: 'ppt',
    name: 'PPT 슬라이드 제어',
    description: '손을 왼쪽으로 넘기면 다음 슬라이드, 오른쪽으로 넘기면 이전 슬라이드.',
    category: 'presentation',
    author,
    builtin: true,
    permissions: ['keyboard'],
    bindings: [
      { gesture: 'swipe_left', action: { type: 'key', key: 'right' }, label: '다음 슬라이드' },
      { gesture: 'swipe_right', action: { type: 'key', key: 'left' }, label: '이전 슬라이드' },
      { gesture: 'flick', action: { type: 'key', key: 'b' }, label: '화면 가리기' },
    ],
  },
  {
    id: 'media',
    name: '유튜브/미디어 컨트롤러',
    description: '재생, 다음/이전, 음소거를 제스처로 제어합니다.',
    category: 'media',
    author,
    builtin: true,
    permissions: ['media'],
    bindings: [
      { gesture: 'flick', action: { type: 'media', command: 'play_pause' }, label: '재생/일시정지' },
      { gesture: 'tilt_right', action: { type: 'media', command: 'next' }, label: '다음' },
      { gesture: 'tilt_left', action: { type: 'media', command: 'previous' }, label: '이전' },
      { gesture: 'shake', action: { type: 'media', command: 'mute' }, label: '음소거' },
    ],
  },
  {
    id: 'game',
    name: '게임 컨트롤러',
    description: '기울여서 좌우로 움직이고, 튕겨서 점프합니다.',
    category: 'game',
    author,
    builtin: true,
    permissions: ['keyboard'],
    bindings: [
      { gesture: 'tilt_left', action: { type: 'key', key: 'left' }, label: '왼쪽' },
      { gesture: 'tilt_right', action: { type: 'key', key: 'right' }, label: '오른쪽' },
      { gesture: 'flick', action: { type: 'key', key: 'space' }, label: '점프' },
    ],
  },
];
