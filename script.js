// ===================================// دكتور مستقبلي - Script.js المطور
// ===================================
document.addEventListener("DOMContentLoaded", function () {
  // ------------------------------------------
  // 1. الدارك مود والقائمة الجانبية
  // ------------------------------------------
  const themeToggle = document.getElementById("themeToggle");
  if (themeToggle) {
    if (localStorage.getItem("theme") === "dark") {
      document.body.classList.add("dark");
 themeToggle.textContent ="";
    }
    themeToggle.addEventListener("click", function () {
      document.body.classList.toggle("dark");
      const isDark = document.body.classList.contains("dark");
      localStorage.setItem("theme", isDark ? "dark" : "light");
 themeToggle.textContent = isDark ?"" :"";
    });
  }

  const menuBtn = document.getElementById("menuBtn");
  const navLinks = document.getElementById("navLinks");
  if (menuBtn && navLinks) {
    // ملاحظة: كان الكود بيضيف كلاس اسمه "open" بينما ملف الـ CSS بيتحكم بالظهور
    // عن طريق كلاس اسمه "active" فقط، فكانت القائمة المنسدلة مبتفتحش أبداً على الموبايل.
    menuBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      navLinks.classList.toggle("active");
    });

    // إغلاق القائمة تلقائياً بعد الضغط على أي رابط جوّاها
    navLinks.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", function () {
        navLinks.classList.remove("active");
      });
    });

    // إغلاق القائمة عند الضغط في أي مكان خارجها
    document.addEventListener("click", function (e) {
      if (
        navLinks.classList.contains("active") &&
        !navLinks.contains(e.target) &&
        e.target !== menuBtn
      ) {
        navLinks.classList.remove("active");
      }
    });
  }

  // -----------------------------------       -------
  // 2. التحقق الذكي من تسجيل الدخول عند التصفح
  // ------------------------------------------
  const studentToken = localStorage.getItem("studentAuthToken");
  const isLoggedIn = Boolean(studentToken);

  const currentPath = window.location.pathname.toLowerCase();
  const isAuthPage =
    currentPath.includes("login") || currentPath.includes("signup");

  // الملف الشخصي خاص بالطالب المسجل فقط، ولا نعتمد على بيانات localStorage وحدها.
  document.querySelectorAll('a[href*="profile.html"]').forEach((link) => {
    link.addEventListener("click", (event) => {
      if (!localStorage.getItem("studentAuthToken")) {
        event.preventDefault();
        window.location.href = "login.html?next=profile.html";
      }
    });
  });

  // ------------------------------------------
 // 3. توجيه أزرار"ابدأ الآن مجاناً" 
  // ------------------------------------------
  // بنربط الأزرار دي بحيث لو الطالب مسجل يروح للرئيسية، ولو مش مسجل يروح لإنشاء حساب
  const startBtns = document.querySelectorAll(".btn-start-now, #startNowBtn");
  startBtns.forEach((btn) => {
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      if (isLoggedIn) {
        window.location.href = "index.html"; // مسجل بالفعل -> الصفحة الرئيسية
      } else {
        window.location.href = "signup.html"; // مش مسجل -> إنشاء حساب
      }
    });
  });

  // ------------------------------------------
  // 4. نموذج إنشاء حساب (signupForm) بدون ريفرش
  // ------------------------------------------
  const signupForm = document.getElementById("signupForm");
  if (signupForm) {
    // ربط زرار إرسال الرمز (الصفحة مفيهاش onclick، فلازم الربط يتم من هنا)
    const sendOtpBtnEl = document.getElementById("sendOtpBtn");
    if (sendOtpBtnEl) {
      sendOtpBtnEl.addEventListener("click", function (e) {
        e.preventDefault();
        if (typeof sendOtp === "function") {
          sendOtp();
        }
      });
    }
    signupForm.addEventListener("submit", async function (e) {
 // يمنع المتصفح من عمل ريفرش ومسح البيانات
      e.preventDefault();

      const nameInput = document.getElementById("name");
      const phoneInput = document.getElementById("phone");
      const emailInput = document.getElementById("email");
      const passwordInput = document.getElementById("password");
      const confirmPasswordInput = document.getElementById("confirmPassword");
      const otpCodeInput = document.getElementById("otpCode");

      const name = nameInput ? nameInput.value.trim() : "";
      const phone = phoneInput ? phoneInput.value.trim() : "";
      const email = emailInput ? emailInput.value.trim() : "";
      const password = passwordInput ? passwordInput.value : "";
      const confirmPassword = confirmPasswordInput
        ? confirmPasswordInput.value
        : "";
      const branchInput = document.getElementById("branch");
      const branch = branchInput ? branchInput.value : "عام";
      const otpCode = otpCodeInput ? otpCodeInput.value.trim() : "";
      const submitBtn = signupForm.querySelector('button[type="submit"]');

      if (!name || !phone || !password) {
        alert("الاسم ورقم الموبايل وكلمة السر مطلوبين");
        return;
      }

      if (!/^01[0125][0-9]{8}$/.test(phone)) {
        alert("اكتب رقم موبايل مصري صحيح من 11 رقمًا");
        return;
      }

      if (password && confirmPassword && password !== confirmPassword) {
        alert("كلمتا السر غير متطابقتين!");
        return;
      }

      if (String(password).length < 6) {
        alert("كلمة المرور يجب أن تكون 6 أحرف على الأقل");
        return;
      }

      // تأكيد البريد اختياري: الحساب يُنشأ برقم الموبايل وكلمة السر مباشرة.
      const requireEmailVerification = false;

      try {
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "جاري إنشاء الحساب..."; }
        if (requireEmailVerification) {
          if (!otpCode) {
            alert("من فضلك أدخل رمز التحقق المرسل إلى بريدك أولاً!");
            return;
          }
          const otpRes = await fetch("/api/verify-otp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, code: otpCode }),
          });
          const otpData = await otpRes.json();
          if (!otpData.success) {
            alert(otpData.message || "رمز التحقق غير صحيح!");
            return;
          }
        }

        const res = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, email, phone, password, branch }),
        });
        const data = await res.json();

        if (res.ok && data.success) {
          localStorage.setItem("userName", name);
          localStorage.setItem("userEmail", email);
          localStorage.setItem("loggedInUserPhone", phone);
          localStorage.setItem("userBranch", branch);
          if (data.token) localStorage.setItem("studentAuthToken", data.token);
          window.location.href = safeNextPage("index.html");
        } else {
          alert(
            data.message || "حدث خطأ أثناء إنشاء الحساب، برجاء المحاولة مجدداً",
          );
        }
      } catch (err) {
        console.warn("تعذر إنشاء الحساب على الخادم:", err);
        alert("تعذر الاتصال بالخادم، ولم يتم إنشاء الحساب. حاول مرة أخرى.");
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "سجل الآن"; }
      }
    });
  }

  // ------------------------------------------
  // 5. نموذج تسجيل الدخول (loginForm)
  // ------------------------------------------
  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const phoneInput = document.getElementById("phone");
      const passwordInput = document.getElementById("password");
      const phone = phoneInput ? phoneInput.value.trim() : "";
      const password = passwordInput ? passwordInput.value : "";
      const submitBtn = loginForm.querySelector('button[type="submit"]');

      if (!/^01[0125][0-9]{8}$/.test(phone)) {
        alert("اكتب رقم موبايل مصري صحيح من 11 رقمًا");
        return;
      }

      try {
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "جاري الدخول..."; }
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone, password }),
        });

        const data = await res.json();
        if (res.ok && data.user) {
          localStorage.setItem("loggedInUserPhone", phone);
          if (data.token) localStorage.setItem("studentAuthToken", data.token);
          if (data.user.name) localStorage.setItem("userName", data.user.name);
          if (data.user.email)
            localStorage.setItem("userEmail", data.user.email);
          if (data.user.branch)
            localStorage.setItem("userBranch", data.user.branch);
          if (data.user.points)
            localStorage.setItem("userPoints", data.user.points);
          window.location.href = safeNextPage("index.html");
        } else {
          alert(data.message || "رقم الهاتف غير مسجل");
        }
      } catch (err) {
        console.warn("تعذر تسجيل الدخول على الخادم:", err);
        alert("تعذر الاتصال بالخادم، ولم يتم تسجيل الدخول. حاول مرة أخرى.");
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "دخول"; }
      }
    });
  }

  // ------------------------------------------
  // 6. تهيئة البروفايل ولوحة الصدارة والشات
  // ------------------------------------------
  if (currentPath.includes("profile.html")) {
    initProfilePage();
  }

  if (currentPath.includes("leaderboard.html")) {
    loadLeaderboard();
  }

  const branchLabel = document.getElementById("branchInfoText");
  if (branchLabel) {
    const savedBranch = localStorage.getItem("userBranch") || "عام";
    branchLabel.textContent = savedBranch;
  }

  const homeBranchSelect = document.getElementById("homeBranchSelect");
  if (homeBranchSelect) {
    const savedBranch = localStorage.getItem("userBranch") || "عام";
    homeBranchSelect.value = savedBranch === "أزهر" ? "أزهر" : "عام";
    homeBranchSelect.addEventListener("change", function () {
      const selectedBranch = this.value === "أزهر" ? "أزهر" : "عام";
      localStorage.setItem("userBranch", selectedBranch);
      const branchLabelEl = document.getElementById("branchInfoText");
      if (branchLabelEl) branchLabelEl.textContent = selectedBranch;
      const examBranchLabel = document.getElementById("examBranchLabel");
      if (examBranchLabel) examBranchLabel.textContent = selectedBranch;
      const notesBranchLabel = document.getElementById("notesBranchLabel");
      if (notesBranchLabel) notesBranchLabel.textContent = selectedBranch;
    });
  }

  const examBranchLabel = document.getElementById("examBranchLabel");
  if (examBranchLabel) {
    const savedBranch = localStorage.getItem("userBranch") || "عام";
    examBranchLabel.textContent = savedBranch;
  }

  const notesBranchLabel = document.getElementById("notesBranchLabel");
  if (notesBranchLabel) {
    const savedBranch = localStorage.getItem("userBranch") || "عام";
    notesBranchLabel.textContent = savedBranch;
  }

  const chatForm = document.getElementById("chatForm");
  if (chatForm) {
    const CHAT_STORAGE_KEY = "doctorChatHistory_v1";
    const CHAT_MAX_TURNS = 40;
    let chatBusy = false;
    let chatHistory = [];
    try {
      const saved = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) || "[]");
      if (Array.isArray(saved)) {
        chatHistory = saved
          .filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && t.content.trim())
          .slice(-CHAT_MAX_TURNS);
      }
    } catch (e) { chatHistory = []; }

    function saveChatHistory() {
      try { localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(chatHistory.slice(-CHAT_MAX_TURNS))); } catch (e) {}
    }

    // ===== ميزات الشات: امتحنّي / متابعة / اسمع / حفظ =====
    var lastUserQuestion = "";
    var SAVED_KEY = "savedQuestions";
    function getSavedQuestions() {
      try { return JSON.parse(localStorage.getItem(SAVED_KEY) || "[]"); } catch (e) { return []; }
    }
    function setSavedQuestions(list) {
      try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(-100))); } catch (e) {}
    }
    function plainText(html) {
      var d = document.createElement("div");
      d.innerHTML = html || "";
      return (d.textContent || d.innerText || "").trim();
    }
    function guessSubjectKey(text) {
      var t = String(text || "");
      var map = [
        ["arabic", ["عربي", "العربية", "نحو", "بلاغة", "إعراب", "اسم الفاعل", "اسم المفعول", "صيغة المبالغة", "الإعمال", "أسلوب"]],
        ["english", ["إنجليزي", "انجليزي", "English", "grammar", "vocabulary"]],
        ["math", ["رياضة", "رياضيات", "جبر", "هندسة", "مثلثات", "معادلة", "دالة"]],
        ["science", ["علوم", "فيزياء", "كيمياء", "أحياء", "الغلاف الجوي", "خلية", "طاقة"]],
        ["history", ["تاريخ", "حضارة", "دولة", "معركة"]],
        ["philosophy", ["فلسفة", "منطق", "مذهب", "استدلال"]],
      ];
      for (var i = 0; i < map.length; i++) {
        for (var j = 0; j < map[i][1].length; j++) {
          if (t.indexOf(map[i][1][j]) !== -1) return map[i][0];
        }
      }
      return "";
    }
    var speakingBtn = null;
    function speakText(text, btn) {
      if (!("speechSynthesis" in window)) return;
      if (window.speechSynthesis.speaking && speakingBtn === btn) {
        window.speechSynthesis.cancel();
 btn.textContent =" اسمع الشرح";
        speakingBtn = null;
        return;
      }
      window.speechSynthesis.cancel();
 if (speakingBtn) { speakingBtn.textContent =" اسمع الشرح"; }
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "ar-EG";
      u.rate = 0.95;
 u.onend = function () { btn.textContent =" اسمع الشرح"; speakingBtn = null; };
      speakingBtn = btn;
 btn.textContent =" إيقاف";
      window.speechSynthesis.speak(u);
    }
    function attachChatActions(div, content) {
      if (!div) return;
      var plain = plainText(content);
      var subjectKey = guessSubjectKey(plain + " " + lastUserQuestion);
      var row = document.createElement("div");
      row.className = "msg-actions";
      row.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-top:8px";

      var speakBtn = document.createElement("button");
      speakBtn.type = "button";
      speakBtn.className = "msg-action";
 speakBtn.textContent =" اسمع الشرح";
      speakBtn.addEventListener("click", function () { speakText(plain, speakBtn); });
      row.appendChild(speakBtn);

      var saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "msg-action";
 saveBtn.textContent =" احفظ";
      saveBtn.addEventListener("click", function () {
        var list = getSavedQuestions();
        var exists = list.some(function (it) { return it.a === plain; });
 if (exists) { saveBtn.textContent =" محفوظ"; return; }
        list.push({ q: lastUserQuestion || "", a: plain, ts: Date.now() });
        setSavedQuestions(list);
 saveBtn.textContent =" محفوظ";
 updateChatStatus("اتحفظ السؤال في «أسئلتي المحفوظة»", false);
      });
      row.appendChild(saveBtn);

      if (subjectKey) {
        var examBtn = document.createElement("a");
        examBtn.className = "msg-action";
        examBtn.href = "exams.html?subject=" + encodeURIComponent(subjectKey);
 examBtn.textContent =" امتحنّي في الدرس ده";
        row.appendChild(examBtn);
      }
      div.appendChild(row);

      var follow = document.createElement("div");
      follow.className = "msg-followups";
      follow.style.cssText = "display:flex;gap:6px;overflow-x:auto;padding-top:6px";
      [["بسّط أكتر", "بسّط الشرح ده أكتر، بأسلوب أبسط وأمثلة قصيرة: "],
       ["اديني مثال", "اديني مثال عملي على: "],
       ["لخصه في سطر", "لخص الإجابة دي في سطر واحد: "]].forEach(function (pair) {
        var b2 = document.createElement("button");
        b2.type = "button";
        b2.className = "msg-action follow";
        b2.textContent = pair[0];
        b2.style.whiteSpace = "nowrap";
        b2.addEventListener("click", function () {
          sendChatQuestion(pair[1] + (lastUserQuestion || plain).slice(0, 180), false);
        });
        follow.appendChild(b2);
      });
      div.appendChild(follow);
    }

    function appendChatMessage(role, content, sources) {
      const msgList = document.getElementById("chatMessages");
      if (!msgList) return null;
      const div = document.createElement("div");
      div.className = role === "user" ? "message user-msg" : "message bot-msg";
      if (role === "user") {
        const p = document.createElement("p");
        p.textContent = content;
        div.appendChild(p);
      } else {
        div.innerHTML =
          '<div class="msg-body">' + renderChatMarkdown(content) + "</div>" +
          renderChatSources(sources || []) +
          '<span class="msg-time">الآن</span>';
        attachChatActions(div, content);
      }
      msgList.appendChild(div);
      msgList.scrollTop = msgList.scrollHeight;
      return div;
    }
    function restoreChatHistory() {
      const msgList = document.getElementById("chatMessages");
      if (!msgList || !chatHistory.length) return;
      chatHistory.forEach((turn) => appendChatMessage(turn.role, turn.content, turn.sources || []));
      const starters = document.getElementById("chatStarters");
      if (starters) starters.style.display = "none";
 updateChatStatus("رجّعنا محادثتك السابقة — كمّل من حيث وقفت", false);
    }
    async function sendChatQuestion(question, retryOf) {
      const input = document.getElementById("userInput");
      const msgList = document.getElementById("chatMessages");
      const sendBtn = chatForm.querySelector('button[type="submit"], .send-btn');
      if (!input || !msgList || chatBusy || !question) return;
      chatBusy = true;
      if (sendBtn) sendBtn.disabled = true;
      input.disabled = true;
      if (!retryOf) {
        lastUserQuestion = question;
        appendChatMessage("user", question);
        chatHistory.push({ role: "user", content: question });
        saveChatHistory();
      }
      const loading = document.createElement("div");
      loading.className = "message bot-msg loading-msg";
      loading.id = "loadingMsg";
      loading.innerHTML = '<span class="typing-dots" role="status" aria-label="دكتور AI بيكتب"><i></i><i></i><i></i></span>';
      msgList.appendChild(loading);
      msgList.scrollTop = msgList.scrollHeight;
      let botReply = "";
      let botSources = [];
      let failed = false;
      try {
        const branch = localStorage.getItem("userBranch") || "عام";
        const historyForApi = chatHistory.slice(0, -1).slice(-6).map((t) => ({ role: t.role, content: t.content }));
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, branch, history: historyForApi }),
        });
        const data = await res.json().catch(() => ({}));
        if (data && data.success && data.reply) {
          botReply = data.reply;
          botSources = Array.isArray(data.sources) ? data.sources : [];
 updateChatStatus("المعلم الذكي متصل وجاهز", false);
        } else {
          throw new Error((data && data.message) || "تعذر الحصول على رد من المعلم الذكي");
        }
      } catch (err) {
        console.log("خطأ في الشات:", err);
        failed = true;
        updateChatStatus("المعلم الذكي غير متاح حالياً", true);
        botReply = "المعلم مشغول دلوقتي، جرّب تاني بعد لحظة.";
      }
      const loadingMsg = document.getElementById("loadingMsg");
      if (loadingMsg) loadingMsg.remove();
      const botDiv = appendChatMessage("assistant", botReply, botSources);
      if (!failed) {
        chatHistory.push({ role: "assistant", content: botReply, sources: botSources });
        saveChatHistory();
      }
      if (failed && botDiv) {
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
 retryBtn.textContent =" إعادة المحاولة";
        retryBtn.style.cssText = "grid-column:2;margin-top:6px;padding:7px 12px;border-radius:10px;border:1px solid var(--line-strong);background:var(--card);color:var(--ink);font-family:inherit;font-size:11.5px;font-weight:800;cursor:pointer";
        retryBtn.addEventListener("click", function () { retryBtn.remove(); sendChatQuestion(question, true); });
        botDiv.appendChild(retryBtn);
      }
      chatBusy = false;
      if (sendBtn) sendBtn.disabled = false;
      input.disabled = false;
      input.focus();
    }
    restoreChatHistory();
    const clearBtn = document.getElementById("clearChatBtn");
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        if (chatBusy) return;
        chatHistory = [];
        try { localStorage.removeItem(CHAT_STORAGE_KEY); } catch (e) {}
        const msgList = document.getElementById("chatMessages");
        if (msgList) msgList.innerHTML = "";
        const starters = document.getElementById("chatStarters");
        if (starters) starters.style.display = "";
 updateChatStatus("بدأنا محادثة جديدة — اسألني عن أي درس", false);
      });
    }
    chatForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const input = document.getElementById("userInput");
      if (!input || chatBusy) return;
      const question = input.value.trim();
      if (!question) return;
      input.value = "";
      await sendChatQuestion(question, false);
    });
  }
});

