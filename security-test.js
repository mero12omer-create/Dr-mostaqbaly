// security-test.js — اختبار هجومي محلي على السيرفر بقاعدة بيانات وهمية (pg-mem)
const path = require("path");
const repo = __dirname;
const { newDb } = require(path.join(repo, "node_modules/pg-mem"));

const mem = newDb({ autoCreateForeignKeyIndices: true });
const pgAdapter = mem.adapters.createPg();
const pgPath = require.resolve("pg", { paths: [repo] });
require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: pgAdapter };

process.env.DATABASE_URL = "postgres://test:test@127.0.0.1:5432/test";
process.env.ADMIN_PASSWORD = "Admin#Strong#2026!";
process.env.AGENT_API_TOKEN = "agent-token-for-tests-1234567890abcdef";
delete process.env.GEMINI_API_KEY;
delete process.env.AI_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.SUPABASE_URL;

const app = require(path.join(repo, "server.js"));
const seedPool = new pgAdapter.Pool();

const results = [];
let failures = 0;
function check(name, cond, extra) {
  const ok = Boolean(cond);
  if (!ok) failures += 1;
  results.push((ok ? "PASS  " : "FAIL  ") + name + (extra ? "  [" + extra + "]" : ""));
}

let base = "";
let ipCounter = 0;
function nextIp() {
  ipCounter += 1;
  return "10.0." + Math.floor(ipCounter / 250) + "." + (ipCounter % 250 + 1);
}
async function req(method, url, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (!("x-forwarded-for" in headers)) headers["x-forwarded-for"] = opts.ip || nextIp();
  if (!("origin" in headers) && opts.sameOrigin !== false) headers.origin = base;
  let body = opts.rawBody;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(base + url, { method, headers, body, redirect: "manual" });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (_) {}
  return { status: res.status, headers: res.headers, text, data };
}

