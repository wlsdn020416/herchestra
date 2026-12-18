<div align="center">

# <img src="docs/banner.gif" alt="herchestra" width="960">

**Herdr에서 Claude Code, Codex, OpenCode에 작업을 나눠 맡기고 결과를 검토해 병합하세요.**

[![CI](https://github.com/wlsdn020416/herchestra/actions/workflows/ci.yml/badge.svg)](https://github.com/wlsdn020416/herchestra/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/tag/wlsdn020416/herchestra?label=version&color=7c3aed)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)

[빠른 시작](#빠른-시작) · [CLI](#herchestra-cli) · [운영 매뉴얼](docs/manual.md) · [English](README.en.md)

</div>

- 세 에이전트 중 하나가 작업을 나누고 작업별로 에이전트와 모델 단계를 고릅니다.
- 작업자마다 별도 Git 브랜치와 worktree를 만들어 동시에 작업합니다.
- Herdr 창에서 진행 상황과 작업자 보고를 확인하고 파일별 변경을 검토합니다.
- 작성에 참여하지 않은 에이전트에게 리뷰를 맡기고 브랜치를 하나씩 병합한 뒤 테스트합니다.

## Git으로 설치

Herdr 데스크톱 앱(`herdr-app`과 `hc`), Git, Node.js 18 이상, 사용할 에이전트 CLI가 필요합니다. Herdr를 먼저 열어 두세요.

**Windows (PowerShell)**

```powershell
git clone https://github.com/wlsdn020416/herchestra; if ($LASTEXITCODE -eq 0) { .\herchestra\install.ps1 }
```

**macOS / Linux**

```sh
git clone https://github.com/wlsdn020416/herchestra && sh herchestra/install.sh
```

이미 복제했다면 저장소 루트에서 `node bin/herchestra.mjs install`을 실행하세요. 설치 프로그램은 CLI, 스킬, OpenCode 상태 플러그인과 테마를 복사합니다. `claude`가 있으면 Claude Code 플러그인도 등록합니다.

## 빠른 시작

실행 중인 에이전트를 다시 시작하세요. Herdr 터미널에서 작업할 Git 저장소로 이동한 뒤 Claude Code를 열고 입력하세요.

```text
/herchestra:orchestrate 로그인 API에 토큰 갱신 기능을 추가하고 테스트와 문서를 업데이트해 줘
```

오케스트레이터가 `doctor`로 환경을 점검하고 작업자별 담당 파일과 검증 방법을 제안합니다. 계획을 승인하면 작업자를 시작합니다.

## 슬래시 명령과 스킬

| Claude Code | 하는 일 |
|---|---|
| `/herchestra:orchestrate <목표>` | 작업을 나누고 승인 후 실행 |
| `/herchestra:review main...HEAD` | 현재 브랜치의 변경을 독립적으로 리뷰 |
| `/herchestra:status` | 작업자별 상태와 최근 보고 확인 |
| `/herchestra:cleanup` | 확인 후 작업자를 종료하고 깨끗한 worktree 정리 |

세 에이전트 모두에게 자연어로 요청할 수 있습니다. [orchestrate](skills/orchestrate/SKILL.md)는 작업 분배부터 검증과 병합까지, [herdr-app](skills/herdr-app/SKILL.md)은 창 분할과 메시지 전송을 다룹니다.

## herchestra CLI

`$HOME/.herchestra/bin`을 `PATH`에 추가하면 `herchestra`와 별칭 `orch`를 쓸 수 있습니다. 경로를 추가하지 않았다면 `herchestra` 대신 `node "$HOME/.herchestra/bin/herchestra.mjs"`를 쓰세요.

| 명령 | 하는 일 |
|---|---|
| `herchestra doctor` | Herdr 연결, 에이전트, 승인 설정 점검 |
| `herchestra tier` | 단계별 모델, 추론 강도, 설정 출처 확인 |
| `herchestra spawn <agent> <name> --worktree "<task>"` | 별도 브랜치와 worktree에서 작업 시작 |
| `herchestra wait done` | 새 보고를 기다리다가 작업이 막히거나 질문이 오면 반환 |
| `herchestra status --brief` | 작업자별 상태와 보고 요약 확인 |
| `herchestra diff <name> --brief` | 커밋된 파일별 변경량과 HEAD 확인 |
| `herchestra merge <name> --check "node --test"` | 병합 직후 테스트 실행 |
| `herchestra cleanup <name>` | 작업자와 깨끗한 worktree를 정리하고 브랜치는 보존 |

[전체 명령과 옵션](docs/manual.md#9-cli-명령과-옵션) · `herchestra help`

## 역할 프리셋

`claude`와 `codex`는 `--role`을 지원합니다. `herchestra roles`로 설치 상태를 확인하세요.

| 역할 | 담당 작업 |
|---|---|
| `orchestrator` | 계획 수립, 작업 분배, 검증과 병합 |
| `worker` | 지정한 범위의 구현과 커밋 |
| `frontend` | UI, 레이아웃과 접근성 개선 |
| `reviewer` | 변경에서 재현 가능한 결함 찾기 (읽기 전용) |
| `tester` | 테스트 작성과 실행, 실패 원인 보고 |
| `docs` | 저장소의 언어별 문서 작성과 동기화 |
| `researcher` | 코드와 문서에서 근거 조사 (읽기 전용) |
| `security` | 권한, 비밀 정보 노출, 명령 주입 점검 (읽기 전용) |

```sh
herchestra spawn codex docs --worktree --role docs --tier small "README.md의 오탈자를 고치고 커밋해 줘"
```

Claude Code에서는 역할을 직접 호출할 수도 있습니다.

```text
@"herchestra:tester (agent)" 토큰이 만료된 경우의 테스트를 추가해 줘
```

## 독립 리뷰

작성에 참여하지 않은 서로 다른 에이전트를 두 개 이상 고르세요. 모두 시작 시점에 고정한 같은 패치를 검토합니다.

```sh
herchestra review main...HEAD --agents claude,codex --id auth
herchestra wait done
herchestra status --brief
```

두 리뷰어가 모두 `DONE`을 보고하면 `herchestra review collect auth`를 실행하세요. `.orchestra/reviews/auth/report.md`에서 공통 지적과 개별 지적을 확인합니다. `no result`는 리뷰 미완료를 뜻합니다.

## Herdr 테마

![사이드바에 지휘자가 보이는 Herdr 레이아웃](herdr/preview.png)

지휘자의 동작이 에이전트 상태를 보여 줍니다. 설치 후에도 현재 레이아웃은 유지됩니다.

```sh
herchestra theme on
herchestra theme status
herchestra theme off
```

`on`은 레이아웃을 전환하고 기존 맞춤 아이콘을 유지합니다. `off`는 테마가 추가한 아이콘 중 변경되지 않은 것만 제거합니다. 테마가 활성 상태면 이전 레이아웃으로 돌아가며 기록이 없으면 `main`을 씁니다.

## 안전장치

- 폴더 신뢰와 권한 승인 요청은 경로와 내용을 확인한 뒤 직접 결정하세요.
- `--readonly`는 Claude Code에서 도구 권한으로 제한합니다. Codex와 OpenCode에서는 작업 지시로만 전달합니다. 강제가 필요하면 `--require-enforced`를 함께 쓰세요.
- 작업자 worktree에는 기본적으로 push 차단 훅을 설치합니다. 설치 경고를 확인하세요. 훅은 우회할 수 있습니다.
- 충돌이 발생하면 병합을 자동으로 중단합니다. 병합 후 검사가 실패해도 커밋은 남습니다. 복구 명령을 실행하기 전에 변경을 확인하세요.

## 개발

```sh
node --test
sh tests/install.test.sh
claude plugin validate .
```

Claude Code가 설치된 경우에만 마지막 명령을 실행하세요. PR 검증 절차는 [기여 규칙](CONTRIBUTING.md)을 따릅니다.

## 출처와 고지

스킬 내용은 Herdr 데스크톱 앱과 herdr-core(둘 다 Apache License 2.0)의 내장 매뉴얼(`herdr-app --skill`, `hc --skill`)을 참고하고, 직접 시험한 결과를 더해 새로 작성했습니다.

> 이 저장소는 개인이 만든 **비공식** 프로젝트입니다. Herdr, Anthropic(Claude Code), OpenAI(Codex), OpenCode의 공식 프로젝트가 아니며, 이들과 제휴하거나 보증받은 관계가 없습니다. 각 이름과 상표는 해당 소유자에게 있습니다.

<div align="center">

[MIT License](LICENSE) · Made with Claude Code, Codex & OpenCode

</div>
