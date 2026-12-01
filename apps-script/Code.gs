/**
 * 인프라 첫걸음 - 구글 시트 저장소
 * 시트 탭: meta(진행 위치), lessons(강 완료), answers(퀴즈 답과 채점), questions(질문과 답)
 * 강 번호: 인프라 1~99, IoT 101부터. 진행 위치는 meta의 last(인프라)와 lastIot(IoT)에 따로 둔다.
 * 모든 요청은 POST(text/plain JSON)이고, 스크립트 속성 TOKEN과 같은 token이 있어야 처리한다.
 * 푸시 알림 구독은 meta의 push에 JSON 배열로 둔다(기기당 하나, 최근 5개). 알림은 이 스크립트가 아니라 push/send.mjs가 보낸다.
 */
const SHEETS = {
  meta: ["key", "value"],
  lessons: ["lesson", "done", "doneAt"],
  answers: ["lesson", "q", "answer", "verdict", "feedback", "answeredAt", "gradedAt"],
  questions: ["id", "lesson", "question", "answer", "askedAt", "answeredAt"],
};

/** 처음 한 번 편집기에서 실행: 탭과 머리글을 만들고 TOKEN을 발급해 로그에 보여 준다. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight("bold");
    sh.setFrozenRows(1);
  });
  const first = ss.getSheetByName("Sheet1") || ss.getSheetByName("시트1");
  if (first && ss.getSheets().length > 1 && first.getLastRow() === 0) ss.deleteSheet(first);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("TOKEN")) props.setProperty("TOKEN", Utilities.getUuid().replace(/-/g, ""));
  Logger.log("TOKEN: " + props.getProperty("TOKEN"));
}

function doGet() {
  return out({ ok: true, service: "infra-study" });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out({ ok: false, error: "bad_json" });
  }
  const token = PropertiesService.getScriptProperties().getProperty("TOKEN");
  if (!token || body.token !== token) return out({ ok: false, error: "unauthorized" });
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    switch (body.action) {
      case "state": return out(readState());
      case "saveAnswers": saveAnswers(body); return out(readState());
      case "setDone": setDone(body); return out(readState());
      case "ask": ask(body); return out(readState());
      case "grade": grade(body); return out({ ok: true });
      case "answerQuestion": answerQuestion(body); return out({ ok: true });
      case "import": importState(body); return out(readState());
      case "savePush": savePush(body); return out({ ok: true });
      case "removePush": removePush(body); return out({ ok: true });
      case "pushTargets": return out(Object.assign(readState(), { push: pushSubs() }));
      default: return out({ ok: false, error: "unknown_action" });
    }
  } catch (err) {
    return out({ ok: false, error: "server_error", message: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 읽기 ---------- */
function readState() {
  const meta = rows("meta");
  const metaValue = function (key, fallback) {
    const r = meta.filter(function (x) { return x.key === key; })[0];
    return r ? Number(r.value) || fallback : fallback;
  };
  return {
    ok: true,
    last: metaValue("last", 1),
    lastIot: metaValue("lastIot", 101),
    lessons: rows("lessons").map(function (r) { return { lesson: Number(r.lesson), done: r.done === true || String(r.done).toUpperCase() === "TRUE" }; }),
    answers: rows("answers").map(function (r) {
      return { lesson: Number(r.lesson), q: Number(r.q), answer: String(r.answer), verdict: String(r.verdict), feedback: String(r.feedback), answeredAt: iso(r.answeredAt), gradedAt: iso(r.gradedAt) };
    }),
    questions: rows("questions").map(function (r) {
      return { id: String(r.id), lesson: Number(r.lesson), question: String(r.question), answer: String(r.answer), askedAt: iso(r.askedAt), answeredAt: iso(r.answeredAt) };
    }),
  };
}

/* ---------- 쓰기 ---------- */
function saveAnswers(b) {
  const lesson = Number(b.lesson);
  (b.answers || []).forEach(function (x) {
    const q = Number(x.q), answer = String(x.answer || "").trim();
    if (!answer) return;
    const found = find("answers", function (r) { return Number(r.lesson) === lesson && Number(r.q) === q; });
    if (found && String(found.row.answer) === answer) return;
    const values = [lesson, q, answer, "", "", new Date(), ""];
    if (found) writeRow("answers", found.index, values); else appendRow("answers", values);
  });
  bumpLast(b.last);
}

function setDone(b) {
  const lesson = Number(b.lesson);
  const found = find("lessons", function (r) { return Number(r.lesson) === lesson; });
  const values = [lesson, b.done !== false, new Date()];
  if (found) writeRow("lessons", found.index, values); else appendRow("lessons", values);
  bumpLast(b.last);
}

