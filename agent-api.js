// agent-api.js
// واجهة برمجة خاصة بنظام إدارة المحتوى (content-agent).
// المسار كله محمي بتوكن AGENT_API_TOKEN (مش جلسة أدمن) عشان السكربت يقدر
// ينشر مذكرات وامتحانات ويراجع المحتوى من غير ما يدخل من لوحة الإدارة.
// ما بتلمسش أي منطق موجود: بتضيف جداول/راوتس جديدة بس.

const crypto = require("crypto");
const {
  normalizeBranch,
  normalizeSubjectKey,
  getSubjectsForBranch,
  getSubjectInfo,
  getSubjectGroup,
  getSubjectLabel,
} = require("./subjects.js");

const MEMO_SECTIONS = [
  "فكرة", "مفهوم", "مخطط", "قطرات", "جدول", "خطوات",
  "خطأ", "ركز", "سؤال", "مراجعة", "كبسولة", "ختام", "ستيكر", "صفحة",
];
const ANSWER_LETTERS = ["أ", "ب", "ج", "د"];

function toStr(v) {
  return typeof v === "string" ? v.trim() : "";
}

function normalizeWhitespace(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

// تطبيع نص السؤال للمقارنة (منع تكرار الأسئلة بين الامتحانات)
function dedupeKey(text) {
  return String(text || "")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function arabicToInt(value) {
  return parseInt(
    String(value || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))),
    10,
  );
}