async function main() {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + server.address().port;

  // انتظار جاهزية قاعدة البيانات الوهمية
  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    const r = await req("GET", "/api/leaderboard");
    if (r.status === 200) { ready = true; break; }
    await new Promise((r2) => setTimeout(r2, 150));
  }
  check("DB init + /api/leaderboard works", ready);
  if (!ready) { printAndExit(server); return; }

  // ===== صفحات الموقع + الهيدرز =====
  const pages = ["/", "/index.html", "/chat.html", "/exams.html", "/challenge.html", "/leaderboard.html",
    "/profile.html", "/notes.html", "/login.html", "/signup.html", "/study.html", "/library.html",
    "/memo.html", "/science.html", "/admin.html", "/admin-ai.html", "/admin-support.html"];
  let pagesOk = true;
  let headersOk = true;
  for (const p of pages) {
    const r = await req("GET", p);
    if (r.status !== 200) { pagesOk = false; results.push("  page failed " + p + " -> " + r.status); }
    if (p === "/") {
      headersOk = (r.headers.get("content-security-policy") || "").includes("default-src 'self'") &&
        r.headers.get("x-content-type-options") === "nosniff" &&
        r.headers.get("x-frame-options") === "SAMEORIGIN" &&
        (r.headers.get("strict-transport-security") || "").includes("max-age=") &&
        Boolean(r.headers.get("referrer-policy")) &&
        !r.headers.get("x-powered-by");
      if (!headersOk) results.push("  header debug: csp=" + Boolean(r.headers.get("content-security-policy")) + " xcto=" + r.headers.get("x-content-type-options") + " xfo=" + r.headers.get("x-frame-options") + " hsts=" + r.headers.get("strict-transport-security") + " rp=" + r.headers.get("referrer-policy") + " xpb=" + r.headers.get("x-powered-by"));
    }
  }
  check("all pages return 200", pagesOk);
  check("security headers on / (CSP,HSTS,XFO,nosniff,Referrer-Policy,no x-powered-by)", headersOk);

  // ===== منع تسريب ملفات الخادم =====
  for (const p of ["/.env", "/server.js", "/db.js", "/security.js", "/package.json", "/.git/config", "/api/index.js"]) {
    const r = await req("GET", p);
    check("no source/config leak: " + p, r.status !== 200 || !/require\(|DATABASE_URL|root:|\[core\]/.test(r.text), "status=" + r.status);
  }
  for (const p of ["/%2e%2e/server.js", "/uploads/../server.js", "/api/%2e%2e/%2e%2e/.env", "/api/search?q=%2e%2e%2f.env"]) {
    const r = await req("GET", p);
    check("traversal rejected: " + p, r.status !== 200 || !/require\(|DATABASE_URL/.test(r.text), "status=" + r.status);
  }

  // ===== حماية الأدمن =====
  const adminNoTok = await req("GET", "/api/admin/users");
  check("admin API without token -> 401", adminNoTok.status === 401);
  const adminFake = await req("GET", "/api/admin/users", { headers: { "x-admin-token": "forged-admin-token" } });
  check("admin API with forged token -> 401", adminFake.status === 401);
  for (let i = 0; i < 5; i += 1) {
    await req("POST", "/api/admin-login", { json: { password: "wrong" + i }, ip: "10.9.9.9" });
  }
  const adminBlocked = await req("POST", "/api/admin-login", { json: { password: "wrong-again" }, ip: "10.9.9.9" });
  check("admin login brute-force blocked (429)", adminBlocked.status === 429, "status=" + adminBlocked.status);
  const adminLogin = await req("POST", "/api/admin-login", { json: { password: process.env.ADMIN_PASSWORD }, ip: "10.9.9.10" });
  check("admin login with correct password works", adminLogin.status === 200 && adminLogin.data && adminLogin.data.token);
  const adminToken = adminLogin.data ? adminLogin.data.token : "";
  const adminUsers = await req("GET", "/api/admin/users", { headers: { "x-admin-token": adminToken } });
  check("admin API with valid admin token works", adminUsers.status === 200 && adminUsers.data.success);

  // ===== تسجيل طالبين =====
  const regA = await req("POST", "/api/register", { json: { name: "طالب أول <script>alert(1)</script>", phone: "01000000001", password: "Passw0rd!A", branch: "عام", email: "" } });
  check("register student A works", regA.status === 200 && regA.data.token, "status=" + regA.status);
  const tokenA = regA.data ? regA.data.token : "";
  const regB = await req("POST", "/api/register", { json: { name: "طالب تاني", phone: "01000000002", password: "Passw0rd!B", branch: "عام", email: "" } });
  check("register student B works", regB.status === 200 && regB.data.token);
  const tokenB = regB.data ? regB.data.token : "";
  const publicIdB = regB.data && regB.data.user ? regB.data.user.publicId : "";

  const adminWithStudent = await req("GET", "/api/admin/users", { headers: { "x-admin-token": tokenA } });
  check("student token cannot access admin API", adminWithStudent.status === 401);

  // ===== SQLi / XSS / prototype pollution =====
  const sqliLogin = await req("POST", "/api/login", { json: { phone: "' OR '1'='1' --", password: "' OR 1=1 --" } });
  check("SQLi login rejected", sqliLogin.status !== 200 && !(sqliLogin.data && sqliLogin.data.token));
  const sqliLogin2 = await req("POST", "/api/login", { json: { phone: "01000000001", password: "' OR '1'='1" } });
  check("SQLi password rejected", sqliLogin2.status === 401);
  const xssChat = await req("POST", "/api/chat", { json: { question: "<img src=x onerror=alert(1)>", branch: "عام" } });
  check("XSS payload in chat returns JSON (not HTML)", xssChat.status === 200 && (xssChat.headers.get("content-type") || "").includes("application/json"));
  const proto = await req("POST", "/api/login", { rawBody: '{"phone":"01000000001","password":"x","__proto__":{"polluted":"yes"}}', headers: { "content-type": "application/json" } });
  check("prototype pollution body rejected/neutralized", proto.status !== 200 && ({}).polluted === undefined);

  // ===== IDOR / انتحال =====
  const forged = await req("GET", "/api/profile", { headers: { "x-student-token": "a".repeat(64) } });
  check("forged student token -> 401", forged.status === 401);
  const profA = await req("GET", "/api/profile", { headers: { "x-student-token": tokenA } });
  const profB = await req("GET", "/api/profile", { headers: { "x-student-token": tokenB } });
  check("profile returns own data only", profA.status === 200 && profB.status === 200 &&
    profA.data.user.phone === "01000000001" && profB.data.user.phone === "01000000002" && profA.data.user.publicId);
  const profileSpoof = await req("GET", "/api/profile?phone=01000000002", { headers: { "x-student-token": tokenA } });
  check("profile ignores phone query param", profileSpoof.data && profileSpoof.data.user && profileSpoof.data.user.phone === "01000000001");
  const notesNoAuth = await req("GET", "/api/notes");
  check("/api/notes without token -> 401", notesNoAuth.status === 401);
  const uploadsNoAuth = await req("GET", "/uploads/some.pdf");
  check("/uploads without token -> 401", uploadsNoAuth.status === 401);
  const certOther = await req("GET", "/api/certificates", { headers: { "x-student-token": tokenA } });
  check("/api/certificates scoped to own account", certOther.status === 200);

  // ===== التلاعب بالنقاط =====
  const up = await req("POST", "/api/update-points", { headers: { "x-student-token": tokenA }, json: { phone: "01000000001", addedPoints: 1000 } });
  check("/api/update-points is retired (410)", up.status === 410);
  const upOther = await req("POST", "/api/update-points", { headers: { "x-student-token": tokenA }, json: { phone: "01000000002", addedPoints: 5 } });
  check("/api/update-points cannot target others", upOther.status !== 200 && !(upOther.data && upOther.data.success), "status=" + upOther.status);

  // ===== تسريب إجابات الامتحان =====
  const examContent = JSON.stringify([
    { q: "١+١ كام؟", options: ["1", "2", "3", "4"], correct: 1, exp: "الشرح السري", points: 5 },
    { q: "٢+٢ كام؟", options: ["3", "4", "5", "6"], correct: 1, exp: "الشرح السري ٢", points: 5 },
  ]);
  await seedPool.query(
    "INSERT INTO exams (subjectKey, subjectName, subjectGroup, lessonTitle, branch, content) VALUES ($1,$2,$3,$4,$5,$6)",
    ["math", "الرياضيات", "general", "درس الاختبار", "عام", examContent],
  );
  const examRows = await seedPool.query("SELECT id FROM exams ORDER BY id DESC LIMIT 1");
  const examId = examRows.rows[0].id;
  const examsList = await req("GET", "/api/exams?branch=" + encodeURIComponent("عام"), { headers: { "x-student-token": tokenA } });
  const listed = examsList.data && examsList.data.exams ? examsList.data.exams[0] : null;
  const leakedKey = JSON.stringify(examsList.data || {}).match(/"correct"|"exp"/);
  check("GET /api/exams hides correct answers & explanations", examsList.status === 200 && listed && !leakedKey, leakedKey ? "leaked " + leakedKey[0] : "");
  const checkNoAuth = await req("POST", "/api/exams/" + examId + "/check", { json: { questionIndex: 0, answer: 0 } });
  check("exam check without token -> 401", checkNoAuth.status === 401);
  const submitNoAuth = await req("POST", "/api/exams/" + examId + "/submit", { json: { answers: [1, 1] } });
  check("exam submit without token -> 401", submitNoAuth.status === 401);
  const check1 = await req("POST", "/api/exams/" + examId + "/check", { headers: { "x-student-token": tokenA }, json: { questionIndex: 0, answer: 0, ms: 100 } });
  const check2 = await req("POST", "/api/exams/" + examId + "/check", { headers: { "x-student-token": tokenA }, json: { questionIndex: 0, answer: 1, ms: 100 } });
  check("first exam answer locked (cannot change after seeing result)", check1.status === 200 && check1.data.correct === false && check2.data && check2.data.correct === false);
  await req("POST", "/api/exams/" + examId + "/check", { headers: { "x-student-token": tokenA }, json: { questionIndex: 1, answer: 0, ms: 100 } });
  const beforePoints = (await req("GET", "/api/profile", { headers: { "x-student-token": tokenA } })).data.user.points;
  const submit = await req("POST", "/api/exams/" + examId + "/submit", { headers: { "x-student-token": tokenA }, json: { answers: [1, 1] } });
  const afterPoints = (await req("GET", "/api/profile", { headers: { "x-student-token": tokenA } })).data.user.points;
  check("submit grades recorded answers on server (forged answers ignored)", submit.status === 200 && submit.data.score === 0 && beforePoints === afterPoints, "score=" + (submit.data && submit.data.score));
  const submitAgain = await req("POST", "/api/exams/" + examId + "/submit", { headers: { "x-student-token": tokenA }, json: { answers: [1, 1] } });
  check("cannot submit same exam twice for points", submitAgain.status === 409);

  // أسئلة العلوم: الإجابة الصحيحة للـ MCQ مش بترجع للمتصفح
  await seedPool.query(
    "INSERT INTO science_questions (unit, number, week, lesson, type, text, options, correct, answer, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    [1, 1, 1, "درس", "mcq", "سؤال علوم", JSON.stringify({ "أ": "خيار أول", "ب": "خيار تاني" }), "أ", "", "ملاحظة"],
  );
  const sciUnit = await req("GET", "/api/science/unit/1", { headers: { "x-student-token": tokenA } });
  const sciQ = sciUnit.data && sciUnit.data.questions ? sciUnit.data.questions[0] : {};
  check("science MCQ hides correct answer from client", sciUnit.status === 200 && sciQ.answer === null && !("correct" in sciQ));

  // ===== IDOR في التحدي =====
  const create = await req("POST", "/api/challenge/create", { headers: { "x-student-token": tokenA }, json: { examId } });
  check("challenge create works", create.status === 200 && create.data.challenge && create.data.challenge.code, "status=" + create.status);
  const code = create.data && create.data.challenge ? create.data.challenge.code : "ABC123";
  await req("POST", "/api/challenge/join", { headers: { "x-student-token": tokenB }, json: { code } });
  const regC = await req("POST", "/api/register", { json: { name: "متطفل", phone: "01000000003", password: "Passw0rd!C", branch: "عام", email: "" } });
  const tokenC = regC.data ? regC.data.token : "";
  const stateC = await req("GET", "/api/challenge/state/" + code, { headers: { "x-student-token": tokenC } });
  check("outsider cannot read challenge questions", stateC.status === 200 && stateC.data.challenge.questions === undefined && stateC.data.challenge.isPlayer === false);
  const reviewC = await req("GET", "/api/challenge/review/" + code, { headers: { "x-student-token": tokenC } });
  check("outsider cannot read challenge review (403)", reviewC.status === 403);
  const answerC = await req("POST", "/api/challenge/answer", { headers: { "x-student-token": tokenC }, json: { code, index: 0, answer: 1 } });
  check("outsider cannot answer challenge (403/409)", answerC.status === 403 || answerC.status === 409, "status=" + answerC.status);
  await req("POST", "/api/challenge/ready", { headers: { "x-student-token": tokenA }, json: { code } });
  await req("POST", "/api/challenge/ready", { headers: { "x-student-token": tokenB }, json: { code } });
  const badAnswer = await req("POST", "/api/challenge/answer", { headers: { "x-student-token": tokenA }, json: { code, index: 0, answer: 99 } });
  check("out-of-range challenge answer rejected (400)", badAnswer.status === 400);
  const ptsA1 = (await req("GET", "/api/profile", { headers: { "x-student-token": tokenA } })).data.user.points;
  const finA = await req("POST", "/api/challenge/finish", { headers: { "x-student-token": tokenA }, json: { code } });
  const finB = await req("POST", "/api/challenge/finish", { headers: { "x-student-token": tokenB }, json: { code } });
  const ptsA2 = (await req("GET", "/api/profile", { headers: { "x-student-token": tokenA } })).data.user.points;
  check("no challenge points for zero-correct farming", finA.status === 200 && finB.status === 200 && ptsA1 === ptsA2, ptsA1 + "->" + ptsA2);

  // ===== CSRF / CORS =====
  const evilOrigin = await req("POST", "/api/support", { sameOrigin: false, headers: { origin: "https://evil.example" }, json: { name: "هكر", message: "رسالة هجوم" } });
  check("cross-origin POST blocked (CORS/CSRF)", evilOrigin.status === 403 && evilOrigin.data && /CORS|CSRF/.test(evilOrigin.data.code || ""));
  const evilPreflight = await req("OPTIONS", "/api/support", { sameOrigin: false, headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
  check("cross-origin preflight blocked (403)", evilPreflight.status === 403);
  const formCsrf = await req("POST", "/api/support", { sameOrigin: false, rawBody: "name=xx&message=csrfattack", headers: { "content-type": "application/x-www-form-urlencoded" } });
  check("form-urlencoded CSRF without token blocked", formCsrf.status === 403);
  const supportOk = await req("POST", "/api/support", { json: { name: "طالب", message: "رسالة تجربة سليمة" } });
  check("same-origin support message works", supportOk.status === 200 && supportOk.data.success);

  // ===== إدخال كبير/خطأ =====
  const big = await req("POST", "/api/support", { rawBody: JSON.stringify({ name: "طالب", message: "x".repeat(1500000) }), headers: { "content-type": "application/json" } });
  check("oversize JSON body rejected (413)", big.status === 413, "status=" + big.status);
  const badJson = await req("POST", "/api/login", { rawBody: "{bad json", headers: { "content-type": "application/json" } });
  check("invalid JSON returns clean 400 JSON without stack", badJson.status === 400 && badJson.data && badJson.data.success === false && !/at \w+ \(/.test(badJson.text));
  const unknown = await req("GET", "/api/does-not-exist");
  check("unknown API route returns JSON 404", unknown.status === 404 && unknown.data && unknown.data.success === false);

  // ===== حد محاولات الدخول =====
  let limited = false;
  for (let i = 0; i < 14; i += 1) {
    const r = await req("POST", "/api/login", { json: { phone: "01000000001", password: "wrong-pass" }, ip: "10.8.8.8" });
    if (r.status === 429) { limited = true; break; }
  }
  check("password guessing rate-limited (429)", limited);

  // ===== agent API =====
  const agentNo = await req("GET", "/api/agent/status");
  check("agent API without token -> 401", agentNo.status === 401);
  const agentBad = await req("GET", "/api/agent/status", { headers: { "x-agent-token": "wrong-token-xxxxxxxxxxxxxxxxxxxx" } });
  check("agent API wrong token -> 401", agentBad.status === 401);
  const agentOk = await req("GET", "/api/agent/status", { headers: { "x-agent-token": process.env.AGENT_API_TOKEN } });
  check("agent API correct token works", agentOk.status === 200 && agentOk.data.success);

  // ===== الميزات الشغالة =====
  const lb = await req("GET", "/api/leaderboard");
  check("leaderboard works", lb.status === 200 && Array.isArray(lb.data.leaderboard));
  const pubNotes = await req("GET", "/api/notes/public?branch=" + encodeURIComponent("عام"));
  check("public notes list works", pubNotes.status === 200 && pubNotes.data.success);
  const subj = await req("GET", "/api/subjects?branch=" + encodeURIComponent("عام"));
  check("subjects works", subj.status === 200 && subj.data.success);
  const study = await req("POST", "/api/study/start", { headers: { "x-student-token": tokenA }, json: { goalMinutes: 30 } });
  check("study start works", study.status === 200 && study.data.success);
  const sciOverview = await req("GET", "/api/science/overview", { headers: { "x-student-token": tokenA } });
  check("science overview works", sciOverview.status === 200 && sciOverview.data.success);
  const friends = await req("GET", "/api/challenge/friends", { headers: { "x-student-token": tokenA } });
  check("challenge friends works", friends.status === 200 && friends.data.success);
  const history = await req("GET", "/api/challenge/history", { headers: { "x-student-token": tokenA } });
  check("challenge history works", history.status === 200 && history.data.success);
  const search = await req("GET", "/api/search?q=" + encodeURIComponent("درس") + "&branch=" + encodeURIComponent("عام"));
  check("search works and does not expose raw note file urls", search.status === 200 && search.data.success && (search.data.results || []).every((x) => !x.url));
  const logout = await req("POST", "/api/logout", { headers: { "x-student-token": tokenA } });
  const afterLogout = await req("GET", "/api/profile", { headers: { "x-student-token": tokenA } });
  check("logout revokes session", logout.status === 200 && afterLogout.status === 401);

  printAndExit(server);
}

function printAndExit(server) {
  console.log(results.join("\n"));
  console.log("\nTOTAL: " + results.filter((r) => r.startsWith("PASS")).length + " passed, " + failures + " failed");
  try { server.close(); } catch (_) {}
  setTimeout(() => process.exit(failures ? 1 : 0), 100);
}

main().catch((err) => {
  console.error("TEST CRASH:", err);
  process.exit(2);
});
