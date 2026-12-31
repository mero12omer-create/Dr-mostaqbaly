// شات AI للأدمن: POST /api/admin/ai-chat  (محمي بـ requireAdmin)
// يستخدم GEMINI_API_KEY (يدعم إرفاق PDF/صورة)، ولو مش موجود يستخدم AI_API_KEY (نص فقط).
const SYSTEM = `أنت مساعد الأدمن لمنصة «دكتور مستقبلي» (أولى ثانوي، مصر). نفّذ المطلوب مباشرة: مذكرة، أسئلة، إعلان، بوست، خطة.
قواعد ثابتة:
- أي محتوى علمي يكون من الملف أو النص المرسل فقط. لو مفيش مصدر، اطلبه ولا تكتب من دماغك. أي حاجة مش واضحة اكتب جنبها [تحقق].
- ما تنقلش مذكرات مدرسين تانيين، وما تخترعش أرقام طلاب أو آراء أو وعود بدرجات.
- أنت بتكتب بس: ما تقدرش تنشر أو تمسح أو تعدل حاجة في المنصة، وما تقولش إنك عملت كده.

لو المطلوب مذكرة، رد بالتنسيق ده فقط من غير أي كلام قبله أو بعده، وسطر فاضي بين الأقسام:
مادة: ...
صف: الصف الأول الثانوي
ترم: ...
وحدة: ...

# الدرس ١: اسم الدرس

[فكرة]
سطور قصيرة

[مفهوم] المصطلح (English)
شرح، وممكن سطر "أمثلة: ..."

## عنوان جانبي

[مخطط] المركز
٤ سطور بالظبط

[جدول] جملة تمهيدية
عمود | عمود
قيمة | قيمة

[خطوات]
اسم | English | وصف قصير   (من ٣ لـ ٥ سطور)

[خطأ]
الغلط: ...
الصح: ...

[ركز]
أهم معلومة

[سؤال]
نص السؤال
- اختيار
- اختيار
- اختيار
- اختيار
الإجابة: ب

[مراجعة]
٥ سطور قصيرة

[كبسولة]
جزء أول / جزء تاني   (٣ سطور)

[ستيكر]
برافو!

[قطرات] (فقط لنسب مجموعها ١٠٠) رقم في كل سطر.
استخدم الأقسام المناسبة للدرس بس.

لو المطلوب أسئلة للامتحانات، اكتب كل سؤال كده:
السؤال: ...
أ: ...
ب: ...
ج: ...
د: ...
الإجابة الصحيحة: أ
الشرح: ...`;

const FILE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

module.exports = function registerAdminAI(app, { requireAdmin, rateLimit, geminiModelChain, callAICompletion }) {
  const limiter = rateLimit({ windowMs: 60 * 1000, max: 10, message: { success: false, message: "طلبات كتير، استنى دقيقة" } });

  // جرد أسئلة الامتحانات مع الإجابات (للأدمن فقط، قراءة فقط).
  // مستخدم في بناء التقييمات الأسبوعية من بنوك الأسئلة المنشورة.
  app.get("/api/admin/exams-content", requireAdmin, (req, res) => {
    const db = require("./db.js");
    const subjectKey = String(req.query.subjectKey || "").trim();
    const sql = subjectKey
      ? `SELECT id, subjectKey, lessonTitle, branch, content FROM exams WHERE subjectKey = ? ORDER BY id ASC`
      : `SELECT id, subjectKey, lessonTitle, branch, content FROM exams ORDER BY id ASC`;
    db.all(sql, subjectKey ? [subjectKey] : [], (err, rows) => {
      if (err) return res.status(500).json({ success: false, message: "تعذر جلب الأسئلة" });
      const exams = (rows || []).map((r) => {
        let questions = [];
        try { questions = JSON.parse(r.content || "[]"); } catch { questions = []; }
        return { id: r.id, subjectKey: r.subjectKey, lessonTitle: r.lessonTitle, branch: r.branch, questions };
      });
      res.json({ success: true, exams });
    });
  });

  app.post("/api/admin/ai-chat", limiter, requireAdmin, async (req, res) => {
    const list = Array.isArray(req.body?.messages) ? req.body.messages.slice(-10) : [];
    const messages = list
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content.slice(0, 30000) }));
    if (!messages.length || messages[messages.length - 1].role !== "user") {
      return res.status(400).json({ success: false, message: "اكتب طلبك الأول" });
    }
    const file = req.body.file;
    if (file && (!FILE_TYPES.includes(file.mimeType) || typeof file.data !== "string" || file.data.length > 4.2e6)) {
      return res.status(400).json({ success: false, message: "الملف لازم PDF أو صورة، وأقل من ٣ ميجا" });
    }
    const geminiKey = String(process.env.GEMINI_API_KEY || "").trim();
    const otherKey = String(process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "").trim();

    try {
      if (geminiKey) {
        const contents = messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
        if (file) contents[contents.length - 1].parts.unshift({ inlineData: { mimeType: file.mimeType, data: file.data } });
        const deadline = Date.now() + 100000;
        let status = 0;
        for (const model of geminiModelChain()) {
          const left = deadline - Date.now();
          if (left < 5000) break;
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, generationConfig: { temperature: 0.2 } }),
            signal: AbortSignal.timeout(left),
          });
          status = r.status;
          if (!r.ok) { console.log("admin ai:", model, r.status); continue; }
          const data = await r.json();
          const cand = data.candidates?.[0];
          const text = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
          if (!text) continue;
          const cut = cand.finishReason === "MAX_TOKENS";
          return res.json({ success: true, text, cut });
        }
        return res.status(502).json({ success: false, message: status === 429 ? "خلصت حصة Gemini المجانية مؤقتًا، جرب بعدين" : `Gemini مردش (كود ${status})، جرب تاني` });
      }
      if (otherKey) {
        if (file) return res.status(400).json({ success: false, message: "إرفاق الملفات محتاج GEMINI_API_KEY. الصق النص بدل الملف." });
        const base = (process.env.OPENAI_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
        const data = await callAICompletion(process.env.AI_API_URL || `${base}/chat/completions`, otherKey, {
          model: process.env.AI_MODEL || "gpt-5-mini",
          messages: [{ role: "system", content: SYSTEM }, ...messages],
        });
        const text = String(data?.choices?.[0]?.message?.content || "").trim();
        if (text) return res.json({ success: true, text, cut: data.choices[0].finish_reason === "length" });
        return res.status(502).json({ success: false, message: "خدمة الـ AI مردتش، جرب تاني" });
      }
      return res.status(503).json({ success: false, message: "مفيش مفتاح AI مضبوط. ضيف GEMINI_API_KEY في إعدادات الاستضافة." });
    } catch (error) {
      console.log("admin ai error:", error.message);
      return res.status(502).json({ success: false, message: "الرد اتأخر أو الاتصال فشل، جرب بدرس أقصر" });
    }
  });
};
