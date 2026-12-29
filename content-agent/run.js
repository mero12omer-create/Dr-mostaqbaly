#!/usr/bin/env node
// run.js — نقطة تشغيل نظام إدارة المحتوى (content-agent).
// الاستخدام (من جذر المشروع):
//   node content-agent/run.js run        قراءة المصادر + نشر + مراجعة
//   node content-agent/run.js review     مراجعة المحتوى المنشور فقط
//   node content-agent/run.js ingest     قراءة المصادر فقط
//   node content-agent/run.js process    معالجة العناصر المنتظرة ونشرها
//   node content-agent/run.js status     حالة المنصة والملفات المحلية
//   node content-agent/run.js loop       تشغيل متكرر كل scheduleMinutes
// خيارات: --publish / --no-publish / --no-review / --config مسار_الإعدادات

try {
  require("dotenv").config();
} catch {
  // dotenv اختياري: لو المتغيرات مضبوطة في البيئة مباشرة (مثل GitHub Actions)
}
const pipeline = require("./lib/pipeline");
const ai = require("./lib/ai");

function parseArgs(argv) {
  const args = argv.slice(2);
  const flags = {};
  let command = "run";
  let seenCommand = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--publish") flags.publish = true;
    else if (a === "--no-publish") flags.publish = false;
    else if (a === "--no-review") flags.review = false;
    else if (a === "--config") { flags.config = args[i + 1]; i += 1; }
    else if (!a.startsWith("--") && !seenCommand) { command = a; seenCommand = true; }
  }
  return { command, flags };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function printStatus(ctx) {
  const status = await ctx.platform.status();
  const local = { pending: 0, done: 0, drafted: 0, failed: 0, ignored: 0 };
  Object.values(ctx.state.items).forEach((i) => {
    local[i.status] = (local[i.status] || 0) + 1;
  });
  console.log("المنصة:", JSON.stringify({ exams: status.exams, notes: status.notes, reports: status.reports, latestReport: status.latestReport && status.latestReport.summary }, null, 2));
  console.log("الوكيل محليًا:", JSON.stringify({ ...local, telegramOffset: ctx.state.telegramOffset || 0, aiConfigured: ai.hasAI(), autoPublish: ctx.cfg.autoPublish }, null, 2));
  const failed = Object.values(ctx.state.items).filter((i) => i.status === "failed").slice(-5);
  if (failed.length) {
    console.log("آخر أخطاء:");
    failed.forEach((i) => console.log(`- ${i.title}: ${i.error}`));
  }
}

async function main() {
  const { command, flags } = parseArgs(process.argv);
  const cfg = pipeline.loadConfig(flags.config);
  const ctx = pipeline.createContext(cfg);
  const opts = {};
  if (flags.publish !== undefined) opts.publish = flags.publish;
  if (flags.review !== undefined) opts.review = flags.review;

  if (command === "status") {
    await printStatus(ctx);
    return;
  }
  if (command === "ingest") {
    const added = await pipeline.ingest(ctx);
    console.log(added.length ? added.map((i) => `+ ${i.source}: ${i.title}`).join("\n") : "مفيش مصادر جديدة.");
    return;
  }
  if (command === "process") {
    const summary = await pipeline.processItems(ctx, opts);
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  if (command === "review") {
    const { markdown } = await pipeline.runReview(ctx, { save: true });
    console.log(markdown);
    return;
  }
  if (command === "run") {
    const result = await pipeline.runAll(ctx, opts);
    if (result.review) console.log("\n" + result.review.markdown);
    return;
  }
  if (command === "loop") {
    const minutes = Math.max(5, Number(cfg.scheduleMinutes) || 1440);
    console.log(`وكيل المحتوى شغال بشكل متكرر كل ${minutes} دقيقة. أوقفه بـ Ctrl+C.`);
    for (;;) {
      try {
        const result = await pipeline.runAll(ctx, opts);
        if (result.review) console.log(result.review.markdown);
      } catch (error) {
        console.error("فشل التشغيل:", error.message);
      }
      await sleep(minutes * 60 * 1000);
    }
  }
  console.log("أمر غير معروف. الأوامر: run | review | ingest | process | status | loop");
}

main().catch((error) => {
  console.error("خطأ:", error.message);
  process.exitCode = 1;
});
