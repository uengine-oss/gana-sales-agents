# gana-sales-agents

가나소프트 영업팀용 멀티에이전트 환경. 데이터는 Google 시트 하나, 접근은 시트에 붙은 Apps Script 웹 앱 하나.

- `apps-script/` — 시트에 붙는 웹 앱(API)
- `app/` — GitHub Pages 모바일 앱
- `agents/` — 이 PC에서 도는 dispatcher와 Claude Code 에이전트

이 저장소는 공개입니다. 고객 데이터와 접근 키는 올리지 않습니다.

## 다른 회사에 되풀이하기
- 스킬 `.claude/skills/sales-agents-setup/` — 엑셀 → 장부 → 웹 앱 → 에이전트 → 앱 → 워커를 세우는 순서, 사람이 눌러야 하는 곳, 단계별 확인, 겪은 문제 모음. 이 저장소에서 Claude Code를 열면 자동으로 보이고, 다른 곳에서 쓰려면 폴더째 `~/.claude/skills/` 로 복사한다.
- 엑셀 프로파일러: `node .claude/skills/sales-agents-setup/scripts/profile-xlsx.mjs <파일.xlsx>`

## 운영 안내
- 영업 대표 · 관리자용 안내: [`운영안내.md`](운영안내.md) (앱에는 `guide.html` 로 게시, 설정 → 사용 안내). 수정 후 `pandoc 운영안내.md -s -o docs/guide.html --toc --toc-depth=2 --css guide.css --metadata title="가나소프트 영업 앱 운영 안내" -V lang=ko` 로 다시 만든다.
- 운영 명령: `node agents/admin.mjs` (status · logs · costs · restart-worker · add-user · rotate-key · selftest)

## 영업팀 앱 (GitHub Pages)
- 주소: https://uengine-oss.github.io/gana-sales-agents/ (`docs/` 폴더가 그대로 게시됨, 빌드 없음)
- 처음 열 때 팀 키와 이름을 한 번 입력하면 그 휴대폰에 기억된다. 키는 저장소에 없고, 시트 `설정` 탭에서 바꾼다(바꾸면 이전 키는 즉시 막힌다).
- 화면: 오늘 챙길 일 · 고객 검색과 상세 · 대화(누르는 동안 말하면 받아쓴 질문이 시트 `대화` 탭에 올라감, 글로도 가능).
- 음성 받아쓰기는 브라우저의 Web Speech API 를 쓴다(iPhone Safari · 안드로이드 Chrome 지원, 홈 화면에 추가한 앱 모드에서는 iOS 가 막음).

## 답변 워커 (이 PC)
- 위치: `/Users/Shared/sales-agents/gana-sales-worker/` (개발 폴더 밖). 설치 · 재시작: `node agents/install-worker.mjs`
- 하는 일: 시트 `대화` 탭에 질문(`접수`)이 올라오면 에이전트 폴더(`gana-sales-workspace`)에서 `claude -p`(오케스트레이터)로 답을 만들고,
  진행 상황(`진행` 칸) · 화면용 답 · 귀로 듣는 짧은 요약(`음성요약`)을 시트에 적고, 요약을 음성 파일(m4a)로 만들어 드라이브 `음성 답변` 폴더에 올린다(`음성파일ID`).
- 앞 대화 기억: 같은 `스레드ID` 의 앞 대화(최근 6개)를 시트에서 읽어 프롬프트에 넣는다.
- 상시 실행: launchd 에이전트(`org.uengine.gana-sales-worker`)가 로그인 시 켜고 죽으면 다시 켠다. `caffeinate` 로 잠자기를 막는다(화면 잠금 · 덮개 닫기는 별개).
  로그: `gana-sales-worker/logs/worker.log`. 중지: `launchctl bootout gui/$(id -u)/org.uengine.gana-sales-worker`
- 음성 바꾸기: `gana-sales-worker/config.json` 의 `tts` (기본 `macos-say` / `Yuna`, 키 불필요). 더 좋은 목소리로 바꾸려면 `agents/worker/tts.mjs` 의 `providers` 에 함수를 하나 더하고 `provider` 이름만 바꾼다.
