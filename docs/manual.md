# herdr-orchestra 운영 매뉴얼

Herdr에서 최상위 오케스트레이터 한 명에게 계획·검증·병합을 맡긴다.
Codex, OpenCode, Claude Code 중 가용한 도구를 고른다. 역할은 작업마다 정한다. 아래 명령은 이 저장소의 메인 체크아웃과 macOS·Linux 셸을 기준으로 한다.

## 1. 언제 멀티 에이전트를 쓰는가

- 독립 작업의 예상 시간을 더하고 가장 긴 작업 시간을 뺀다. 이 값이 병렬로 줄일 수 있는 시간의 상한이다.
- 여기서 기동·폴더 신뢰 대기·인계·충돌 처리·추가 검증 시간을 뺀다. 여유가 남을 때만 병렬로 구현한다.
- 20분과 15분짜리 작업은 조율에 15분 이상 들면 혼자 구현한다.
- 한 파일 수정, 불명확한 계약, 순서가 고정된 작업은 혼자 처리한다. 독립 리뷰 요건은 그대로 지킨다.
- PR마다 총 경과 시간, 대기 시간, 재시도, 토큰 수, 두 번째 리뷰어만 찾은 결함을 기록한다. 비슷한 단독 작업과 비교한다. 토큰 수를 모르면 전달한 바이트를 따로 기록한다.
- PR #1의 절차 문서에서는 중복을 뺀 유효 지적이 10건이었다. PR #2의 코드 이동에서는 두 리뷰어가 같은 검사를 반복하고 low 2건을 찾았다. 검사는 공유하고 실패 가설은 나눈다.

## 2. 준비

Herdr 데스크톱 앱과 hc, Git, Node 18 이상, 사용할 에이전트 CLI, GitHub CLI를 준비한다.
npm 패키지 `herchestra`는 아직 배포되지 않았다. 지금은 Herdr 터미널에서 Git으로 설치한다. 이미 복제했다면 저장소 루트에서 설치 스크립트만 실행한다.
```sh
git clone https://github.com/wlsdn020416/herdr-orchestra
cd herdr-orchestra
./install.sh
```
Windows는 `git clone` 이후 `./install.sh` 대신 `.\install.ps1`을 실행한다는 점만 다르다. npm 배포 후에는 `npx herchestra install`로도 설치할 수 있다.

메인 체크아웃에서 환경을 점검한다.
```sh
export PATH="$HOME/.herdr-orchestra/bin:$PATH"
echo "$HC_TERMINAL_ID"
orch doctor
gh auth status
orch tier
```
터미널 ID가 비면 Herdr 안에서 다시 시작한다. hc 연결, 승인 설정, OpenCode 상태 플러그인을 확인한다.
`orch`가 PATH에 없으면 `node "$HOME/.herdr-orchestra/bin/orch.mjs" doctor`처럼 호출한다.

계정에서 쓸 수 있는 모델을 고른다. 다음 예시는 사용자 설정에 Codex 모델 하나를 고정하고 추론 노력만 바꾼다.
```sh
orch tier set codex small gpt-6.3-astra --effort low
orch tier set codex medium gpt-6.3-astra --effort medium
orch tier set codex large gpt-6.3-astra --effort high
orch tier
```
OpenCode는 `--tier`로 선택한 단계에 모델이 없으면 기본 모델을 쓴다.
`opencode models`에서 모델 ID를 확인하고 `orch tier set opencode medium <provider/model>`의 자리표시자를 실제 ID로 바꿔 실행한다. small과 large도 같은 방식으로 설정하고 `orch tier`로 확인한다.
저장소의 `orch.config.json`이 사용자 설정에 우선한다. `--model`은 단계별 모델보다 우선한다.
기계적 수정은 small, 일반 구현은 medium, 잠금·권한·설계는 large로 시작한다.
새 worktree마다 신뢰 창을 확인한다. 에이전트는 경로와 중단 상태를 알린다. 소유자가 직접 경로를 확인하고 승인 여부를 결정한다.

## 3. 한 작업(PR) 사이클

### 작업 브랜치와 계약

