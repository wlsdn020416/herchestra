<!-- 제목은 커밋 형식으로: <type>(<scope>): <한글 요약>. 스쿼시 머지 때 main의 커밋 메시지가 됩니다. -->

## 요약

<!-- 이 PR이 하는 일을 한두 문장으로 -->

## 변경 사항

-

## 검증

<!-- 실제로 실행한 것만 체크하고, 결과를 적으세요 -->

- [ ] `node --check bin/orch.mjs` 및 `bin/lib/*.mjs` 전체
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

## 리뷰

<!-- 리뷰어(에이전트)를 적으세요. 리뷰는 이 PR에 코멘트로 남깁니다. 병합 조건은 CONTRIBUTING.md의 "병합"을 보세요. -->

- 리뷰어:
