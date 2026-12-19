# herchestra 운영 매뉴얼

Herdr에서 최상위 오케스트레이터 한 명에게 계획·검증·병합을 맡긴다.
Codex, OpenCode, Claude Code 중 가용한 도구를 고른다. 역할은 작업마다 정한다. 아래 명령은 이 저장소의 메인 체크아웃과 macOS·Linux 셸을 기준으로 한다.

## 1. 언제 멀티 에이전트를 쓰는가

- 독립 작업의 예상 시간을 더하고 가장 긴 작업 시간을 뺀다. 이 값이 병렬로 줄일 수 있는 시간의 상한이다.
- 여기서 기동·폴더 신뢰 대기·인계·충돌 처리·추가 검증 시간을 뺀다. 여유가 남을 때만 병렬로 구현한다.
- 20분과 15분짜리 작업은 조율에 15분 이상 들면 혼자 구현한다.
- 한 파일 수정, 불명확한 계약, 순서가 고정된 작업은 혼자 처리한다. 독립 리뷰 요건은 그대로 지킨다.
- PR마다 총 경과 시간, 대기 시간, 재시도, 토큰 수, 두 번째 리뷰어만 찾은 결함을 기록한다. 비슷한 단독 작업과 비교한다. 토큰 수를 모르면 전달한 바이트를 따로 기록한다.
- PR #11 병합 후 처음 열리는 세 PR은 작업자 검사·병합별 연결 검사·최종 검증의 실행 횟수와 소요 초를 단계별로 기록한다. 통합에서만 발견한 실패 건수도 PR의 작업 방식에 적는다.
- PR #1의 절차 문서에서는 중복을 뺀 유효 지적이 10건이었다. PR #2의 코드 이동에서는 두 리뷰어가 같은 검사를 반복하고 low 2건을 찾았다. 검사는 공유하고 실패 가설은 나눈다.

### 기록 예시: 단독 구현과 병렬 구현

| PR | 구현 작업자 | 개설부터 병합까지 | 리뷰 반영 수정 | 리뷰어별 단독 발견 결함(high·medium) |
|---|---|---|---|---|
| #7 | 1명 | 3시간 5분 58초 | 1회 | Sonnet 2건, GLM 0건 |
| #8 | 2명 병렬 | 16분 47초 | 1회 | Sonnet 0건, DeepSeek 0건 |

두 PR 모두 high는 없었다. #7의 설치 도움말 오류는 두 리뷰어가 모두 medium으로 지적했다.
#8의 diff 기본 출력 변경은 Sonnet이 medium, DeepSeek가 low로 지적해 같은 결함을 둘 다 찾은 것으로 셌다. 같은 기준으로 #7의 CHANGELOG 지적(Sonnet medium, GLM low)도 둘 다 찾은 것으로 셌다.
두 PR은 작업 규모와 대기 원인이 달랐고, #7에는 소유자가 작업을 일시 중단한 시간도 포함됐다.
이 기록만으로 어느 방식이 더 빠른지 판단하지 않았다. 전달 바이트는 토큰 수로 환산하지 않았다.

## 2. 준비

Herdr 데스크톱 앱과 hc, Git, Node 18 이상, 사용할 에이전트 CLI, GitHub CLI를 준비한다.
Herdr 터미널에서 npm으로 설치한다. 운영체제와 관계없이 같은 명령이고, 업데이트도 같은 명령으로 한다.
```sh
npx herchestra@latest install
```

메인 체크아웃에서 환경을 점검한다.
```sh
export PATH="$HOME/.herchestra/bin:$PATH"
echo "$HC_TERMINAL_ID"
herchestra doctor
gh auth status
herchestra tier
```
터미널 ID가 비면 Herdr 안에서 다시 시작한다. hc 연결, 승인 설정, OpenCode 상태 플러그인을 확인한다.
`herchestra`가 PATH에 없으면 `node "$HOME/.herchestra/bin/herchestra.mjs" doctor`처럼 호출한다.

계정에서 쓸 수 있는 모델을 고른다. 다음 예시는 Codex 기본 모델을 유지하고 사용자 설정에 추론 강도만 지정한다.
```sh
herchestra tier set codex small - --effort low
herchestra tier set codex medium - --effort medium
herchestra tier set codex large - --effort high
herchestra tier
```
OpenCode는 `--tier`로 선택한 단계에 모델이 없으면 기본 모델을 쓴다.
`opencode models`에서 모델 ID를 확인하고 `herchestra tier set opencode medium <provider/model>`의 자리표시자를 실제 ID로 바꿔 실행한다. small과 large도 같은 방식으로 설정하고 `herchestra tier`로 확인한다.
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
5. 진입점 `bin/herchestra.mjs`의 원본 삭제와 import 연결은 통합 담당 한 명에게만 맡긴다. 파일을 공유하면 순차 실행한다.

### 작업 지시와 대기

