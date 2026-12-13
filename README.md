# gana-sales-agents

가나소프트 영업팀용 멀티에이전트 환경. 데이터는 Google 시트 하나, 접근은 시트에 붙은 Apps Script 웹 앱 하나.

- `apps-script/` — 시트에 붙는 웹 앱(API)
- `app/` — GitHub Pages 모바일 앱
- `agents/` — 이 PC에서 도는 dispatcher와 Claude Code 에이전트

이 저장소는 공개입니다. 고객 데이터와 접근 키는 올리지 않습니다.

## 영업팀 앱 (GitHub Pages)
- 주소: https://uengine-oss.github.io/gana-sales-agents/ (`docs/` 폴더가 그대로 게시됨, 빌드 없음)
- 처음 열 때 팀 키와 이름을 한 번 입력하면 그 휴대폰에 기억된다. 키는 저장소에 없고, 시트 `설정` 탭에서 바꾼다(바꾸면 이전 키는 즉시 막힌다).
- 화면: 오늘 챙길 일 · 고객 검색과 상세 · 대화(누르는 동안 말하면 받아쓴 질문이 시트 `대화` 탭에 올라감, 글로도 가능).
- 음성 받아쓰기는 브라우저의 Web Speech API 를 쓴다(iPhone Safari · 안드로이드 Chrome 지원, 홈 화면에 추가한 앱 모드에서는 iOS 가 막음).