// ===================================// الوظائف العامة (Global Functions)
// ===================================
// ===================================
// عرض رد المعلم الذكي: ماركداون مبسط + مصادر من المنصة
// ===================================
function renderChatMarkdown(text) {
  const escapeHtml = (value) =>
    String(value)
      .replace(/&/g, "&" + "amp;")
      .replace(/</g, "&" + "lt;")
      .replace(/>/g, "&" + "gt;");
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  lines.forEach((rawLine) => {
    let line = escapeHtml(rawLine).trim();
    if (!line) {
      out.push("");
      return;
    }
    if (/^-{3,}$/.test(line)) {
      out.push('<span style="display:block;height:1px;background:currentColor;opacity:.18;margin:8px 0"></span>');
      return;
    }
    const heading = line.match(/^#{1,6}\s*(.*)$/);
    if (heading) {
      out.push('<strong style="display:block;font-size:15px;margin:6px 0 2px">' + heading[1] + "</strong>");
      return;
    }
    const quote = line.match(/^&gt;\s*(.*)$/);
    if (quote) {
      line = '<span style="display:block;border-right:3px solid rgba(37,99,235,.45);padding-right:8px;opacity:.9">' + quote[1] + "</span>";
    }
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    if (bullet) {
      line = "• " + bullet[1];
    }
    line = line
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_]+)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, '<code style="background:rgba(37,99,235,.1);padding:1px 5px;border-radius:5px">$1</code>');
    out.push(line);
  });
  return out.join("<br>").replace(/(<br>){3,}/g, "<br><br>");
}

