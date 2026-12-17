# 기여 규칙

이 저장소의 브랜치, 커밋, PR, 병합 규칙입니다. 사람과 에이전트(Claude Code, Codex, OpenCode) 모두 따릅니다.

## 작업 단위

- 큰 작업 하나가 PR 하나입니다. 예: 모듈화, 새 명령 추가, 설치 스크립트 개편.
- 작업 브랜치는 `main`에서 만들고, 끝나면 `main`으로 PR을 엽니다.
- `main`에 직접 커밋하거나 push하지 않습니다.

## 브랜치

```
<type>/<짧은-영문-설명>
```

- 예: `refactor/modularize`, `feat/pr-command`, `docs/conventions`
- `type`은 아래 커밋 타입과 같습니다.
- orch 작업자 브랜치는 orch가 만드는 `orch/<name>`을 그대로 씁니다. 작업 브랜치 안에서만 쓰고 PR 대상으로 쓰지 않습니다.

## orch로 작업하는 순서

`orch merge`는 메인 체크아웃이 작업자가 시작한 브랜치에 있어야 병합합니다. 그래서 작업 브랜치를 먼저 체크아웃한 뒤 작업자를 띄웁니다.

1. 오케스트레이터가 메인 체크아웃에서 작업 브랜치를 만들고 체크아웃합니다: `git switch -c <type>/<name> main`
2. 그 상태에서 `orch spawn ... --worktree`로 작업자를 띄웁니다. 작업자 브랜치 `orch/<name>`은 작업 브랜치에서 갈라집니다.
3. 작업자는 자기 worktree의 `orch/<name>`에 커밋합니다.
4. 오케스트레이터가 확인과 리뷰를 마친 브랜치를 `orch merge <name> --check "<검사>"`로 작업 브랜치에 하나씩 합칩니다.
5. 작업 브랜치를 push하고 `main`으로 PR을 엽니다.

## 커밋 메시지

```
<type>(<scope>): <한글 요약>

<본문: 무엇을, 왜 바꿨는지 (선택)>
```

| type | 쓰는 경우 |
|---|---|
| `feat` | 새 기능, 새 명령이나 옵션 |
| `fix` | 버그 수정 |
| `refactor` | 동작 변화 없는 구조 변경 |
| `test` | 테스트 추가, 수정 |
| `docs` | README, 스킬, 문서 |
| `ci` | GitHub Actions, CI 설정 |
| `chore` | 릴리스, 버전, 설정 등 그 밖의 작업 |

`scope`는 선택입니다. 쓴다면 아래 중 하나입니다.

| scope | 범위 |
|---|---|
| `orch` | `bin/` |
| `skills` | `skills/`, `commands/` |
| `install` | `install.sh`, `install.ps1` |
| `opencode` | `opencode-plugin/` |
| `docs` | README, CHANGELOG, 그 밖의 문서 |

요약 규칙:

- 한글로, 50자 이내로 씁니다. 마침표를 찍지 않습니다.
- 명사형으로 끝나는 짧은 형태로 씁니다. 예: `상태 관리를 lib/state.mjs로 분리`
- 명령, 파일, 옵션 이름은 원래 표기대로 씁니다.

예:

```
refactor(orch): 상태 관리를 lib/state.mjs로 분리
fix(install): bin 하위 폴더 복사 누락 수정
docs: 커밋·PR 컨벤션 추가
chore: 0.8.0 릴리스
```

## PR

- **제목은 커밋 메시지 형식을 따릅니다.** 스쿼시 머지에서 PR 제목이 `main`의 커밋 메시지가 됩니다.
- 본문은 `.github/pull_request_template.md` 양식을 채웁니다. 요약, 변경 사항, 검증 결과는 반드시 씁니다.
- 검증 칸에는 실제로 실행한 명령과 결과를 적습니다. 실행하지 않은 항목은 체크하지 않습니다.

## 역할

| 역할 | 하는 일 |
|---|---|
| 오케스트레이터 | 작업을 나누고 PR을 엽니다. 리뷰 결과를 판단하고, 병합 조건을 확인해 PR을 병합합니다. |
| 작업자 | 맡은 범위를 구현하고 자기 `orch/<name>` 브랜치에 커밋합니다. 리뷰 코멘트에 답하고 고칩니다. |
| 리뷰어 | 그 코드를 만들지 않은 에이전트입니다. 읽기 전용으로 리뷰하고 PR에 코멘트를 남깁니다. |

## 코드 리뷰와 소통

