// lib/pipeline.js — قلب نظام إدارة المحتوى:
// قراءة المصادر (منهج/واتساب/تليجرام) → تلخيص وحدات وتوليد أسئلة بالـ AI →
// نشر على المنصة → مراجعة دورية وإصلاح تلقائي للأسئلة غير الصالحة.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PlatformClient } = require("./platform");
const ai = require("./ai");
const prompts = require("./prompts");
const quality = require("./quality");
const sources = require("./sources");

const AGENT_VERSION = "1.0.0";
const VALID_KINDS = ["question_bank", "curriculum", "ignore"];

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function makeRunId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}-${crypto.randomBytes(2).toString("hex")}`;
}

function loadConfig(explicitPath) {
  const root = path.resolve(__dirname, "..");
  const cfgPath = explicitPath || process.env.AGENT_CONFIG || path.join(root, "config.json");
  let fileCfg = {};
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    } catch (error) {
      throw new Error(`ملف الإعدادات مش JSON صالح: ${cfgPath} (${error.message})`);
    }
  }
  const base = {
    platformUrl: "",
    autoPublish: true,
    scheduleMinutes: 1440,
    defaultBranch: "عام",
    defaultSubjectKey: "",
    defaultTerm: "الأول",
    defaultGrade: "الصف الأول الثانوي",
    maxQuestionsPerExam: 15,
    maxQuestionsPerBank: 25,
    sources: { telegram: [], whatsappInbox: "inbox/whatsapp", curriculumInbox: "inbox/curriculum" },
    review: { enabled: true, aiSampleExams: 3, maxQuestionsPerExam: 10, autoFix: true },
  };
  const cfg = {
    ...base,
    ...fileCfg,
    sources: { ...base.sources, ...(fileCfg.sources || {}) },
    review: { ...base.review, ...(fileCfg.review || {}) },
  };
  if (process.env.PLATFORM_URL) cfg.platformUrl = process.env.PLATFORM_URL;
  if (["0", "false", "no"].includes(String(process.env.AGENT_AUTO_PUBLISH || "").toLowerCase())) cfg.autoPublish = false;
  if (["1", "true", "yes"].includes(String(process.env.AGENT_AUTO_PUBLISH || "").toLowerCase())) cfg.autoPublish = true;
  if (process.env.AGENT_SCHEDULE_MINUTES) cfg.scheduleMinutes = Math.max(5, Number(process.env.AGENT_SCHEDULE_MINUTES) || cfg.scheduleMinutes);
  if (process.env.AGENT_DEFAULT_SUBJECT_KEY) cfg.defaultSubjectKey = process.env.AGENT_DEFAULT_SUBJECT_KEY;
  if (process.env.AGENT_DEFAULT_BRANCH) cfg.defaultBranch = process.env.AGENT_DEFAULT_BRANCH;
  cfg.root = root;
  cfg.configPath = cfgPath;
  cfg.dataDir = path.join(root, "data");
  cfg.inbox = {
    curriculum: path.resolve(root, cfg.sources.curriculumInbox || "inbox/curriculum"),
    whatsapp: path.resolve(root, cfg.sources.whatsappInbox || "inbox/whatsapp"),
  };
  return cfg;
}

function ensureDirs(cfg) {
  [
    cfg.dataDir,
    path.join(cfg.dataDir, "items"),
    path.join(cfg.dataDir, "drafts"),
    path.join(cfg.dataDir, "reports"),
    path.join(cfg.dataDir, "archive", "curriculum"),
    path.join(cfg.dataDir, "archive", "whatsapp"),
    cfg.inbox.curriculum,
    cfg.inbox.whatsapp,
  ].forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
}

function createContext(cfg, logger) {
  ensureDirs(cfg);
  const stateFile = path.join(cfg.dataDir, "state.json");
  let state = { version: 1, telegramOffset: 0, items: {}, files: {} };
  if (fs.existsSync(stateFile)) {
    try {
      state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, "utf8")) };
    } catch {
      ctxLog("تحذير: state.json مش صالح — هنبدأ حالة جديدة");
    }
  }
  const ctx = {
    cfg,
    platform: new PlatformClient(cfg.platformUrl, process.env.AGENT_API_TOKEN),
    state,
    log: logger || ((...args) => console.log(...args)),
    saveState() {
      const tmp = `${stateFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
      fs.renameSync(tmp, stateFile);
    },
  };
  function ctxLog(msg) {
    (logger || ((...args) => console.log(...args)))(msg);
  }
  return ctx;
}