function renderChatSources(sources) {
  if (!Array.isArray(sources) || !sources.length) return "";
  const seen = new Set();
  const items = [];
  sources.forEach((item) => {
    const title = String((item && item.title) || "").trim();
    if (!title || seen.has(title) || items.length >= 3) return;
    seen.add(title);
    const href = String((item && (item.url || item.link)) || "").trim();
    const safeTitle = title
      .replace(/&/g, "&" + "amp;")
      .replace(/</g, "&" + "lt;")
      .replace(/>/g, "&" + "gt;");
    const safeHref = /^(https?:|notes\.html|exams\.html)/.test(href) ? href.replace(/"/g, "%22") : "";
 const icon = item.type ==="exam" ?"" :"";
    items.push(
      safeHref
        ? '<a class="source-chip" href="' + safeHref + '" target="_blank" rel="noopener"><span class="source-chip-ic">' + icon + '</span><span class="source-chip-tx">' + safeTitle + "</span></a>"
        : '<span class="source-chip source-chip-static"><span class="source-chip-ic">' + icon + '</span><span class="source-chip-tx">' + safeTitle + "</span></span>",
    );
  });
  if (!items.length) return "";
  return (
'<div class="chat-sources"><span class="chat-sources-label"> من المنصة</span><div class="source-chips">' +
    items.join("") +
    "</div></div>"
  );
}

// بعد تسجيل الدخول/إنشاء الحساب: نرجّع الطالب للصفحة اللي كان رايحها (لو آمنة)
function safeNextPage(fallback) {
  const next = new URLSearchParams(window.location.search).get("next") || "";
  return /^[a-z0-9-]+\.html$/i.test(next) ? next : fallback;
}

function updateChatStatus(status, isError = false) {
  const statusEl = document.getElementById("chatStatus");
  if (!statusEl) return;
  statusEl.textContent = status;
  if (isError) {
    statusEl.classList.add("status-error");
    statusEl.style.color = "#dc2626";
  } else {
    statusEl.classList.remove("status-error");
    statusEl.style.color = "#16a34a";
  }
}

// أدوات البحث: الصفحات فيها صندوقين محتملين
// searchBox (صفحة الرئيسية، فيه نتائج فورية) و searchBar (الصفحات التانية)
function getSearchTargets() {
  const box = document.getElementById("searchBox");
  const bar = document.getElementById("searchBar");
  return { box: box, bar: bar, main: box || bar };
}

function isSearchVisible(el) {
  if (!el) return false;
  return getComputedStyle(el).display !== "none";
}

function openSearchBox() {
  const targets = getSearchTargets();
  if (!targets.main) return false;
  if (targets.main === targets.bar) {
    targets.bar.classList.add("active");
    targets.bar.style.display = "flex";
  } else {
    targets.main.style.display = "block";
  }
  const input = targets.main.querySelector("input");
  if (input) input.focus();
  return true;
}

function closeSearchBox() {
  const targets = getSearchTargets();
  if (!targets.main) return;
  targets.main.style.display = "none";
  if (targets.main === targets.bar) targets.bar.classList.remove("active");
}

function toggleSearch() {
  const targets = getSearchTargets();
  // في الصفحات اللي مفيهاش صندوق بحث (زي صفحة المعلم الذكي)
  // نودّي الطالب لصفحة الرئيسية ونفتح البحث تلقائياً
  if (!targets.main) {
    window.location.href = "index.html?search=1";
    return;
  }
  if (isSearchVisible(targets.main)) closeSearchBox();
  else openSearchBox();
}

// دالة البحث الحي (doSearch): تبحث في المذكرات والدروس والامتحانات
// (محليًا + من السيرفر) وتعمل بدون أي onclick داخل HTML
async function doSearch() {
  const input = document.getElementById("searchInput");
  const resultsBox = document.getElementById("searchResults");
  if (!input || !resultsBox) return;

  const query = input.value.trim();
  const esc = (value) =>
    String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  if (!resultsBox.dataset.styled) {
    resultsBox.dataset.styled = "1";
    const style = document.createElement("style");
    style.textContent = [
      ".search-result{display:block;padding:10px 12px;border-radius:12px;background:var(--card-bg,#fff);border:1px solid var(--border,#e2e8f0);margin-bottom:8px;text-decoration:none;color:inherit}",
      ".search-result strong{display:block;font-size:14px;margin-bottom:2px}",
      ".search-result span{font-size:12px;color:var(--text-light,#64748b)}",
      ".search-empty{font-size:13px;color:var(--text-light,#64748b);padding:8px 2px}",
    ].join("");
    document.head.appendChild(style);
  }

  if (query.length < 2) {
    resultsBox.innerHTML = query ? '<div class="search-empty">اكتب حرفين على الأقل.</div>' : "";
    return;
  }

  resultsBox.innerHTML = '<div class="search-empty">بندوّر…</div>';
  const branch = localStorage.getItem("userBranch") || "عام";
  try {
    const res = await fetch("/api/search?q=" + encodeURIComponent(query) + "&branch=" + encodeURIComponent(branch));
    const data = await res.json();
    const results = (data && data.results) || [];
    if (!results.length) {
      resultsBox.innerHTML =
        '<div class="search-empty">مفيش نتائج لـ «' + esc(query) + '». جرّب كلمة تانية زي اسم الدرس أو المادة.</div>';
      return;
    }
    resultsBox.innerHTML = results
      .map((item) => {
        const href = item.type === "memo" && item.url ? item.url : item.link || "#";
        const label = item.type === "memo" ? "مذكرة" : "امتحان";
        return (
          '<a class="search-result" href="' + esc(href) + '" target="_blank" rel="noopener">' +
          "<strong>" + esc(item.title) + "</strong>" +
          "<span>" + label + (item.subject ? " • " + esc(item.subject) : "") + "</span>" +
          "</a>"
        );
      })
      .join("");
  } catch (error) {
    resultsBox.innerHTML = '<div class="search-empty">تعذر البحث دلوقتي، جرّب تاني.</div>';
  }
}

// دالة توجيه زر "ابدأ الآن مجاناً"
function handleStartNow() {
  const loggedInPhone = localStorage.getItem("loggedInUserPhone");
  if (loggedInPhone) {
    window.location.href = "index.html";
  } else {
    window.location.href = "signup.html";
  }
}

// دالة إرسال رمز التحقق (OTP) إلى البريد
async function sendOtp() {
  const emailInput = document.getElementById("email");
  const phoneInput = document.getElementById("phone");
  const emailError = document.getElementById("signupEmailError");
  const otpError = document.getElementById("otpError");
  const btn = document.getElementById("sendOtpBtn");

  const email = emailInput ? emailInput.value.trim() : "";
  const phone = phoneInput ? phoneInput.value.trim() : "";

  if (!email) {
    if (emailError) emailError.innerText = "أدخل البريد الإلكتروني أولاً";
    return;
  }
  if (emailError) emailError.innerText = "";
  if (otpError) otpError.innerText = "";

  if (btn) {
    btn.disabled = true;
 btn.textContent ="جاري الإرسال...";
  }

  try {
    const res = await fetch("/api/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, phone }),
    });
    const data = await res.json();
    if (data.success) {
 if (otpError) otpError.innerText =" تم إرسال الرمز إلى بريدك";
      if (btn) {
        btn.disabled = false;
 btn.textContent ="أعد الإرسال";
      }
    } else {
      if (otpError)
        otpError.innerText =
          data.message || "لم نتمكن من إرسال الرمز حالياً. حاول مرة أخرى.";
      if (btn) {
        btn.disabled = false;
 btn.textContent ="إرسال الرمز";
      }
    }
  } catch (err) {
    console.log("خطأ في إرسال الرمز:", err);
    if (otpError)
      otpError.innerText =
        "تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مجدداً.";
    if (btn) {
      btn.disabled = false;
 btn.textContent ="إرسال الرمز";
    }
  }
}

