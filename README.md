# herdr-orchestra

Herdr 데스크톱 앱(herdr-app + herdr-core의 `hc`) 안에서 Claude Code, Codex, OpenCode를 띄우고 작업을 나눠 맡기는 스킬 모음입니다.

- `herdr-app` 스킬: pane, 탭 조작, 에이전트 실행, 메시지 보내기, 화면 읽기
- `orchestrate` 스킬: 작업 분해, worktree 격리, 작업자 실행, 보고 대기, 검증, 병합, 정리
- `orch` 보조 명령: 작업자 실행, 상태 확인, 메시지, 정리를 한 줄로 처리 (Node, 의존성 없음)

역할과 모델은 고정하지 않습니다. 어떤 에이전트든 어떤 작업이든 맡을 수 있고, 에이전트마다 모델을 골라 쓸 수 있습니다.

> 이 저장소는 개인이 만든 비공식 프로젝트입니다. Herdr, Anthropic(Claude Code), OpenAI(Codex), OpenCode의 공식 프로젝트가 아니며, 이들과 제휴하거나 보증받은 관계가 없습니다. 각 이름과 상표는 해당 소유자에게 있습니다.

## 필요한 것

- Herdr 데스크톱 앱 (herdr-core 포함). 이전 Herdr TUI(`herdr` CLI)와는 다른 프로그램입니다.
- 쓸 에이전트: Claude Code, Codex, OpenCode 중 필요한 것
- 각 에이전트는 Herdr 안의 pane에서 실행해야 합니다 (`HC_TERMINAL_ID`가 설정된 상태)
- `orch`를 쓰려면 Node 18 이상

## 설치

저장소를 받은 뒤 설치 스크립트를 실행합니다.

```powershell
# Windows
git clone https://github.com/wlsdn020416/herdr-orchestra
cd herdr-orchestra
.\install.ps1                # 스킬만 설치
.\install.ps1 -FullAccess    # 스킬 + Codex/OpenCode 승인 없이 실행
```

```sh
# macOS / Linux
git clone https://github.com/wlsdn020416/herdr-orchestra
cd herdr-orchestra
./install.sh
./install.sh --full-access
```

스크립트가 하는 일:

| 대상 | 위치 | 방법 |
|---|---|---|
| Claude Code | 플러그인 `herdr-orchestra` | `claude plugin marketplace add` + `claude plugin install` |
| Codex | `~/.codex/skills/` | 스킬 폴더 복사 |
| OpenCode | `~/.config/opencode/skills/` | 스킬 폴더 복사 |
| OpenCode 상태 플러그인 | `~/.config/opencode/plugin/` | `opencode-plugin/orch-status.js` 복사 |
| orch | `~/.herdr-orchestra/bin/` | 파일 복사 (PATH는 바꾸지 않음) |

Claude Code만 쓸 때는 저장소를 받지 않고 이렇게 설치해도 됩니다.

```sh
claude plugin marketplace add wlsdn020416/herdr-orchestra
claude plugin install herdr-orchestra@herdr-orchestra
```

플러그인 스킬은 `herdr-orchestra:herdr-app`, `herdr-orchestra:orchestrate` 이름으로 보입니다. 이 방법으로는 `orch`가 설치되지 않으므로, `orch`가 필요하면 설치 스크립트를 실행하세요.

## orch 사용법

오케스트레이터 에이전트가 쓰는 명령이지만, 사람이 Herdr 터미널에서 직접 써도 됩니다. 작업할 저장소 폴더에서 실행합니다.

```sh
node ~/.herdr-orchestra/bin/orch.mjs doctor      # 환경 점검
node ~/.herdr-orchestra/bin/orch.mjs spawn opencode api-auth --worktree --model opencode/claude-sonnet-5-5 "src/auth 에 토큰 갱신 추가. src/auth 와 tests/auth 만 수정. npm test 통과하면 완료."
node ~/.herdr-orchestra/bin/orch.mjs status
node ~/.herdr-orchestra/bin/orch.mjs wait any
node ~/.herdr-orchestra/bin/orch.mjs cleanup --all
```

| 명령 | 하는 일 |
|---|---|
| `spawn <agent> <name> [옵션] <작업>` | 작업자를 화면에 띄우고 첫 작업 + 보고 규칙 전달. `--worktree`, `--tier`, `--model`, `--branch`, `--tab`, `--hidden`, `--task-file`, `--allow-push`, `--readonly` |
| `status` | 작업자, 터미널, 상태, 브랜치 |
| `send <name> <텍스트>` | 메시지 보내기 (Codex가 Enter를 놓치면 다시 누름) |
| `read <name>` | 작업자 화면 읽기 |
| `wait any\|all` | 자식 작업자의 소식이나 보고 기다리기 |
| `diff <name> [--full]` | 작업자 브랜치의 커밋과 변경 사항 |
| `merge <name> [--check "<cmd>"]` | 작업자 브랜치를 `--no-ff`로 병합, 충돌 시 중단, 병합 후 검사 실행 |
| `models` | 에이전트와 단계별 모델, 설정 위치 |
| `cleanup <name...>\|--all` | 작업자 종료, 변경 없는 worktree 삭제(브랜치는 유지), orch 탭 닫기 |
| `doctor` | hc, Herdr 창, 설치된 에이전트, 승인 설정 점검 |

상태는 저장소의 `.orchestra/state.json`에 저장되고, 이 폴더는 git에서 자동으로 제외됩니다(`.git/info/exclude`).

`--worktree`로 만든 작업자 worktree에서는 `git push`가 막힙니다. 그 worktree에만 적용되는 `pre-push` 훅으로 막으며(git의 `extensions.worktreeConfig` 사용), `--allow-push`를 주면 풀립니다. `git push --no-verify`로는 여전히 우회할 수 있습니다. 프로젝트의 다른 훅(husky, lefthook, `.git/hooks`)은 그대로 실행됩니다.