function writeItemBody(ctx, id, body) {
  fs.writeFileSync(path.join(ctx.cfg.dataDir, "items", `${id}.json`), JSON.stringify(body, null, 2), "utf8");
}

function readItemBody(ctx, id) {
  const file = path.join(ctx.cfg.dataDir, "items", `${id}.json`);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

function writeDraft(ctx, name, data) {
  const file = path.join(ctx.cfg.dataDir, "drafts", name);
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data, null, 2), "utf8");
}

function addItem(ctx, { source, text, file, title, meta = {} }) {
  const dedupeSeed = text ? `text:${quality.normText(text)}` : `file:${source}:${meta.fileHash || file}`;
  const id = sha256(dedupeSeed).slice(0, 16);
  if (ctx.state.items[id]) return null;
  const body = {
    id,
    source,
    title: String(title || source || id).slice(0, 200),
    text: text || "",
    file: file || "",
    createdAt: new Date().toISOString(),
  };
  writeItemBody(ctx, id, body);
  ctx.state.items[id] = {
    id,
    source: body.source,
    title: body.title,
    kindHint: meta.kindHint || "",
    subjectKey: meta.subjectKey || "",
    branch: meta.branch || ctx.cfg.defaultBranch,
    unitTitle: meta.unitTitle || "",
    lessonTitle: meta.lessonTitle || "",
    status: "pending",
    createdAt: body.createdAt,
    outputs: [],
  };
  return ctx.state.items[id];
}

function archiveFile(ctx, filePath, folder, name) {
  let dest = path.join(ctx.cfg.dataDir, "archive", folder, name);
  if (fs.existsSync(dest)) {
    const ext = path.extname(name);
    dest = path.join(ctx.cfg.dataDir, "archive", folder, `${path.basename(name, ext)}-${Date.now()}${ext}`);
  }
  try {
    fs.renameSync(filePath, dest);
  } catch (error) {
    // ممكن مجلد المصدر يكون على قرص/مجلد مختلف (EXDEV) — ننسخ ونمسح الأصل
    if (error && error.code === "EXDEV") {
      fs.copyFileSync(filePath, dest);
      fs.unlinkSync(filePath);
    } else {
      throw error;
    }
  }
  return dest;
}

function normalizeLocalQuestion(raw) {
  if (!raw || typeof raw !== "object") return null;
  const q = String(raw.q || "").replace(/\s+/g, " ").trim();
  const options = Array.isArray(raw.options)
    ? raw.options.map((o) => String(o == null ? "" : o).replace(/\s+/g, " ").trim())
    : [];
  const correct = Number(raw.correct);
  return {
    q,
    options,
    correct: Number.isInteger(correct) ? correct : -1,
    exp: String(raw.exp || "").trim(),
    points: Number.isFinite(Number(raw.points)) ? Math.max(1, Math.min(10, Math.round(Number(raw.points)))) : 2,
    answerSource: ["source", "ai", "generated"].includes(raw.answerSource) ? raw.answerSource : "source",
  };
}

// ============ 1) قراءة المصادر ============