큰 작업 하나를 PR 하나로 묶는다. 변경이 없는 메인 체크아웃에서 먼저 작업 브랜치를 만든다.
```sh
git status --short
git switch main && git pull --ff-only
git switch -c test/program-resolution main
ROOT=$(git rev-parse --show-toplevel)
mkdir -p "$ROOT/.orchestra/reports"
```
1. 독립된 조각 2~4개에 이름, 도구, 단계, 허용 파일, 검사, 담당자를 배정한다. 구현에 참여하지 않을 리뷰어도 정한다.
2. 함수마다 제공 파일, 이름, 입력, 반환값, 실패 동작, 소비자를 양쪽 지시에 적는다. 중복·누락을 없앤다.
3. 예를 들어 `bin/lib/util.mjs`가 `resolveProgram(name) → { prefix, batch }`를 제공한다. `spawn.mjs`와 `tier.mjs`가 소비한다. 각 호출 경로를 검사한다.
4. 공용 함수가 없으면 먼저 구현하고 작업 브랜치에 합친다. 그 커밋에서 소비자 작업을 시작한다.
5. 진입점 `bin/orch.mjs`의 원본 삭제와 import 연결은 통합 담당 한 명에게만 맡긴다. 파일을 공유하면 순차 실행한다.

### 작업 지시와 대기

여섯 칸을 채운다. 작업자는 자기 브랜치에 커밋하고 지시 끝에 붙은 명령으로 한 번 보고한다.
`목표 | 허용 파일 | 제공·소비 심벌 | 금지 변경 | 합격 예시 | 검사`
```sh
orch spawn codex resolver --worktree --tier medium '경로 해석 회귀 테스트 추가 후 커밋 | tests/resolve.test.mjs | util.mjs의 resolveProgram(name) 소비 | 구현 변경 금지 | Unix에서 foo는 prefix가 ["foo"], batch가 false | node --test tests/resolve.test.mjs'
orch spawn opencode tiers --worktree --tier medium '모델 조회 회귀 테스트 추가 후 커밋 | tests/tier-models.test.mjs | tier.mjs의 cmdTier가 resolveProgram을 쓰는 경로 소비 | 실계정·사용자 설정 변경 금지 | 임시 환경에서 가짜 opencode models 목록 밖 ID 거부 | node --test tests/tier-models.test.mjs'
orch wait done
```
- 종료 3이면 차단·QUESTION·STUCK부터 처리한다. 종료 2이면 `orch status --brief`와 `orch read tiers --lines 30`으로 원인을 확인한다.
- 종료 0에도 보고 없이 멈춘 터미널이 섞일 수 있다. `orch status --json`에서 `report`가 null이면 보고 여부를 확인한다. 보고가 있으면 `report.path` 파일을 열어 헤더의 `terminal`과 `head`를 작업자 터미널 ID와 해당 worktree의 HEAD에 각각 대조한다.
- 계약이 빠졌으면 한 번에 답한다. 예를 들어 `orch send tiers "임시 HOME만 사용하고 검사 후 다시 보고해."` 다음에 `orch wait done tiers`로 새 보고를 기다린다.

### 브랜치 검증과 통합
```sh
orch status --brief
orch diff resolver --brief
orch diff tiers --brief
orch diff resolver -- tests/resolve.test.mjs
git -C "${ROOT}-wt-resolver" status --short
git -C "${ROOT}-wt-tiers" status --short
(cd "${ROOT}-wt-resolver" && node --test tests/resolve.test.mjs)
(cd "${ROOT}-wt-tiers" && node --test tests/tier-models.test.mjs)
```
허용 파일, 미커밋 변경, 계약, 반례를 대조한다. 필요하면 `orch diff tiers --full`로 패치를 확인한다.
새 모듈은 export를 직접 호출한다. 진입점 연결 후에는 기존 CLI 예시도 실행한다.
검토가 끝난 브랜치만 하나씩 합친다. 매번 결과를 보고 다음 명령을 실행한다.
```sh
orch merge resolver --check "node --test"
orch merge tiers --check "node --test"
```
충돌하면 자동으로 병합이 중단된다. 담당자에게 최신 작업 브랜치 위에서 충돌을 풀도록 요청하고 다시 검증한다.
`--check` 실패 시 병합 커밋은 이미 생겼다. 다음 병합을 멈추고 HEAD와 변경을 확인한 뒤 수정하거나 안내된 복구 절차를 따른다.

