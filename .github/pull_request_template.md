<!-- 제목은 커밋 형식으로: <type>(<scope>): <한글 요약>. 스쿼시 머지 때 main의 커밋 메시지가 됩니다. -->

## 요약

<!-- 이 PR이 하는 일을 한두 문장으로 -->

## 변경 사항

-

## 리뷰 등급

- 권장 등급 (R0/R1/R2):
- 근거 한 문장 (R1은 동작이 같은 이유):

## 검증

<!-- 오케스트레이터는 push 전 깨끗한 최종 통합 HEAD에서 node scripts/verify.mjs를 실행하세요.
SHA나 환경이 바뀌면 다시 실행하세요. 작업자 JSON으로 대체하지 마세요.
실제로 실행한 것만 체크하고 각 검사 옆에 pass/fail/skipped와 사유를 적으세요. -->

- 증거 JSON 경로:
- 검증 요약:
- 검증한 HEAD SHA:
- mergeBase:
- patchHash:
- OS / Node 버전:
- 실패 시 인계 (해당 없으면 삭제): 담당자 | SHA | 첫 실패 검사 | 다음 행동 | 중단 사유 (모르면 미상)

- [ ] `node --check bin/herchestra.mjs`, `node --check bin/orch.mjs` 및 `bin/lib/*.mjs` 전체, `install.mjs`
- [ ] `node --test`
- [ ] `sh tests/install.test.sh`
- [ ] `claude plugin validate .`

## 확인

- [ ] 동작이 바뀌었다면 `tests/`에 테스트를 추가하거나 고쳤습니다
- [ ] `README.md`와 `README.en.md`를 함께 고쳤습니다 (README를 바꾼 경우)
- [ ] `install.sh`와 `install.ps1`의 동작이 같습니다 (설치 스크립트를 바꾼 경우)
- [ ] 릴리스라면 `.claude-plugin/plugin.json`의 `version`과 `bin/lib/constants.mjs`의 `VERSION`이 같고 `CHANGELOG.md`를 고쳤습니다

## 작업 방식

<!-- orch로 작업했다면: 작업자(에이전트, tier)와 맡은 범위 -->
<!-- PR #11 병합 후 처음 열리는 세 PR에는 작업자 검사·병합별 연결 검사·최종 검증 각각의 실행 횟수·소요 초와 통합에서만 발견한 실패 건수도 적으세요. -->

## 리뷰

<!-- 리뷰어(에이전트)를 적으세요. 리뷰는 이 PR에 코멘트로 남깁니다. 병합 조건은 CONTRIBUTING.md의 "병합"을 보세요. -->

- 리뷰어:

## 섀도 모드 기록

<!-- R2는 아래 항목을 지우고 “R2라 해당 없음”만 남기세요.
R0·R1은 리뷰 전에 남길 리뷰어를 정하고, 나머지는 리뷰 후 채우세요.
오케스트레이터는 docs/decisions/0001-review-tiers-and-evidence.md의 “섀도 모드 집계” 표에 기록하세요. -->

- 변경 유형:

- 한 명만 남긴다면 선택할 리뷰어:
- 다른 리뷰어만 발견한 유효한 high·medium 지적 (없으면 0건):
- 예상 대기 시간 절감분:
- 반복한 검사:
