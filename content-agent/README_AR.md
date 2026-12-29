# content-agent — نظام إدارة المحتوى التلقائي لمنصة دكتور مستقبلي

نظام بيشتغل لوحده (أو بأمر منك) وبيعمل دور «مدير المحتوى»:

1. **يقرأ المصادر**: قنوات تليجرام، تصدير محادثات واتساب، ملفات المنهج (PDF/DOCX/TXT/صور).
2. **يفهم ويصنف**: بنك أسئلة ولا شرح منهج ولا إعلان؟ وإيه المادة والفرع؟
3. **يلخّص كل وحدة** بتنسيق مذكرة دكتور مستقبلي (نفس مولّد المذكرات) وينشرها في قسم المذكرات.
4. **يستخرج/يولّد بنك أسئلة** ويحوّله لامتحان تفاعلي في قسم الامتحانات (بنفس شكل امتحانات المنصة وتصحيحها على السيرفر).
5. **يمنع التكرار**: الأسئلة المكررة بتتخطى، والجديد بيتضاف لنفس الدرس، والمذكرة لنفس العنوان بتتحدث.
6. **يراجع دوريًا**: فحص كل الأسئلة والمذكرات، حذف الأسئلة غير الصالحة تلقائيًا، ومراجعة عينة بالـ AI، وتقرير على المنصة وتليجرام.

الملفات المهمة:

| الملف | وظيفته |
|---|---|
| `content-agent/PROMPT_AR.md` | **البرومبت الجاهز** اللي تبعته للـ AI التاني |
| `content-agent/run.js` | أمر التشغيل |
| `content-agent/lib/pipeline.js` | خطوات النظام (قراءة → نشر → مراجعة) |
| `content-agent/lib/prompts.js` | برومبتات التلخيص والأسئلة والمراجعة |
| `content-agent/lib/quality.js` | فحوصات الجودة المحلية |
| `content-agent/config.example.json` | نموذج الإعدادات |
| `agent-api.js` (في جذر الريبو) | واجهة `/api/agent/*` المحمية جوه السيرفر |
| `memo.html?note=ID` | عرض الملخص المنشور بهوية المذكرة |

---

## 1) التجهيز على المنصة (مرة واحدة)

ضيف متغير بيئة على الاستضافة (Vercel → Settings → Environment Variables):

```
AGENT_API_TOKEN=توكن-طويل-عشوائي-24-حرف-على-الأقل
```

وفي جهاز/سيرفر الوكيل، اعمل ملف `.env` في جذر المشروع:

```
PLATFORM_URL=https://your-site.vercel.app
AGENT_API_TOKEN=نفس_التوكن_اللي_فوق

# مزود الـ AI (نفس متغيرات المنصة)
AI_API_KEY=...
AI_API_URL=https://api.groq.com/openai/v1/chat/completions
AI_MODEL=llama-3.3-70b-versatile
# أو بدلهم: GEMINI_API_KEY=...   (مطلوب كمان لو هترفع صور/PDF مصوّر)

# اختياري: تليجرام (نفس البوت اللي هيقرأ القنوات وبيبعت تقرير لصاحب المنصة)
TELEGRAM_BOT_TOKEN=...
ADMIN_TELEGRAM_CHAT_ID=رقم_التشات_بتاعك
```

> التوكن ده بيسمح بنشر محتوى ومراجعته بس. ما تقدرش تدخل بحساب طالب ولا تعدل نقاط/حسابات. متحطوش في GitHub.

## 2) المصادر

- **تليجرام**: اعمل بوت من @BotFather، ضيفه **أدمن** في القناة/الجروب، وحط القناة في `content-agent/config.json`:
  ```json
  { "chat": "@channel_name", "subjectKey": "science", "branch": "عام" }
  ```
  (`chat` ممكن يكون `@username` أو رقم القناة `-100...` أو `any` لأي قناة البوت فيها أدمن.)
  البوت بيقرأ منشورات القناة الجديدة (`channel_post`) والرسايل اللي تتبعتله. **مش بيقدر يقرأ تاريخ القناة القديم** — بس الجديد من لحظة ما يبقى أدمن.
- **واتساب**: واتساب مالوش API رسمي يقرأ القنوات. الطرق العملية:
  1. من واتساب: القناة/الجروب → «تصدير الدردشة» → «بدون وسائط» → حط ملف `.txt` في `content-agent/inbox/whatsapp/`.
  2. أو حوّل الرسايل المهمة للبوت على تليجرام (لو `chat: "any"` أو رقم حسابك).
- **المنهج**: حط ملفات PDF/DOCX/TXT في `content-agent/inbox/curriculum/`. لـ PDF مصوّر أو صور محتاج `GEMINI_API_KEY`.

