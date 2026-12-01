// 푸시 알림 보내기. 맥에서는 채점 직후, GitHub Actions 에서는 매일 저녁 리마인더로 실행한다.
// 사용: node push/send.mjs remind
//       node push/send.mjs graded <grades.json>   (study-api.sh grade 에 넘긴 파일)
//       node push/send.mjs test
// 환경변수: API_URL, API_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (값은 출력하지 않는다)
//           WEB_PUSH_PATH(선택): web-push 패키지 위치, DRY_RUN=1 이면 보내지 않고 문구만 출력
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const webpush = require(process.env.WEB_PUSH_PATH || "web-push");
const LESSONS = JSON.parse(readFileSync(new URL("./lessons.json", import.meta.url), "utf8"));
const { API_URL, API_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
if (!API_URL || !API_TOKEN || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error("환경변수 API_URL, API_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY 가 필요합니다.");
  process.exit(1);
}
webpush.setVapidDetails("https://yevops.github.io/infra-study/", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

async function api(action, payload = {}) {
  const res = await fetch(API_URL, {
    method: "POST", redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...payload, token: API_TOKEN, action }),
  });
  const j = await res.json();
  if (!j.ok) throw new Error(`시트 API 오류: ${j.error}`);
  return j;
}

const name = n => LESSONS[String(n)] || `${n}번 강`;

function reminder(state) {
  const ready = n => n in LESSONS;
  const latest = (from, to) => Math.max(0, ...state.answers.filter(a => a.lesson >= from && a.lesson <= to).map(a => Date.parse(a.answeredAt) || 0));
  const iotFirst = latest(101, 999) > latest(1, 100);
  const next = [iotFirst ? state.lastIot : state.last, iotFirst ? state.last : state.lastIot].filter(ready);
  return {
    title: "오늘의 공부",
    body: `${name(next[0])} 이어서 할 차례입니다.` + (next[1] ? ` 다른 과정은 ${name(next[1])}.` : ""),
    url: `./#l${next[0]}`, tag: "remind",
  };
}

function graded(file) {
  const grades = JSON.parse(readFileSync(file, "utf8")).grades || [];
  if (!grades.length) return null;
  const n = grades[0].lesson;
  const count = v => grades.filter(g => g.verdict === v).length;
  const parts = [["정답", count("정답")], ["절반", count("절반")], ["오답", grades.length - count("정답") - count("절반")]].filter(([, c]) => c).map(([v, c]) => `${v} ${c}`);
  return { title: "채점 완료", body: `${name(n)} 채점이 끝났습니다. ${parts.join(", ")}`, url: `./#l${n}`, tag: `graded-${n}` };
}

const [mode, arg] = process.argv.slice(2);
const state = await api("pushTargets");
const message = mode === "remind" ? reminder(state)
  : mode === "graded" ? graded(arg)
  : mode === "test" ? { title: "알림 시험", body: "알림이 잘 옵니다.", url: "./#settings", tag: "test" }
  : null;
if (!message) { console.error("보낼 내용이 없습니다. 사용: remind | graded <grades.json> | test"); process.exit(1); }
if (process.env.DRY_RUN) { console.log(JSON.stringify(message)); process.exit(0); }
if (!state.push.length) { console.log("알림을 켠 기기가 없습니다."); process.exit(0); }

let sent = 0;
for (const sub of state.push) {
  try {
    await webpush.sendNotification(sub, JSON.stringify(message), { TTL: 6 * 3600, urgency: "normal" });
    sent++;
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) await api("removePush", { endpoint: sub.endpoint });
    console.error(`보내지 못함(${err.statusCode || err.code || "?"}): ${new URL(sub.endpoint).host} ${err.statusCode ? "" : err.message}`);
  }
}
console.log(`${sent}/${state.push.length}개 기기에 보냄: ${message.title}`);
if (!sent) process.exitCode = 1;