// دالة الأزرار السريعة في المعلم الذكي (اشرح/لخص/امتحان/سؤال)
function quickAction(action) {
  const input = document.getElementById("userInput");
  if (!input) return;
  input.value = action;
  const form = document.getElementById("chatForm");
  if (form) {
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  } else {
    input.focus();
  }
}

// لا توجد ردود تعليمية محفوظة؛ أي رد تعليمي يأتي من /api/chat فقط.

// دالة إغلاق بانر التهنئة
function closeBanner() {
  const banner = document.getElementById("winBanner");
  if (banner) banner.style.display = "none";
}

// دالة عرض الشهادة (تُستخدم من بانر التهنئة)
function viewCertificate() {
  const phone = localStorage.getItem("loggedInUserPhone");
  if (!phone) {
 alert("سجل دخولك أولاً لعرض شهاداتك");
    return;
  }
  window.location.href = "profile.html#certificates";
}

async function performSearch() {
  // لو الصفحة فيها صندوق نتائج بحث نستخدمه مباشرة
  if (document.getElementById("searchResults")) {
    await doSearch();
    return;
  }
  // وإلا (زي صفحة الملف الشخصي) نكمّل البحث في الصفحة الرئيسية
  const input = document.getElementById("searchInput");
  const query = input ? input.value.trim() : "";
  window.location.href =
    "index.html?search=1" + (query ? "&q=" + encodeURIComponent(query) : "");
}