async function ingest(ctx) {
  const cfg = ctx.cfg;
  const added = [];

  // ملفات المنهج: inbox/curriculum
  if (fs.existsSync(cfg.inbox.curriculum)) {
    for (const name of fs.readdirSync(cfg.inbox.curriculum)) {
      const full = path.join(cfg.inbox.curriculum, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const kind = sources.fileKind(name);
      if (!kind) {
        ctx.log(`   تخطي ملف غير مدعوم: ${name}`);
        continue;
      }
      const fileHash = sha256(`${name}:${stat.size}:${Math.floor(stat.mtimeMs)}`).slice(0, 16);
      if (ctx.state.files[fileHash]) continue;
      ctx.state.files[fileHash] = { kind: "curriculum", name, addedAt: new Date().toISOString() };
      const archived = archiveFile(ctx, full, "curriculum", `${fileHash}${path.extname(name).toLowerCase()}`);
      const item = addItem(ctx, {
        source: "curriculum",
        file: archived,
        title: name,
        meta: {
          fileHash,
          subjectKey: cfg.defaultSubjectKey || "",
          branch: cfg.defaultBranch,
          kindHint: "",
        },
      });
      if (item) added.push(item);
    }
  }

  // تصدير محادثات واتساب: inbox/whatsapp/*.txt
  if (fs.existsSync(cfg.inbox.whatsapp)) {
    for (const name of fs.readdirSync(cfg.inbox.whatsapp)) {
      if (!/\.txt$/i.test(name)) continue;
      const full = path.join(cfg.inbox.whatsapp, name);
      const text = fs.readFileSync(full, "utf8");
      const msgs = sources.parseWhatsAppExport(text);
      const joined = msgs
        .map((m) => (m.text || "").trim())
        .filter((t) => t.length >= 80)
        .join("\n\n---\n\n")
        .trim();
      const archived = archiveFile(ctx, full, "whatsapp", name);
      if (!joined) {
        ctx.log(`   تصدير واتساب فاضي/قصير: ${name}`);
        continue;
      }
      const chunks = sources.chunkText(joined, 12000);
      chunks.forEach((chunk, i) => {
        const item = addItem(ctx, {
          source: "whatsapp",
          text: chunk,
          title: `${name}${chunks.length > 1 ? ` (جزء ${i + 1})` : ""}`.slice(0, 180),
          meta: {
            fileHash: `wa:${name}:${i}`,
            subjectKey: cfg.defaultSubjectKey || "",
            branch: cfg.defaultBranch,
            kindHint: "",
          },
        });
        if (item) added.push(item);
      });
      ctx.log(`   واتساب: ${name} → ${chunks.length} عنصر (${msgs.length} رسالة، الأرشيف: ${path.basename(archived)})`);
    }
  }

  // قنوات تليجرام عبر Bot API
  const telegramToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const telegramSources = Array.isArray(cfg.sources.telegram) ? cfg.sources.telegram : [];
  if (telegramToken && telegramSources.length) {
    try {
      const updates = await sources.telegramGetUpdates(telegramToken, ctx.state.telegramOffset || 0);
      for (const update of updates) {
        ctx.state.telegramOffset = Math.max(Number(ctx.state.telegramOffset) || 0, Number(update.update_id) + 1);
        const msg = update.channel_post || update.message;
        if (!msg) continue;
        const text = String(msg.text || msg.caption || "").trim();
        if (text.length < 100) continue;
        const chat = msg.chat || {};
        const entry = telegramSources.find((s) => {
          const want = String((s && s.chat) || "").trim().toLowerCase();
          if (!want) return false;
          if (want === "any") return true;
          if (want === "any_channel") return chat.type === "channel";
          return want === String(chat.id || "").toLowerCase() || (chat.username && want === `@${String(chat.username).toLowerCase()}`);
        });
        if (!entry) continue;
        const title = `${chat.title || chat.username || "telegram"} #${msg.message_id}`;
        const item = addItem(ctx, {
          source: "telegram",
          text,
          title,
          meta: {
            subjectKey: entry.subjectKey || cfg.defaultSubjectKey || "",
            branch: entry.branch || cfg.defaultBranch,
            kindHint: entry.kind || "",
            fileHash: `tg:${chat.id}:${msg.message_id}`,
          },
        });
        if (item) added.push(item);
      }
    } catch (error) {
      ctx.log(`   تعذر قراءة تليجرام: ${error.message}`);
    }
  }

  ctx.saveState();
  return added;
}

// ============ 2) المعالجة والنشر ============

function mimeFor(filePath) {
  const ext = path.extname(filePath || "").toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

async function processBank(ctx, { item, text, subjectKey, branch, subjectLabel, lessonTitle, unitTitle, publish }) {
  const cfg = ctx.cfg;
  const baseTitle = String(lessonTitle || unitTitle || item.title || "بنك أسئلة").trim().slice(0, 120);
  const chunks = sources.chunkText(text, 14000);
  const outputs = [];
  const rejectedAll = [];
  let merged = [];

  for (let ci = 0; ci < chunks.length; ci += 1) {
    const p = prompts.bankPrompt({
      text: chunks[ci],
      mode: "extract",
      subjectLabel,
      lessonTitle: baseTitle,
      maxQuestions: cfg.maxQuestionsPerBank || 25,
    });
    const res = await ai.chatJSON(p);
    const rawQs = Array.isArray(res.questions) ? res.questions : [];
    const clean = [];
    rawQs.forEach((q, i) => {
      const local = normalizeLocalQuestion(q);
      if (!local) {
        rejectedAll.push({ chunk: ci + 1, index: i + 1, reasons: ["بيانات ناقصة"] });
        return;
      }
      const issues = quality.questionIssues(local);
      if (issues.errors.length) {
        rejectedAll.push({ chunk: ci + 1, index: i + 1, q: local.q.slice(0, 80), reasons: issues.errors });
        return;
      }
      clean.push(local);
    });
    writeDraft(ctx, `${item.id}-bank-${ci + 1}.json`, { lessonTitle: baseTitle, questions: clean });
    merged = merged.concat(clean);
  }

  const seen = new Set();
  const finalQs = [];
  merged.forEach((q) => {
    const key = quality.normText(q.q);
    if (!key || seen.has(key)) return;
    seen.add(key);
    finalQs.push(q);
  });
  if (!finalQs.length) throw new Error("الـ AI مطلعش أسئلة صالحة من المصدر");
  writeDraft(ctx, `${item.id}-bank.json`, { subjectKey, branch, lessonTitle: baseTitle, questions: finalQs, rejected: rejectedAll });

  let addedQuestions = finalQs.length;
  let exams = 1;
  if (publish) {
    const pub = await ctx.platform.publishExam({ subjectKey, branch, lessonTitle: baseTitle, questions: finalQs });
    outputs.push({
      type: "exam",
      examId: pub.examId,
      action: pub.action,
      lessonTitle: baseTitle,
      added: pub.added,
      skippedDuplicates: pub.skippedDuplicates,
      rejected: pub.rejected || [],
    });
    addedQuestions = pub.added;
  } else {
    outputs.push({ type: "exam-draft", lessonTitle: baseTitle, questions: finalQs.length });
  }
  return { notes: 0, exams, addedQuestions, outputs, errors: [], rejected: rejectedAll };
}

async function processCurriculum(ctx, { item, text, subjectKey, branch, subjectLabel, lessonTitle, unitTitle, publish }) {
  const cfg = ctx.cfg;
  const chunks = sources.chunkText(text, 9000);
  const outputs = [];
  const errors = [];
  let notes = 0;
  let exams = 0;
  let addedQuestions = 0;
  const term = cfg.defaultTerm || "الأول";
  const grade = cfg.defaultGrade || "الصف الأول الثانوي";

  for (let ci = 0; ci < chunks.length; ci += 1) {
    const hint = unitTitle || lessonTitle || "";

    // أ) ملخص الوحدة/الدرس بتنسيق المذكرة
    let memoRes = null;
    try {
      let res = await ai.chatJSON(
        prompts.memoPrompt({ text: chunks[ci], subjectLabel, branch, grade, term, unitHint: hint }),
      );
      let memo = String(res.memo || "").trim();
      if (memo && !/^\s*مادة\s*:/m.test(memo)) {
        memo = `مادة: ${subjectLabel}\nصف: ${grade}\nترم: ${term}\nوحدة: ${res.unit || hint || "الوحدة"}\n\n${memo}`;
      }
      let lint = quality.lintMemo(memo);
      if (memo && lint.errors.length) {
        try {
          const retryPrompt = prompts.memoPrompt({ text: chunks[ci], subjectLabel, branch, grade, term, unitHint: hint });
          retryPrompt.user += `\n\nالمذكرة السابقة فيها أخطاء تنسيق لازم تتصلح: ${lint.errors.join("؛ ")}. أعد كتابتها كاملة صح بنفس الشروط.`;
          const retry = await ai.chatJSON(retryPrompt);
          const memo2 = String(retry.memo || "").trim();
          const lint2 = quality.lintMemo(memo2);
          if (memo2 && !lint2.errors.length) {
            res = retry;
            memo = memo2;
            lint = lint2;
          }
        } catch {
          /* نسيب المحاولة الأولى ونبلغ عن الخطأ */
        }
      }
      if (memo && lint.errors.length) {
        errors.push({ chunk: ci + 1, stage: "memo", errors: lint.errors });
        writeDraft(ctx, `${item.id}-memo-${ci + 1}.invalid.txt`, memo);
      } else if (memo) {
        writeDraft(ctx, `${item.id}-memo-${ci + 1}.txt`, memo);
        memoRes = res;
        const unitName = String(res.unit || hint || `الوحدة ${ci + 1}`).trim();
        const title = `مذكرة ${subjectLabel} — ${String(res.title || unitName).trim()}`.slice(0, 160);
        if (publish) {
          const pub = await ctx.platform.publishNote({
            subjectKey,
            branch,
            title,
            unit: unitName,
            term,
            grade,
            memo,
            source: { type: item.source, name: item.title },
          });
          outputs.push({ type: "note", noteId: pub.id, action: pub.action, title: pub.title, url: pub.url, warnings: pub.warnings || [] });
        } else {
          outputs.push({ type: "note-draft", title });
        }
        notes += 1;
      } else {
        errors.push({ chunk: ci + 1, stage: "memo", errors: ["رد فاضي من الـ AI"] });
      }
    } catch (error) {
      errors.push({ chunk: ci + 1, stage: "memo", errors: [error.message] });
    }

    // ب) أسئلة تفاعلية من نفس المحتوى
    try {
      const unitName = memoRes ? String(memoRes.unit || hint || "").trim() : String(hint || "").trim();
      const lessonName = memoRes ? String(memoRes.title || unitName || "").trim() : String(hint || `الدرس ${ci + 1}`).trim();
      const examTitle = (unitName && lessonName && quality.normText(unitName) !== quality.normText(lessonName)
        ? `${unitName}: ${lessonName}`
        : lessonName || unitName || `الدرس ${ci + 1}`
      ).slice(0, 180);
      const res = await ai.chatJSON(
        prompts.bankPrompt({
          text: chunks[ci],
          mode: "generate",
          subjectLabel,
          lessonTitle: examTitle,
          maxQuestions: cfg.maxQuestionsPerExam || 15,
        }),
      );
      const clean = [];
      (Array.isArray(res.questions) ? res.questions : []).forEach((q) => {
        const local = normalizeLocalQuestion(q);
        if (!local) return;
        const issues = quality.questionIssues(local);
        if (issues.errors.length) return;
        clean.push(local);
      });
      const seen = new Set();
      const finalQs = clean.filter((q) => {
        const key = quality.normText(q.q);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (finalQs.length) {
        writeDraft(ctx, `${item.id}-exam-${ci + 1}.json`, { examTitle, questions: finalQs });
        if (publish) {
          const pub = await ctx.platform.publishExam({ subjectKey, branch, lessonTitle: examTitle, questions: finalQs });
          outputs.push({ type: "exam", examId: pub.examId, action: pub.action, lessonTitle: examTitle, added: pub.added, skippedDuplicates: pub.skippedDuplicates });
          addedQuestions += pub.added;
        } else {
          outputs.push({ type: "exam-draft", lessonTitle: examTitle, questions: finalQs.length });
          addedQuestions += finalQs.length;
        }
        exams += 1;
      } else {
        errors.push({ chunk: ci + 1, stage: "exam", errors: ["مفيش أسئلة صالحة اتولدت"] });
      }
    } catch (error) {
      errors.push({ chunk: ci + 1, stage: "exam", errors: [error.message] });
    }
  }

  if (!outputs.length && errors.length) {
    throw new Error(errors.slice(0, 3).map((e) => `${e.stage}: ${e.errors[0]}`).join(" | "));
  }
  return { notes, exams, addedQuestions, outputs, errors };
}

async function processItems(ctx, opts = {}) {
  const cfg = ctx.cfg;
  const publish = opts.publish !== undefined ? opts.publish : cfg.autoPublish;
  if (!ai.hasAI()) throw new Error("مفيش مفتاح AI مضبوط: حط AI_API_KEY (أو GEMINI_API_KEY)");
  const status = await ctx.platform.status();
  const catalog = status.catalog || {};
  const pending = Object.values(ctx.state.items).filter((i) => i.status === "pending");
  const summary = { processed: 0, notes: 0, exams: 0, addedQuestions: 0, ignored: 0, failed: 0, outputs: [], errors: [] };

  for (const item of pending) {
    summary.processed += 1;
    try {
      const body = readItemBody(ctx, item.id);
      let text = body.text || "";
      if (!text && body.file) {
        const kind = sources.fileKind(body.file);
        text = kind === "image"
          ? await ai.visionText(body.file, mimeFor(body.file))
          : await sources.extractTextFromFile(body.file);
      }
      text = String(text || "").trim();
      if (text.length < 80) {
        throw new Error("النص المستخرج قصير جدًا أو فاضي (لو PDF مصوّر ارفع PDF فيه نص أو صورة واضحة)");
      }

      let kind = item.kindHint || "";
      let subjectKey = item.subjectKey || "";
      let branch = item.branch || cfg.defaultBranch;
      let unitTitle = item.unitTitle || "";
      let lessonTitle = item.lessonTitle || "";

      if (!kind || !subjectKey) {
        const cls = await ai.chatJSON(prompts.classifyPrompt({ text, catalog })).catch(() => ({}));
        if (!kind) kind = VALID_KINDS.includes(cls.kind) ? cls.kind : "curriculum";
        if (!subjectKey) subjectKey = cls.subjectKey || "";
        if (!item.branch && (cls.branch === "أزهر" || cls.branch === "عام")) branch = cls.branch;
        if (!unitTitle) unitTitle = cls.unitTitle || "";
        if (!lessonTitle) lessonTitle = cls.lessonTitle || "";
      }
      branch = branch === "أزهر" ? "أزهر" : "عام";
      const allowed = (catalog[branch] || []).map((s) => s.key);
      if (subjectKey && !allowed.includes(subjectKey)) subjectKey = "";
      if (!subjectKey && cfg.defaultSubjectKey && allowed.includes(cfg.defaultSubjectKey)) subjectKey = cfg.defaultSubjectKey;
      if (!subjectKey) throw new Error(`مش عرفت أحدد المادة. المواد المتاحة في فرع ${branch}: ${allowed.join(", ")}`);
      const subjectLabel = ((catalog[branch] || []).find((s) => s.key === subjectKey) || {}).label || subjectKey;

      if (kind === "ignore") {
        item.status = "ignored";
        item.reason = "المحتوى مش تعليمي";
        item.processedAt = new Date().toISOString();
        summary.ignored += 1;
        ctx.saveState();
        continue;
      }

      const result = kind === "question_bank"
        ? await processBank(ctx, { item, text, subjectKey, branch, subjectLabel, lessonTitle, unitTitle, publish })
        : await processCurriculum(ctx, { item, text, subjectKey, branch, subjectLabel, lessonTitle, unitTitle, publish });

      item.status = publish ? "done" : "drafted";
      item.processedAt = new Date().toISOString();
      item.kind = kind;
      item.subjectKey = subjectKey;
      item.branch = branch;
      item.outputs = result.outputs;
      item.errors = result.errors || [];
      summary.notes += result.notes;
      summary.exams += result.exams;
      summary.addedQuestions += result.addedQuestions;
      summary.outputs.push({ title: item.title, source: item.source, kind, notes: result.notes, exams: result.exams, addedQuestions: result.addedQuestions });
      if (result.errors && result.errors.length) {
        summary.errors.push({ item: item.title, error: result.errors.slice(0, 2).map((e) => `${e.stage}: ${e.errors[0]}`).join(" | ") });
      }
      ctx.log(`   ✓ ${item.title}: ${result.notes} مذكرة، ${result.exams} امتحان، ${result.addedQuestions} سؤال${publish ? "" : " (مسودة بدون نشر)"}`);
    } catch (error) {
      item.status = "failed";
      item.error = error.message;
      item.processedAt = new Date().toISOString();
      summary.failed += 1;
      summary.errors.push({ item: item.title || item.id, error: error.message });
      ctx.log(`   ✗ ${item.title || item.id}: ${error.message}`);
    }
    ctx.saveState();
  }
  return summary;
}

// ============ 3) المراجعة الدورية ============

async function runReview(ctx, opts = {}) {
  const cfg = ctx.cfg;
  const runId = opts.runId || makeRunId();
  const content = await ctx.platform.content();
  const findings = [];
  let autoFixedQuestions = 0;
  const aiSuspects = [];

  // فحص أساسي (بدون AI) لكل الامتحانات
  for (const exam of content.exams) {
    const qs = exam.questions || [];
    if (!qs.length) {
      findings.push({ severity: "error", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, code: "empty_exam", message: "امتحان من غير أسئلة" });
      continue;
    }
    const results = quality.lintQuestions(qs);
    const badIdx = new Set();
    results.forEach((r) => {
      if (r.errors.length) {
        badIdx.add(r.index);
        findings.push({ severity: "error", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, questionIndex: r.index, code: "question_invalid", message: r.errors.join("؛ ") });
      }
      if (r.warnings.length) {
        findings.push({ severity: "warn", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, questionIndex: r.index, code: "question_warning", message: r.warnings.join("؛ ") });
      }
    });
    if (badIdx.size && cfg.review.autoFix) {
      const keep = qs.filter((_, i) => !badIdx.has(i));
      if (keep.length) {
        await ctx.platform.updateExam(exam.id, keep);
        autoFixedQuestions += badIdx.size;
        exam.questions = keep;
        findings.push({ severity: "info", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, code: "autofix", message: `تم حذف ${badIdx.size} سؤال غير صالح تلقائيًا` });
      } else {
        findings.push({ severity: "error", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, code: "exam_all_invalid", message: "كل أسئلة الامتحان غير صالحة — محتاج تدخل بشري" });
      }
    }
  }

  // فحص المذكرات النصية
  for (const note of content.notes) {
    if (!note.isMemo) continue;
    const lint = note.lint || { errors: [], warnings: [] };
    (lint.errors || []).forEach((msg) => findings.push({ severity: "error", target: "note", noteId: note.id, title: note.title, code: "memo_invalid", message: msg }));
    (lint.warnings || []).forEach((msg) => findings.push({ severity: "warn", target: "note", noteId: note.id, title: note.title, code: "memo_warning", message: msg }));
  }

  // مراجعة عيّنة بالـ AI (تصحيح الإجابات)
  if (cfg.review.aiSampleExams > 0 && ai.hasAI()) {
    const sample = content.exams
      .filter((e) => (e.questions || []).length)
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(0, cfg.review.aiSampleExams);
    for (const exam of sample) {
      const all = exam.questions || [];
      const take = all.slice(-Math.max(1, cfg.review.maxQuestionsPerExam || 10));
      const offset = all.length - take.length;
      try {
        const res = await ai.chatJSON(prompts.reviewPrompt({ subjectLabel: exam.subjectName, lessonTitle: exam.lessonTitle, questions: take }));
        const suspects = (Array.isArray(res.suspects) ? res.suspects : []).filter(
          (s) => s && Number.isInteger(Number(s.index)) && Number(s.index) >= 0 && Number(s.index) < take.length,
        );
        if (!suspects.length) continue;
        const suspectGlobal = new Set();
        suspects.forEach((s) => {
          const gi = offset + Number(s.index);
          suspectGlobal.add(gi);
          aiSuspects.push({ examId: exam.id, questionIndex: gi, reason: String(s.reason || "").slice(0, 300) });
          findings.push({ severity: "warn", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, questionIndex: gi, code: "ai_suspect", message: String(s.reason || "إجابة مشكوك فيها").slice(0, 300) });
        });
        if (cfg.review.autoFix) {
          const keep = all.filter((_, i) => !suspectGlobal.has(i));
          if (keep.length) {
            await ctx.platform.updateExam(exam.id, keep);
            autoFixedQuestions += suspectGlobal.size;
            findings.push({ severity: "info", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, code: "autofix", message: `تم حذف ${suspectGlobal.size} سؤال شكّ فيها المراجع الآلي` });
          }
        }
      } catch (error) {
        findings.push({ severity: "warn", target: "exam", examId: exam.id, lessonTitle: exam.lessonTitle, code: "ai_review_error", message: error.message });
      }
    }
  }

  const stats = {
    exams: content.exams.length,
    questions: content.exams.reduce((sum, e) => sum + (e.questions || []).length, 0),
    memos: content.notes.filter((n) => n.isMemo).length,
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warn").length,
    autoFixedQuestions,
    aiSuspects: aiSuspects.length,
  };
  const report = { runId, generatedAt: new Date().toISOString(), stats, findings };
  const lines = [
    `# تقرير مراجعة المحتوى — ${report.generatedAt.slice(0, 16).replace("T", " ")} UTC`,
    "",
    `- امتحانات: ${stats.exams} | أسئلة: ${stats.questions} | مذكرات نصية: ${stats.memos}`,
    `- أخطاء: ${stats.errors} | تحذيرات: ${stats.warnings} | أسئلة اتصححت/اتشالت تلقائيًا: ${autoFixedQuestions}`,
    "",
  ];
  if (findings.length) {
    findings.forEach((f) => {
      const where = f.target === "exam"
        ? `امتحان #${f.examId} «${f.lessonTitle}»${f.questionIndex !== undefined ? ` — سؤال ${f.questionIndex + 1}` : ""}`
        : `مذكرة #${f.noteId} «${f.title}»`;
      lines.push(`- [${f.severity}] ${where}: ${f.message}`);
    });
  } else {
    lines.push("مفيش ملاحظات. المحتوى سليم.");
  }
  const markdown = lines.join("\n");
  fs.mkdirSync(path.join(cfg.dataDir, "reports"), { recursive: true });
  fs.writeFileSync(path.join(cfg.dataDir, "reports", `review-${runId}.md`), markdown, "utf8");

  if (opts.save) {
    await ctx.platform.saveReport({
      runId,
      kind: "review",
      summary: `مراجعة: ${stats.exams} امتحان، ${stats.questions} سؤال، ${stats.errors} خطأ، ${stats.warnings} تحذير، اتصلح ${autoFixedQuestions}`,
      details: report,
    });
  }
  return { report, markdown };
}

// ============ التشغيل الكامل ============

async function runAll(ctx, opts = {}) {
  const runId = makeRunId();
  ctx.log(`▶ تشغيل وكيل المحتوى ${runId}`);
  ctx.log("1/3 قراءة المصادر...");
  const added = await ingest(ctx);
  ctx.log(`   مصادر جديدة: ${added.length}`);

  ctx.log("2/3 معالجة ونشر...");
  const processed = added.length
    ? await processItems(ctx, opts)
    : { processed: 0, notes: 0, exams: 0, addedQuestions: 0, ignored: 0, failed: 0, outputs: [], errors: [] };

  let review = null;
  const reviewEnabled = opts.review !== undefined ? opts.review : ctx.cfg.review.enabled;
  if (reviewEnabled) {
    ctx.log("3/3 مراجعة المحتوى...");
    try {
      review = await runReview(ctx, { runId, save: false });
    } catch (error) {
      ctx.log(`   فشلت المراجعة: ${error.message}`);
    }
  }

  const summary = `تشغيل ${runId}: ${added.length} مصدر جديد، ${processed.notes} مذكرة، ${processed.exams} امتحان، ${processed.addedQuestions} سؤال جديد${review ? ` | مراجعة: ${review.report.stats.errors} خطأ، ${review.report.stats.warnings} تحذير` : ""}${processed.failed ? `، فشل ${processed.failed}` : ""}`;
  await ctx.platform.saveReport({ runId, kind: "run", summary, details: { added: added.length, processed, review: review ? review.report : null } });

  const telegramToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const ownerChat = (process.env.ADMIN_TELEGRAM_CHAT_ID || "").trim();
  if (telegramToken && ownerChat) {
    const msg = [
      "🤖 تقرير وكيل المحتوى",
      summary,
      processed.errors.length ? `\nأخطاء:\n${processed.errors.slice(0, 4).map((e) => `- ${e.item}: ${e.error}`).join("\n")}` : "",
      review ? `\n${review.markdown}` : "",
    ].join("\n");
    await sources.telegramSendMessage(telegramToken, ownerChat, msg);
  }
  ctx.log(summary);
  return { runId, added: added.length, processed, review };
}

module.exports = {
  AGENT_VERSION,
  loadConfig,
  createContext,
  ingest,
  processItems,
  runReview,
  runAll,
};
