/* مولّد المذكرات داخل لوحة أدمن دكتور مستقبلي
   - الأدمن يعرّف المادة والموضوع (ومصدر من كتاب الطالب أو من بنك أسئلة المنصة)
   - المنصة تبني المحتوى بصيغة أقسام قالب دكتور مستقبلي وتترنده بنفس القالب
   - الصفحات تتحوّل صور وتتجمع PDF (عشان العربي يظهر صح في عارض المنصة)
   - PDF ينزل على جهاز الأدمن ويتنشر في قسم المذكرات على تخزين المنصة */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var token = "";
  try { token = localStorage.getItem("adminToken") || ""; } catch (e) {}

  var state = { blob: null, pages: 0, content: "", busy: false, file: null, fileData: null };
  var AR = "٠١٢٣٤٥٦٧٨٩";
  var LETTERS = ["أ", "ب", "ج", "د", "هـ", "و"];

  function setStatus(msg, cls) {
    var s = $("status");
    s.className = "am-status" + (cls ? " " + cls : "");
    s.textContent = msg || "";
  }

  function subjectLabel(key) {
    var branch = $("branch").value;
    try {
      return SubjectCatalog.getSubjectLabel(key, branch, key);
    } catch (e) { return key; }
  }

  function fillSubjects(preferred) {
    var branch = $("branch").value;
    var groups = SubjectCatalog.getGroupsForBranch(branch);
    var sel = $("subj");
    var prev = preferred || sel.value;
    sel.innerHTML = "";
    groups.forEach(function (g) {
      var og = document.createElement("optgroup");
      og.label = g.label;
      g.subjects.forEach(function (s) {
        var o = document.createElement("option");
        o.value = s.key; o.textContent = s.label;
        og.appendChild(o);
      });
      sel.appendChild(og);
    });
    if (prev) sel.value = prev;
  }

  function autoTitle() {
    var t = $("title");
    if (t.dataset.touched === "1" && t.value.trim()) return;
    var topic = $("topic").value.trim();
    var label = subjectLabel($("subj").value);
    t.value = "مذكرة " + label + (topic ? " — " + topic : "");
  }

  /* ---------- بنك أسئلة المنصة ---------- */
  var bankCache = { subject: "", exams: [] };
  function loadBank() {
    var subjectKey = $("subj").value;
    var branch = $("branch").value;
    var sel = $("bankLesson");
    if (!subjectKey) return Promise.resolve([]);
    if (bankCache.subject === subjectKey) return Promise.resolve(bankCache.exams);
    sel.innerHTML = '<option value="">جاري تحميل بنك الأسئلة...</option>';
    return fetch("/api/admin/exams-content?subjectKey=" + encodeURIComponent(subjectKey), {
      headers: { "x-admin-token": token }
    }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (!x.ok || !x.d.success) throw new Error((x.d && x.d.message) || "تعذر تحميل بنك الأسئلة");
        var exams = (x.d.exams || []).filter(function (e) { return !branch || e.branch === branch || e.branch === "مشترك"; });
        bankCache = { subject: subjectKey, exams: exams };
        sel.innerHTML = '<option value="">كل أسئلة المادة</option>';
        var total = 0;
        exams.forEach(function (e, i) {
          var n = (e.questions || []).length;
          total += n;
          if (!n) return;
          var o = document.createElement("option");
          o.value = String(i);
          o.textContent = e.lessonTitle + " (" + n + ")";
          sel.appendChild(o);
        });
        if (!total) sel.innerHTML = '<option value="">مفيش أسئلة في بنك أسئلة المادة دي</option>';
        return exams;
      })
      .catch(function (err) {
        sel.innerHTML = '<option value="">تعذر تحميل بنك الأسئلة</option>';
        setStatus(err.message || "تعذر تحميل بنك الأسئلة", "err");
        return [];
      });
  }

  function pickQuestions(count) {
    var lessonIdx = $("bankLesson").value;
    var exams = bankCache.exams || [];
    var pool = [];
    exams.forEach(function (e, i) {
      if (lessonIdx !== "" && String(i) !== lessonIdx) return;
      (e.questions || []).forEach(function (q) {
        if (q && q.q && Array.isArray(q.options) && q.options.length >= 2) pool.push(q);
      });
    });
    // خلط ثابت بالعنوان والوقت عشان كل مذكرة تطلع بترتيب أسئلة مختلف
    var seed = 0, key = ($("title").value || "") + Date.now();
    for (var i = 0; i < key.length; i++) seed = (seed * 31 + key.charCodeAt(i)) >>> 0;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    for (var j = pool.length - 1; j > 0; j--) {
      var k = Math.floor(rnd() * (j + 1));
      var tmp = pool[j]; pool[j] = pool[k]; pool[k] = tmp;
    }
    return pool.slice(0, Math.max(0, count));
  }

  function questionsToBlocks(qs) {
    return qs.map(function (q) {
      var lines = ["[سؤال]", String(q.q || "").trim()];
      (q.options || []).forEach(function (o) { lines.push("- " + String(o || "").trim()); });
      var ci = Number.isInteger(q.correct) ? q.correct : 0;
      lines.push("الإجابة: " + (LETTERS[ci] || LETTERS[0]));
      if (q.exp) lines.push("الشرح: " + String(q.exp).trim());
      return lines.join("\n");
    }).join("\n\n");
  }

  /* ---------- تجهيز المحتوى ---------- */
  function hasBlocks(text) {
    return /^\s*\[(فكرة|مفهوم|مخطط|قطرات|جدول|خطوات|خطأ|ركز|سؤال|مراجعة|كبسولة|ختام|ستيكر)\]/m.test(text);
  }

  function stripFences(t) {
    return String(t || "")
      .replace(/^\s*```[a-zA-Z]*\s*/m, "")
      .replace(/```\s*$/m, "")
      .trim();
  }

  function ensureMeta(content, meta) {
    var lines = content.split("\n");
    var head = [];
    var need = [["مادة", meta.subject], ["صف", meta.grade], ["ترم", meta.term], ["وحدة", meta.unit]];
    need.forEach(function (pair) {
      if (!pair[1]) return;
      var re = new RegExp("^\\s*" + pair[0] + "\\s*:");
      if (!lines.some(function (l) { return re.test(l); })) head.push(pair[0] + ": " + pair[1]);
    });
    var body = lines.join("\n");
    if (head.length) body = head.join("\n") + "\n" + body;
    // لازم يبدأ بـ # الدرس
    if (!/^\s*#\s+/m.test(body)) {
      var idx = body.search(/^\s*\[/m);
      var lessonLine = "# الدرس ١: " + (meta.topic || "الدرس");
      if (idx >= 0) body = body.slice(0, idx) + lessonLine + "\n\n" + body.slice(idx);
      else body += "\n\n" + lessonLine;
    }
    return body;
  }

  function sanitizeContent(text) {
    var lines = String(text || "").split("\n");
    var out = [];
    var i = 0;
    function toArabicInt(x) {
      return parseInt(String(x || "").replace(/[٠-٩]/g, function (d) { return String(AR.indexOf(d)); }), 10);
    }
    while (i < lines.length) {
      var l = lines[i];
      var m = l.match(/^\s*\[(مخطط|قطرات)\]\s*(.*)$/);
      if (!m) { out.push(l); i++; continue; }
      var kind = m[1], head = (m[2] || "").trim();
      var items = [];
      i++;
      while (i < lines.length && lines[i].trim() && !/^\s*\[/.test(lines[i]) && !/^\s*#/.test(lines[i])) {
        items.push(lines[i].trim());
        i++;
      }
      if (kind === "مخطط") {
        if (items.length === 4) { out.push(l); items.forEach(function (x) { out.push(x); }); }
        else { out.push("[كبسولة]"); out.push((head ? head + " / " : "") + items.join(" / ")); }
      } else {
        var sum = items.reduce(function (a, x) { return a + (toArabicInt(x) || 0); }, 0);
        if (items.length && sum === 100) { out.push(l); items.forEach(function (x) { out.push(x); }); }
        else { out.push("[كبسولة]"); out.push((head ? head + " / " : "") + items.join(" / ")); }
      }
    }
    return out.join("\n");
  }

  function buildPrompt(meta, sourceText) {
    var lines = [
      "اعمل مذكرة مراجعة لدرس «" + (meta.topic || "") + "» — مادة " + meta.subject + "، " + meta.grade + "، الترم " + meta.term + (meta.unit ? "، الوحدة " + meta.unit : "") + ".",
      "المصدر الوحيد هو النص أو الملف المرفق من كتاب الطالب: ممنوع أي معلومة من براه. أي حاجة مش واضحة اكتب جنبها [تحقق].",
      "ابدأ الرد بالسطور دي بالظبط:",
      "مادة: " + meta.subject,
      "صف: " + meta.grade,
      "ترم: " + meta.term,
      meta.unit ? "وحدة: " + meta.unit : "",
      "وبعدها: # الدرس ١: " + (meta.topic || "الدرس"),
      "وبعدها الأقسام بالتنسيق المعتمد بس: [فكرة] [مفهوم] [جدول] [خطوات] [مخطط] [قطرات] [خطأ] [ركز] [سؤال] [مراجعة] [كبسولة] [ستيكر] [ختام].",
      "نوّع الأقسام وترتيبها حسب محتوى الدرس، وسيب سطر فاضي بين كل قسم والتاني، ومن غير أي كلام قبل أو بعد.",
      "لو استخدمت [مخطط] لازم يكون فيه ٤ عناصر بالظبط، و[قطرات] أرقام مجموعها ١٠٠ بالظبط.",
      "اكتب بأسلوب مبسط زي مذكرات دكتور مستقبلي (شرح قصير، أمثلة من نفس الدرس)."
    ].filter(Boolean);
    var p = lines.join("\n");
    if (sourceText) p += "\n\nالنص من كتاب الطالب:\n" + sourceText;
    return p;
  }

  function callAI(prompt, fileData) {
    var body = { messages: [{ role: "user", content: prompt }] };
    if (fileData) body.file = fileData;
    return fetch("/api/admin/ai-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-token": token },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (!x.ok || !x.d.success) throw new Error((x.d && x.d.message) || "تعذر توليد المحتوى");
        return stripFences(x.d.text);
      });
  }

  /* ---------- التوليد ---------- */
  function generate() {
    if (state.busy) return;
    var topic = $("topic").value.trim();
    var subjectKey = $("subj").value;
    var subject = subjectLabel(subjectKey);
    var grade = $("grade").value.trim() || "الصف الأول الثانوي";
    var term = $("term").value || "الأول";
    var unit = $("unit").value.trim();
    var sourceText = $("source").value.trim();
    var useBank = $("useBank").checked;
    var bankCount = Math.max(0, parseInt($("bankCount").value, 10) || 0);
    autoTitle();
    var title = $("title").value.trim();

    if (!topic) { setStatus("اكتب اسم الدرس أو الموضوع الأول", "err"); $("topic").focus(); return; }
    if (!sourceText && !state.fileData && !(useBank && bankCount > 0)) {
      setStatus("الصق نص الدرس من الكتاب أو ارفع صفحاته أو فعّل أسئلة بنك الأسئلة", "err"); return;
    }

    state.busy = true;
    $("genBtn").disabled = true;
    $("pdfBar").hidden = true;
    setStatus("جاري تجهيز المحتوى...");

    var meta = { subject: subject, grade: grade, term: term, unit: unit, topic: topic };
    var chain;

    if (sourceText && hasBlocks(sourceText)) {
      // المحتوى متنسّق جاهز بالأقسام — يتستخدم زي ما هو
      chain = Promise.resolve(sourceText);
    } else if (sourceText || state.fileData) {
      setStatus("جاري توليد محتوى المذكرة من المصدر...");
      chain = callAI(buildPrompt(meta, sourceText), state.fileData);
    } else {
      chain = Promise.resolve("");
    }

    chain.then(function (content) {
      content = String(content || "").trim();
      if (content && !hasBlocks(content)) {
        throw new Error("الرد مش بالتنسيق المعتمد؛ جرّب تاني أو الصق نص أقصر");
      }
      if (content) content = ensureMeta(content, meta);

      if (useBank && bankCount > 0) {
        setStatus("جاري إضافة أسئلة من بنك أسئلة المنصة...");
        return loadBank().then(function () {
          var qs = pickQuestions(bankCount);
          if (!qs.length) return content;
          var blocks = questionsToBlocks(qs);
          if (!content) content = ensureMeta("", meta);
          // الأسئلة تتحط قبل قسم المراجعة/الختام لو موجودين
          var cut = content.search(/^\s*\[(مراجعة|ختام)\]/m);
          if (cut >= 0) content = content.slice(0, cut) + blocks + "\n\n" + content.slice(cut);
          else content = content + "\n\n" + blocks;
          return content;
        });
      }
      return content;
    }).then(function (content) {
      content = String(content || "").trim();
      if (!content) throw new Error("مفيش محتوى اتولّد");
      state.content = content;
      setStatus("جاري رسم الصفحات وتجميع PDF...");
      MemoTemplate.render($("book"), sanitizeContent(content));
      return buildPdf();
    }).then(function (pdf) {
      state.blob = pdf.blob;
      state.pages = pdf.pages;
      var kb = Math.round(pdf.blob.size / 1024);
      $("pdfInfo").textContent = pdf.pages + " صفحة · " + kb + " كيلوبايت";
      $("pdfBar").hidden = false;
      var url = URL.createObjectURL(pdf.blob);
      var a = $("dlLink");
      a.href = url;
      a.download = ($("title").value.trim() || "مذكرة") + ".pdf";
      a.click();
      setStatus("المذكرة جاهزة: " + pdf.pages + " صفحة. نزّلت PDF — تقدر كمان تنشرها في قسم المذكرات.", "ok");
    }).catch(function (err) {
      setStatus((err && err.message) || "حصل خطأ", "err");
    }).then(function () {
      state.busy = false;
      $("genBtn").disabled = false;
    });
  }

  /* ---------- رندر الصفحات صور وتجميع PDF ---------- */
  function buildPdf() {
    var pages = Array.prototype.slice.call($("book").querySelectorAll(".page"));
    if (!pages.length) return Promise.reject(new Error("مفيش صفحات اتولدت"));
    var jsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!jsPDF) return Promise.reject(new Error("مكتبة PDF مش محمّلة"));
    var doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    var i = 0;
    function next() {
      if (i >= pages.length) {
        return { blob: doc.output("blob"), pages: pages.length };
      }
      var page = pages[i];
      return html2canvas(page, { scale: 2, useCORS: true, backgroundColor: "#ffffff", logging: false })
        .then(function (canvas) {
          var img = canvas.toDataURL("image/jpeg", 0.92);
          if (i) doc.addPage();
          doc.addImage(img, "JPEG", 0, 0, 210, 297, undefined, "FAST");
          i++;
          setStatus("جاري رسم الصفحة " + i + " من " + pages.length + "...");
          return next();
        });
    }
    return Promise.resolve().then(next);
  }

  /* ---------- النشر في قسم المذكرات ---------- */
  function publish() {
    if (!state.blob) return;
    var title = $("title").value.trim() || "مذكرة";
    var topic = $("topic").value.trim();
    var btn = $("pubBtn");
    btn.disabled = true;
    setStatus("جاري رفع المذكرة على تخزين المنصة ونشرها...");
    var fd = new FormData();
    fd.append("memoFile", new File([state.blob], title + ".pdf", { type: "application/pdf" }));
    fd.append("title", title);
    fd.append("lessonTitle", topic);
    fd.append("subjectKey", $("subj").value);
    fd.append("branch", $("branch").value);
    fd.append("ownerName", $("ownerName").value.trim() || "دكتور مستقبلي");
    fetch("/api/admin/notes/memo", {
      method: "POST",
      headers: { "x-admin-token": token },
      body: fd
    }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (!x.ok || !x.d.success) throw new Error((x.d && x.d.message) || "تعذر نشر المذكرة");
        setStatus("اتنشرت في قسم المذكرات (رقم " + x.d.id + ").", "ok");
      })
      .catch(function (err) { setStatus((err && err.message) || "تعذر نشر المذكرة", "err"); })
      .then(function () { btn.disabled = false; });
  }

  /* ---------- ربط الأحداث ---------- */
  function init() {
    fillSubjects();
    $("branch").onchange = function () { fillSubjects(); bankCache = { subject: "", exams: [] }; loadBank(); };
    $("subj").onchange = function () { autoTitle(); bankCache = { subject: "", exams: [] }; if ($("useBank").checked) loadBank(); };
    $("topic").oninput = autoTitle;
    $("title").oninput = function () { this.dataset.touched = "1"; };
    $("useBank").onchange = function () { if (this.checked) loadBank(); };
    $("genBtn").onclick = generate;
    $("pubBtn").onclick = publish;
    $("resetBtn").onclick = function () {
      $("topic").value = ""; $("title").value = ""; $("source").value = ""; $("unit").value = "";
      $("title").dataset.touched = ""; $("book").textContent = ""; $("pdfBar").hidden = true;
      $("warn").textContent = ""; state.blob = null; setStatus("");
    };
    $("srcFile").onchange = function () {
      var f = this.files[0];
      state.file = null; state.fileData = null; $("fname").textContent = "";
      if (!f) return;
      if (f.size > 3 * 1024 * 1024) {
        this.value = "";
        setStatus("الملف أكبر من ٣ ميجا. قص صفحات الدرس بس وارفعها.", "err");
        return;
      }
      var r = new FileReader();
      r.onload = function () {
        state.file = f;
        state.fileData = { mimeType: f.type, data: String(r.result).split(",")[1] };
        $("fname").textContent = f.name;
      };
      r.readAsDataURL(f);
    };
    if (!token) {
      setStatus("سجّل دخول الأدمن من لوحة الإدارة الأول.", "err");
      $("genBtn").disabled = true;
      return;
    }
    autoTitle();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