async function initProfilePage() {
  const token = localStorage.getItem("studentAuthToken");
  if (!token) {
    window.location.replace("login.html?next=profile.html");
    return;
  }
  const savedName = localStorage.getItem("userName") || "دكتور مستقبلي";
  const savedPhone = localStorage.getItem("loggedInUserPhone") || "غير محدد";

  const elName = document.getElementById("userName");
  const elPhone = document.getElementById("userPhone");
  const elWelcome = document.getElementById("welcomeText");
  const elAvatar = document.getElementById("avatarLetter");
  const elBadge = document.getElementById("userBadge");
  const elPoints = document.getElementById("userPoints");
  const elCerts = document.getElementById("userCertsCount");
  const elProgress = document.getElementById("progressText");
  const elProgressFill = document.getElementById("progressBarFill");
  const elBadgeExam = document.getElementById("badgeExam");
  const elBadgePoints = document.getElementById("badgePoints");
  const elHandle = document.getElementById("userHandle");
  const elCopyHandle = document.getElementById("copyHandleBtn");

  if (elName) elName.innerText = savedName;
  if (elPhone) elPhone.innerText = savedPhone;
  if (elAvatar) paintProfileAvatar("", savedName);
  if (elWelcome) {
    const hour = new Date().getHours();
    const greeting = hour < 12 ? "صباح الخير" : "مساء الخير";
 elWelcome.innerText = `${greeting} يا دكتور ${savedName}!`;
  }

  // جلب بيانات النقاط واللقب من السيرفر عبر جلسة الطالب فقط
  try {
    const res = await fetch("/api/profile", {
      headers: { "x-student-token": token },
    });
    if (res.status === 401) {
      localStorage.removeItem("studentAuthToken");
      window.location.href = "login.html";
      return;
    }
    const data = await res.json();
    if (res.status === 401 || !data.success) {
      localStorage.clear();
      window.location.replace("login.html?next=profile.html");
      return;
    }
    if (data.success && data.user) {
      const u = data.user;
      if (elPoints) elPoints.innerText = u.points;
 if (elBadge) elBadge.innerText = u.rankTitle ||" طالب جديد";
      if (elCerts) elCerts.innerText = u.certificatesCount;
      const streakEl = document.getElementById("userStreak");
      if (streakEl) streakEl.textContent = Number(u.streak || 0);
      const publicId = u.publicId || u.public_id || u.handle || "";
      if (elHandle) elHandle.textContent = publicId || "لسه بيتجهز";
      if (elCopyHandle) {
        elCopyHandle.onclick = function () {
          const handleText = publicId;
          if (!handleText) return;
          const done = function () {
            elCopyHandle.textContent = "اتنسخ ✓";
            setTimeout(function () { elCopyHandle.textContent = "انسخ الـ ID"; }, 1800);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(handleText).then(done, done);
          } else {
            const ta = document.createElement("textarea");
            ta.value = handleText; ta.style.position = "fixed"; ta.style.opacity = "0";
            document.body.appendChild(ta); ta.select();
            try { document.execCommand("copy"); } catch (e) {}
            ta.remove(); done();
          }
        };
      }

      // حساب التقدم نحو اللقب التالي
      const nextMilestone = u.points < 100 ? 100 : u.points < 300 ? 300 : u.points < 600 ? 600 : 1000;
      if (elProgress) {
        elProgress.innerText = u.points >= 1000
          ? "تم الوصول لأعلى لقب"
          : `${u.points} / ${nextMilestone} نقطة`;
      }
      if (elProgressFill) {
        const pct = u.points >= 1000 ? 100 : Math.min(100, (u.points / nextMilestone) * 100);
        elProgressFill.style.width = `${pct}%`;
      }
      if (elBadgeExam && Number(u.examsCompleted) > 0) elBadgeExam.classList.remove("locked");
      if (elBadgePoints && Number(u.points) >= 100) elBadgePoints.classList.remove("locked");

      // الاسم والصورة من السيرفر (مصدر الحقيقة)، وبعدها محرّر البروفايل.
      if (elName && u.name) elName.innerText = u.name;
      paintProfileAvatar(u.avatarUrl || "", u.name || savedName);
      initProfileEditor(u, token);
    }
  } catch (e) {
    console.log("تعذر جلب بيانات البروفايل من السيرفر:", e);
  }

  const logoutBtn = document.getElementById("logoutBtn");
  if (logoutBtn) {
    logoutBtn.onclick = async function () {
      if (confirm("هل ترغب في تسجيل الخروج؟")) {
        const token = localStorage.getItem("studentAuthToken");
        if (token) {
          try {
            await fetch("/api/logout", {
              method: "POST",
              headers: { "x-student-token": token },
            });
          } catch (error) {
            console.warn("تعذر إغلاق جلسة الخادم:", error);
          }
        }
        localStorage.clear();
        window.location.href = "login.html";
      }
    };
  }
}