### 최종 증거와 PR

깨끗한 통합 HEAD에서 `node scripts/verify.mjs --base main`을 실행한다. 실패하면 고치고 새 HEAD에서 다시 검사한다.
`.orchestra/verify/<HEAD SHA>.md`의 요약과 같은 이름의 JSON 경로를 PR 본문에 적는다.
리뷰어는 HEAD·공통 조상·패치 해시·OS·Node·검사 목록을 대조한다. 일치하면 의심한 사례만 재현한다.
SHA나 환경이 달라지면 다시 검사한다. skipped는 사유를 적고 필수 검사 누락을 해소한다.

push와 PR 게시 권한을 확인한다. 아래 양식을 복사한 뒤 편집기로 열어 요약, 변경점, 실제 검사 결과와 미검증 항목을 채운다.
```sh
cp .github/pull_request_template.md "$ROOT/.orchestra/pr.md"
${EDITOR:-vi} "$ROOT/.orchestra/pr.md"
git push -u origin HEAD
gh pr create --base main --title 'test(orch): 실행 경로와 모델 조회 회귀 검사 추가' --body-file "$ROOT/.orchestra/pr.md"
PR=$(gh pr view --json number --jq .number)
SHA=$(git rev-parse HEAD)
```
### 독립 리뷰와 섀도 모드

