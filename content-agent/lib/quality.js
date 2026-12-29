// lib/quality.js — فحوصات الجودة المحلية (بدون AI) للمذكرات والأسئلة.
// نفس قواعد مولّد المذكرات memo.html وواجهة المنصة.

const MEMO_SECTIONS = [
  "فكرة", "مفهوم", "مخطط", "قطرات", "جدول", "خطوات",
  "خطأ", "ركز", "سؤال", "مراجعة", "كبسولة", "ختام", "ستيكر", "صفحة",
];
const ANSWER_LETTERS = ["أ", "ب", "ج", "د"];

function normText(value) {
  return String(value == null ? "" : value)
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

function getMemoField(text, field) {
  const re = new RegExp("^\\s*" + field + "\\s*:\\s*(.+)$", "m");
  const m = String(text || "").match(re);
  return m ? m[1].trim() : "";
}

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

// فحص المذكرة: errors = لازم تتصلح، warnings = للمراجعة
function lintMemo(text) {
  const errors = [];
  const warnings = [];
  const memo = String(text || "").trim();
  if (!memo) return { errors: ["المذكرة فاضية"], warnings };
  if (memo.length < 200) errors.push("المذكرة قصيرة جدًا");
  if (memo.length > 200000) errors.push("المذكرة طويلة جدًا");
  ["مادة", "صف", "ترم", "وحدة"].forEach((k) => {
    if (!getMemoField(memo, k)) errors.push(`ناقص سطر «${k}:» في أول المذكرة`);
  });
  const blocks = parseMemoBlocks(memo);
  const contentBlocks = blocks.filter((b) => !["#", "##", "صفحة"].includes(b.name));
  if (contentBlocks.length < 3) errors.push("المذكرة أقل من 3 أقسام محتوى");
  blocks.forEach((b) => {
    if (["#", "##", "صفحة"].includes(b.name)) return;
    if (!MEMO_SECTIONS.includes(b.name)) {
      errors.push(`قسم غير معروف: [${b.name}]`);
      return;
    }
    if (b.name === "فكرة" && !b.lines.length) errors.push("[فكرة] فاضية");
    if (b.name === "مفهوم" && (!b.title || !b.lines.length)) errors.push("[مفهوم] ناقص عنوان أو شرح");
    if (b.name === "مخطط" && b.lines.length !== 4) errors.push("[مخطط] لازم 4 عناصر بالظبط");
    if (b.name === "قطرات") {
      const nums = b.lines.map(arabicToInt);
      if (nums.some((n) => !Number.isFinite(n))) errors.push("[قطرات] كل سطر لازم يكون رقم");
      else if (nums.reduce((a, c) => a + c, 0) !== 100) errors.push("[قطرات] مجموع الأرقام لازم 100");
    }
    if (b.name === "خطوات" && (b.lines.length < 3 || b.lines.length > 5)) errors.push("[خطوات] لازم 3 لـ 5");
    if (b.name === "جدول") {
      if (b.lines.length < 2) errors.push("[جدول] ناقص صفوف");
      else if (b.lines.some((l) => !l.includes("|"))) errors.push("[جدول] لازم | بين الأعمدة");
    }
    if (b.name === "سؤال") {
      const options = b.lines.filter((l) => /^[-•*]\s+/.test(l));
      const answerLine = b.lines.find((l) => /^الإجابة\s*[:：]/.test(l));
      const letter = answerLine ? answerLine.replace(/^الإجابة\s*[:：]\s*/, "").trim() : "";
      const idx = ANSWER_LETTERS.indexOf(letter);
      if (options.length !== 4) errors.push("[سؤال] لازم 4 اختيارات تبدأ بـ -");
      if (!answerLine) errors.push("[سؤال] ناقص سطر الإجابة");
      else if (idx < 0 || idx >= Math.max(options.length, 1)) errors.push("[سؤال] حرف الإجابة لازم أ/ب/ج/د");
    }
    if (b.name === "كبسولة" && (b.lines.length < 1 || b.lines.length > 3)) errors.push("[كبسولة] من سطر لـ 3");
    if (b.name === "مراجعة" && !b.lines.length) errors.push("[مراجعة] فاضية");
  });
  const checks = (memo.match(/\[تحقق\]/g) || []).length;
  if (checks) warnings.push(`فيه ${checks} موضع [تحقق]`);
  return { errors, warnings };
}

// فحص سؤال واحد (قواعد الهوية: 4 اختيارات + شرح)
function questionIssues(q) {
  const errors = [];
  const warnings = [];
  if (!q || typeof q !== "object") return { errors: ["سؤال غير صالح"], warnings };
  const text = String(q.q || "").trim();
  const options = Array.isArray(q.options) ? q.options.map((o) => String(o == null ? "" : o).trim()) : [];
  const correct = Number(q.correct);
  const exp = String(q.exp || "").trim();
  if (text.length < 8) errors.push("نص السؤال قصير");
  if (options.length !== 4) errors.push("عدد الاختيارات مش 4");
  if (options.some((o) => !o)) errors.push("فيه اختيار فاضي");
  if (new Set(options.map((o) => normText(o))).size !== new Set(options.map((o) => normText(o))).size) errors.push("اختيارات مكررة");
  if (!Number.isInteger(correct) || correct < 0 || correct >= Math.max(options.length, 1)) errors.push("رقم الإجابة الصحيحة غير صالح");
  if (exp.length < 8) errors.push("الشرح ناقص");
  if (/كل\s*ما\s*سبق|لا\s*شيء\s*مما\s*سبق|جميع\s*ما\s*سبق/i.test(options.join(" "))) warnings.push("اختيار عام (كل ما سبق)");
  if (/\b(whatsapp|telegram|t\.me|wa\.me|@[a-z0-9_]{3,})\b/i.test(text + " " + options.join(" "))) {
    warnings.push("ممكن يكون فيه اسم/رابط قناة");
  }
  return { errors, warnings };
}

// فحص كل أسئلة امتحان مع كشف التكرار
function lintQuestions(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const seen = new Map();
  return list.map((q, index) => {
    const issues = questionIssues(q);
    const key = normText(q && q.q);
    if (key && seen.has(key)) {
      issues.warnings.push(`مكرر مع السؤال رقم ${seen.get(key) + 1}`);
    } else if (key) {
      seen.set(key, index);
    }
    return { index, errors: issues.errors, warnings: issues.warnings };
  });
}

module.exports = { MEMO_SECTIONS, normText, getMemoField, parseMemoBlocks, lintMemo, questionIssues, lintQuestions };