// ---------- البروفايل: صورة الطالب + تعديل الاسم والصورة ----------
function profileInitial(name) {
  const clean = String(name || "").trim();
  return clean ? clean.charAt(0).toUpperCase() : "د";
}

// بيرسم صورة البروفايل الكبيرة، ولو مفيش صورة بيرجع للحرف.
function paintProfileAvatar(avatarUrl, name) {
  const letterEl = document.getElementById("avatarLetterText");
  const imgEl = document.getElementById("profileAvatarImg");
  if (letterEl) letterEl.textContent = profileInitial(name);
  if (!imgEl) return;
  if (avatarUrl) {
    imgEl.onerror = function () {
      imgEl.hidden = true;
      imgEl.removeAttribute("src");
      if (letterEl) letterEl.hidden = false;
    };
    imgEl.onload = function () {
      imgEl.hidden = false;
      if (letterEl) letterEl.hidden = true;
    };
    imgEl.src = avatarUrl;
  } else {
    imgEl.hidden = true;
    imgEl.removeAttribute("src");
    if (letterEl) letterEl.hidden = false;
  }
}

function initProfileEditor(user, token) {
  const section = document.getElementById("profileEditSection");
  if (!section || !token) return;
  const nameInput = document.getElementById("profileNameInput");
  const fileInput = document.getElementById("avatarFileInput");
  const pickBtn = document.getElementById("avatarPickBtn");
  const removeBtn = document.getElementById("avatarRemoveBtn");
  const saveBtn = document.getElementById("profileSaveBtn");
  const cancelBtn = document.getElementById("profileCancelBtn");
  const msg = document.getElementById("profileEditMsg");
  const previewImg = document.getElementById("avatarPreviewImg");
  const previewLetter = document.getElementById("avatarPreviewLetter");
  if (!nameInput || !saveBtn) return;

  const state = {
    file: null,
    remove: false,
    previewUrl: "",
    currentName: String((user && user.name) || "").trim(),
    currentAvatar: (user && user.avatarUrl) || "",
  };

  function setMsg(text, kind) {
    if (!msg) return;
    msg.textContent = text || "";
    msg.className = "pf-msg" + (kind ? " " + kind : "");
  }

  function paintPreview(url, name) {
    if (previewLetter) previewLetter.textContent = profileInitial(name);
    if (!previewImg) return;
    if (url) {
      previewImg.onerror = function () {
        previewImg.hidden = true;
        if (previewLetter) previewLetter.hidden = false;
      };
      previewImg.onload = function () {
        previewImg.hidden = false;
        if (previewLetter) previewLetter.hidden = true;
      };
      previewImg.src = url;
    } else {
      previewImg.hidden = true;
      previewImg.removeAttribute("src");
      if (previewLetter) previewLetter.hidden = false;
    }
  }

  function clearPendingFile() {
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = "";
    state.file = null;
    if (fileInput) fileInput.value = "";
  }

  function resetForm() {
    clearPendingFile();
    state.remove = false;
    nameInput.value = state.currentName;
    paintPreview(state.currentAvatar, state.currentName);
    if (removeBtn) removeBtn.hidden = !state.currentAvatar;
    setMsg("");
  }

  resetForm();

  if (pickBtn && fileInput) {
    pickBtn.addEventListener("click", function () { fileInput.click(); });
    fileInput.addEventListener("change", function () {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const typeOk = /^image\/(png|jpe?g)$/i.test(file.type || "") || /\.(png|jpe?g)$/i.test(file.name || "");
      if (!typeOk) { clearPendingFile(); setMsg("الصورة لازم تكون PNG أو JPG", "err"); return; }
      if (file.size > 2 * 1024 * 1024) { clearPendingFile(); setMsg("حجم الصورة أكبر من 2 ميجا", "err"); return; }
      clearPendingFile();
      state.file = file;
      state.remove = false;
      state.previewUrl = URL.createObjectURL(file);
      paintPreview(state.previewUrl, nameInput.value);
      setMsg("معاينة الصورة — اضغط حفظ عشان تتسجل", "ok");
    });
  }

  if (removeBtn) {
    removeBtn.addEventListener("click", function () {
      clearPendingFile();
      state.remove = true;
      paintPreview("", nameInput.value);
      setMsg("الصورة هتتشال لما تحفظ", "ok");
    });
  }

  if (cancelBtn) cancelBtn.addEventListener("click", resetForm);

  saveBtn.addEventListener("click", async function () {
    const nameValue = String(nameInput.value || "").trim();
    if (nameValue && nameValue.length < 2) { setMsg("الاسم قصير — حرفين على الأقل", "err"); return; }
    if (/[<>{}]/.test(nameValue)) { setMsg("الاسم فيه رموز غير مسموحة", "err"); return; }
    const nameChanged = Boolean(nameValue) && nameValue !== state.currentName;
    if (!nameChanged && !state.file && !state.remove) { setMsg("مفيش حاجة تتغير", "err"); return; }

    const form = new FormData();
    if (nameChanged) form.append("name", nameValue);
    if (state.file) form.append("avatar", state.file);
    if (state.remove) form.append("removeAvatar", "1");

    const originalText = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "جاري الحفظ...";
    setMsg("");
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "x-student-token": token },
        body: form,
      });
      const data = await res.json().catch(function () { return null; });
      if (!res.ok || !data || !data.success) {
        setMsg((data && data.message) || "تعذر حفظ التعديلات، حاول تاني", "err");
        return;
      }
      const updated = data.user || {};
      state.currentName = updated.name || state.currentName;
      state.currentAvatar = updated.avatarUrl || "";
      state.remove = false;
      clearPendingFile();
      localStorage.setItem("userName", state.currentName);
      nameInput.value = state.currentName;
      paintProfileAvatar(state.currentAvatar, state.currentName);
      paintPreview(state.currentAvatar, state.currentName);
      if (removeBtn) removeBtn.hidden = !state.currentAvatar;
      const nameEl = document.getElementById("userName");
      if (nameEl) nameEl.textContent = state.currentName;
      setMsg("اتحفظ ✓", "ok");
    } catch (error) {
      setMsg("تعذر الاتصال بالسيرفر، حاول تاني", "err");
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = originalText;
    }
  });
}

