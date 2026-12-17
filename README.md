# herdr-orchestra

Herdr 데스크톱 앱(herdr-app + herdr-core의 `hc`) 안에서 Claude Code, Codex, OpenCode를 띄우고 작업을 나눠 맡기는 스킬 모음입니다.

- `herdr-app` 스킬: pane, 탭 조작, 에이전트 실행, 메시지 보내기, 화면 읽기
- `orchestrate` 스킬: 작업 분해, worktree 격리, 작업자 실행, 보고 대기, 검증, 병합, 정리

역할은 고정하지 않습니다. 어떤 에이전트든 어떤 작업이든 맡을 수 있습니다.

> 이 저장소는 개인이 만든 비공식 프로젝트입니다. Herdr, Anthropic(Claude Code), OpenAI(Codex), OpenCode의 공식 프로젝트가 아니며, 이들과 제휴하거나 보증받은 관계가 없습니다. 각 이름과 상표는 해당 소유자에게 있습니다.

## 필요한 것

- Herdr 데스크톱 앱 (herdr-core 포함). 이전 Herdr TUI(`herdr` CLI)와는 다른 프로그램입니다.
- 쓸 에이전트: Claude Code, Codex, OpenCode 중 필요한 것
- 각 에이전트는 Herdr 안의 pane에서 실행해야 합니다 (`HC_TERMINAL_ID`가 설정된 상태)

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

Claude Code만 쓸 때는 저장소를 받지 않고 이렇게 설치해도 됩니다.

```sh
claude plugin marketplace add wlsdn020416/herdr-orchestra
claude plugin install herdr-orchestra@herdr-orchestra
```

플러그인 스킬은 `herdr-orchestra:herdr-app`, `herdr-orchestra:orchestrate` 이름으로 보입니다.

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
- OpenCode: hc가 작업 상태를 알지 못합니다. 작업이 끝나면 `hc send`로 보고하게 해야 합니다. 보고에 보낸 쪽 태그가 붙지 않으므로 `[이름]`을 앞에 붙이게 합니다.
- 셸 pane에 `hc send`로 명령을 보내면 `<hc>` 태그가 붙어 실행되지 않습니다. 프로그램은 `hc run`으로 띄웁니다.

테스트 환경: Windows 10, Herdr core 0.1.21, Codex 0.178, OpenCode 1.19.6.

## 출처

스킬 내용은 Herdr 데스크톱 앱과 herdr-core(둘 다 Apache License 2.0)의 내장 매뉴얼(`herdr-app --skill`, `hc --skill`)을 참고하고, 직접 시험한 결과를 더해 새로 작성했습니다. 설치된 버전의 정확한 사용법은 위 두 명령으로 확인하세요.

## 라이선스

[MIT](LICENSE)