الملفات بتتنقل تلقائيًا لـ `content-agent/data/archive/` بعد القراءة، والنسخ اللي اتشغلت بتتسجل في `data/state.json` فمش بتتكرر.

## 3) التشغيل

من جذر المشروع (بعد `npm install` مرة واحدة):

```bash
cp content-agent/config.example.json content-agent/config.json   # عدّل القنوات والمواد
node content-agent/run.js status    # اختبار الاتصال + حالة المنصة
node content-agent/run.js run       # قراءة المصادر → نشر → مراجعة
node content-agent/run.js review    # مراجعة المحتوى المنشور فقط
node content-agent/run.js ingest    # قراءة المصادر فقط
node content-agent/run.js process   # معالجة المنتظر ونشره
node content-agent/run.js loop      # شغل متكرر كل scheduleMinutes
```

خيارات: `--no-publish` (يعمل مسودات في `data/drafts/` بدون نشر)، `--publish` (يجبر النشر)، `--no-review`، `--config مسار`.

## 4) التشغيل الدوري

- **على جهاز/سيرفر شغال**: `node content-agent/run.js loop` (الافتراضي كل 24 ساعة — عدّل `scheduleMinutes`). أو cron:
  ```
  0 6 * * * cd /path/to/repo && node content-agent/run.js run >> /tmp/content-agent.log 2>&1
  ```
- **GitHub Actions** (بدون سيرفر): ملف `.github/workflows/content-agent.yml` جاهز، بيشتغل يوميًا 4:00 UTC + زر تشغيل يدوي. حط الـ Secrets في GitHub → Settings → Secrets and variables → Actions:
  `PLATFORM_URL`, `AGENT_API_TOKEN`, `AI_API_KEY`, `AI_API_URL` (اختياري), `AI_MODEL` (اختياري), `GEMINI_API_KEY` (اختياري), `TELEGRAM_BOT_TOKEN` (اختياري), `ADMIN_TELEGRAM_CHAT_ID` (اختياري). وحط `content-agent/config.json` في الريبو بالقنوات بتاعتك. الـ workflow بيحتفظ بحالة `content-agent/data` بين التشغيلات.

## 5) المراجعة والتقارير

- كل تشغيل بيعمل `content-agent/data/reports/review-*.md` وبيحفظ تقرير على المنصة (جدول `agent_reports`، وتشوفه من `GET /api/agent/reports` بتروكن الوكيل).
- الفحص الأساسي (بدون AI): 4 اختيارات، اختيارات مكررة، إجابة صحيحة غير صالحة، شرح ناقص، تكرار سؤال، قواعد تنسيق المذكرة. الأسئلة غير الصالحة بتتشال تلقائيًا (لو `review.autoFix: true`).
- مراجعة AI: بتراجع عينة من أحدث الامتحانات وتشيل أي سؤال شكّت في إجابته، وتظهر في التقرير للمراجعة البشرية.
- تقرير يومي يتبعت على تليجرام لو `ADMIN_TELEGRAM_CHAT_ID` مضبوط.

## 6) واجهة الوكيل على المنصة (للمطورين)

كلها تحت `/api/agent/*` والهيدر `x-agent-token`:

| المسار | الوظيفة |
|---|---|
| `GET /api/agent/status` | حالة المنصة + قائمة المواد + أقسام المذكرة |
| `POST /api/agent/notes` | نشر/تحديث ملخص وحدة بتنسيق المذكرة (مع فحص تنسيق صارم) |
| `POST /api/agent/exams` | نشر امتحان من أسئلة JSON (تنقية + منع تكرار + ضم لنفس الدرس) |
| `POST /api/agent/exams/:id/update` | استبدال أسئلة امتحان (للإصلاح التلقائي) |
| `POST /api/agent/exams/:id/delete` | حذف امتحان |
| `GET /api/agent/content` | جرد الامتحانات (بالإجابات) والمذكرات للمراجعة |
| `POST/GET /api/agent/reports` | حفظ/قراءة تقارير المراجعة |

+ مسار للطالب: `GET /api/notes/:id/memo` (بجلسة الطالب) بيعرض الملخص في `memo.html?note=ID` بهوية المذكرة مع زرار طباعة/PDF.

## ملاحظات أمان

- التوكن لازم يكون طويل وعشوائي، ويتغير لو اتسرب.
- الـ AI مش بينشر لوحده من برا النظام: كل النشر بيمر على فحص التنسيق والتنقية في `agent-api.js`.
- ممنوع تحط مفاتيح في `config.json` أو تبعتها في الشات — استخدم `.env` أو Secrets.
