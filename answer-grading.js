// answer-grading.js
// تصحيح إجابات الطلاب بالـAI: الطالب يكتب إجابته أو يصوّر حله في الكراسة.
// كل تصحيح بيتخزن في جدول answer_submissions مع الصورة، ودرجة الـAI، والتعليق،
// وأي تعديل بشري. الإجابات اللي الـAI مش واثق فيها بتروح لمراجعة بشرية في الأدمن.
//
// ملاحظة مهمة: الملف ده بيضيف مسارات جديدة بس. مش بيلمس تسليم الامتحان ولا
// حساب النقاط ولا تصحيح الاختياري، عشان سلوك الامتحانات الحالي يفضل زي ما هو.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const { uploadLocalFileToStorage, getSignedFileUrl, downloadStoredFile } = require("./storage.js");
const db = require("./db.js");

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_EXT_BY_MIME = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/webp", ".webp"],
]);
// نسخة البرومبت: لو غيّرنا شكل الطلب بنغيّرها (بتتخزن مع كل تصحيح للمراجعة).
const PROMPT_VERSION = "answer-v1";
// أقل ثقة نقبلها من الـAI من غير مراجعة بشرية.
const REVIEW_CONFIDENCE = (() => {
  const value = Number(process.env.AI_REVIEW_CONFIDENCE);
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : 0.6;
})();
const DEFAULT_ESSAY_MAX = 5;

function toText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function clampNumber(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

// أول كائن JSON في رد الموديل (بيرجّع ساعات ```json ... ```)
function firstJsonObject(text) {
  const raw = String(text || "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (error) {
    return null;
  }
}

function asList(value) {
  const arr = Array.isArray(value) ? value : value ? [value] : [];
  return arr.map((item) => toText(String(item || ""))).filter(Boolean).slice(0, 6);
}

// ============================================================
// برومبت التصحيح: نفس المنطق للنص وللصورة.
// الـAI بيرجّع حكم (صح/صح جزئياً/غلط) + درجة + تعليق قصير + إجابة نموذجية.
// ============================================================
function buildGradingPrompt({ question, modelAnswer, subject, maxScore, source, answerText }) {
  const lines = [
    "انت مصحح امتحانات " + (subject || "رياضيات") + " لطالب أولى ثانوي في مصر.",
    source === "image"
      ? "الطالب حل السؤال في الكراسة وصوّر الحل. اقرأ الصورة الأول: الحل ممكن يكون مكتوب بخط اليد."
      : "الطالب كتب حل السؤال في مربع نص.",
    "قيّم خطوات الحل مش الشكل النهائي بس: لو الخطوات صح والناتج فيه غلطة حسابية صغيرة، ده «صح جزئياً» مش «غلط».",
    "لو الحل ناقص خطوة أساسية، اكتب الناقص في تعليق قصير.",
    "متجاملش ومتقسّيش: الدرجة تعكس الحل الحقيقي. الدرجة النهائية من " + maxScore + ".",
    "لو الصورة مش واضحة أو مش فيها حل مقروء، خلي verdict = \"مش واضح\" و confidence صغيرة (0.2) عشان السؤال يروح لمراجعة بشرية.",
    "",
    "السؤال:",
    question,
    modelAnswer
      ? "\nالإجابة النموذجية (المرجع الأساسي):\n" + modelAnswer
      : "\nمفيش إجابة نموذجية محفوظة — حل السؤال بنفسك صح، واكتب الحل النموذجي في modelAnswer.",
    source === "image"
      ? ""
      : "\nإجابة الطالب (اللي بتقيّمها):\n" + (String(answerText || "").trim() || "(الطالب مبعتش نص)"),
    "",
    "رجّع JSON بس، من غير أي كلام قبله أو بعده، بالشكل ده بالظبط:",
    '{"verdict":"صح" أو "صح جزئياً" أو "غلط" أو "مش واضح","score": رقم من 0 لـ ' +
      maxScore +
      ',"comment":"تعليق قصير جداً (سطر أو سطرين)","missing":["نقاط ناقصة أو غلط"],"modelAnswer":"الحل النموذجي بالخطوات","confidence": رقم من 0 لـ 1}',
    "التعليق والحل النموذجي بالعربي المصري البسيط. خلي modelAnswer مختصر وواضح (٦ سطور كحد أقصى).",
  ];
  return lines.filter(Boolean).join("\n");
}

// ============================================================
// نداء موديل يقدر يقرأ الصور: Gemini الأول (لو المفتاح موجود)، وبعده
// أي مزود متوافق مع OpenAI بيدعم الصور (AI_API_URL + AI_VISION_MODEL).
// كل محاولة ليها تايم آوت، وفيه إعادة محاولة واحدة عند الزحمة.
// ============================================================
function visionModelChain() {
  const chain = [];
  const push = (value) => {
    const model = toText(value);
    if (model && !chain.includes(model)) chain.push(model);
  };
  push(process.env.GEMINI_VISION_MODEL);
  push(process.env.GEMINI_MODEL);
  push("gemini-flash-lite-latest");
  return chain;
}

async function geminiVisionOnce({ apiKey, model, buffer, mimeType, prompt, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType, data: buffer.toString("base64") } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      let detail = "";
      try {
        detail = String(await response.text()).slice(0, 200);
      } catch (readErr) {
        detail = "";
      }
      console.log("Vision Gemini HTTP", model, response.status, detail);
      const retryable = response.status === 429 || response.status >= 500;
      return { ok: false, reason: retryable ? "busy" : "error", model };
    }
    const data = await response.json();
    const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
    const text = parts
      .filter((part) => !part.thought)
      .map((part) => part.text || "")
      .join("")
      .trim();
    if (!text) return { ok: false, reason: "error", model };
    return { ok: true, text, model };
  } catch (error) {
    console.log("Vision Gemini error:", model, error.message);
    return { ok: false, reason: "busy", model };
  } finally {
    clearTimeout(timer);
  }
}

