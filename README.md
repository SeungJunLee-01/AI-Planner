# AI 하루 플래너

AI(Gemini 또는 Claude)가 준비·이동 시간까지 고려해 지킬 수 있는 하루 계획을 짜주고,
실행 기록과 회고를 바탕으로 계획을 점점 내게 맞게 고쳐주는 안드로이드용 웹앱(PWA)이에요.

## 폴더 구성

| 파일 | 하는 일 |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | 앱 화면과 동작 |
| `sw.js`, `manifest.webmanifest`, `icons/` | 휴대폰에 앱처럼 설치하기 + 알림 받기 |
| `api/ai.js`, `api/_lib.js` | AI(Gemini 또는 Claude)에게 계획·다시 짜기·분석·코치 대화를 요청하는 서버 기능 |
| `api/notify.js`, `api/push.js`, `api/config.js` | 앱을 닫아도 오는 알림 (선택 기능) |
| `.env.example` | Vercel에 넣을 설정값 예시 |

데이터(루틴, 할 일, 계획, 회고)는 **휴대폰 브라우저 안에만** 저장돼요. 설정 화면에서 가끔 백업하세요.

---

## 1단계: 인터넷에 올리기 (배포)

### 준비물
1. **AI API 키 (둘 중 하나)**
   - **Gemini (무료로 시작 가능)**: https://aistudio.google.com 에 구글 계정으로 로그인 → **Get API key** → **Create API key**
   - Claude (유료): https://console.anthropic.com 가입 → 크레딧 충전 → API Keys에서 키 만들기
2. **GitHub 계정**: https://github.com
3. **Vercel 계정**: https://vercel.com (GitHub 계정으로 가입하면 편해요)

### 순서
1. GitHub에서 새 저장소(Repository)를 만들어요. 이름은 `ai-planner`, **Private** 추천.
2. 저장소 화면에서 "uploading an existing file"을 눌러 이 폴더 안의 파일을 전부 끌어다 놓고 Commit 해요.
   (`.env.example`처럼 점으로 시작하는 파일이 안 보이면 없어도 괜찮아요.)
3. Vercel에서 **Add New → Project** → 방금 만든 저장소를 **Import** 해요.
4. **Environment Variables**에 아래 두 개를 꼭 넣어요.
   - `GEMINI_API_KEY` = Gemini 키 (Claude를 쓰면 대신 `ANTHROPIC_API_KEY`)
   - `APP_PASSWORD` = 앱 비밀번호 (직접 정하기)
5. **Deploy**를 누르면 1~2분 뒤 `https://ai-planner-xxxx.vercel.app` 같은 주소가 생겨요.

> 이후에는 GitHub에 파일을 다시 올리기만 하면 Vercel이 자동으로 새 버전을 배포해요.

## 2단계: 휴대폰에 설치하기

1. 안드로이드 **크롬**에서 배포 주소를 열어요.
2. 처음 뜨는 창에 `APP_PASSWORD`를 입력해요.
3. 크롬 메뉴(⋮) → **홈 화면에 추가** 또는 **앱 설치**를 눌러요.
4. 앱 안의 ⚙️ 설정 → **알림 켜기**를 눌러요.

## 3단계 (선택): 앱을 닫아도 알림 받기

기본 상태에서는 **앱이 열려 있을 때만** 알림이 와요.
앱을 닫아도 정해진 시간에 알림을 받으려면 아래를 추가로 설정하세요.

1. **알림용 키(VAPID) 만들기**: 컴퓨터에 Node.js가 있으면 터미널에서
   `npx web-push generate-vapid-keys` 를 실행하면 Public Key와 Private Key가 나와요.
2. **Upstash QStash 가입**: https://console.upstash.com → QStash 메뉴에서 `QSTASH_TOKEN` 복사
   (QStash 화면에 `QSTASH_URL`이 따로 보이면 그것도 복사)
3. Vercel → 프로젝트 → Settings → Environment Variables 에 추가:
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (예: `mailto:내이메일`)
   - `QSTASH_TOKEN`, `QSTASH_URL`
   - `PUSH_SECRET` (아무 긴 문자열)
4. Vercel에서 **Redeploy** → 휴대폰 앱에서 설정 → **알림 켜기**를 한 번 더 눌러요.

## 비용 참고
- Vercel, Upstash QStash: 혼자 쓰는 정도는 무료 범위
- Gemini: 무료 등급 안에서는 돈이 들지 않아요. 대신 하루·분당 사용 횟수 제한이 있어요.
- Claude API: 계획을 짤 때마다 요금이 나가요. 나중에 Claude로 바꾸려면 Vercel에
  `ANTHROPIC_API_KEY`를 넣고 `AI_PROVIDER` = `claude`로 설정한 뒤 Redeploy 하세요.

## 자주 생기는 문제
- **"비밀번호가 맞지 않아요"**: 설정 → 비밀번호 다시 입력
- **"GEMINI_API_KEY가 설정되지 않았어요"**: Vercel 환경변수 확인 후 Redeploy
- **"무료 사용량을 다 썼어요"**: Gemini 무료 횟수 제한. 잠시 후 또는 다음 날 다시 시도
- **계획 짜기가 오래 걸려요**: 30초~1분 걸릴 수 있어요.