여섯 칸을 채운다. 합격 예시에 반례의 기대 결과를 쓰고 검사 칸에 관련 테스트를 지정한다.
작업자는 지정된 검사를 실행하고 자기 브랜치에 커밋한다. 지시 끝에 붙은 명령으로 결과를 한 번 보고한다. 작업자 단계의 전체 검증은 선택이다.
`목표 | 허용 파일 | 제공·소비 심벌 | 금지 변경 | 합격 예시 | 검사`
```sh
herchestra spawn codex resolver --worktree --tier medium '경로 해석 회귀 테스트 추가 후 커밋 | tests/resolve.test.mjs | util.mjs의 resolveProgram(name) 소비 | 구현 변경 금지 | Unix에서 foo는 prefix가 ["foo"], batch가 false | node --test tests/resolve.test.mjs'
herchestra spawn opencode tiers --worktree --tier medium '모델 조회 회귀 테스트 추가 후 커밋 | tests/tier-models.test.mjs | tier.mjs의 cmdTier가 resolveProgram을 쓰는 경로 소비 | 실계정·사용자 설정 변경 금지 | 임시 환경에서 가짜 opencode models 목록 밖 ID 거부 | node --test tests/tier-models.test.mjs'
herchestra wait done
```
- 종료 3이면 차단·QUESTION·STUCK부터 처리한다. 종료 2이면 `herchestra status --brief`와 `herchestra read tiers --lines 30`으로 원인을 확인한다.
- 종료 0에도 보고 없이 멈춘 터미널이 섞일 수 있다. `herchestra status --json`에서 `report`가 null이면 보고 여부를 확인한다. 보고가 있으면 `report.path` 파일을 열어 헤더의 `terminal`과 `head`를 작업자 터미널 ID와 해당 worktree의 HEAD에 각각 대조한다.
- 계약이 빠졌으면 한 번에 답한다. 예를 들어 `herchestra send tiers "임시 HOME만 사용하고 검사 후 다시 보고해."` 다음에 `herchestra wait done tiers`로 새 보고를 기다린다.

### 브랜치 검증과 통합
```sh
herchestra status --brief
herchestra diff resolver --brief
herchestra diff tiers --brief
herchestra diff resolver -- tests/resolve.test.mjs
git -C "${ROOT}-wt-resolver" status --short
git -C "${ROOT}-wt-tiers" status --short
```
허용 파일, 미커밋 변경, 계약, 반례를 대조한다. 필요하면 `herchestra diff tiers --full`로 패치를 확인한다.
새 모듈은 export를 직접 호출한다. 진입점 연결 후에는 기존 CLI 예시도 실행한다.
검토가 끝난 브랜치만 하나씩 합친다. 통합 담당자는 병합마다 연결 검사 결과를 확인한 뒤 다음 명령을 실행한다.
```sh
herchestra merge resolver --check "node --test tests/resolve.test.mjs"
herchestra merge tiers --check "node --test tests/resolve.test.mjs tests/tier-models.test.mjs"
```
충돌하면 자동으로 병합이 중단된다. 담당자에게 최신 작업 브랜치 위에서 충돌을 풀도록 요청하고 다시 검증한다.
`--check` 실패 시 병합 커밋은 이미 생겼다. 다음 병합을 멈추고 HEAD와 변경을 확인한 뒤 수정하거나 안내된 복구 절차를 따른다.

### 최종 증거와 PR

- 통합 담당자인 오케스트레이터 한 명이 매 push 직전의 마지막 편집과 검증을 맡는다.
- 마지막 변경을 커밋한다. 깨끗한 최종 통합 HEAD에서 `node scripts/verify.mjs --base main`을 실행한다. 단계마다 시간 제한이 있다(기본 syntax 60초, tests 900초, installer 600초, shellcheck 60초, plugin 120초). `--timeout <단계>=<초>`로 바꾸고(반복 가능) 초과하면 그 단계는 `timeout`(실패로 취급, 프로세스 트리 전체 종료, 증거에 `timedOut: true`)이다. `--skip <단계>`(반복 가능)는 그 단계를 `skipped`(`skipReason: "user"`)로 기록하고, 필수 단계(syntax, tests, installer)를 건너뛰면 증거는 남기되 종료 코드는 1이며 요약에 `skipped by user`로 표시된다. 시간 초과 때는 검사의 프로세스 그룹을 종료하는 최선 노력 방식이라, 스스로 새 프로세스 그룹을 만든 손자 프로세스나 부모가 먼저 끝난 Windows 자식은 남을 수 있다. 진행 상황은 stderr에 `[verify] <단계> ...` 와 `[verify] <단계> pass|fail|timeout <초>s`로 나온다. `--body <파일>`을 붙이면 실패한 검사가 없을 때(skipped 포함) PR 본문의 `## 검증` 또는 `## 검증 증거` 안에서 증거 JSON 경로와 요약(총 소요 시간 포함)을 채우고 템플릿의 HEAD SHA, mergeBase, patchHash, OS / Node 버전을 갱신한다. 이전 요약 블록과 증거 경로 필드만 바꾸고, 칸이 없으면 추가하며, 칸 안의 코드 블록이 닫히지 않았으면 검사 전에 실패한다.
- `.orchestra/verify/<HEAD SHA>.md`의 요약과 같은 이름의 JSON 경로를 PR 본문에 적는다. 작업자 JSON으로 대체하지 않는다.
- SHA나 환경이 바뀌면 전체 검사를 다시 실행하고 PR의 증거를 갱신한다. skipped는 사유를 적고 필수 검사 누락을 해소한다.
- 검사나 CI가 실패하면 다음 push와 병합을 멈춘다. PR의 실패 인계 칸에 한 줄로 남긴다. 개설 전에는 `.orchestra/handoff.md`에 쓴다. 중단 사유를 모르면 `미상`으로 쓴다.
  `담당자 | SHA | 첫 실패 검사 | 다음 행동 | 중단 사유`