async function openAiVisionOnce({ aiUrl, apiKey, model, buffer, mimeType, prompt, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(aiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: "data:" + mimeType + ";base64," + buffer.toString("base64"), detail: "high" },
              },
            ],
          },
        ],
        temperature: 0.1,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.log("Vision OpenAI-compatible HTTP", model, response.status);
      return { ok: false, reason: response.status === 429 || response.status >= 500 ? "busy" : "error", model };
    }
    const data = await response.json();
    const text = toText(String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || ""));
    if (!text) return { ok: false, reason: "error", model };
    return { ok: true, text, model };
  } catch (error) {
    console.log("Vision OpenAI-compatible error:", model, error.message);
    return { ok: false, reason: "busy", model };
  } finally {
    clearTimeout(timer);
  }
}

async function gradeImageWithAI({ buffer, mimeType, prompt }) {
  const geminiKey = toText(process.env.GEMINI_API_KEY);
  if (geminiKey) {
    for (let round = 0; round < 2; round += 1) {
      for (const model of visionModelChain()) {
        const result = await geminiVisionOnce({
          apiKey: geminiKey,
          model,
          buffer,
          mimeType,
          prompt,
          timeoutMs: 45000,
        });
        if (result.ok) return result;
        if (result.reason === "error") break;
      }
      if (round === 0) await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }
  const apiKey = toText(process.env.AI_API_KEY || process.env.OPENAI_API_KEY);
  const base = toText(process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const aiUrl = toText(process.env.AI_API_URL || (apiKey ? base + "/chat/completions" : ""));
  if (!apiKey || !aiUrl) return { ok: false, reason: "not_configured", model: null };
  const model = toText(process.env.AI_VISION_MODEL || process.env.AI_MODEL) || "gpt-4o-mini";
  for (let round = 0; round < 2; round += 1) {
    const result = await openAiVisionOnce({ aiUrl, apiKey, model, buffer, mimeType, prompt, timeoutMs: 45000 });
    if (result.ok) return result;
    if (result.reason === "error") return result;
    if (round === 0) await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return { ok: false, reason: "busy", model };
}

// التصحيح النصي: Gemini (زي تصحيح المقالي الحالي)، وبعده مزود متوافق مع OpenAI.
async function gradeTextWithAI({ prompt, callGeminiInteractions, callAICompletion }) {
  const geminiKey = toText(process.env.GEMINI_API_KEY);
  if (geminiKey && typeof callGeminiInteractions === "function") {
    const result = await callGeminiInteractions(geminiKey, prompt);
    if (result && result.ok) return result;
  }
  const apiKey = toText(process.env.AI_API_KEY || process.env.OPENAI_API_KEY);
  const base = toText(process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const aiUrl = toText(process.env.AI_API_URL || (apiKey ? base + "/chat/completions" : ""));
  if (!apiKey || !aiUrl || typeof callAICompletion !== "function") {
    return { ok: false, reason: "not_configured", model: null };
  }
  const data = await callAICompletion(aiUrl, apiKey, {
    model: process.env.AI_MODEL || "gpt-5-mini",
    messages: [{ role: "user", content: prompt }],
    temperature: 0.1,
  });
  const text = toText(String((data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || ""));
  if (!text) return { ok: false, reason: "busy", model: null };
  return { ok: true, text, model: process.env.AI_MODEL || "gpt-5-mini" };
}

// تحويل رد الموديل لحكم منظم. أي حاجة مش مفهومة = مراجعة بشرية.
function parseGrade(rawText, maxScore) {
  const parsed = firstJsonObject(rawText);
  if (!parsed) return null;
  const verdictRaw = toText(String(parsed.verdict || ""));
  const score = clampNumber(parsed.score, 0, maxScore);
  const confidence = clampNumber(parsed.confidence, 0, 1);
  const modelAnswer = toText(String(parsed.modelAnswer || parsed.model_answer || "")).slice(0, 2000);
  const comment = toText(String(parsed.comment || parsed.verdict_comment || "")).slice(0, 600);
  let verdict = verdictRaw;
  if (!verdict) {
    if (score === null) verdict = "مش واضح";
    else if (score >= maxScore) verdict = "صح";
    else if (score > 0) verdict = "صح جزئياً";
    else verdict = "غلط";
  }
  return {
    verdict,
    score,
    maxScore,
    comment,
    missing: asList(parsed.missing),
    modelAnswer,
    confidence: confidence === null ? 0.5 : confidence,
    raw: String(rawText || "").slice(0, 4000),
  };
}

// ============================================================
// مساعدات قاعدة البيانات (Promise بدل callbacks)
// ============================================================
function pgGet(sql, params) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function pgAll(sql, params) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

// نقاط السؤال المقالي في العلوم: ٣ نقاط مرة واحدة لكل سؤال لو الدرجة ≥ ٦٠٪.
const ESSAY_POINTS = 3;
const ESSAY_PASS_RATIO = 0.6;
async function awardScienceEssayPoints(phone, unit, number, score, maxScore) {
  const max = Number(maxScore) || 0;
  const value = Number(score);
  if (!phone || !Number.isInteger(unit) || !Number.isInteger(number) || !max || !Number.isFinite(value)) {
    return { pointsAwarded: 0, newPoints: null };
  }
  if (value / max < ESSAY_PASS_RATIO) return { pointsAwarded: 0, newPoints: null };
  try {
    await pgRun(
      `INSERT INTO science_progress (phone, unit, number, selected, is_correct) VALUES (?, ?, ?, NULL, NULL) ON CONFLICT (phone, unit, number) DO NOTHING`,
      [phone, unit, number],
    );
    const marked = await pgGet(
      `UPDATE science_progress SET points_awarded = TRUE
        WHERE phone = ? AND unit = ? AND number = ? AND COALESCE(points_awarded, FALSE) = FALSE
        RETURNING number`,
      [phone, unit, number],
    );
    if (!marked) return { pointsAwarded: 0, newPoints: null };
    const updated = await pgGet(
      `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points`,
      [ESSAY_POINTS, phone],
    );
    return { pointsAwarded: ESSAY_POINTS, newPoints: updated ? Number(updated.points) : null };
  } catch (error) {
    console.log("تعذر إضافة نقاط المقالي:", error && error.message);
    return { pointsAwarded: 0, newPoints: null };
  }
}

// نقاط السؤال المقالي في الامتحانات: ٣ نقاط مرة واحدة لو الدرجة ≥ ٦٠٪.
// البصمة في exam_essay_progress (exam_id + phone + question_index) عشان مفيش تكرار.
async function awardExamEssayPoints(phone, examId, questionIndex, score, maxScore) {
  const max = Number(maxScore) || 0;
  const value = Number(score);
  if (!phone || !Number.isInteger(examId) || !Number.isInteger(questionIndex) || !max || !Number.isFinite(value)) {
    return { pointsAwarded: 0, newPoints: null };
  }
  if (value / max < ESSAY_PASS_RATIO) return { pointsAwarded: 0, newPoints: null };
  try {
    const submitted = await pgGet(`SELECT id FROM exam_attempts WHERE exam_id = ? AND phone = ?`, [examId, phone]);
    if (submitted) return { pointsAwarded: 0, newPoints: null };
    await pgRun(
      `INSERT INTO exam_essay_progress (exam_id, phone, question_index, score, max_score)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (exam_id, phone, question_index) DO UPDATE SET score = EXCLUDED.score, max_score = EXCLUDED.max_score`,
      [examId, phone, questionIndex, value, max],
    );
    const marked = await pgGet(
      `UPDATE exam_essay_progress SET points_awarded = TRUE
        WHERE exam_id = ? AND phone = ? AND question_index = ? AND COALESCE(points_awarded, FALSE) = FALSE
        RETURNING question_index`,
      [examId, phone, questionIndex],
    );
    if (!marked) return { pointsAwarded: 0, newPoints: null };
    const updated = await pgGet(
      `UPDATE users SET points = COALESCE(points, 0) + ? WHERE phone = ? RETURNING points`,
      [ESSAY_POINTS, phone],
    );
    return { pointsAwarded: ESSAY_POINTS, newPoints: updated ? Number(updated.points) : null };
  } catch (error) {
    console.log("تعذر إضافة نقاط المقالي في الامتحان:", error && error.message);
    return { pointsAwarded: 0, newPoints: null };
  }
}

function pgRun(sql, params) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      return resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

// ============================================================
// تخزين الصور: نفس آلية تخزين المذكرات (Supabase Storage) مع بديل محلي
// للتشغيل على الجهاز بس. على Vercel التخزين دايم على Supabase.
// ============================================================
function storeAnswerImage(localPath, mimeType, runtimeUploadDir) {
  return uploadLocalFileToStorage(localPath, "answer" + (IMAGE_EXT_BY_MIME.get(mimeType) || ".jpg"), {
    folder: "answers",
    fallbackDir: runtimeUploadDir,
  });
}

async function readAnswerImage(storedPath, runtimeUploadDir) {
  if (String(storedPath || "").startsWith("local:")) {
    const name = path.basename(String(storedPath).slice("local:".length));
    return fs.promises.readFile(path.join(runtimeUploadDir, name));
  }
  return downloadStoredFile(storedPath);
}

function imageTokenSecret() {
  return toText(process.env.ANSWER_IMAGE_SECRET) || toText(process.env.ADMIN_PASSWORD) || "mostaqbaly-answers";
}

function imageTokenFor(id, expiresAt) {
  return crypto.createHmac("sha256", imageTokenSecret()).update(id + ":" + expiresAt).digest("hex").slice(0, 40);
}

function checkImageToken(id, expiresAt, token) {
  const exp = Number(expiresAt);
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
  const expected = imageTokenFor(id, exp);
  const given = toText(token);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

// ============================================================
// تحميل السؤال المستهدف والتحقق من صلاحية الطالب عليه
// ============================================================
async function loadTarget({ scope, examId, questionIndex, unit, number, phone, normalizeBranch }) {
  if (scope === "science") {
    if (!Number.isInteger(unit) || unit <= 0 || !Number.isInteger(number) || number <= 0) {
      return { error: { status: 400, message: "رقم الوحدة والسؤال مطلوبين" } };
    }
    const question = await pgGet(
      `SELECT unit, number, type, text, options, answer FROM science_questions WHERE unit = ? AND number = ?`,
      [unit, number],
    );
    if (!question || !toText(question.text)) return { error: { status: 404, message: "السؤال غير متاح" } };
    const keys = question.options && typeof question.options === "object" ? Object.keys(question.options) : [];
    if (question.type === "mcq" && keys.length >= 2) {
      return { error: { status: 400, message: "السؤال ده اختياري — التصحيح بالصورة للمقالي بس" } };
    }
    return {
      refKey: "sci:" + unit,
      questionIndex: number,
      question: toText(question.text),
      modelAnswer: toText(question.answer),
      subject: "علوم",
      maxScore: DEFAULT_ESSAY_MAX,
      title: "تقييمات العلوم — الوحدة " + unit + " — سؤال " + number,
      scope: "science",
    };
  }

  const exam = Number.isInteger(examId) && examId > 0 ? await pgGet(`SELECT * FROM exams WHERE id = ?`, [examId]) : null;
  if (!exam) return { error: { status: 404, message: "الامتحان غير موجود" } };
  if (!Number.isInteger(questionIndex) || questionIndex < 0) {
    return { error: { status: 400, message: "رقم السؤال غير صالح" } };
  }
  const user = await pgGet(`SELECT branch FROM users WHERE phone = ?`, [phone]);
  const branch = normalizeBranch ? normalizeBranch(user && user.branch) : "عام";
  if (exam.branch !== "مشترك" && (normalizeBranch ? normalizeBranch(exam.branch) : exam.branch) !== branch) {
    return { error: { status: 403, message: "هذا الامتحان غير متاح لفرعك" } };
  }
  let questions = [];
  try {
    questions = JSON.parse(exam.content || "[]");
  } catch (error) {
    questions = [];
  }
  const question = Array.isArray(questions) ? questions[questionIndex] : null;
  if (!question) return { error: { status: 404, message: "السؤال غير موجود" } };
  const hasOptions = Array.isArray(question.options) && question.options.length > 0;
  if (hasOptions) {
    return { error: { status: 400, message: "السؤال ده اختياري — التصحيح بالصورة والنص للمقالي بس" } };
  }
  const points = clampNumber(question.points, 1, 20);
  return {
    refKey: "exam:" + exam.id,
    questionIndex,
    question: toText(String(question.q || "")),
    modelAnswer: toText(String(question.modelAnswer || question.model_answer || question.exp || "")),
    subject: toText(exam.subjectName) || "رياضيات",
    maxScore: points === null ? DEFAULT_ESSAY_MAX : Math.round(points),
    title: toText(exam.lessonTitle) || "امتحان",
    scope: "exam",
  };
}

// ============================================================
// الحفظ والتصحيح
// ============================================================
async function upsertSubmission({ refKey, questionIndex, phone, source, answerText, image, maxScore }) {
  const result = await pgRun(
    `INSERT INTO answer_submissions
       (ref_key, question_index, phone, source, answer_text, image_path, image_mime, image_bytes, status, ai_max_score, attempts, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 1, NOW())
     ON CONFLICT (ref_key, question_index, phone) DO UPDATE SET
       source = EXCLUDED.source,
       ai_max_score = COALESCE(EXCLUDED.ai_max_score, answer_submissions.ai_max_score),
       answer_text = COALESCE(NULLIF(EXCLUDED.answer_text, ''), answer_submissions.answer_text),
       image_path = COALESCE(EXCLUDED.image_path, answer_submissions.image_path),
       image_mime = COALESCE(EXCLUDED.image_mime, answer_submissions.image_mime),
       image_bytes = COALESCE(EXCLUDED.image_bytes, answer_submissions.image_bytes),
       status = 'pending',
       attempts = answer_submissions.attempts + 1,
       human_score = NULL,
       human_note = NULL,
       reviewed_by = NULL,
       reviewed_at = NULL,
       updated_at = NOW()
     RETURNING id`,
    [
      refKey,
      questionIndex,
      phone,
      source,
      answerText || "",
      image ? image.path : null,
      image ? image.mime : null,
      image ? image.bytes : null,
      maxScore || null,
    ],
  );
  return pgGet(`SELECT * FROM answer_submissions WHERE id = ?`, [result.lastID]);
}

async function runGrading(submission, target, deps) {
  const prompt = buildGradingPrompt({
    question: target.question,
    modelAnswer: target.modelAnswer,
    subject: target.subject,
    maxScore: target.maxScore,
    source: submission.source,
    answerText: submission.answer_text,
  });

  let result;
  if (submission.source === "image") {
    const buffer = await readAnswerImage(submission.image_path, deps.runtimeUploadDir);
    result = await gradeImageWithAI({ buffer, mimeType: submission.image_mime || "image/jpeg", prompt });
  } else {
    result = await gradeTextWithAI({
      prompt,
      callGeminiInteractions: deps.callGeminiInteractions,
      callAICompletion: deps.callAICompletion,
    });
  }

  if (!result || !result.ok) {
    const reason = (result && result.reason) || "error";
    await pgRun(
      `UPDATE answer_submissions
          SET status = 'needs_review', ai_payload = ?, updated_at = NOW()
        WHERE id = ?`,
      [JSON.stringify({ promptVersion: PROMPT_VERSION, reason }), submission.id],
    );
    return {
      ok: false,
      reason,
      message:
        reason === "not_configured"
          ? "التصحيح بالـAI مش مفعّل على المنصة دلوقتي. إجابتك اتحفظت وهتتصحح يدوي من الأدمن."
          : "المصحح الذكي مشغول دلوقتي. إجابتك اتحفظت وهيتصحح تلقائياً أو يدوي — مش محتاج تعيد الرفع.",
    };
  }

  const grade = parseGrade(result.text, target.maxScore);
  if (!grade) {
    await pgRun(
      `UPDATE answer_submissions
          SET status = 'needs_review', ai_payload = ?, ai_model = ?, updated_at = NOW()
        WHERE id = ?`,
      [JSON.stringify({ promptVersion: PROMPT_VERSION, raw: String(result.text || "").slice(0, 4000) }), result.model || null, submission.id],
    );
    return { ok: false, reason: "unparsed", message: "الإجابة اتحفظت، والتصحيح محتاج مراجعة بشرية." };
  }

  const needsReview = grade.confidence < REVIEW_CONFIDENCE || grade.score === null || grade.verdict === "مش واضح";
  await pgRun(
    `UPDATE answer_submissions
        SET status = ?, ai_score = ?, ai_max_score = ?, ai_verdict = ?, ai_comment = ?,
            ai_model_answer = ?, ai_confidence = ?, ai_model = ?, ai_payload = ?, updated_at = NOW()
      WHERE id = ?`,
    [
      needsReview ? "needs_review" : "graded",
      grade.score,
      grade.maxScore,
      grade.verdict,
      grade.comment,
      grade.modelAnswer,
      grade.confidence,
      result.model || null,
      JSON.stringify({ promptVersion: PROMPT_VERSION, missing: grade.missing, raw: grade.raw }),
      submission.id,
    ],
  );
  return { ok: true, needsReview };
}

async function publicSubmission(row, deps) {
  if (!row) return null;
  let imageUrl = null;
  if (row.image_path) {
    if (String(row.image_path).startsWith("local:")) {
      const expiresAt = Math.floor(Date.now() / 1000) + 3600;
      imageUrl = "/api/answer-submissions/" + row.id + "/image?e=" + expiresAt + "&t=" + imageTokenFor(row.id, expiresAt);
    } else {
      try {
        imageUrl = await getSignedFileUrl(row.image_path, 3600);
      } catch (error) {
        imageUrl = null;
      }
    }
  }
  const aiScore = row.ai_score === null || row.ai_score === undefined ? null : Number(row.ai_score);
  const humanScore = row.human_score === null || row.human_score === undefined ? null : Number(row.human_score);
  let payload = null;
  try {
    payload = row.ai_payload && typeof row.ai_payload === "string" ? JSON.parse(row.ai_payload) : row.ai_payload;
  } catch (error) {
    payload = null;
  }
  return {
    id: row.id,
    scope: String(row.ref_key || "").split(":")[0],
    questionIndex: Number(row.question_index),
    source: row.source,
    status: row.status,
    attempts: Number(row.attempts || 1),
    answerText: row.answer_text || "",
    imageUrl,
    aiScore,
    humanScore,
    score: humanScore === null ? aiScore : humanScore,
    maxScore: row.ai_max_score === null || row.ai_max_score === undefined ? null : Number(row.ai_max_score),
    verdict: row.ai_verdict || "",
    comment: row.ai_comment || "",
    modelAnswer: row.ai_model_answer || "",
    missing: (payload && Array.isArray(payload.missing) && payload.missing) || [],
    confidence: row.ai_confidence === null || row.ai_confidence === undefined ? null : Number(row.ai_confidence),
    needsReview: row.status === "needs_review",
    humanNote: row.human_note || "",
    updatedAt: row.updated_at,
    depsVersion: PROMPT_VERSION,
  };
}

// ============================================================
// المسارات
// ============================================================
// نص السؤال لكل إجابة في قايمة الأدمن: من امتحان أو من تقييمات العلوم.
async function attachQuestionText(rows, submissions) {
  const examCache = new Map();
  const scienceRows = [];
  for (let index = 0; index < rows.length; index += 1) {
    const refKey = String(rows[index].ref_key || "");
    const item = submissions[index];
    if (!item) continue;
    if (refKey.startsWith("exam:")) {
      const examId = Number(refKey.split(":")[1]);
      try {
        if (!examCache.has(examId)) {
          examCache.set(examId, await pgGet(`SELECT content FROM exams WHERE id = ?`, [examId]));
        }
        const exam = examCache.get(examId);
        let questions = [];
        try {
          questions = JSON.parse((exam && exam.content) || "[]");
        } catch (error) {
          questions = [];
        }
        const question = Array.isArray(questions) ? questions[Number(rows[index].question_index)] : null;
        item.questionText = toText(String((question && question.q) || ""));
      } catch (error) {
        item.questionText = "";
      }
    } else if (refKey.startsWith("sci:")) {
      scienceRows.push({ item, unit: Number(refKey.split(":")[1]), number: Number(rows[index].question_index) });
    }
  }
  for (const entry of scienceRows) {
    try {
      const question = await pgGet(`SELECT text FROM science_questions WHERE unit = ? AND number = ?`, [entry.unit, entry.number]);
      entry.item.questionText = toText(String((question && question.text) || ""));
    } catch (error) {
      entry.item.questionText = "";
    }
  }
}

module.exports = function registerAnswerGrading(app, deps) {
  const { requireAdmin, requireStudentAuth, rateLimit, normalizeText, normalizeBranch, runtimeUploadDir } = deps;
  const runtime = { ...deps, runtimeUploadDir };

  // فتح ملف أي مذكرة من لوحة التحكم: بيرجّع رابط موقّع من تخزين المنصة.
  app.get("/api/admin/notes/:id/file", requireAdmin, async (req, res) => {
    const noteId = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(noteId) || noteId <= 0) {
      return res.status(400).json({ success: false, message: "رقم المذكرة غير صحيح" });
    }
    let row = null;
    try {
      row = await pgGet("SELECT id, title, fileUrl FROM notes WHERE id = ?", [noteId]);
    } catch (err) {
      return res.status(500).json({ success: false, message: "تعذر جلب المذكرة" });
    }
    if (!row) return res.status(404).json({ success: false, message: "المذكرة غير موجودة" });
    const fileRef = String(row.fileUrl || "").trim();
    if (!fileRef) return res.status(404).json({ success: false, message: "مفيش ملف مرفوع للمذكرة دي" });
    if (/^https?:\/\//i.test(fileRef)) return res.redirect(fileRef);
    try {
      const signed = await getSignedFileUrl(fileRef, 3600);
      return res.redirect(signed);
    } catch (err) {
      return res.status(502).json({ success: false, message: "تعذر فتح ملف المذكرة" });
    }
  });

  const answerLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => String(req.studentPhone || req.ip || "anon"),
    message: { success: false, message: "طلبات كثيرة جداً، استنى شوية وجرّب تاني" },
  });

  const imageUpload = multer({
    dest: runtimeUploadDir,
    limits: { fileSize: MAX_IMAGE_BYTES },
    fileFilter: (req, file, callback) => {
      const mime = String(file.mimetype || "").toLowerCase();
      if (!IMAGE_EXT_BY_MIME.has(mime)) {
        const error = new Error("لازم ترفع صورة (PNG أو JPG أو WEBP)");
        error.code = "INVALID_FILE_TYPE";
        return callback(error);
      }
      return callback(null, true);
    },
  });

  // أخطاء الرفع الخاصة بينا (الحجم والنوع) لازم ترجع برسالة مفهومة للطالب،
  // مش برسالة رفع المذكرات العامة اللي بتتكلم عن ٢٠ ميجا وPDF.
  function imageUploadMiddleware(req, res, next) {
    imageUpload.single("image")(req, res, (error) => {
      if (!error) return next();
      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ success: false, message: "أقصى حجم للصورة ٥ ميجا. صوّرها بدقة أقل وجرّب تاني." });
      }
      if (error.code === "INVALID_FILE_TYPE") {
        return res.status(400).json({ success: false, message: "لازم ترفع صورة (PNG أو JPG أو WEBP)." });
      }
      console.log("خطأ رفع صورة الإجابة:", error && error.message);
      return res.status(400).json({ success: false, message: "تعذر رفع الصورة، جرّب تاني." });
    });
  }

  function readRefFromBody(body, query) {
    const source = body && Object.keys(body).length ? body : query || {};
    const scope = toText(String(source.scope || "exam")) === "science" ? "science" : "exam";
    return {
      scope,
      examId: Number(source.examId),
      questionIndex: Number(source.questionIndex),
      unit: Number(source.unit),
      number: Number(source.number),
    };
  }

  async function handleUpload(req, res, source) {
    const ref = readRefFromBody(req.body, req.query);
    let target;
    try {
      target = await loadTarget({ ...ref, phone: req.studentPhone, normalizeBranch });
    } catch (error) {
      return res.status(500).json({ success: false, message: "تعذر تحميل السؤال" });
    }
    if (target.error) return res.status(target.error.status).json({ success: false, message: target.error.message });

    const textAnswer = normalizeText ? normalizeText(String(req.body.answerText || req.body.text || "")) : toText(String(req.body.answerText || req.body.text || ""));
    if (source === "text" && textAnswer.length < 3) {
      return res.status(400).json({ success: false, message: "اكتب إجابتك الأول (٣ حروف على الأقل) وبعدين اطلب التصحيح" });
    }
    if (source === "text" && textAnswer.length > 4000) {
      return res.status(400).json({ success: false, message: "الإجابة طويلة جداً، اختصرها شوية" });
    }

    let image = null;
    if (source === "image") {
      if (!req.file) return res.status(400).json({ success: false, message: "مفيش صورة مرفوعة" });
      if (req.file.size > MAX_IMAGE_BYTES) {
        try {
          fs.unlinkSync(req.file.path);
        } catch (error) {
          /* الملف المؤقت مش موجود */
        }
        return res.status(413).json({ success: false, message: "أقصى حجم للصورة ٥ ميجا. صوّرها بدقة أقل وجرّب تاني." });
      }
      try {
        const storedPath = await storeAnswerImage(req.file.path, String(req.file.mimetype || "").toLowerCase(), runtimeUploadDir);
        image = { path: storedPath, mime: String(req.file.mimetype || "").toLowerCase(), bytes: req.file.size };
      } catch (error) {
        console.log("تعذر تخزين صورة الإجابة:", error && error.message);
        return res.status(503).json({
          success: false,
          message: "خدمة تخزين الصور مش متاحة دلوقتي. جرّب تاني بعد شوية أو اكتب إجابتك في المربع.",
        });
      } finally {
        fs.unlink(req.file.path, () => {});
      }
    }

    let submission;
    try {
      submission = await upsertSubmission({
        refKey: target.refKey,
        questionIndex: target.questionIndex,
        phone: req.studentPhone,
        source,
        answerText: source === "text" ? textAnswer : "",
        image,
        maxScore: target.maxScore,
      });
    } catch (error) {
      console.log("تعذر حفظ إجابة الطالب:", error && error.message);
      return res.status(500).json({ success: false, message: "تعذر حفظ إجابتك" });
    }

    let grading = { ok: true, needsReview: false };
    try {
      grading = await runGrading(submission, target, runtime);
    } catch (error) {
      console.log("تعذر تصحيح الإجابة:", error && error.message);
      await pgRun(`UPDATE answer_submissions SET status = 'needs_review', updated_at = NOW() WHERE id = ?`, [submission.id]).catch(() => {});
      grading = { ok: false, reason: "error", message: "إجابتك اتحفظت، والتصحيح محتاج مراجعة بشرية." };
    }

    const saved = await pgGet(`SELECT * FROM answer_submissions WHERE id = ?`, [submission.id]);

    // نقاط المقالي في تقييمات العلوم: ٣ نقاط مرة واحدة لو الدرجة ≥ ٦٠٪.
    let pointsAwarded = 0;
    let newPoints = null;
    if (String(target.refKey || "").startsWith("sci:") && saved && saved.score !== null && saved.score !== undefined) {
      const award = await awardScienceEssayPoints(
        req.studentPhone,
        Number(String(target.refKey).split(":")[1]),
        Number(target.questionIndex),
        Number(saved.score),
        Number(saved.ai_max_score || saved.max_score || target.maxScore || 0),
      );
      pointsAwarded = award.pointsAwarded;
      newPoints = award.newPoints;
    }
    // نفس المنطق للامتحانات: ٣ نقاط مرة واحدة لو الدرجة ≥ ٦٠٪.
    if (String(target.refKey || "").startsWith("exam:") && saved && saved.score !== null && saved.score !== undefined) {
      const examAward = await awardExamEssayPoints(
        req.studentPhone,
        Number(String(target.refKey).split(":")[1]),
        Number(target.questionIndex),
        Number(saved.score),
        Number(saved.ai_max_score || saved.max_score || target.maxScore || 0),
      );
      pointsAwarded = examAward.pointsAwarded;
      newPoints = examAward.newPoints;
    }

    return res.status(200).json({
      success: true,
      pointsAwarded,
      newPoints,
      submission: await publicSubmission(saved, runtime),
      grading: {
        ok: Boolean(grading.ok),
        needsReview: Boolean(grading.needsReview || !grading.ok),
        message: grading.message || null,
      },
    });
  }

  // نشر امتحان بيقبل أسئلة مقالية (بدون اختيارات) جنب الاختيارية.
  // الأسئلة المقالية بتتصحح بالـAI من النص أو صورة الحل.
  app.post("/api/admin/exams/publish-with-essays", requireAdmin, async (req, res) => {
    const body = req.body || {};
    const questions = Array.isArray(body.questions) ? body.questions : [];
    const lessonTitle = String(body.lessonTitle || "").trim();
    const subjectKey = String(body.subjectKey || "").trim();
    const subjectName = String(body.subjectName || "").trim();
    const subjectGroup = String(body.subjectGroup || "general").trim() || "general";
    const branch = String(body.branch || "عام").trim() || "عام";

    if (!lessonTitle || !subjectKey || !questions.length) {
      return res.status(400).json({ success: false, message: "بيانات الامتحان غير مكتملة" });
    }

    const clean = [];
    for (const q of questions) {
      const text = String((q && q.q) || "").trim();
      if (!text) continue;
      const options = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean) : [];
      const points = Number.isFinite(Number(q.points))
        ? Math.max(1, Math.min(10, Math.round(Number(q.points))))
        : 2;
      if (options.length >= 2) {
        clean.push({
          q: text,
          options,
          correct: Number.isInteger(q.correct) ? Math.max(0, Math.min(q.correct, options.length - 1)) : 0,
          exp: q.exp ? String(q.exp).trim() : "",
          points,
        });
      } else {
        clean.push({
          q: text,
          options: [],
          type: "essay",
          modelAnswer: String(q.modelAnswer || q.model_answer || "").trim(),
          exp: q.exp ? String(q.exp).trim() : "",
          points,
        });
      }
    }

    if (!clean.length) {
      return res.status(400).json({ success: false, message: "لا توجد أسئلة صالحة للنشر" });
    }

    try {
      const result = await pgRun(
        `INSERT INTO exams (subjectKey, subjectName, subjectGroup, lessonTitle, branch, content) VALUES (?, ?, ?, ?, ?, ?)`,
        [subjectKey, subjectName, subjectGroup, lessonTitle, branch, JSON.stringify(clean)],
      );
      const draftId = Number(body.draftId);
      if (Number.isInteger(draftId) && draftId > 0) {
        await pgRun(`DELETE FROM exam_drafts WHERE id = ?`, [draftId]).catch(() => {});
      }
      return res.status(200).json({ success: true, id: result && result.lastID, message: "تم نشر الأسئلة بنجاح" });
    } catch (err) {
      console.log("خطأ في نشر الامتحان:", err && err.message);
      return res.status(500).json({ success: false, message: "خطأ في نشر الامتحان" });
    }
  });

  // رفع صورة حل السؤال (multipart، حد أقصى ٥ ميجا، صور بس)
  app.post(
    "/api/answer-submissions/image",
    requireStudentAuth,
    answerLimiter,
    imageUploadMiddleware,
    (req, res) => handleUpload(req, res, "image"),
  );

  // تصحيح إجابة مكتوبة لنفس السؤال (نفس الجدول ونفس شكل الرد)
  app.post("/api/answer-submissions/text", requireStudentAuth, answerLimiter, (req, res) => handleUpload(req, res, "text"));

  // آخر تصحيح محفوظ لسؤال معيّن (عشان الطالب يشوف نتيجته لما يرجع للسؤال)
  app.get("/api/answer-submissions", requireStudentAuth, async (req, res) => {
    const ref = readRefFromBody(null, req.query);
    try {
      const target = await loadTarget({ ...ref, phone: req.studentPhone, normalizeBranch });
      if (target.error) return res.status(200).json({ success: true, submission: null });
      const row = await pgGet(
        `SELECT * FROM answer_submissions WHERE ref_key = ? AND question_index = ? AND phone = ? LIMIT 1`,
        [target.refKey, target.questionIndex, req.studentPhone],
      );
      return res.status(200).json({ success: true, submission: await publicSubmission(row, runtime) });
    } catch (error) {
      return res.status(200).json({ success: true, submission: null });
    }
  });

  // صورة الإجابة: توكن موقّع (للأدمن) أو جلسة الطالب صاحب الإجابة.
  app.get("/api/answer-submissions/:id/image", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).end();
    const signed = checkImageToken(id, req.query.e, req.query.t);
    if (!signed) {
      const adminToken = String(req.headers["x-admin-token"] || "");
      const studentToken = String(req.headers["x-student-token"] || "");
      if (!adminToken && !studentToken) return res.status(401).end();
      const session = await pgGet(`SELECT kind, phone FROM sessions WHERE token = ?`, [adminToken || studentToken]).catch(() => null);
      if (!session) return res.status(401).end();
      const row = await pgGet(`SELECT phone FROM answer_submissions WHERE id = ?`, [id]).catch(() => null);
      if (!row) return res.status(404).end();
      if (session.kind !== "admin" && session.phone !== row.phone) return res.status(403).end();
    }
    const row = await pgGet(`SELECT image_path, image_mime FROM answer_submissions WHERE id = ?`, [id]).catch(() => null);
    if (!row || !row.image_path) return res.status(404).end();
    try {
      const buffer = await readAnswerImage(row.image_path, runtimeUploadDir);
      res.set("Content-Type", row.image_mime || "image/jpeg");
      res.set("Cache-Control", "private, max-age=600");
      return res.send(buffer);
    } catch (error) {
      return res.status(404).end();
    }
  });

  // ============ الأدمن ============
  app.get("/api/admin/answer-submissions", requireAdmin, async (req, res) => {
    const status = toText(String(req.query.status || ""));
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 40));
    const allowed = new Set(["pending", "graded", "needs_review", "reviewed", "failed"]);
    try {
      const rows = await pgAll(
        `SELECT s.*, u.name AS student_name, e.lessonTitle AS exam_title
           FROM answer_submissions s
           LEFT JOIN users u ON u.phone = s.phone
           LEFT JOIN exams e ON ('exam:' || e.id) = s.ref_key
          WHERE (? = '' OR s.status = ?)
          ORDER BY s.updated_at DESC
          LIMIT ?`,
        [allowed.has(status) ? status : "", allowed.has(status) ? status : "", limit],
      );
      const submissions = [];
      for (const row of rows) {
        const item = await publicSubmission(row, runtime);
        item.studentName = row.student_name || "";
        item.studentPhone = row.phone;
        item.title = row.exam_title || (String(row.ref_key || "").startsWith("sci:") ? "تقييمات العلوم — الوحدة " + String(row.ref_key).split(":")[1] : "");
        item.questionText = "";
        submissions.push(item);
      }
      // نص السؤال بيتجاب من مصدره (امتحان أو علوم) عشان الأدمن يقرأ السؤال جنب الصورة
      await attachQuestionText(rows, submissions);
      return res.status(200).json({ success: true, count: submissions.length, submissions });
    } catch (error) {
      console.log("تعذر جلب إجابات الطلاب:", error && error.message);
      return res.status(500).json({ success: false, message: "تعذر جلب الإجابات" });
    }
  });

  app.post("/api/admin/answer-submissions/review", requireAdmin, async (req, res) => {
    const id = Number(req.body && req.body.id);
    const action = toText(String((req.body && req.body.action) || "accept"));
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: "معرّف الإجابة غير صالح" });
    const row = await pgGet(`SELECT * FROM answer_submissions WHERE id = ?`, [id]).catch(() => null);
    if (!row) return res.status(404).json({ success: false, message: "الإجابة غير موجودة" });
    const note = toText(String((req.body && req.body.note) || "")).slice(0, 600);

    if (action === "regrade") {
      try {
        const refKey = String(row.ref_key || "");
        const scope = refKey.startsWith("sci:") ? "science" : "exam";
        const target = await loadTarget({
          scope,
          examId: scope === "exam" ? Number(refKey.split(":")[1]) : NaN,
          questionIndex: Number(row.question_index),
          unit: scope === "science" ? Number(refKey.split(":")[1]) : NaN,
          number: Number(row.question_index),
          phone: row.phone,
          normalizeBranch,
        });
        if (target.error) return res.status(400).json({ success: false, message: target.error.message });
        await pgRun(
          `UPDATE answer_submissions
              SET status = 'pending', human_score = NULL, human_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = NOW()
            WHERE id = ?`,
          [id],
        );
        const grading = await runGrading(row, target, runtime);
        const fresh = await pgGet(`SELECT * FROM answer_submissions WHERE id = ?`, [id]);
        return res.status(200).json({ success: true, regraded: true, grading, submission: await publicSubmission(fresh, runtime) });
      } catch (error) {
        console.log("تعذر إعادة تصحيح الإجابة:", error && error.message);
        return res.status(500).json({ success: false, message: "تعذر إعادة التصحيح" });
      }
    }

    let humanScore = null;
    if (action === "override") {
      humanScore = clampNumber(req.body && req.body.score, 0, Number(row.ai_max_score || DEFAULT_ESSAY_MAX));
      if (humanScore === null) return res.status(400).json({ success: false, message: "اكتب درجة صحيحة" });
    } else if (action === "accept") {
      humanScore = row.ai_score === null || row.ai_score === undefined ? null : Number(row.ai_score);
      if (humanScore === null) return res.status(400).json({ success: false, message: "مفيش درجة من الـAI تعتمدها — اكتب الدرجة بنفسك" });
    } else {
      return res.status(400).json({ success: false, message: "الإجراء غير معروف" });
    }

    await pgRun(
      `UPDATE answer_submissions
          SET status = 'reviewed', human_score = ?, human_note = ?, reviewed_by = 'admin', reviewed_at = NOW(), updated_at = NOW()
        WHERE id = ?`,
      [humanScore, note, id],
    ).catch((error) => {
      console.log("تعذر حفظ مراجعة الإجابة:", error && error.message);
      throw error;
    });
    const fresh = await pgGet(`SELECT * FROM answer_submissions WHERE id = ?`, [id]);
    return res.status(200).json({ success: true, submission: await publicSubmission(fresh, runtime) });
  });

  // ================= جلسة مذاكرة جماعية =================
  // حضور لحظي بسيط: كل طالب بيبعت نبضة كل ~١٢ ثانية، والصفحة بتسأل كل ~٦ ثواني.
  // الجلسة مشتركة: بدايتها = أقدم وقت بدأ فيه حد موجود دلوقتي، فالتايمر واحد للكل.
  let studyRoomTableReady = false;
  async function ensureStudyRoomTable() {
    if (studyRoomTableReady) return;
    await pgRun(
      `CREATE TABLE IF NOT EXISTS study_room_presence (
         phone TEXT NOT NULL,
         room TEXT NOT NULL,
         name TEXT,
         avatar TEXT,
         status TEXT DEFAULT 'studying',
         session_minutes INTEGER DEFAULT 25,
         session_started_at TIMESTAMPTZ,
         updated_at TIMESTAMPTZ DEFAULT NOW(),
         PRIMARY KEY (phone, room)
       )`,
      [],
    );
    studyRoomTableReady = true;
  }

  const STUDY_ROOM_STATUS = new Set(["studying", "break", "away"]);
  function cleanRoomKey(value) {
    const raw = String(value || "").trim().toLowerCase();
    const safe = raw.replace(/[^a-z0-9_-]/g, "");
    return safe ? safe.slice(0, 32) : "general";
  }

  app.post("/api/study-room/presence", requireStudentAuth, async (req, res) => {
    try {
      await ensureStudyRoomTable();
      const room = cleanRoomKey(req.body && req.body.room);
      const name = normalizeText(req.body && req.body.name).slice(0, 40) || "طالب";
      const avatar = normalizeText(req.body && req.body.avatar).slice(0, 8) || "🎧";
      const status = STUDY_ROOM_STATUS.has(String(req.body && req.body.status)) ? String(req.body.status) : "studying";
      const minutes = [25, 50].includes(Number(req.body && req.body.sessionMinutes)) ? Number(req.body.sessionMinutes) : 25;
      const existing = await pgGet(`SELECT * FROM study_room_presence WHERE phone = ? AND room = ?`, [req.studentPhone, room]);
      let startedAt = existing && existing.session_started_at ? new Date(existing.session_started_at) : new Date();
      if (req.body && req.body.restart === true) startedAt = new Date();
      const iso = startedAt.toISOString();
      if (existing) {
        await pgRun(
          `UPDATE study_room_presence SET name = ?, avatar = ?, status = ?, session_minutes = ?, session_started_at = ?, updated_at = NOW()
            WHERE phone = ? AND room = ?`,
          [name, avatar, status, minutes, iso, req.studentPhone, room],
        );
      } else {
        await pgRun(
          `INSERT INTO study_room_presence (phone, room, name, avatar, status, session_minutes, session_started_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
          [req.studentPhone, room, name, avatar, status, minutes, iso],
        );
      }
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: "تعذر تحديث الحضور", detail: String(err && err.message || err).slice(0, 160) });
    }
  });

  app.get("/api/study-room/state", requireStudentAuth, async (req, res) => {
    try {
      await ensureStudyRoomTable();
      const room = cleanRoomKey(req.query && req.query.room);
      const members = await pgAll(
        `SELECT name, avatar, status, session_minutes, session_started_at
           FROM study_room_presence
          WHERE room = ? AND updated_at > NOW() - INTERVAL '40 seconds'
          ORDER BY session_started_at ASC NULLS LAST, name ASC`,
        [room],
      );
      let startedAt = null;
      let minutes = 25;
      if (members && members.length) {
        const first = members[0];
        startedAt = first.session_started_at || null;
        minutes = Number(first.session_minutes) || 25;
      }
      return res.json({
        success: true,
        room,
        minutes,
        startedAt: startedAt ? new Date(startedAt).toISOString() : null,
        serverNow: new Date().toISOString(),
        members: (members || []).map((m) => ({
          name: m.name || "طالب",
          avatar: m.avatar || "🎧",
          status: m.status || "studying",
          studyingFrom: m.session_started_at ? new Date(m.session_started_at).toISOString() : null,
        })),
      });
    } catch (err) {
      return res.status(500).json({ success: false, message: "تعذر تحميل الجلسة" });
    }
  });

  app.post("/api/study-room/leave", requireStudentAuth, async (req, res) => {
    try {
      await ensureStudyRoomTable();
      const room = cleanRoomKey(req.body && req.body.room);
      await pgRun(`DELETE FROM study_room_presence WHERE phone = ? AND room = ?`, [req.studentPhone, room]);
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, message: "تعذر الخروج من الجلسة" });
    }
  });

};