function getClientRankTitle(points) {
  const value = Number(points) || 0;
 if (value >= 1000) return"دكتور مستقبلي";
 if (value >= 600) return"طالب متفوق";
 if (value >= 300) return"طالب متميز";
 if (value >= 100) return"طالب مجتهد";
  return "طالب جديد";
}

function escapeHtmlValue(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function loadLeaderboard() {
  try {
    const response = await fetch("/api/leaderboard");
    const data = await response.json();

    const tableBody = document.getElementById("leaderboardTableBody");
    if (data.success && tableBody) {
      let html = "";
      data.leaderboard.forEach((student, index) => {
        const rankTitle = getClientRankTitle(student.points);

        html += `
                    <tr>
                        <td>${index + 1}</td>
                        <td>${escapeHtmlValue(student.name)}</td>
                        <td>${escapeHtmlValue(student.points)} نقطة</td>
                        <td>${rankTitle}</td>
                    </tr>
                `;
      });
      tableBody.innerHTML = html;
    }
  } catch (error) {
    console.log("خطأ جلب لوحة الصدارة:", error);
  }
}

// =================================// تفاعل 3D حقيقي مع حركة الماوس/اللمس على البطاقات (.card-item, .tilt-3d)
(function initTilt3D() {
  const prefersReducedMotion =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (prefersReducedMotion) return;

  function attachTilt(el) {
    const MAX_TILT = 10; // أقصى زاوية ميل بالدرجات
    let rect = null;

    function handleMove(clientX, clientY) {
      if (!rect) rect = el.getBoundingClientRect();
      const px = (clientX - rect.left) / rect.width; // 0..1
      const py = (clientY - rect.top) / rect.height; // 0..1
      const rotateY = (px - 0.5) * MAX_TILT * 2;
      const rotateX = (0.5 - py) * MAX_TILT * 2;
      el.style.transform = `translateY(-9px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg)`;
      el.style.setProperty("--glow-x", `${px * 100}%`);
      el.style.setProperty("--glow-y", `${py * 100}%`);
    }

    el.addEventListener("mouseenter", () => {
      rect = el.getBoundingClientRect();
    });
    el.addEventListener("mousemove", (e) => handleMove(e.clientX, e.clientY));
    el.addEventListener("mouseleave", () => {
      el.style.transform = "";
      rect = null;
    });
    el.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches && e.touches[0]) {
          handleMove(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: true },
    );
    el.addEventListener("touchend", () => {
      el.style.transform = "";
      rect = null;
    });
  }

  function initAll() {
    document.querySelectorAll(".card-item, .tilt-3d").forEach(attachTilt);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAll);
  } else {
    initAll();
  }
})();
 


/* =========================================================
   إصلاح سياسة الأمان (CSP)
   الموقع بيستخدم ترويسة أمان بتمنع أكواد JavaScript المضمّنة داخل
   وسوم HTML (script-src-attr 'none')، وده كان بيعطّل أزرار مهمة
 (البحث / إغلاق بانر التهنئة / استلام الشهادة / تحميل PDF).
   لذلك تم ربط كل هذه الأزرار من هنا عبر data-action.
   ========================================================= */