- 수정 후 새 HEAD에서 전체 검사를 통과한 뒤 push한다. 이전 SHA의 증거를 쓰지 않는다.
- 리뷰어는 HEAD·공통 조상·패치 해시·OS·Node·검사 목록을 대조한다. 일치하면 의심한 사례만 재현한다.

PR을 만들기 전에 main을 브랜치에 병합해 충돌이 없는지 확인한다. 만든 뒤 `gh pr checks`에 테스트 항목이 없으면 `gh pr view --json mergeable,mergeStateStatus`로 충돌을 확인한다(충돌한 PR은 CI가 시작되지 않는다).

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
- R0·R1 합계 5건을 기록한 뒤 전환 날짜를 남긴다. PR #6~#8은 모두 R2라 세지 않는다. 누락이 나온 유형과 R2는 계속 두 명 이상을 둔다.
- 전환한 유형은 필수 검사와 CI 통과를 전제로 R0은 리뷰 생략, R1은 독립 리뷰 한 명을 적용한다. R0·R1 합산 매 다섯 번째는 두 명으로 감사한다. 전환 후에도 집계표에 순서대로 기록하고 감사 결과를 메모에 남긴다.
- 전환 후 R1 한 명 자리에만 오케스트레이터를 셀 수 있다. 구현·수정·수동 충돌 해결에 참여하지 않고 작업자와 다른 모델이어야 한다.
  다른 리뷰를 읽기 전에 SHA, 깨질 계약, 구체적 실패 입력, 확인 방법·결과, 미검증 범위를 기록한다. 검사 실행만으로는 부족하다.

첫 리뷰는 같은 검증 증거를 공유하고 독립적으로 진행한다. 한 명은 실환경 반례, 다른 한 명은 호환성과 실패 경로에 집중한다. 범위가 겹쳐도 된다.
두 명 이상의 독립 리뷰는 `herchestra review`로 시작한다. 아래 예시는 구현에 참여하지 않은 새 세션 두 개를 쓴다.
각 명령의 결과를 확인하고 다음 명령을 실행한다. 시작 출력의 `head`가 검증한 SHA와 같은지 확인한다.
```sh
RID="pr-$PR-$(git rev-parse --short=8 HEAD)"
herchestra review main...HEAD --agents codex,opencode --id "$RID" --focus "codex는 실환경 경로 해석 반례, opencode는 호환성과 실패 경로에 집중. 범위 중복 허용. 검증 증거는 $ROOT/.orchestra/verify/$SHA.json"
herchestra wait done
herchestra review list
```
리뷰어는 고정된 패치를 검토하고 다른 리뷰어의 파일을 열지 않는다. 각자 지정된 JSON 파일에만 지적을 쓴다.
Claude 읽기 전용 리뷰어는 `$ROOT/.orchestra/reports/` 아래에서만 Write 도구로 파일을 만들고 Write 또는 Edit로 수정한다. 셸로 파일을 쓰지 않는다.
PR 변경 사항은 `gh pr diff <번호>`로 확인한다. SHA와 환경이 모두 일치할 때만 검증 증거를 재사용한다.
사전 허용된 `gh pr list`, `gh pr view`, `gh pr diff`, `gh pr checks`, `gh pr comment`(새 댓글), `gh pr review <n> --comment`, `npm pack --dry-run --ignore-scripts`는 파이프 없이 하나씩 실행한다. `gh pr review`의 `--approve`, `--request-changes`와 `gh pr comment`의 `--edit-last`, `--delete-last`는 허용되지 않는다.

`herchestra status --brief`로 두 리뷰어의 보고를 확인한다. 모두 보고할 때까지 판정을 공개하지 않는다. 두 결과 파일을 확인한 뒤 `herchestra review collect "$RID"`를 실행한다.
`no result`는 미완료로 처리한다. `.orchestra/reviews/$RID/report.md`에서 공통 지적과 개별 지적을 확인한다. 3줄 이내 묶음은 탐색에만 쓴다.