function ask(b) {
  const question = String(b.question || "").trim();
  if (!question) return;
  appendRow("questions", [Utilities.getUuid().slice(0, 8), Number(b.lesson) || 0, question, "", new Date(), ""]);
}

/** Claude Code가 채점 결과를 써 넣을 때 쓴다. */
function grade(b) {
  (b.grades || []).forEach(function (g) {
    const found = find("answers", function (r) { return Number(r.lesson) === Number(g.lesson) && Number(r.q) === Number(g.q); });
    if (!found) return;
    const r = found.row;
    writeRow("answers", found.index, [r.lesson, r.q, r.answer, String(g.verdict || ""), String(g.feedback || ""), r.answeredAt, new Date()]);
  });
}

/** Claude Code가 질문에 답을 달 때 쓴다. */
function answerQuestion(b) {
  const found = find("questions", function (r) { return String(r.id) === String(b.id); });
  if (!found) return;
  const r = found.row;
  writeRow("questions", found.index, [r.id, r.lesson, r.question, String(b.answer || ""), r.askedAt, new Date()]);
}

/** 기존 진도를 한 번에 옮길 때 쓴다. 기존 행은 지운다. */
function importState(b) {
  ["lessons", "answers", "questions"].forEach(clearRows);
  setMeta("last", Number(b.last) || 1);
  if (b.lastIot) setMeta("lastIot", Number(b.lastIot) || 101);
  (b.lessons || []).forEach(function (x) { appendRow("lessons", [Number(x.lesson), !!x.done, new Date()]); });
  (b.answers || []).forEach(function (x) {
    appendRow("answers", [Number(x.lesson), Number(x.q), String(x.answer || ""), String(x.verdict || ""), String(x.feedback || ""), date(x.answeredAt), x.verdict ? date(x.gradedAt) : ""]);
  });
  (b.questions || []).forEach(function (x) {
    appendRow("questions", [String(x.id || Utilities.getUuid().slice(0, 8)), Number(x.lesson) || 0, String(x.question || ""), String(x.answer || ""), date(x.askedAt), x.answer ? date(x.answeredAt || x.askedAt) : ""]);
  });
}

/* ---------- 푸시 알림 구독 ---------- */
function pushSubs() {
  const found = find("meta", function (r) { return r.key === "push"; });
  if (!found) return [];
  try { return JSON.parse(String(found.row.value)) || []; } catch (err) { return []; }
}
function savePush(b) {
  const s = b.subscription;
  if (!s || !s.endpoint || !s.keys) return;
  const all = pushSubs().filter(function (x) { return x.endpoint !== s.endpoint; });
  all.push({ endpoint: String(s.endpoint), keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) }, savedAt: new Date().toISOString() });
  setMeta("push", JSON.stringify(all.slice(-5)));
}
function removePush(b) {
  setMeta("push", JSON.stringify(pushSubs().filter(function (x) { return x.endpoint !== String(b.endpoint); })));
}

/* ---------- 도우미 ---------- */
function sheet(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error("시트 탭이 없습니다: " + name + " (setup을 먼저 실행하세요)");
  return sh;
}
function rows(name) {
  const sh = sheet(name), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const head = SHEETS[name];
  return sh.getRange(2, 1, n, head.length).getValues().map(function (v) {
    const o = {};
    head.forEach(function (h, i) { o[h] = v[i]; });
    return o;
  });
}
function find(name, pred) {
  const all = rows(name);
  for (let i = 0; i < all.length; i++) if (pred(all[i])) return { index: i, row: all[i] };
  return null;
}
function safe(v) {
  return typeof v === "string" && /^[=+\-@]/.test(v) ? "'" + v : v;
}
function writeRow(name, index, values) {
  sheet(name).getRange(index + 2, 1, 1, values.length).setValues([values.map(safe)]);
}
function appendRow(name, values) {
  sheet(name).appendRow(values.map(safe));
}
function clearRows(name) {
  const sh = sheet(name);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SHEETS[name].length).clearContent();
}
function setMeta(key, value) {
  const found = find("meta", function (r) { return r.key === key; });
  if (found) writeRow("meta", found.index, [key, value]); else appendRow("meta", [key, value]);
}
function bumpLast(last) {
  const n = Number(last);
  if (n >= 1) setMeta(n > 100 ? "lastIot" : "last", n);
}
function iso(v) {
  return v instanceof Date ? v.toISOString() : String(v || "");
}
function date(v) {
  const d = v ? new Date(v) : new Date();
  return isNaN(d.getTime()) ? new Date() : d;
}
function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
