# infra-study: 인프라 첫걸음 (개인 공부 앱)

## 작업 규칙
- 항상 한국어로 답한다. 개인 작업이라 회사 문서에 기록하지 않는다.
- 이 저장소는 **공개**다. 회사 내부 이름(서비스·네임스페이스·저장소·도메인·사내 사례)을 넣지 않는다.
- `index.html`은 직접 고치지 않는다. 저장소 밖 비공개 폴더 `../infra-study-private/`의 빌드 스크립트로 만든다
  (`python3 build/build.py <웹 앱 주소>`). 그 폴더는 회사 이름이 든 원본이 있어 커밋하지 않는다.

## 배포
- GitHub `yevops/infra-study`, main 브랜치 root를 GitHub Pages로 배포. push 후 1~2분 뒤 반영.

## 데이터
- 구글 시트 + Apps Script(`apps-script/Code.gs`). 탭: meta(last), lessons, answers, questions.
- 채점·질문 답변은 Claude Code에서 `../infra-study-private/study-api.sh`로 한다
  (`state`로 읽고, `grade`·`answerQuestion`으로 쓴다). 주소·토큰은 `~/.config/infra-study/`에 있고 출력하지 않는다.