// قراءة سطور المذكرة بأسماء الأقسام (نفس قواعد مولّد المذكرات memo.html)
function parseMemoBlocks(text) {
  const blocks = [];
  let cur = null;
  String(text || "").split(/\r?\n/).forEach((raw) => {
    const t = raw.trim().replace(/\*\*/g, "");
    if (t.indexOf("```") === 0) return;
    if (!t) { cur = null; return; }
    if (/^(مادة|صف|ترم|وحدة)\s*:/.test(t) && !blocks.length) return;
    if (/^##\s+/.test(t)) { blocks.push({ name: "##", title: t.replace(/^##\s+/, ""), lines: [] }); cur = null; return; }
    if (/^#\s+/.test(t)) { blocks.push({ name: "#", title: t.replace(/^#\s+/, ""), lines: [] }); cur = null; return; }
    const m = t.match(/^\[(.+?)\]\s*(.*)$/);
    if (m) {
      cur = { name: m[1], title: m[2] || "", lines: [] };
      blocks.push(cur);
      if (m[1] === "صفحة") cur = null;
      return;
    }
    if (cur) cur.lines.push(t);
  });
  return blocks;
}

function getMemoField(text, field) {
  const re = new RegExp("^\\s*" + field + "\\s*:\\s*(.+)$", "m");
  const m = String(text || "").match(re);
  return m ? m[1].trim() : "";
}

// فحص المذكرة قبل النشر: أي خطأ بيرجع في errors ويتم رفض النشر.
function lintMemo(text) {
  const errors = [];
  const warnings = [];
  const memo = String(text || "").trim();
  if (!memo) return { errors: ["المذكرة فاضية"], warnings };
  if (memo.length < 200) errors.push("المذكرة قصيرة جدًا (أقل من 200 حرف)");
  if (memo.length > 200000) errors.push("المذكرة أكبر من الحد المسموح");

  ["مادة", "صف", "ترم", "وحدة"].forEach((k) => {
    if (!getMemoField(memo, k)) errors.push(`ناقص سطر «${k}:» في أول المذكرة`);
  });

  const blocks = parseMemoBlocks(memo);
  const contentBlocks = blocks.filter((b) => !["#", "##", "صفحة"].includes(b.name));
  if (contentBlocks.length < 3) errors.push("المذكرة لازم تحتوي على 3 أقسام محتوى على الأقل");

  blocks.forEach((b) => {
    if (["#", "##", "صفحة"].includes(b.name)) return;
    if (!MEMO_SECTIONS.includes(b.name)) {
      errors.push(`اسم قسم غير معروف: [${b.name}]`);
      return;
    }
    if (b.name === "مفهوم" && (!b.title || !b.lines.length)) errors.push("[مفهوم] لازم عنوان وسطر شرح على الأقل");
    if (b.name === "مخطط" && b.lines.length !== 4) errors.push("[مخطط] لازم 4 عناصر بالظبط");
    if (b.name === "قطرات") {
      const nums = b.lines.map((x) => arabicToInt(x));
      if (nums.some((n) => !Number.isFinite(n))) errors.push("[قطرات] كل سطر لازم يكون رقم");
      else if (nums.reduce((a, c) => a + c, 0) !== 100) errors.push("[قطرات] مجموع الأرقام لازم يكون 100");
    }
    if (b.name === "خطوات" && (b.lines.length < 3 || b.lines.length > 5)) errors.push("[خطوات] لازم من 3 لـ 5 خطوات");
    if (b.name === "جدول") {
      if (b.lines.length < 2) errors.push("[جدول] لازم صف عناوين وصف بيانات على الأقل");
      else if (b.lines.some((l) => !l.includes("|"))) errors.push("[جدول] كل سطر لازم يكون فيه | بين الأعمدة");
    }
    if (b.name === "سؤال") {
      const options = b.lines.filter((l) => /^[-•*]\s+/.test(l)).map((l) => l.replace(/^[-•*]\s+/, "").trim());
      const answerLine = b.lines.find((l) => /^الإجابة\s*[:：]/.test(l));
      const letter = answerLine ? answerLine.replace(/^الإجابة\s*[:：]\s*/, "").trim() : "";
      const idx = ANSWER_LETTERS.indexOf(letter);
      if (options.length !== 4 || options.some((o) => !o)) errors.push("[سؤال] لازم 4 اختيارات (أسطر تبدأ بـ -)");
      if (!answerLine) errors.push("[سؤال] ناقص سطر «الإجابة: أ»");
      else if (idx < 0 || idx >= Math.max(options.length, 1)) errors.push("[سؤال] الإجابة لازم تكون: أ أو ب أو ج أو د");
    }
    if (b.name === "مراجعة" && !b.lines.length) errors.push("[مراجعة] لازم سطر واحد على الأقل");
    if (b.name === "كبسولة" && (b.lines.length < 1 || b.lines.length > 3)) errors.push("[كبسولة] من سطر لـ 3 سطور");
    if (b.name === "فكرة" && !b.lines.length) errors.push("[فكرة] لازم سطر واحد على الأقل");
  });

  const checkCount = (memo.match(/\[تحقق\]/g) || []).length;
  if (checkCount) warnings.push(`فيه ${checkCount} موضع [تحقق] محتاج مراجعة بشرية`);
  return { errors, warnings };
}

// تنقية أسئلة الامتحان بنفس قواعد المنصة + قواعد الهوية (4 اختيارات + شرح)
function cleanExamQuestions(input) {
  const accepted = [];
  const rejected = [];
  (Array.isArray(input) ? input : []).forEach((raw, index) => {
    const reasons = [];
    if (!raw || typeof raw !== "object") {
      rejected.push({ index: index + 1, q: "", reasons: ["السؤال مش كائن صالح"] });
      return;
    }
    const q = normalizeWhitespace(raw.q);
    const options = Array.isArray(raw.options)
      ? raw.options.map((o) => normalizeWhitespace(o))
      : [];
    const correct = Number(raw.correct);
    const exp = normalizeWhitespace(raw.exp);
    const points = Number.isFinite(Number(raw.points))
      ? Math.max(1, Math.min(10, Math.round(Number(raw.points))))
      : 2;
    if (q.length < 8) reasons.push("نص السؤال قصير جدًا");
    if (options.length !== 4) reasons.push("لازم 4 اختيارات");
    if (options.some((o) => !o)) reasons.push("فيه اختيار فاضي");
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) reasons.push("فيه اختيارات مكررة");
    if (!Number.isInteger(correct) || correct < 0 || correct >= Math.max(options.length, 1)) reasons.push("رقم الإجابة الصحيحة غير صالح");
    if (exp.length < 8) reasons.push("الشرح ناقص");
    if (reasons.length) {
      rejected.push({ index: index + 1, q: q.slice(0, 80), reasons });
      return;
    }
    accepted.push({ q, options, correct, exp, points });
  });
  return { accepted, rejected };
}

function parseContent(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeQuestionList(list) {
  return (Array.isArray(list) ? list : []).map((q) => ({
    q: q && q.q ? String(q.q) : "",
    options: Array.isArray(q && q.options) ? q.options.map((o) => String(o)) : [],
    correct: Number.isInteger(q && q.correct) ? q.correct : 0,
    exp: q && q.exp ? String(q.exp) : "",
    points: Number.isFinite(Number(q && q.points))
      ? Math.max(1, Math.min(10, Math.round(Number(q.points))))
      : 2,
  }));
}

module.exports = function registerAgentAPI(app, { db, requireStudentAuth, rateLimit }) {
  const dbRun = (sql, params = []) =>
    new Promise((resolve, reject) => {
      db.run(sql, params, function (err) {
        if (err) return reject(err);
        resolve({ changes: this.changes, lastID: this.lastID });
      });
    });
  const dbGet = (sql, params = []) =>
    new Promise((resolve, reject) => {
      db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
    });
  const dbAll = (sql, params = []) =>
    new Promise((resolve, reject) => {
      db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });

  function safeEqual(a, b) {
    const ha = crypto.createHash("sha256").update(String(a || "")).digest();
    const hb = crypto.createHash("sha256").update(String(b || "")).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  // حماية كل مسارات /api/agent بتوكن طويل في الهيدر x-agent-token
  function requireAgent(req, res, next) {
    const expected = String(process.env.AGENT_API_TOKEN || "").trim();
    if (!expected || expected.length < 24) {
      return res.status(503).json({
        success: false,
        message: "AGENT_API_TOKEN غير مضبوط على السيرفر (لازم 24 حرف على الأقل)",
      });
    }
    const given =
      toStr(req.headers["x-agent-token"]) ||
      String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
    if (!given || !safeEqual(given, expected)) {
      return res.status(401).json({ success: false, message: "توكن وكيل المحتوى غير صحيح" });
    }
    next();
  }

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    message: { success: false, message: "طلبات كتير على واجهة الوكيل، استنى دقيقة" },
  });

  function catalogForBranch(branch) {
    return Object.entries(getSubjectsForBranch(branch)).map(([key, label]) => ({ key, label }));
  }

  app.get("/api/agent/status", limiter, requireAgent, async (req, res) => {
    try {
      const count = async (sql, params = []) => {
        try {
          const row = await dbGet(sql, params);
          return Number((row && row.count) || 0);
        } catch {
          return 0;
        }
      };
      const [exams, notes, reports] = await Promise.all([
        count("SELECT count(*)::int AS count FROM exams"),
        count("SELECT count(*)::int AS count FROM notes WHERE isDraft IS NULL OR isDraft = 0"),
        count("SELECT count(*)::int AS count FROM agent_reports"),
      ]);
      let latestReport = null;
      try {
        latestReport = await dbGet(
          "SELECT id, run_id, kind, summary, created_at FROM agent_reports ORDER BY id DESC LIMIT 1",
        );
      } catch {
        latestReport = null;
      }
      res.json({
        success: true,
        apiVersion: 1,
        exams,
        notes,
        reports,
        latestReport,
        memoFields: ["مادة", "صف", "ترم", "وحدة"],
        memoSections: MEMO_SECTIONS,
        catalog: { "عام": catalogForBranch("عام"), "أزهر": catalogForBranch("أزهر") },
        now: new Date().toISOString(),
      });
    } catch (error) {
      console.log("agent status error:", error.message);
      res.status(500).json({ success: false, message: "تعذر قراءة حالة المنصة" });
    }
  });

  // نشر/تحديث ملخص وحدة (مذكرة نصية بتنسيق المنصة)
  app.post("/api/agent/notes", limiter, requireAgent, async (req, res) => {
    try {
      const body = req.body || {};
      const branch = normalizeBranch(body.branch);
      const subjectKey = normalizeSubjectKey(body.subjectKey);
      const info = getSubjectInfo(subjectKey, branch);
      if (!info) {
        return res.status(400).json({
          success: false,
          message: "مادة غير معروفة",
          allowed: catalogForBranch(branch).map((s) => s.key),
        });
      }
      const memo = String(body.memo || "").trim();
      const lint = lintMemo(memo);
      if (lint.errors.length) {
        return res.status(400).json({
          success: false,
          message: "المذكرة مخالفة لتنسيق المنصة",
          errors: lint.errors,
          warnings: lint.warnings,
        });
      }
      const unit = normalizeWhitespace(body.unit) || getMemoField(memo, "وحدة");
      const term = normalizeWhitespace(body.term) || getMemoField(memo, "ترم");
      const grade = normalizeWhitespace(body.grade) || getMemoField(memo, "صف");
      const title =
        normalizeWhitespace(body.title).slice(0, 160) ||
        `مذكرة ${info.label} — ${unit || "ملخص الوحدة"}`.slice(0, 160);
      const subjectName = getSubjectLabel(subjectKey, branch);
      const subjectGroup = getSubjectGroup(subjectKey, branch);
      const ownerName = normalizeWhitespace(body.ownerName) || "دكتور مستقبلي";
      const source = body.source && typeof body.source === "object"
        ? {
            type: normalizeWhitespace(body.source.type).slice(0, 40),
            name: normalizeWhitespace(body.source.name).slice(0, 200),
            ref: normalizeWhitespace(body.source.ref).slice(0, 300),
          }
        : null;
      const aiDraft = JSON.stringify({
        format: "memo-v1",
        memo,
        meta: { unit, term, grade },
        source,
        lintWarnings: lint.warnings,
        generatedAt: new Date().toISOString(),
        generator: "content-agent",
      });

      const existing = await dbGet(
        "SELECT id FROM notes WHERE subjectKey = ? AND branch = ? AND title = ? AND (isDraft IS NULL OR isDraft = 0) LIMIT 1",
        [subjectKey, branch, title],
      );
      let id;
      let action;
      if (existing) {
        id = existing.id;
        await dbRun(
          "UPDATE notes SET subjectName = ?, subjectGroup = ?, ownerName = ?, size = ?, aiDraft = ?, isDraft = 0 WHERE id = ?",
          [subjectName, subjectGroup, ownerName, "ملخص وحدة", aiDraft, id],
        );
        action = "updated";
      } else {
        const inserted = await dbRun(
          "INSERT INTO notes (title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch, aiDraft, isDraft) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
          [title, subjectKey, subjectName, subjectGroup, ownerName, "ملخص وحدة", "", branch, aiDraft],
        );
        id = inserted.lastID;
        await dbRun("UPDATE notes SET fileUrl = ? WHERE id = ?", [`memo.html?note=${id}`, id]);
        action = "created";
      }
      res.status(200).json({
        success: true,
        id,
        action,
        title,
        subjectName,
        unit,
        url: `memo.html?note=${id}`,
        warnings: lint.warnings,
      });
    } catch (error) {
      console.log("agent notes error:", error.message);
      res.status(500).json({ success: false, message: "تعذر حفظ المذكرة" });
    }
  });

  // نشر بنك أسئلة كامتحان تفاعلي (مع منع التكرار والضم لمذاكرة موجودة بنفس العنوان)
  app.post("/api/agent/exams", limiter, requireAgent, async (req, res) => {
    try {
      const body = req.body || {};
      const branch = normalizeBranch(body.branch);
      const subjectKey = normalizeSubjectKey(body.subjectKey);
      const info = getSubjectInfo(subjectKey, branch);
      if (!info) {
        return res.status(400).json({
          success: false,
          message: "مادة غير معروفة",
          allowed: catalogForBranch(branch).map((s) => s.key),
        });
      }
      const lessonTitle = normalizeWhitespace(body.lessonTitle).slice(0, 180);
      if (!lessonTitle) return res.status(400).json({ success: false, message: "عنوان الدرس/الوحدة مطلوب" });
      if (!Array.isArray(body.questions) || !body.questions.length) {
        return res.status(400).json({ success: false, message: "مفيش أسئلة في الطلب" });
      }
      const { accepted, rejected } = cleanExamQuestions(body.questions.slice(0, 200));
      if (!accepted.length) {
        return res.status(400).json({
          success: false,
          message: "مفيش أسئلة صالحة للنشر",
          rejected,
        });
      }

      const subjectName = getSubjectLabel(subjectKey, branch);
      const subjectGroup = getSubjectGroup(subjectKey, branch);
      const rows = await dbAll(
        "SELECT id, lessonTitle, content FROM exams WHERE subjectKey = ? AND branch = ? ORDER BY id ASC",
        [subjectKey, branch],
      );
      const exams = rows.map((r) => ({
        id: r.id,
        lessonTitle: r.lessonTitle || "",
        questions: parseContent(r.content),
      }));

      let target = null;
      const requestedId = Number(body.examId);
      if (Number.isInteger(requestedId) && requestedId > 0) {
        target = exams.find((e) => Number(e.id) === requestedId);
        if (!target) return res.status(404).json({ success: false, message: "الامتحان المطلوب مش موجود" });
      } else {
        const wanted = dedupeKey(lessonTitle);
        target = exams.find((e) => dedupeKey(e.lessonTitle) === wanted) || null;
      }

      const mode = body.mode === "replace" ? "replace" : "append";

      if (target && mode === "replace") {
        await dbRun("UPDATE exams SET lessonTitle = ?, content = ? WHERE id = ?", [
          lessonTitle,
          JSON.stringify(accepted),
          target.id,
        ]);
        return res.status(200).json({
          success: true,
          examId: target.id,
          action: "replaced",
          added: accepted.length,
          skippedDuplicates: 0,
          rejected,
        });
      }

      const existingKeys = new Set();
      exams.forEach((e) => {
        if (target && Number(e.id) === Number(target.id)) return;
        e.questions.forEach((q) => existingKeys.add(dedupeKey(q && q.q)));
      });
      if (target) {
        target.questions.forEach((q) => existingKeys.add(dedupeKey(q && q.q)));
      }

      const fresh = [];
      let skippedDuplicates = 0;
      accepted.forEach((q) => {
        const key = dedupeKey(q.q);
        if (!key || existingKeys.has(key)) {
          skippedDuplicates += 1;
          return;
        }
        existingKeys.add(key);
        fresh.push(q);
      });

      if (target) {
        const merged = normalizeQuestionList(target.questions).concat(fresh);
        await dbRun("UPDATE exams SET content = ? WHERE id = ?", [JSON.stringify(merged), target.id]);
        return res.status(200).json({
          success: true,
          examId: target.id,
          action: "appended",
          added: fresh.length,
          skippedDuplicates,
          rejected,
        });
      }

      const inserted = await dbRun(
        "INSERT INTO exams (subjectKey, subjectName, subjectGroup, lessonTitle, branch, content) VALUES (?, ?, ?, ?, ?, ?)",
        [subjectKey, subjectName, subjectGroup, lessonTitle, branch, JSON.stringify(fresh)],
      );
      res.status(200).json({
        success: true,
        examId: inserted.lastID,
        action: "created",
        added: fresh.length,
        skippedDuplicates,
        rejected,
      });
    } catch (error) {
      console.log("agent exams error:", error.message);
      res.status(500).json({ success: false, message: "تعذر نشر الامتحان" });
    }
  });

  app.post("/api/agent/exams/:id/update", limiter, requireAgent, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "معرّف الامتحان غير صالح" });
      }
      const questions = Array.isArray(req.body && req.body.questions) ? req.body.questions : [];
      const { accepted, rejected } = cleanExamQuestions(questions);
      if (!accepted.length) {
        return res.status(400).json({ success: false, message: "مفيش أسئلة صالحة بعد التنقية", rejected });
      }
      const result = await dbRun("UPDATE exams SET content = ? WHERE id = ?", [
        JSON.stringify(accepted),
        id,
      ]);
      if (!result.changes) return res.status(404).json({ success: false, message: "الامتحان مش موجود" });
      res.json({ success: true, id, count: accepted.length, rejected });
    } catch (error) {
      console.log("agent exam update error:", error.message);
      res.status(500).json({ success: false, message: "تعذر تحديث الامتحان" });
    }
  });

  app.post("/api/agent/exams/:id/delete", limiter, requireAgent, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "معرّف الامتحان غير صالح" });
      }
      const result = await dbRun("DELETE FROM exams WHERE id = ?", [id]);
      if (!result.changes) return res.status(404).json({ success: false, message: "الامتحان مش موجود" });
      await dbRun("DELETE FROM exam_attempts WHERE exam_id = ?", [id]);
      res.json({ success: true, id });
    } catch (error) {
      console.log("agent exam delete error:", error.message);
      res.status(500).json({ success: false, message: "تعذر حذف الامتحان" });
    }
  });

  // جرد المحتوى المنشور (بالإجابات) عشان الوكيل يراجع ويصلح
  app.get("/api/agent/content", limiter, requireAgent, async (req, res) => {
    try {
      const branchFilter = req.query.branch ? normalizeBranch(req.query.branch) : "";
      const subjectFilter = req.query.subjectKey ? normalizeSubjectKey(req.query.subjectKey) : "";
      const includeMemos = req.query.includeMemos === "1";
      const examRows = await dbAll(
        "SELECT id, subjectKey, subjectName, subjectGroup, lessonTitle, branch, content, created_at FROM exams ORDER BY id ASC",
        [],
      );
      const noteRows = await dbAll(
        "SELECT id, title, subjectKey, subjectName, subjectGroup, ownerName, size, fileUrl, branch, aiDraft, isDraft, created_at FROM notes ORDER BY id ASC",
        [],
      );
      const exams = examRows
        .map((r) => ({
          id: r.id,
          subjectKey: normalizeSubjectKey(r.subjectKey),
          subjectName: getSubjectLabel(r.subjectKey, r.branch, r.subjectName),
          subjectGroup: r.subjectGroup || getSubjectGroup(r.subjectKey, r.branch),
          lessonTitle: r.lessonTitle,
          branch: r.branch,
          createdAt: r.created_at,
          questions: normalizeQuestionList(parseContent(r.content)),
        }))
        .filter((e) => (!branchFilter || e.branch === branchFilter) && (!subjectFilter || e.subjectKey === subjectFilter));

      const notes = [];
      noteRows
        .filter((r) => Number(r.isDraft) !== 1)
        .filter((r) => !branchFilter || r.branch === branchFilter)
        .filter((r) => !subjectFilter || normalizeSubjectKey(r.subjectKey) === subjectFilter)
        .forEach((r) => {
          let draft = null;
          try {
            draft = JSON.parse(r.aiDraft || "null");
          } catch {
            draft = null;
          }
          const isMemo = Boolean(draft && draft.format === "memo-v1" && typeof draft.memo === "string");
          const item = {
            id: r.id,
            title: r.title,
            subjectKey: normalizeSubjectKey(r.subjectKey),
            subjectName: getSubjectLabel(r.subjectKey, r.branch, r.subjectName),
            branch: r.branch,
            ownerName: r.ownerName,
            size: r.size,
            fileUrl: r.fileUrl,
            createdAt: r.created_at,
            isMemo,
            unit: isMemo ? draft.meta && draft.meta.unit : undefined,
            meta: isMemo ? draft.meta : undefined,
            memoChars: isMemo ? draft.memo.length : 0,
          };
          if (isMemo) {
            const lint = lintMemo(draft.memo);
            item.lint = { errors: lint.errors, warnings: lint.warnings };
            if (includeMemos) item.memo = draft.memo;
          }
          notes.push(item);
        });

      res.json({ success: true, exams, notes });
    } catch (error) {
      console.log("agent content error:", error.message);
      res.status(500).json({ success: false, message: "تعذر جلب المحتوى" });
    }
  });

  // تقارير المراجعة الدورية
  app.post("/api/agent/reports", limiter, requireAgent, async (req, res) => {
    try {
      const body = req.body || {};
      const runId = normalizeWhitespace(body.runId).slice(0, 80) || null;
      const kind = normalizeWhitespace(body.kind).slice(0, 40) || "run";
      const summary = normalizeWhitespace(body.summary).slice(0, 2000);
      let details = body.details;
      if (details != null && typeof details !== "string") details = JSON.stringify(details);
      details = String(details || "").slice(0, 200000);
      if (!summary) return res.status(400).json({ success: false, message: "ملخص التقرير مطلوب" });
      const inserted = await dbRun(
        "INSERT INTO agent_reports (run_id, kind, summary, details) VALUES (?, ?, ?, ?)",
        [runId, kind, summary, details],
      );
      res.status(200).json({ success: true, id: inserted.lastID });
    } catch (error) {
      console.log("agent reports error:", error.message);
      res.status(500).json({ success: false, message: "تعذر حفظ التقرير" });
    }
  });

  app.get("/api/agent/reports", limiter, requireAgent, async (req, res) => {
    try {
      const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 10));
      const rows = await dbAll(
        "SELECT id, run_id, kind, summary, details, created_at FROM agent_reports ORDER BY id DESC LIMIT " + limit,
        [],
      );
      res.json({
        success: true,
        reports: rows.map((r) => ({
          id: r.id,
          runId: r.run_id,
          kind: r.kind,
          summary: r.summary,
          details: req.query.includeDetails === "1" ? r.details : undefined,
          createdAt: r.created_at,
        })),
      });
    } catch (error) {
      console.log("agent reports list error:", error.message);
      res.status(500).json({ success: false, message: "تعذر جلب التقارير" });
    }
  });

  // عرض المذكرة النصية للطالب (بتستخدمها صفحة memo.html?note=ID)
  app.get("/api/notes/:id/memo", requireStudentAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "معرّف المذكرة غير صالح" });
      }
      const row = await dbGet(
        "SELECT id, title, subjectName, subjectKey, branch, aiDraft, isDraft FROM notes WHERE id = ?",
        [id],
      );
      if (!row || Number(row.isDraft) === 1) {
        return res.status(404).json({ success: false, message: "المذكرة مش موجودة" });
      }
      let draft = null;
      try {
        draft = JSON.parse(row.aiDraft || "null");
      } catch {
        draft = null;
      }
      if (!draft || draft.format !== "memo-v1" || typeof draft.memo !== "string") {
        return res.status(404).json({ success: false, message: "المذكرة دي مش ملخص نصي" });
      }
      const user = await dbGet("SELECT branch FROM users WHERE phone = ?", [req.studentPhone]);
      const userBranch = normalizeBranch(user && user.branch);
      if (row.branch && row.branch !== "مشترك" && normalizeBranch(row.branch) !== userBranch) {
        return res.status(403).json({ success: false, message: "المذكرة دي مش متاحة لفرعتك" });
      }
      res.json({
        success: true,
        id: row.id,
        title: row.title,
        subjectName: row.subjectName,
        memo: draft.memo,
        meta: draft.meta || {},
      });
    } catch (error) {
      console.log("note memo error:", error.message);
      res.status(500).json({ success: false, message: "تعذر جلب المذكرة" });
    }
  });
};