(function bindCspSafeHandlers() {
  document.addEventListener("click", function (event) {
    const el = event.target.closest("[data-action]");
    if (!el) return;
    const action = el.getAttribute("data-action");

    if (action === "toggle-search") {
      event.preventDefault();
      toggleSearch();
    } else if (action === "close-banner") {
      event.preventDefault();
      closeBanner();
    } else if (action === "view-certificate") {
      event.preventDefault();
      viewCertificate();
    } else if (action === "go-home") {
      event.preventDefault();
      window.location.href = "index.html";
    } else if (action === "open-cert") {
      event.preventDefault();
      const certId = el.getAttribute("data-cert-id");
      if (certId) {
        window.open("/api/certificate-pdf/" + encodeURIComponent(certId), "_blank");
      }
    }
  });

  function initSearchBindings() {
    const searchInput = document.getElementById("searchInput");
    const resultsBox = document.getElementById("searchResults");

    // البحث الحي أثناء الكتابة (بدل onkeyup المضمّن)
    if (searchInput && resultsBox) {
      let timer = null;
      searchInput.addEventListener("input", function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          doSearch();
        }, 250);
      });
      searchInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          clearTimeout(timer);
          doSearch();
        }
      });
    }

    // زر "بحث" في الشريط (صفحة الملف الشخصي)
    const searchSubmitBtn = document.getElementById("searchSubmitBtn");
    if (searchSubmitBtn) {
      searchSubmitBtn.addEventListener("click", function (event) {
        event.preventDefault();
        performSearch();
      });
    }

 // فتح صندوق البحث تلقائيًا عند الوصول من زر في صفحة أخرى
    const params = new URLSearchParams(window.location.search);
    if (params.get("search") === "1") {
      openSearchBox();
      const q = params.get("q");
      if (q && searchInput && resultsBox) {
        searchInput.value = q;
        doSearch();
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSearchBindings);
  } else {
    initSearchBindings();
  }
})();

/* ===== ميزات الشات (مراجعة): تنسيق الأزرار + صفحة أسئلتي المحفوظة ===== */
(function () {
  function ready(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }
  ready(function () {
    if (!document.getElementById("chatMessages")) return;

    var st = document.createElement("style");
    st.textContent =
      ".msg-action{min-height:44px;display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:12px;white-space:nowrap;font-size:12.5px;" +
      "border:1px solid var(--line-2,rgba(255,255,255,.14));background:var(--card,#171C35);color:var(--ink,#F8FAFF);" +
      "font-family:inherit;font-weight:800;cursor:pointer;text-decoration:none}" +
      ".msg-action:active{transform:scale(.97)}" +
      ".saved-overlay{position:fixed;inset:0;z-index:9999;background:rgba(9,11,24,.86);display:flex;align-items:flex-end}" +
      ".saved-panel{width:100%;max-height:82vh;overflow:auto;background:var(--card,#171C35);border-top-left-radius:22px;" +
      "border-top-right-radius:22px;border:1px solid var(--line-2,rgba(255,255,255,.14));padding:16px}" +
      ".saved-panel h3{margin:0 0 12px;font-size:16px;color:var(--ink,#F8FAFF)}" +
      ".saved-item{border:1px solid var(--line,rgba(255,255,255,.08));border-radius:14px;padding:10px 12px;margin-bottom:10px;color:var(--ink,#F8FAFF)}" +
      ".saved-item b{display:block;font-size:14px;margin-bottom:4px}" +
      ".saved-item p{margin:0;font-size:13px;color:var(--mut,#A7B0C5)}" +
      ".saved-close{min-height:44px;width:100%;margin-top:6px;border-radius:12px;border:1px solid var(--line-2,rgba(255,255,255,.14));" +
      "background:transparent;color:var(--ink,#F8FAFF);font-family:inherit;font-size:14px;font-weight:800;cursor:pointer}";
    document.head.appendChild(st);

    var clearBtn = document.getElementById("clearChatBtn");
    if (clearBtn && clearBtn.parentNode) {
      var openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.id = "savedQuestionsBtn";
 openBtn.textContent =" أسئلتي المحفوظة";
      openBtn.style.cssText =
        "margin-inline-start:8px;min-height:44px;padding:8px 12px;border-radius:12px;border:1px solid var(--line-2,rgba(255,255,255,.14));" +
        "background:var(--card,#171C35);color:var(--ink,#F8FAFF);font-family:inherit;font-size:13px;font-weight:800;cursor:pointer";
      openBtn.addEventListener("click", openSaved);
      clearBtn.parentNode.insertBefore(openBtn, clearBtn.nextSibling);
    }

    function openSaved() {
      var list = [];
      try { list = JSON.parse(localStorage.getItem("savedQuestions") || "[]"); } catch (e) { list = []; }
      var ov = document.createElement("div");
      ov.className = "saved-overlay";
      var panel = document.createElement("div");
      panel.className = "saved-panel";
 var html ="<h3> أسئلتي المحفوظة</h3>";
      if (!list.length) {
 html +='<p style="color:var(--mut,#A7B0C5);font-size:14px">لسه مفيش أسئلة محفوظة. اضغط احفظ تحت أي رد.</p>';
      } else {
        list.slice().reverse().forEach(function (it) {
          html += '<div class="saved-item"><b>' + escapeHtml(it.q || "سؤال") + "</b><p>" + escapeHtml(String(it.a || "").slice(0, 240)) + "</p></div>";
        });
      }
      panel.innerHTML = html;
      var close = document.createElement("button");
      close.type = "button";
      close.className = "saved-close";
      close.textContent = "إغلاق";
      close.addEventListener("click", function () { ov.remove(); });
      panel.appendChild(close);
      ov.appendChild(panel);
      ov.addEventListener("click", function (e) { if (e.target === ov) ov.remove(); });
      document.body.appendChild(ov);
    }

    function escapeHtml(v) {
      return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
  });
})();

/* منع النسخ/المشاركة من نص الأسئلة (صفحات الامتحانات والتقييمات بس) */
(function () {
  try {
    if (/admin/i.test(location.pathname)) return;
    var SEL = ".q-text, .exam-passage-text, .modern-opt-btn, #sciQuestion .sci-q-text, #sciQuestion .sci-opt, #playQuestion, #playOptions button";
    function inQuestion(target) {
      return !!(target && target.closest && target.closest(SEL));
    }
    function guard(event) {
      var target = event.target;
      if (!inQuestion(target)) return;
      if (target.closest && target.closest("textarea, input")) return;
      event.preventDefault();
    }
    document.addEventListener("contextmenu", guard, { passive: false });
    document.addEventListener("dragstart", guard, { passive: false });
    document.addEventListener("selectstart", guard, { passive: false });
    document.addEventListener("copy", guard);
    document.addEventListener("cut", guard);
  } catch (e) {}
})();