수집 후 각 리뷰어에게 자기 결과를 PR 리뷰로 게시하도록 요청한다(`herchestra send`). PR 번호와 ROOT를 실제 값으로 전달한다.
리뷰어는 리뷰 본문을 `$ROOT/.orchestra/reports/` 아래에 직접 만든 파일로 쓴다. 첫 줄은 `[reviewer/<에이전트>-<모델>]`, 지적은 `- high: 파일:줄 문제와 수정안` 형식으로 한 줄씩 쓴다.
리뷰어별 판정을 남기고 통합 보고서 전문은 다시 게시하지 않는다.
```sh
gh pr review "$PR" --comment --body-file "$ROOT/.orchestra/reports/<리뷰어가 만든 파일>.md"
```

### 수정 답변과 재확인

- 작성자는 각 PR 리뷰에서 지적을 1부터 센다. 모든 지적의 `PR 리뷰 ID/순번`을 low까지 빠짐없이 한 번씩 답변에 붙인다.
- 실패 입력·결과·수정 방법이 모두 같을 때만 묶는다. 가장 높은 심각도를 적용한다.
- 결함마다 수정 커밋이나 미수정 사유를 한 번 적고 한 댓글로 답한다. 예를 들어 `PRR_…A/2, PRR_…B/1 (high) 수정함: abc1234`처럼 쓴다.
- high는 반드시 고친다. medium은 고치거나 미수정 사유에 오케스트레이터의 동의를 받는다.
```sh
# 작성자가 실행
gh pr comment "$PR" --body-file "$ROOT/.orchestra/reports/<답글 파일>.md"
```
수정 커밋 후 `PREV_SHA=$SHA`와 `SHA=$(git rev-parse HEAD)`로 두 SHA를 보관한다. 위 최종 검증을 거쳐 push하고 PR의 증거를 갱신한다.
오케스트레이터는 결정 0001에 따라 각 수정 diff의 등급을 정하고, R2이면 독립 리뷰어 두 명 모두가 새 리비전마다 새 리뷰 ID로 수정 diff를 검토하며, 그 외에는 직접 `high`나 `medium`을 낸 리뷰어만 재확인한다.
지적 범위를 넘어 실행 동작을 추가하거나 바꾼 수정은 R2다. 이때 `herchestra review`의 `--id`에 새 값을 쓴다.
CI와 재확인을 병행한다. 직접 high나 medium을 낸 각 리뷰어의 기존 세션에 이전·현재 SHA, 본인의 해당 지적, 반례, 새 증거 경로를 보낸다.
예시의 축약된 PR 리뷰 ID는 GitHub의 전체 노드 ID로 바꾸고 순번과 반례도 실제 값으로 바꾼다.
```sh
herchestra send "$RID-codex" "$PREV_SHA → $SHA | PRR_…A/2 high 실행 경로 해석 실패 | 공백이 있는 경로에서 foo 실행 | $ROOT/.orchestra/verify/$SHA.json"
```
리뷰어는 자기 지적에 대해 `확인함` 또는 남은 문제를 PR에 적는다.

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
herchestra cleanup resolver tiers
```
정리하면 작업자와 깨끗한 worktree가 사라진다. 커밋이 있는 브랜치는 남고, 작업자 커밋이 없는 브랜치는 함께 지운다. 리뷰어도 재사용이 끝나면 `herchestra cleanup "$RID-codex" "$RID-opencode"`로 정리한다.

## 4. 토큰 절약 규칙

- `herchestra status --brief`로 작업자별 상태·최신 보고 요약·짧은 브랜치 SHA를 한 줄씩 읽는다.
- `herchestra diff <name> --brief`로 커밋된 파일별 상태와 추가·삭제 줄 수, 합계와 HEAD SHA를 확인한다. `herchestra diff <name>`의 기본 출력은 커밋 목록과 변경 통계(`--stat`)다.
- `herchestra diff <name> -- <path>`로 필요한 파일의 패치만 연다. 계약 경계·권한·예상 밖 파일·설명과 다른 부분부터 확인한다.
- 성공 로그, 보고 원문과 복사본, 이미 검토한 전체 diff를 반복해서 읽지 않는다. 실패 구간과 새 커밋만 추가로 읽는다.
- DONE에는 결과와 미검증 범위, QUESTION에는 막힌 계약과 추천안, STUCK에는 실패한 검사와 재현 경로를 받는다.
- 긴 지시는 `--task-file`로 전달해도 전문이 입력된다. 공통 규칙은 자동으로 붙는 지시에 맡긴다.
- 독립성이 유지되면 기존 세션을 재사용한다. 리뷰어에게는 3절의 재확인 대상과 전달 항목을 적용한다.
- 메인 체크아웃에서 확장한 `"$ROOT/.orchestra/…"` 절대 경로를 준다. 작업자에게 전체 대화를 다시 읽히지 않는다.

## 5. 토의 진행법

1. 메인 체크아웃에서 `ROOT=$(git rev-parse --show-toplevel)`과 `mkdir -p "$ROOT/.orchestra/discussion"`을 실행한다. `context.md`에 결정할 질문, 측정값, 제약, 관련 파일만 적는다.
2. 토의자 두 명에게 서로의 제안을 보여 주지 않고 같은 질문을 준다. 구현과 커밋은 금지한다.
```sh
TOPIC="$ROOT/.orchestra/discussion/context.md 읽기. 한국어 180줄 이내. 아이디어 10~20개, 리뷰 병목, 토큰 비용, 병렬화 경계, 우선순위 5개와 성공 지표, 예상 이견 2~3개 순으로 작성 후 보고."
herchestra spawn codex think-a --readonly --tier large "$TOPIC 결과 파일은 $ROOT/.orchestra/reports/think-a-r1.md"
herchestra spawn opencode think-b --readonly --tier large "$TOPIC 결과 파일은 $ROOT/.orchestra/reports/think-b-r1.md"
herchestra wait done
```
3. 합의점은 닫는다. 이견만 `disputes.md`에 요약한다. 이견이 없으면 2차를 생략한다.
4. `herchestra send think-a "$ROOT/.orchestra/discussion/disputes.md의 쟁점별 반례와 양보 조건만 30줄 이내로 보고해."`를 보낸다. think-b에도 보내고 `herchestra wait done think-a think-b`로 기다린다.
5. 오케스트레이터가 결정한다. `.orchestra/discussion/decision.md`에 날짜, 참여자, 근거, 채택안, 기각 이유, 보류 항목, 재평가 기준을 남긴다.

## 6. 인수인계

컨텍스트가 약 10% 남으면 새 배정을 멈춘다. `.orchestra/handoff.md`에 목표·권한 범위, 브랜치·SHA, PR, 작업자·터미널, 확정 계약, 미해결 질문, 최신 증거 경로, 다음 한 단계를 쓴다.
기존 오케스트레이터의 지시를 중단한다. Herdr의 새 터미널에서 같은 메인 체크아웃으로 이동해 새 최상위 세션을 시작한다.
```sh
codex "$(git rev-parse --show-toplevel)/.orchestra/handoff.md를 읽고 최상위 오케스트레이터로 이어가. 먼저 실제 상태와 대조해."
```
`--orchestrator`는 별도 worktree의 하위 담당자를 만든다. 인계에는 쓰지 않는다.
새 세션은 `git status -sb`, `git rev-parse HEAD`, `herchestra status --json`과 최신 보고를 대조한다. 기존 보고가 이전 터미널로 갈 수 있으니 새 보고 대상 ID를 작업자에게 알린다.

## 7. 알려진 함정과 대처

| 증상 | 대처 |
|---|---|
| 좁은 창에서 작업자 pane이 보이지 않음 | 분할되지 않은 탭에서 창 너비가 160열 미만으로 측정되면 `--tab auto`(기본값)와 `--tab new` 모두 작업자를 숨김 상태로 시작한다. `--tab here`는 현재 탭을 찾으면 창 너비와 관계없이 그 탭을 쓴다. 이때 현재 탭을 찾지 못하면 오류가 난다. `herchestra spawn` 결과 JSON의 `warning`을 확인하고 `herchestra read <name>`으로 화면을 읽는다. |
| worktree에서 상대 경로가 없음 | 작업 지시 끝의 `Orchestrator checkout` 경로를 기준으로 `.orchestra/` 파일을 읽는다. |
| Claude `--readonly`에서 승인 요청이 뜸 | `herchestra read <name>`으로 요청을 확인하고 소유자에게 알린다. Codex와 OpenCode의 읽기 전용은 권고 수준이다. |
| OpenCode 모델 경고가 뜸 | 요청한 모델과 화면 표시가 다르거나 모델을 확인할 수 없으면 `herchestra spawn` 결과 JSON의 `warning`에 표시된다. 세션에서 실제 모델을 확인하고 요청값과 다르면 기록한 뒤 리뷰 독립성을 다시 판단한다. |
| 로컬 통과 뒤 CI 실패 | shellcheck와 Windows 결과까지 기다린다. 새 커밋마다 CI를 다시 확인한 뒤 준비 완료를 알린다. |
| 같은 위치에 import를 추가해 충돌 | 통합 담당자만 해당 위치를 고친다. 이미 갈라졌으면 한 브랜치씩 갱신하고 다시 검사한다. |

## 8. 한 장 체크리스트

- [ ] 단독 대비 예상 절감 시간과 독립 검토의 목적을 적었다.
- [ ] Herdr, doctor, 실제 모델, 신뢰 창을 확인했다.
- [ ] 작업 브랜치에서 파일 소유자와 함수별 제공자·소비자, 진입점 담당자를 정했다.
- [ ] 여섯 칸 지시와 절대 경로를 보냈다. 최신 보고와 커밋을 대조했다.
- [ ] 브랜치별 반례를 검사했다. 하나씩 합치고 통합 HEAD의 증거를 남겼다.
- [ ] 결정 0001의 등급, 섀도·감사 순서, 독립 리뷰 인원을 확인했다.
- [ ] 모든 지적 번호가 결함별 일괄 답변에 한 번씩 있다. high·medium 처리와 해당 리뷰어의 재확인, 최종 SHA의 CI 통과를 확인했다.
- [ ] 병합 조건을 게시하고 스쿼시 병합했다. 사용이 끝난 작업자를 정리했다.
- [ ] 시간·토큰·고유 결함을 기록했다. 이어갈 일이 있으면 인수인계 파일을 갱신했다.

## 9. CLI 명령과 옵션

아래 명령 앞에 `herchestra` 또는 `orch`를 붙인다. `<…>`는 실제 값으로 바꾸고 `[…]`는 선택 사항이다. `<agent>`는 `claude`, `codex`, `opencode` 중 하나다. 작업자 이름은 영문 소문자나 숫자로 시작하고 소문자, 숫자, `-`, `_`를 합쳐 32자까지 쓴다.

### 설치와 설정

| 명령 | 동작 |
|---|---|
| `help`, `--help`, `-h` | 사용법을 출력한다. |
| `version`, `--version` | CLI 버전을 출력한다. |
| `install [--skip-plugin] [--full-access]` | 운영체제에 맞는 설치 스크립트를 실행한다. `--skip-plugin`은 Claude Code 플러그인 등록을 건너뛴다. |
| `doctor` | hc, Herdr 창, 에이전트와 승인 설정, OpenCode 상태 플러그인을 점검한다. |
| `theme on\|off\|status` | 레이아웃과 악기 아이콘을 적용하거나 해제한다. `status`로 설치 및 활성 상태를 확인한다. |
| `roles [list] [--json]` | 역할별 용도와 Claude Code·Codex 설치본이 원본과 일치하는지 확인한다. |
| `models` | 에이전트별 모델과 설정 경로를 출력한다. |
| `tier` | 단계별 모델과 추론 강도, 적용한 설정의 출처를 출력한다. |
| `tier set <agent> <tier> <model> [--effort <값>] [--repo] [--no-check]` | 단계별 설정을 저장한다. |
| `tier unset <agent> <tier> [--repo]` | 지정한 범위의 설정을 지운다. |

npm으로 설치할 때는 `npx herchestra@latest install --full-access`처럼 옵션을 뒤에 붙인다(Windows 포함). `--full-access`는 기존 설정을 백업한 뒤 Codex의 승인 정책을 `never`, 샌드박스를 `danger-full-access`로 바꾸고 OpenCode의 `permission`을 `allow`로 설정한다. 객체 형태의 `permission`은 유지한다. 이 자동 변경은 OpenCode 1.x 형식만 대상이며, OpenCode 2.x는 `"permissions": [{ "action": "*", "resource": "*", "effect": "allow" }]`로 직접 바꿔야 한다. 승인 없이 파일을 변경할 수 있으므로 신뢰하는 환경에서만 쓴다.

Herdr 설정 폴더(`HERDR_APP_HOME` 또는 `~/.config/herdr-app`)가 없으면 Herdr를 열고 설치를 다시 실행한다. `theme on`은 기존 아이콘을 유지하고 변경 기록을 `~/.herchestra/theme.json`에 저장한다. `theme off`는 기록과 일치하는 아이콘만 제거한다. 현재 레이아웃이 `herchestra`일 때만 이전 레이아웃으로 돌아간다. 이전 레이아웃을 모르면 `main`을 쓴다.

| 단계 | Claude Code 기본 모델 | Codex 기본 추론 강도 | OpenCode |
|---|---|---|---|
| `small` | `haiku` | `low` | 기본 모델 |
| `medium` | `sonnet` | `medium` | 기본 모델 |
| `large` | `opus` | `high` | 기본 모델 |

- `tier set`과 `tier unset`은 기본적으로 `~/.herchestra/config.json`을 바꾼다. `--repo`를 붙이면 저장소 루트의 `orch.config.json`을 바꾼다. 같은 단계에서는 저장소 설정이 우선한다.
- 모델 값 `none`은 에이전트 자체 기본값을 선택한다. Codex에서 모델 값 `-`는 기본 모델을 유지하고 `--effort`만 설정한다. `--effort`는 Codex에서만 `low`, `medium`, `high`, `xhigh` 중 하나로 지정한다.
- OpenCode는 `opencode models` 목록에 없는 ID를 거부한다. 목록 조회가 실패하면 경고 후 저장한다. `--no-check`는 조회를 건너뛴다.

### 작업자 시작

`spawn <agent> <name> [옵션] <작업 내용>` 형식으로 쓴다. 옵션은 작업 내용 앞에 둔다.

| 옵션 | 동작 |
|---|---|
| `--cwd <dir>` | 작업 폴더를 지정한다. 기본값은 현재 폴더다. |
| `--takeover` | `--cwd`가 다른 작업자 A의 worktree이고 A가 아직 진행 중일 때, 새 작업자의 실행 준비가 끝난 뒤 A의 터미널을 닫고(worktree는 지우지 않음, 닫은 뒤 `hc ls`로 live가 아님을 다시 확인) 그 worktree를 이어받는다. A가 확실히 끝났을 때(done/idle/finished 또는 `hc ls`에 없음)만 플래그 없이 인수한다. `hc ls` 실패, 터미널 없는 A(예약·launch-unknown), 활성 다른 소유자의 A, 하위 오케스트레이터, 기록된 브랜치와 다른 체크아웃, 이미 다른 작업자가 가진 worktree는 `--takeover`가 있어도 거절한다. 기록 이전은 state 잠금 하나 안에서 한다. 기록이 이미 사라진 worktree는 인수할 수 없으니, 다른 작업자에게 넘길 거면 `cleanup` 전에 `spawn --cwd`로 인수한다. 새 작업자 기록이 A의 `worktree`를 가지고 `takenOverFrom: A`를 남기며, A 기록의 worktree는 비워 `cleanup A`가 worktree와 브랜치를 지우지 않는다. 출력 JSON에 `takeover: "A"`가 나온다. 그 뒤 `merge <새 이름>`이 그대로 동작한다. 진행 중인 A를 `--takeover` 없이 인수하려 하면 거절한다. |
| `--worktree` | `../<repo>-wt-<name>`에 worktree와 `orch/<name>` 브랜치를 만든다. |
| `--branch <branch>` | 새 worktree의 브랜치 이름을 바꾼다. |
| `--allow-push` | worktree에 push 차단 훅을 설치하지 않는다. 기본 훅도 `git push --no-verify`로 우회할 수 있다. |
| `--tier small\|medium\|large` | 모델 단계와 해당 단계의 추론 강도를 적용한다. |
| `--model <id>` | 단계별 모델을 덮어쓴다. 단계의 추론 강도는 유지한다. OpenCode는 `provider/model` 형식을 쓴다. |
| `--role <role>` | Claude Code나 Codex에 역할 하나를 적용한다. `reviewer`, `researcher`, `security`는 `--readonly`를 포함한다. |
| `--readonly` | 파일 쓰기를 메인 체크아웃의 `.orchestra/reports/`로 제한한다. Claude Code는 도구 권한으로 제한하고 Codex와 OpenCode에는 지시로 전달한다. |
| `--require-enforced` | 읽기 전용이 강제되지 않으면 작업자 예약 전에 거부한다. `--readonly`나 읽기 전용 역할과 함께 쓴다. |
| `--orchestrator` | 별도 worktree에서 하위 오케스트레이터를 시작한다. 한 단계까지만 허용하며 `--readonly`와 함께 쓸 수 없다. Claude Code와 Codex는 역할을 생략하면 `orchestrator`를 쓴다. |
| `--tab auto\|here\|new\|<id>` | `auto`는 현재 탭을 우선한다. 일반 작업자의 `new`는 `orch` 탭을 재사용하거나 만든다. 하위 오케스트레이터의 `auto`와 `new`는 전용 탭을 만든다. 좁은 창의 예외는 7절을 본다. `here`는 현재 탭, ID는 해당 탭을 지정한다. |
| `--hidden` | pane 없이 백그라운드에서 실행한다. |
| `--task-file <file>` | 명령줄의 작업 내용 대신 파일을 읽는다. |
| `--agent-arg <arg>` | 에이전트에 인자를 추가한다. 여러 번 쓸 수 있다. |
| `--no-footer` | 작업 지시 끝에 보고 절차를 붙이지 않는다. |

역할 원본은 [roles/](../roles/)에 있다. `node scripts/build-roles.mjs`가 Claude Code 에이전트와 Codex 프로필을 생성한다. 설치본이 없거나 원본과 다르면 경고와 함께 Claude Code에는 시스템 프롬프트 파일로, Codex에는 첫 메시지로 역할을 전달한다. Claude Code의 읽기 전용 역할은 `spawn`에서 항상 시스템 프롬프트 파일을 쓴다. Claude Code 세션에서 직접 호출한 읽기 전용 하위 에이전트는 Read, Grep, Glob만 쓴다.

시작 실패가 확실하면 새 worktree와 브랜치, 예약을 정리한다. 실행 여부가 불분명하면 자원을 유지하고 `launch-unknown`으로 기록한다. `hc ls --json --all`과 worktree 상태를 확인한 뒤 정리한다.

### 보고와 대기

| 명령 | 동작 |
|---|---|
| `report <name> <결과> <요약> [--to <terminal>] [--body-file <file>]` | `DONE`, `STUCK`, `QUESTION` 중 하나로 보고를 저장하고 상위 터미널에 알린다. |
| `status [--brief] [--json] [--any]` | 작업자와 최근 보고를 확인한다. `--brief`는 요약만 보여 준다. 보고 경로는 `--brief` 없이 `--json`으로 확인한다. |
| `send <name> <메시지>` | 작업자에게 메시지를 보낸다. spawn 후 60초 이내의 작업자에게 `hc send`가 실패하면 2초 간격으로 최대 30초 재시도한다. |
| `read <name> [--lines <N>]` | 작업자의 화면과 기록을 읽는다. 기본값은 60줄이다. |
| `wait done [<name>...] [--timeout <초>] [--json]` | 이름을 생략하면 아직 보고하지 않은 작업자를 기다린다. 이름을 지정하면 해당 작업자의 다음 보고를 기다린다. 기본값은 540초다. |
| `wait [any\|all] [--timeout <초>]` | 기본값 `any`는 작업자의 새 소식이나 나에게 온 메시지를 기다린다. `all`은 작업 중인 자식 터미널이 없을 때까지 기다린다. 기본값은 180초다. |

작업자에게 지시 끝의 보고 명령을 그대로 준다. `.orchestra/parent.json`에 상위 터미널이 있을 때만 `--to`를 생략할 수 있다. 긴 보고는 메인 체크아웃의 `.orchestra/reports/`에 저장하고 `--body-file`로 경로를 넘긴다. 보고 명령이 실패했을 때만 `hc send`로 요약을 보낸다.

보고는 메인 체크아웃의 `.orchestra/reports/<name>-<번호>.md`에 남는다. 작업자 이름을 재사용하면 터미널, 시간, 커밋을 대조한다. `wait done`의 종료 코드 2는 시간 초과, 3은 차단·`quota`·`STUCK`·`QUESTION`이다. 진행 중(`working`) 작업자는 시작 직후 한 번, 그 뒤 최대 30초에 한 번 화면 마지막 15줄을 읽어(읽기 5초 제한), 제공자의 사용 한도 소진 문구(`weekly usage limit reached`, `Go limit reached`, `You've hit your session limit`, `quota exceeded` 등 `QUOTA_PATTERNS`)가 있으면 `quota`로 보고하고 해당 줄을 detail에 넣는다(orchestrator 행은 이름 없이 기다릴 때도 제외). `quota`는 경고 신호일 뿐이다. 작업자 화면에 같은 문구가 우연히 남아 오탐일 수 있으니, `herchestra read <name>`으로 화면을 확인한 뒤에 다른 에이전트로 이관한다. `status`·`status --brief`도 같은 검사로(orchestrator 행 제외) status 칸에 `quota`를 보인다. 종료 코드 0이어도 `status --json`에서 실제 보고를 확인한다.

