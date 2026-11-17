# Oura Unlock

Oura Ring 5를 제스처 컨트롤러로 커스텀하는 웹 프로토타입.

```
링 ──BLE──▶ ring-stream (Rust) ──stdout JSONL──▶ bridge (Node) ──WebSocket──▶ web (React, 모바일 반응형)
                                   가상 링(mock) ──┘   제스처 인식 · 녹화 · (예정) 모드/동작 실행
```

| 폴더 | 역할 |
|---|---|
| `ring-stream/` | open_oura의 `oura-link`로 링에 접속해 가속도 샘플(~50Hz)을 한 줄씩 JSON으로 출력. 종료 시 실시간 전송 OFF |
| `shared/protocol.ts` | bridge ↔ web 계약: 모드·권한·동작·스크립트 API·WebSocket 메시지. 바꿀 땐 여기부터 |
| `bridge/` | 맥에서 도는 서버. 샘플 소스(가상/실제 링), 제스처 감지기(플러그인), 녹화, 모드 엔진·권한 승인, 동작 실행(`actions/`, Swift 도우미 `native/`), 스크립트 샌드박스(`sandbox/`), AI 모드 생성(`ai/`) |
| `web/` | 앱 UI. 홈(템플릿·내 모드), AI 채팅, 커뮤니티(가짜 데이터), 센서 랩, 내 정보(테스트 모드·권한) |
| `tools/iphone-key/` | B안: 아이폰 암호화 백업에서 Oura 앱의 링 인증키 후보 찾기 |
| `data/recordings/` | 녹화된 동작 데이터 (`.jsonl`, git 제외) |

## 실행

```bash
npm install
npm run bridge      # ws://localhost:8787, 기본은 가상 링
npm run web         # http://localhost:5180 (같은 와이파이의 폰에서도 맥 IP로 접속 가능)
```

실제 링을 쓰려면 (링이 이 맥과 페어링된 뒤):

```bash
npm run build:ring  # open_oura가 ~/open_oura 에 있어야 함
OURA_KEY_FILE=~/open_oura/oura-mykey.key npm run bridge
```

센서 랩에서 **실제 링**으로 전환하면 된다. 실행 중인 터미널에 macOS 블루투스 권한이 필요하다.

### 안전장치와 권한

- 기본은 **테스트 모드**: 동작은 로그만 남고 실제 입력은 안 나간다. 내 정보 탭에서 끈다.
- 모드 적용 시 필요한 권한을 승인받는다. 승인은 모드의 동작(바인딩·스크립트) 내용에 묶여서, 내용이 바뀌면 다시 승인해야 한다.
- 실제 키 입력에는 macOS 손쉬운 사용 권한(+ System Events 자동화 허용)이 필요하다.
- 모드 스크립트는 Node 권한 모델(`--permission`, 파일·네트워크·프로세스 차단) + vm 컨텍스트 안에서 돌고, 모든 동작 요청은 브리지가 권한을 다시 확인한다.

### AI

맥에 로그인된 Claude Code(`claude -p`)를 쓴다. 브리지는 `ANTHROPIC_API_KEY`를 지우고 실행해서 claude.ai 로그인으로 동작한다.
팀 프로토타입·시연용이며, 외부 사용자에게 서비스하려면 API 키 방식으로 바꿔야 한다.

## 링 연결 전략

- 개발은 가상 링으로 하고, 실제 링은 **제스처 데이터 녹화**와 **시연** 때만 연결한다.
- 공식 앱과 이 프로그램은 링의 인증키를 공유하지 못하면 매번 초기화해야 오갈 수 있다 (`~/open_oura/docs/factory-reset.md`).
- 공식 앱 키를 아이폰에서 꺼내 공유하는 방법(B안)은 아직 검증되지 않았다.