[결정 0001의 섀도 모드 집계](decisions/0001-review-tiers-and-evidence.md#섀도-모드-집계)에서 전환 날짜와 감사 순서를 확인한다.
[기여 규칙](../CONTRIBUTING.md#리뷰-등급과-섀도-모드)에 따라 리뷰 전에 PR 본문에 가장 높은 등급과 근거 한 문장을 적는다. 이견이 있으면 오케스트레이터가 확정할 때까지 높은 등급을 적용한다.

| 등급 | 판정 기준 |
|---|---|
| R0 | 일반 산문 문단에서 단어·기호·줄바꿈을 유지하고 공백만 정리한 20줄 이하의 변경입니다. 코드, 목록, 들여쓰기, 스크립트, 서식 영향이 불분명한 변경은 제외합니다. |
| R1 | 실행 코드·명령·규칙을 건드리지 않고 사용자와 에이전트의 동작도 그대로인 변경만 해당합니다. 이 조건을 만족하는 설명 보완, 오탈자 수정, 위치·참조 정정, 기존 검사를 약화하지 않는 테스트 추가가 예입니다. 동작이 같은 이유를 PR에 한 문장으로 씁니다. |
| R2 | 명령·인자·인용 방식, 파일 경로·삭제 범위, 허용·거부·승인 규칙, 병합·보고·릴리스 순서, 설치 대상, CI, 실행 동작을 한 줄이라도 바꾸거나 영향을 설명할 수 없으면 해당합니다. 동작이 같아도 순수 리팩터링이나 코드 이동 등 실행 코드를 바꾸는 변경은 R2입니다. 동작 변경이 있고 300줄 이상 또는 6개 파일 이상인 변경도 해당합니다. |

- 섀도 모드에서는 모든 PR에 오케스트레이터를 제외한 비작성자 두 명 이상을 유지한다.
- R0·R1은 리뷰 전에 PR 본문에 변경 유형(산문·설명, 오탈자, 위치·참조 정정, 테스트 추가, 공백 정리)과 한 명만 남길 경우 선택할 리뷰어를 적는다.
- R0·R1 리뷰 후 PR 본문에 다른 리뷰어만 찾은 유효 high·medium 지적을 누락으로 기록하고 건수(없으면 0건), 예상 대기 시간 절감분과 반복한 검사를 적는다.
- 오케스트레이터는 집계표에 R0·R1 PR 순서대로 권장 등급, 변경 유형, 남길 리뷰어, high·medium 누락 건수를 기록한다. 메모에는 예상 대기 시간 절감분과 반복한 검사를 적는다.
- R0·R1 합계 5건을 기록한 뒤 전환 날짜를 남긴다. 누락이 나온 유형과 R2는 계속 두 명 이상을 둔다.
- 전환한 유형은 필수 검사와 CI 통과를 전제로 R0은 리뷰 생략, R1은 독립 리뷰 한 명을 적용한다. R0·R1 합산 매 다섯 번째는 두 명으로 감사한다. 전환 후에도 집계표에 순서대로 기록하고 감사 결과를 메모에 남긴다.
- 전환 후 R1 한 명 자리에만 오케스트레이터를 셀 수 있다. 구현·수정·수동 충돌 해결에 참여하지 않고 작업자와 다른 모델이어야 한다.
  다른 리뷰를 읽기 전에 SHA, 깨질 계약, 구체적 실패 입력, 확인 방법·결과, 미검증 범위를 기록한다. 검사 실행만으로는 부족하다.

두 명 이상의 독립 리뷰는 `orch review`로 시작한다. 아래 예시는 구현에 참여하지 않은 새 세션 두 개를 쓴다.
각 명령의 결과를 확인하고 다음 명령을 실행한다. 시작 출력의 `head`가 검증한 SHA와 같은지 확인한다.
```sh
RID="pr-$PR-$(git rev-parse --short=8 HEAD)"
orch review main...HEAD --agents codex,opencode --id "$RID" --focus "경로 해석과 테스트 격리 검토. 검증 증거는 $ROOT/.orchestra/verify/$SHA.json"
orch wait done "$RID-codex" "$RID-opencode"
orch review list
```
리뷰어는 고정된 패치를 검토하고 다른 리뷰어의 파일을 열지 않는다. 각자 지정된 JSON 파일에만 지적을 쓴다.
Claude 읽기 전용 리뷰어는 `$ROOT/.orchestra/reports/` 아래에서만 Write 도구로 파일을 만들고 Write 또는 Edit로 수정한다. 셸로 파일을 쓰지 않는다.
사전 허용된 `gh pr view`, `gh pr diff`, `gh pr checks`, `gh pr comment`(새 댓글), `gh pr review <n> --comment`, `npm pack --dry-run --ignore-scripts`는 파이프 없이 하나씩 실행한다. `gh pr review`의 `--approve`, `--request-changes`와 `gh pr comment`의 `--edit-last`, `--delete-last`는 허용되지 않는다.

모두 보고할 때까지 판정을 공개하지 않는다. 두 결과 파일을 확인한 뒤 `orch review collect "$RID"`를 실행한다.
`no result`는 미완료로 처리한다. `.orchestra/reviews/$RID/report.md`에서 공통 지적과 개별 지적 순으로 재현한다. 줄이 가까워도 다른 문제면 따로 다룬다.

수집 후 각 리뷰어에게 자기 결과를 PR 리뷰로 게시하도록 요청한다(`orch send`). PR 번호와 ROOT를 실제 값으로 전달한다.
리뷰어는 리뷰 본문을 `$ROOT/.orchestra/reports/` 아래에 직접 만든 파일로 쓴다. 첫 줄은 `[reviewer/<에이전트>-<모델>]`, 지적은 `- high: 파일:줄 문제와 수정안` 형식으로 한 줄씩 쓴다.
작성자는 지적별 수정 커밋이나 미수정 사유를 한 파일에 적어 한 댓글로 답한다.
```sh
# 리뷰어가 실행 (파일 이름은 리뷰어가 정한다)
gh pr review "$PR" --comment --body-file "$ROOT/.orchestra/reports/<리뷰어가 만든 파일>.md"
# 작성자가 실행
gh pr comment "$PR" --body-file "$ROOT/.orchestra/reports/<답글 파일>.md"
```
통합 결과를 한 번에 올리려면 오케스트레이터가 `report.md`를 그대로 올려도 된다: `gh pr comment "$PR" --body-file "$ROOT/.orchestra/reviews/$RID/report.md"`. 이때도 리뷰어별 판정은 각 리뷰어가 따로 남긴다.
high는 반드시 고친다. medium은 고치거나 미수정 사유에 오케스트레이터의 동의를 받는다.
수정 후 push하면 `SHA=$(git rev-parse HEAD)`로 갱신하고 증거를 다시 만든다. 새 리비전의 독립 리뷰에는 새 ID를 쓴다.
high와 medium은 해당 리뷰어에게 변경 범위와 답변을 보내 다시 확인하게 한다. 리뷰어는 `확인함` 또는 남은 문제를 적는다. low만 남으면 재검토를 요청하지 않는다.

### 스쿼시 병합과 정리

최종 PR HEAD와 검증한 SHA가 같은지 확인한다. `.orchestra/reports/merge.md` 첫 줄에 실제 확인 결과를 다음 형식으로 적는다.
`[orchestrator/<에이전트>] 병합 조건 충족: CI 전체 통과, 독립 리뷰 <실제 인원>/<필요 인원>명, high <수정 및 리뷰어 확인 결과>, medium <수정 또는 미수정 사유 동의 결과>`
병합 권한을 위임받은 오케스트레이터만 조건 확인 댓글을 남기고 병합한다.
```sh
gh pr view "$PR" --json headRefOid
gh pr checks "$PR" --watch
gh pr comment "$PR" --body-file "$ROOT/.orchestra/reports/merge.md"
gh pr merge "$PR" --squash --match-head-commit "$SHA"
git switch main && git pull --ff-only
orch cleanup resolver tiers
```
정리하면 작업자와 깨끗한 worktree가 사라지고 브랜치가 남는다. 리뷰어도 재사용이 끝나면 `orch cleanup "$RID-codex" "$RID-opencode"`로 정리한다.

## 4. 토큰 절약 규칙

- `orch status --brief`로 작업자별 상태·최신 보고 요약·짧은 브랜치 SHA를 한 줄씩 읽는다.
- `orch diff <name> --brief`로 커밋된 파일별 상태와 추가·삭제 줄 수, 합계와 HEAD SHA를 확인한다. `orch diff <name>`의 기본 출력은 커밋 목록과 변경 통계(`--stat`)다.
- `orch diff <name> -- <path>`로 필요한 파일의 패치만 연다. 계약 경계·권한·예상 밖 파일·설명과 다른 부분부터 확인한다.
- 성공 로그, 보고 원문과 복사본, 이미 검토한 전체 diff를 반복해서 읽지 않는다. 실패 구간과 새 커밋만 추가로 읽는다.
- DONE에는 결과와 미검증 범위, QUESTION에는 막힌 계약과 추천안, STUCK에는 실패한 검사와 재현 경로를 받는다.
- 긴 지시는 `--task-file`로 전달해도 전문이 입력된다. 공통 규칙은 자동으로 붙는 지시에 맡긴다.
- 독립성이 유지되면 리뷰어와 토의자를 재사용한다. 예를 들어 `orch send "$RID-codex" "PR $PR의 $SHA에서 앞선 high 반례만 재검증하고 보고해."`로 보낸다.
- 메인 체크아웃에서 확장한 `"$ROOT/.orchestra/…"` 절대 경로를 준다. 작업자에게 전체 대화를 다시 읽히지 않는다.

## 5. 토의 진행법

1. 메인 체크아웃에서 `ROOT=$(git rev-parse --show-toplevel)`과 `mkdir -p "$ROOT/.orchestra/discussion"`을 실행한다. `context.md`에 결정할 질문, 측정값, 제약, 관련 파일만 적는다.
2. 토의자 두 명에게 서로의 제안을 보여 주지 않고 같은 질문을 준다. 구현과 커밋은 금지한다.
```sh
TOPIC="$ROOT/.orchestra/discussion/context.md 읽기. 한국어 180줄 이내. 아이디어 10~20개, 리뷰 병목, 토큰 비용, 병렬화 경계, 우선순위 5개와 성공 지표, 예상 이견 2~3개 순으로 작성 후 보고."
orch spawn codex think-a --readonly --tier large "$TOPIC 결과 파일은 $ROOT/.orchestra/reports/think-a-r1.md"
orch spawn opencode think-b --readonly --tier large "$TOPIC 결과 파일은 $ROOT/.orchestra/reports/think-b-r1.md"
orch wait done
```
3. 합의점은 닫는다. 이견만 `disputes.md`에 요약한다. 이견이 없으면 2차를 생략한다.
4. `orch send think-a "$ROOT/.orchestra/discussion/disputes.md의 쟁점별 반례와 양보 조건만 30줄 이내로 보고해."`를 보낸다. think-b에도 보내고 `orch wait done think-a think-b`로 기다린다.
5. 오케스트레이터가 결정한다. `.orchestra/discussion/decision.md`에 날짜, 참여자, 근거, 채택안, 기각 이유, 보류 항목, 재평가 기준을 남긴다.

## 6. 인수인계

컨텍스트가 약 10% 남으면 새 배정을 멈춘다. `.orchestra/handoff.md`에 목표·권한 범위, 브랜치·SHA, PR, 작업자·터미널, 확정 계약, 미해결 질문, 최신 증거 경로, 다음 한 단계를 쓴다.
기존 오케스트레이터의 지시를 중단한다. Herdr의 새 터미널에서 같은 메인 체크아웃으로 이동해 새 최상위 세션을 시작한다.
```sh
codex "$(git rev-parse --show-toplevel)/.orchestra/handoff.md를 읽고 최상위 오케스트레이터로 이어가. 먼저 실제 상태와 대조해."
```
`--orchestrator`는 별도 worktree의 하위 담당자를 만든다. 인계에는 쓰지 않는다.
새 세션은 `git status -sb`, `git rev-parse HEAD`, `orch status --json`과 최신 보고를 대조한다. 기존 보고가 이전 터미널로 갈 수 있으니 새 보고 대상 ID를 작업자에게 알린다.

## 7. 알려진 함정과 대처

| 증상 | 대처 |
|---|---|
| 좁은 창에서 작업자 pane이 보이지 않음 | 분할되지 않은 탭에서 창 너비가 160열 미만으로 측정되면 `--tab auto`(기본값)와 `--tab new` 모두 작업자를 숨김 상태로 시작한다. `--tab here`는 숨김으로 바꾸지 않고 오류로 끝난다. `orch spawn` 결과 JSON의 `warning`을 확인하고 `orch read <name>`으로 화면을 읽는다. |
| worktree에서 상대 경로가 없음 | 작업 지시 끝의 `Orchestrator checkout` 경로를 기준으로 `.orchestra/` 파일을 읽는다. |
| Claude `--readonly`에서 승인 요청이 뜸 | `orch read <name>`으로 요청을 확인하고 소유자에게 알린다. Codex와 OpenCode의 읽기 전용은 권고 수준이다. |
| OpenCode 모델 경고가 뜸 | 요청한 모델과 화면 표시가 다르거나 모델을 확인할 수 없으면 `orch spawn` 결과 JSON의 `warning`에 표시된다. 세션에서 실제 모델을 확인하고 요청값과 다르면 기록한 뒤 리뷰 독립성을 다시 판단한다. |
| 로컬 통과 뒤 CI 실패 | shellcheck와 Windows 결과까지 기다린다. 새 커밋마다 CI를 다시 확인한 뒤 준비 완료를 알린다. |
| 같은 위치에 import를 추가해 충돌 | 통합 담당자만 해당 위치를 고친다. 이미 갈라졌으면 한 브랜치씩 갱신하고 다시 검사한다. |

## 8. 한 장 체크리스트

- [ ] 단독 대비 예상 절감 시간과 독립 검토의 목적을 적었다.
- [ ] Herdr, doctor, 실제 모델, 신뢰 창을 확인했다.
- [ ] 작업 브랜치에서 파일 소유자와 함수별 제공자·소비자, 진입점 담당자를 정했다.
- [ ] 여섯 칸 지시와 절대 경로를 보냈다. 최신 보고와 커밋을 대조했다.
- [ ] 브랜치별 반례를 검사했다. 하나씩 합치고 통합 HEAD의 증거를 남겼다.
- [ ] 결정 0001의 등급, 섀도·감사 순서, 독립 리뷰 인원을 확인했다.
- [ ] high·medium 처리와 리뷰어 재확인, low 일괄 답변과 최종 SHA의 CI 통과를 확인했다.
- [ ] 병합 조건을 게시하고 스쿼시 병합했다. 사용이 끝난 작업자를 정리했다.
- [ ] 시간·토큰·고유 결함을 기록했다. 이어갈 일이 있으면 인수인계 파일을 갱신했다.
