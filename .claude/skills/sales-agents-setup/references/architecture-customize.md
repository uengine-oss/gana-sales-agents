# 구성 요소와 회사별로 바꿀 곳

이 저장소(`gana-sales-agents`)는 **가나소프트용으로 만든 템플릿**이다. 구조와 안전장치는 그대로 가져가고, 도메인(탭 · 열 · 규칙 · 문구)을 새 회사에 맞게 바꾼다. 도메인이 다르면(유지보수 계약이 없는 회사 등) 3 · 4번 단계에서 사용자와 모델을 다시 설계한다.

## 1. 서버 API (시트에 붙은 Apps Script 웹 앱)

| 항목 | 내용 |
|---|---|
| 호출 | `POST <배포URL>` 본문은 JSON을 `text/plain`으로(브라우저 CORS 사전 요청 회피). 응답 `{ok, data}` 또는 `{ok:false, code, error}`. 리다이렉트를 따라가야 한다(`fetch`는 기본, `curl`은 `-L`을 쓰고 `-X POST`는 쓰지 않는다) |
| 키 | 설정 탭의 `팀키`(앱용) · `에이전트키`(PC용). 바꾸면 즉시 이전 키가 막힌다. 틀린 키는 1.5초 지연 후 `BAD_KEY` |
| 팀 키 동작 | `list` · `list.multi`(감사로그 제외), `chat.send`, `doc.review`, `alert.read`, `audio.get`, `ping` |
| 에이전트 키 동작 | `append` · `update`(에이전트 이름별 허용 탭, 삭제 없음, 값 비우기 거부), `poll`(대화 접수 원자 처리), `doc.save`(드라이브에 문서 저장), `audio.save` · `audio.get`, `replaceAll`(이관 전용), `admin.upgrade` · `admin.rotateKey`(이관 전용 이름) |
| 감사 | 모든 쓰기를 `감사로그`에 기록(주체 · 동작 · 탭 · 대상ID · 상세). 수정은 바뀐 열의 `이전 → 이후`와 요청자 · 사유. 진행 문구 갱신은 기록하지 않는다 |
| 동시성 | 모든 쓰기는 스크립트 락 안에서 검증 후 반영. 숫자 열 · 허용값을 서버가 검증 |
| 파일 | `Code.gs`(라우팅 · 동작), `Store.gs`(읽기 · 쓰기 · 감사), `Schema.gs`(탭 정의), `Setup.gs`(초기화 · 업그레이드), `appsscript.json`(시간대 · 스코프 · 웹 앱 접근) |

## 2. 탭 구조 (가나소프트 기준)

- 데이터: 고객 · 담당자 · 계약 · 유지보수 · 청구 · 청구규칙 · 영업기회 · 활동이력 · CS이력 · 제품가격
- 에이전트 통신: 대화(질문 · 답 · 진행 · 음성) · 작업 · 산출물(문서 + 검토메모) · 알림
- 운영: 사용자(이름 · 역할) · 감사로그 · 설정(키 · 폴더 ID)

## 3. 회사별로 바꿀 파일

| 파일 | 바꿀 것 |
|---|---|
| `apps-script/Schema.gs` | `TABS`(탭 · 열 · 숫자 열 · 허용값), `AGENT_WRITE`(에이전트별 쓰기 탭), `NO_CLEAR_TABS`, `SEED_USERS`, 시드 규칙. **새 열은 맨 끝에** |
| `migration/normalize.mjs`, `verify.mjs` | 그 회사 엑셀의 시트 · 열에 맞게 **새로 쓴다**(`lib.mjs`의 파서는 재사용) |
| `agents/workspace/CLAUDE.md` | 회사 · 업무 설명, 에이전트 표, 숫자 규칙, 안전 규칙, 빠른 길(digest) 표 |
| `agents/workspace/.claude/agents/*.md` | 서브에이전트 정의. 이름은 영문 소문자-하이픈, `tools`는 최소(`Bash`, 문서를 쓰면 `Write`), 도메인 규칙과 제품 소개를 그 회사 것으로. 서버 쓰기 권한 이름(`--as`)은 `AGENT_WRITE` 키와 같아야 한다 |
| `agents/workspace/tools/sheet.mjs` | 범용 `query`/`agg`/`append`/`update`는 그대로. **`digest`는 그 회사의 자주 묻는 현황**(KPI)으로 다시 쓴다. 날짜 · 합계는 코드로 |
| `agents/workspace/.claude/settings.json` | 허용: `Bash(node tools/sheet.mjs *)`, `Edit(./out/**)`. 거부: 키 파일 읽기 등. **파일 규칙은 `Edit(...)`만 인식**(`Write(...)`는 경고) |
| `agents/workspace/.claude/skills/gana-docx/` | `brand.json`(색 · 글꼴), `build.mjs`의 `LINT`(내부 번호 접두어 `CU|CO|…`를 그 회사 ID 접두어로) |
| `agents/worker/config.json`, `lib.mjs` | 작업 폴더 경로, 진행 문구 사전(`AGENT_LABEL` · `TAB_OBJ`), 프롬프트(이전 대화 · 답변 형식 · 빠른 길) |
| `agents/worker/tts.mjs` | 음성 공급자(`providers`) 추가 · `config.json`의 `tts.provider` 변경 |
| `docs/app.js`, `app.css`, `config.js` | `TABS`, 오늘 챙길 일 구역 정의(`sections()`), 문구, 색, 웹 앱 주소 |
| `agents/install-worker.mjs`, `admin.mjs` | launchd 라벨(`org.<조직>.<이름>-worker`), 경로, Pages 주소 |
| `운영안내.md` → `docs/guide.html` | 이름 · 주소 · 숫자 · 절차 |

회사 이름이 남아 있는지 `grep -rn "가나\|gana\|uengine" --exclude-dir=node_modules --exclude-dir=data . | head`로 찾는다.

## 4. 새 회사에서 되풀이할 때 쉬운 길

1. 저장소를 템플릿으로 복제(`gh repo create <조직>/<이름> --public --template …` 또는 복사 후 새 git).
2. 위 3번 표의 파일을 순서대로 바꾼다. 서버 → 이관 → 에이전트 → 앱 → 워커 순서를 지키면 각 단계가 앞 단계 위에서 시험된다.
3. **바꾼 만큼 시험을 새로 만든다**: 정답을 아는 질문 5개 이상(`bench-cases.json`, 정답은 시트에서 직접 계산해 만든다)으로 `bench.mjs`를 돌려 속도와 정확도를 함께 본다.

## 5. 에이전트 구성의 이유 (바꿀 때 알아 둘 것)

- 에이전트가 시트를 **도구 하나**로만 다루게 하는 이유: 권한(Bash 한 줄만 허용)과 감사(서버가 모두 기록)와 계산(숫자는 코드)을 한 곳에서 지키기 위해.
- 오케스트레이터 → 서브에이전트 호출은 **1분 넘게** 걸린다. 자주 묻는 질문은 `digest`로 팀장이 직접 답하게 하고, 변경 · 문서 · 복합 질문에만 서브에이전트를 쓴다(가나소프트 측정: 156초 → 33초).
- 문서 양식 스킬은 내용(JSON 명세)과 양식(코드)을 분리하고, 고객용 본문과 검토 메모를 분리한다. 본문에 내부 번호가 들어가면 코드가 만들지 않는다.
- 워커는 질문을 **서버가 원자적으로 접수**(`poll`)해서 중복 처리를 막고, 시작할 때 처리 중이던 질문을 접수로 되돌려 재시작에 안전하다.