### 변경 검토와 정리

| 명령 | 동작 |
|---|---|
| `diff <name> [--full \| --brief [--json]] [-- <경로>...]` | 기본 출력은 커밋 목록과 통계다. `--full`이나 경로로 패치를 보고 `--brief`로 커밋된 변경량을 본다. |
| `review <범위> [--agents a,b] [--tier <단계>] [--id <id>] [--focus "<주제>"] [--hidden]` | 서로 다른 에이전트 두 개 이상으로 읽기 전용 리뷰를 시작한다. 기본값은 `claude,codex`다. |
| `review list` | 리뷰와 수집 가능한 결과 파일을 확인한다. |
| `review collect <id> [--json]` | `.orchestra/reviews/<id>/report.md`를 쓰고 요약 또는 그룹별 JSON을 출력한다. |
| `merge <name> [--check "<명령>"] [--message "<메시지>"]` | `--no-ff`로 병합하고 지정한 검사를 실행한다. 충돌하면 병합을 중단한다. 검사 실패 시 병합은 남고 `git reset --keep <before>` 복구 명령을 출력한다. POSIX에서는 `bash -o pipefail -c`로 실행하므로(bash가 없으면 경고를 내고 `sh`로 실행하며 pipefail을 보장하지 않는다) `a | tail`도 `a` 실패를 잡는다(Windows PowerShell은 파이프 종료 의미가 달라 그대로). 커밋 안 된 변경으로 거절할 때 경로를 최대 10개(초과 시 `... and N more`) 보여준다. |
| `cleanup <name...>\|--all [--any] [--keep-worktree] [--force]` | 터미널과 깨끗한 worktree를 정리하고 보고와 커밋이 있는 브랜치를 남긴다. 작업자 커밋이 없는 브랜치(HEAD가 시작 커밋과 같음)는 지운다. `--keep-worktree`는 대상 worktree를 보존한다. `--force`는 미커밋 변경도 지울 수 있다. |

- 리뷰 시작 시 두 커밋을 고정한다. `A...B`는 공통 조상부터 B까지, `A..B`는 두 끝 커밋 사이의 차이다. `--tier`를 생략하면 추가·삭제가 합계 300줄 미만일 때 `medium`, 그 외에는 `large`를 쓴다. 리뷰 ID는 매번 새로 쓴다.
- 병합하려면 원래 체크아웃이 작업자를 시작한 브랜치에 있어야 하고 추적 중인 파일에 변경이 없어야 한다. 다만 `.orchestra/` 아래 추적 파일이 스테이징되지 않은 채 바뀌었고 병합이 같은 경로를 건드리지 않으면 그 변경을 남긴 채 병합한다. 스테이징된 변경은 여전히 거절한다. 작업자 worktree는 깨끗하고 병합할 새 커밋이 있어야 한다.
- `status`와 `cleanup`은 기본적으로 현재 터미널이 소유하거나 소유자가 없거나 소유 터미널이 종료된 작업자를 대상으로 한다. `--any`를 붙이면 다른 실행 중인 터미널의 작업자도 포함한다.