리뷰·조사 작업자는 `--readonly`로 띄우면 파일을 고치지 말라는 규칙이 붙고, Claude 작업자는 읽기·검색·git 조회·`.orchestra/` 쓰기를 미리 허용받아 명령마다 멈추지 않습니다.

## 슬래시 명령

Claude Code에 플러그인을 설치하면 쓸 수 있습니다.

| 명령 | 하는 일 |
|---|---|
| `/herdr-orchestra:orchestrate <goal>` | `orch doctor` 실행, 작업자(에이전트, 모델, worktree) 계획, 사용자 확인 후 실행 |
| `/herdr-orchestra:status` | `orch status`를 실행하고 작업자마다 한 줄로 요약 |
| `/herdr-orchestra:cleanup` | `orch status`를 보여주고 `orch cleanup --all` 전에 확인한 뒤, 삭제된 것과 남은 브랜치 보고 |

## 모델 선택

에이전트(작업 도구)와 모델은 따로 고릅니다.

| 에이전트 | 쓸 수 있는 모델 | `--model` 예시 |
|---|---|---|
| OpenCode | Claude, GPT, Gemini, DeepSeek, GLM 등 여러 제공자 (`opencode models`로 확인) | `opencode/claude-sonnet-5-5` |
| Codex | OpenAI 모델 (다른 제공자는 Codex 설정이 있을 때만) | `gpt-6.2-sol` |
| Claude Code | Claude 모델 | `sonnet` |

실제로 쓸 수 있는 모델은 각 계정과 요금제에 따라 다릅니다.

### 작업 크기에 따른 모델 단계 (`--tier`)

작업 크기에 따라 `orch spawn ... --tier small|medium|large`로 모델을 고를 수 있습니다. `--model`을 함께 주면 `--model`이 우선합니다. `orch models`로 에이전트와 단계별 현재 설정을 확인합니다.

설정 파일은 `~/.herdr-orchestra/config.json`(사용자)과 저장소 루트의 `orch.config.json`(저장소)이며, 저장소 설정이 우선합니다.

```json
{ "tiers": { "opencode": { "small": "opencode/deepseek-v4.1-flash", "medium": "opencode/claude-sonnet-5-5", "large": "opencode/claude-opus-5-5" },
             "codex": { "large": { "model": "gpt-6.2-sol", "effort": "high" } } } }
```

기본값: Claude는 small/medium/large에 haiku/sonnet/opus, Codex는 추론 강도 low/medium/high, OpenCode는 설정할 때까지 자체 기본값을 씁니다.

## 전체 허용 옵션 (-FullAccess / --full-access)

기존 설정 파일을 `*.bak-<시각>`으로 백업한 뒤 다음을 적용합니다.

- Codex `~/.codex/config.toml`: `approval_policy = "never"`, `sandbox_mode = "danger-full-access"`
- OpenCode `~/.config/opencode/opencode.jsonc`: `"permission": "allow"` (OpenCode 1.x 형식)

이 상태의 작업자는 아무것도 묻지 않고 모든 파일을 고치고 `git push`도 할 수 있습니다. 작업 지시서에 적은 범위가 유일한 제한입니다. OpenCode 2.x는 형식이 달라서 `"permissions": [{ "action": "*", "resource": "*", "effect": "allow" }]`로 직접 바꿔야 합니다.

## 업데이트

```sh
git pull
./install.sh                              # 또는 .\install.ps1
claude plugin update herdr-orchestra@herdr-orchestra
```

`plugin.json`의 `version`을 올려야 Claude Code가 새 버전으로 인식합니다.

## 알려진 동작

- Codex: 실행할 때 넘긴 첫 작업은 바로 제출되지만, 나중에 `hc send`로 보낸 메시지는 Enter가 따로 필요할 때가 있습니다 (`hc keys <t> enter`).
- OpenCode: 설치 스크립트가 `opencode-plugin/orch-status.js`를 `~/.config/opencode/plugin/`에 복사합니다. 이 플러그인이 있으면 hc가 OpenCode 상태를 working/done/blocked로 보고, `hc wait`와 `orch wait all`이 OpenCode에도 동작합니다. 설치 후 OpenCode를 다시 시작하세요.
- 셸 pane에 `hc send`로 명령을 보내면 `<hc>` 태그가 붙어 실행되지 않습니다. 프로그램은 `hc run`으로 띄웁니다.
- Windows에서 npm으로 설치한 에이전트(`opencode.cmd` 등)는 줄바꿈이 든 인자를 받지 못합니다. `orch`는 배치 파일이 실행하는 `.exe`를 찾아 직접 실행합니다.
- Codex는 아직 신뢰하지 않은 저장소에서 폴더 신뢰 확인 창을 띄우고 멈춥니다. `orch spawn`이 이 경우 경고를 출력합니다.

테스트 환경: Windows 10, herdr-core (hc) 0.1.23, Codex 0.178, OpenCode 1.19.6, Node 26.

## 테스트

```sh
node --test tests/
sh tests/install.test.sh
```

GitHub Actions에서 ubuntu와 windows로 CI가 돌아갑니다.

## 출처

스킬 내용은 Herdr 데스크톱 앱과 herdr-core(둘 다 Apache License 2.0)의 내장 매뉴얼(`herdr-app --skill`, `hc --skill`)을 참고하고, 직접 시험한 결과를 더해 새로 작성했습니다. 설치된 버전의 정확한 사용법은 위 두 명령으로 확인하세요.

## 라이선스

[MIT](LICENSE)