에이전트끼리는 PR 코멘트로 소통합니다. 대화가 PR에 남아 나중에 다시 볼 수 있습니다.

- 모든 에이전트가 같은 GitHub 계정을 씁니다. GitHub는 본인 PR의 승인(Approve)과 변경 요청을 막으므로 **코멘트 리뷰**로 남깁니다.
- 코멘트 첫 줄에 `[역할/에이전트]` 태그를 붙입니다. 예: `[reviewer/codex]`, `[worker/opencode]`, `[orchestrator/claude]`
- 리뷰어는 지적마다 심각도를 붙입니다: `high`(병합 전 반드시 수정), `medium`(수정 권장), `low`(제안).
- 지적은 리뷰 본문에 한 줄씩, `- <심각도>: <파일>:<줄> <문제와 고칠 방법>` 형식으로 씁니다. 인라인 코멘트는 쓰지 않아도 됩니다.
- 작업자나 오케스트레이터는 각 지적에 `수정함: <커밋>` 또는 `수정 안 함: <이유>`로 답합니다.
- 리뷰어가 다시 확인하고 `확인함` 또는 남은 문제를 적습니다.
- 오케스트레이터가 의견이 갈린 지적을 최종 판단하고, 그 결정을 코멘트로 남깁니다.

본문은 파일로 써서 `--body-file`로 넘깁니다. `--body "..."`에 백틱이나 `$`가 들어가면 셸이 명령으로 실행합니다.

```sh
# 리뷰어: 리뷰 남기기
gh pr review <번호> --comment --body-file .orchestra/reports/review-body.md

# 작업자: 답하기
gh pr comment <번호> --body-file .orchestra/reports/reply-body.md
```

```text
[reviewer/codex]
- high: bin/lib/state.mjs:42 잠금 없이 상태를 저장합니다. updateState()를 쓰세요.
- low: README.md:10 오타
```

## 병합

- **스쿼시 머지만 씁니다.** 저장소 설정에서 일반 병합과 리베이스 병합은 꺼져 있습니다.
- **병합은 오케스트레이터가 합니다.** 아래 조건을 모두 확인한 뒤 `gh pr merge <번호> --squash`로 병합합니다.
  1. CI가 모두 통과했습니다.
  2. 만들지 않은 리뷰어 두 명 이상이 리뷰 코멘트를 남겼습니다.
  3. `high` 지적이 모두 수정되었고, 리뷰어가 `확인함`으로 답했습니다.
  4. `medium` 지적은 수정되었거나, 수정하지 않는 이유에 오케스트레이터가 동의했습니다.
- 병합 직전 오케스트레이터는 확인 결과를 `[orchestrator/<에이전트>] 병합 조건 충족: ...` 코멘트로 남깁니다.
- 스쿼시 커밋 제목은 PR 제목, 본문은 PR 본문입니다.
- 작업 브랜치 안에서 orch 작업자 브랜치를 합칠 때는 `orch merge`(`--no-ff`)를 씁니다. 이 커밋들은 스쿼시 머지 때 하나로 합쳐집니다.

## 릴리스

릴리스도 PR로 합니다. 태그는 병합된 `main` 커밋에 붙입니다.

1. `main`에서 `chore/release-X.Y.Z` 브랜치를 만듭니다.
2. `.claude-plugin/plugin.json`의 `version`과 `bin/lib/constants.mjs`의 `VERSION`을 올리고 `CHANGELOG.md`에 절을 추가합니다.
3. `chore: X.Y.Z 릴리스` 제목으로 PR을 열고, 위 병합 조건대로 스쿼시 머지합니다.
4. `git switch main && git pull`로 병합된 커밋을 받은 뒤 `git tag vX.Y.Z && git push origin vX.Y.Z`로 태그만 push합니다.

## 병합 전 확인

로컬에서 모두 통과해야 합니다.

```sh
node --check bin/orch.mjs     # bin/lib/*.mjs도 하나씩 검사
node --test
sh tests/install.test.sh
claude plugin validate .     # Claude Code가 설치된 경우
```

`node scripts/verify.mjs`: 위 검사를 한 번에 돌리고 증거를 남깁니다.
CI(`.github/workflows/ci.yml`)는 PR마다 ubuntu와 windows, Node 20과 24에서 `node --check`와 `node --test`를 돌립니다. `sh tests/install.test.sh`와 shellcheck는 ubuntu에서만 돌립니다. `claude plugin validate .`는 CI가 돌리지 않으므로 로컬에서 확인합니다.
