/* ==========================================================
   app-nav.js — تنقل واحد (٥ عناصر) + شاشة "ابدأ مذاكرة"
   مفيش أي تعديل على البيانات أو المنطق القديم؛ عرض بس.
   ========================================================== */
(function () {
  "use strict";

  var ICONS = {
    memos: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/></svg>',
    exams: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9.5 4V2.8h5V4"/><path d="M8.6 11.2l1.9 1.9 3.9-3.9"/><path d="M8.6 17h6.8"/></svg>',
    chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H9.5L4.6 20z"/></svg>',
    board: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5.2H5a3 3 0 0 0 3 4"/><path d="M16 5.2h3a3 3 0 0 1-3 4"/><path d="M12 13v4"/><path d="M8.5 20h7"/></svg>',
    start: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M10.2 8.6l5.2 3.4-5.2 3.4z"/></svg>',
    challenge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 4.5 10 10"/><path d="M4.5 19.5 10 14"/><path d="M19.5 4.5 14 10"/><path d="M19.5 19.5 14 14"/></svg>',
    account: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.4" r="3.5"/><path d="M5 20c1.5-3.4 4-5 7-5s5.5 1.6 7 5"/></svg>'
  };

  var NAV = [
    { key: "memos", label: "مذكرات", short: "مذكرات", href: "notes.html", icon: "memos" },
    { key: "exams", label: "امتحانات", short: "امتحانات", href: "exams.html", icon: "exams" },
    { key: "chat", label: "شات", short: "شات", href: "chat.html", icon: "chat" },
    { key: "board", label: "صدارة", short: "صدارة", href: "leaderboard.html", icon: "board" },
    { key: "challenge", label: "تحدي", short: "تحدي", href: "challenge.html", icon: "challenge" },
    { key: "start", label: "ابدأ مذاكرة", short: "مذاكرة", href: "start.html", icon: "start" },
    { key: "room", label: "جلسة جماعية", short: "جلسة", href: "study.html#room", icon: "start" },
    { key: "account", label: "حسابي", short: "حسابي", href: "profile.html", icon: "account" }
  ];

  var PAGE_TO_NAV = {
    "start.html": "start",
    "study.html": "start",
    "notes.html": "memos",
    "library.html": "memos",
    "memo.html": "memos",
    "exams.html": "exams",
    "science.html": "exams",
    "chat.html": "chat",
    "leaderboard.html": "board",
    "challenge.html": "challenge",
    "profile.html": "account"
  };

  function currentPage() {
    var p = (location.pathname || "/").split("/").pop();
    if (!p) p = "index.html";
    return p;
  }

  function buildNav() {
    if (document.querySelector(".v2-nav")) return;
    var active = PAGE_TO_NAV[currentPage()] || "";
    var nav = document.createElement("nav");
    nav.className = "v2-nav";
    nav.id = "appNav";
    nav.setAttribute("aria-label", "التنقل الرئيسي");
    nav.innerHTML = NAV.map(function (item) {
      var cls = item.key === active ? "active" : "";
      var cur = item.key === active ? ' aria-current="page"' : "";
      return '<a class="' + cls + '" href="' + item.href + '"' + cur + '>' +
        ICONS[item.icon] + "<span" + (item.short && item.short !== item.label ? ' data-short="' + item.short + '"' : '') + ">" + item.label + "</span></a>";
    }).join("");
    document.body.appendChild(nav);
  }

  function hideOldNav() {
    var sel = ".tabbar, nav.tabbar, .bottom-nav, .bottomnav, .dropdown-menu, #navLinks, #menuBtn, .nav-actions, .hdr-more, .side-nav, .sidebar";
    var nodes = document.querySelectorAll(sel);
    for (var i = 0; i < nodes.length; i++) nodes[i].style.setProperty("display", "none", "important");
  }

  function hideHomeClutter() {
    var start = document.getElementById("v2Home") || document.getElementById("v2Start");
    if (!start) return;
    var main = start.parentElement;
    if (!main) return;
    var kids = main.children;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] !== start) kids[i].style.setProperty("display", "none", "important");
    }
    var banner = document.getElementById("winBanner");
    if (banner) banner.style.setProperty("display", "none", "important");
  }

  function setStartCard(subjectLabel, lessonLabel, subjectKey) {
    var s = document.getElementById("v2NowSubject");
    var l = document.getElementById("v2NowLesson");
    var m = document.getElementById("v2MemoBtn");
    var e = document.getElementById("v2ExamBtn");
    if (s) s.textContent = subjectLabel;
    if (l) l.textContent = lessonLabel;
    if (m) m.setAttribute("href", "notes.html");
    if (e) e.setAttribute("href", "exams.html" + (subjectKey ? "?subject=" + encodeURIComponent(subjectKey) : ""));
  }

  function fillStartCard() {
    if (!document.getElementById("v2Start")) return;
    var branch = "عام";
    try {
      if (localStorage.getItem("userBranch") === "أزهر") branch = "أزهر";
    } catch (e) {}

    var completed = [];
    try {
      var t = (localStorage.getItem("studentAuthToken") || "guest").slice(-16);
      completed = JSON.parse(localStorage.getItem("completedExams_" + t)) || [];
    } catch (e) {}

    fetch("/api/exams?branch=" + encodeURIComponent(branch))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var exams = (data && data.exams) || [];
        if (!exams.length) return;
        var bySubject = {};
        exams.forEach(function (ex) {
          if (!ex || !ex.subjectKey) return;
          (bySubject[ex.subjectKey] = bySubject[ex.subjectKey] || []).push(ex);
        });
        var bestKey = null;
        var bestCount = -1;
        Object.keys(bySubject).forEach(function (k) {
          if (bySubject[k].length > bestCount) {
            bestCount = bySubject[k].length;
            bestKey = k;
          }
        });
        if (!bestKey) return;
        var list = bySubject[bestKey];
        var next = null;
        for (var i = 0; i < list.length; i++) {
          if (completed.indexOf("S" + list[i].id) === -1) { next = list[i]; break; }
        }
        if (!next) next = list[0];
        var subjectName = next.subjectName || bestKey;
        setStartCard(subjectName, "الدرس: " + (next.lessonTitle || "—"), bestKey);
      })
      .catch(function () {});
  }

  function raiseTinyText() {
    try {
      var els = document.querySelectorAll("body *");
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!el.textContent || !el.textContent.trim()) continue;
        var tag = (el.tagName || "").toUpperCase();
        if (tag === "SVG" || tag === "PATH" || tag === "SCRIPT" || tag === "STYLE") continue;
        var size = parseFloat(getComputedStyle(el).fontSize);
        if (size && size < 13) el.style.setProperty("font-size", "13px", "important");
      }
    } catch (e) {}
  }

  // تسجيل مشاهدة صفحة واحدة للزائر (عشان إحصائيات الأدمن ما تفضلش صفر)
  function trackPageView() {
    try {
      var headers = { "Content-Type": "application/json" };
      var token = "";
      try { token = localStorage.getItem("studentAuthToken") || ""; } catch (e) {}
      if (token) headers["x-student-token"] = token;
      var path = String(location.pathname || "").replace(/^\/+/, "");
      fetch("/api/track", {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ kind: "view", path: path }),
        keepalive: true
      }).catch(function () {});
    } catch (e) {}
  }

  // الطالب المسجل: بلاش ندعوه "ابدأ مجاناً"، وظبط صياغة عدد الإجابات الصحيحة
  function polishLoggedInUi() {
    var token = "";
    try { token = localStorage.getItem("studentAuthToken") || ""; } catch (e) {}
    if (!token) return;
    var cta = document.querySelector(".d3-top-act .d3-cta");
    if (cta) {
      cta.textContent = "حسابي";
      cta.setAttribute("href", "profile.html");
    }
    var hero = document.querySelector(".d3-hero-btns .d3-btn.primary");
    if (hero) {
      hero.setAttribute("href", "start.html");
      hero.innerHTML = 'كمّل مذاكرة <span aria-hidden="true">←</span>';
    }
    var rc = document.getElementById("rewardCorrect");
    if (rc) {
      var fixPlural = function () {
        var txt = (rc.textContent || "").trim();
        var m = txt.match(/^([٠-٩]+)\s+إجابة صحيحة$/);
        if (!m) return;
        var n = m[1].replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); });
        if (n !== "1") rc.textContent = m[1] + " إجابات صحيحة";
      };
      fixPlural();
      setTimeout(fixPlural, 2500);
      setTimeout(fixPlural, 5000);
    }
  }

  // فرع أزهر لسه من غير محتوى: رسالة واضحة + زرار تحويل للنظام العام بدل صفحة فاضية
  function polishAzharEmptyState() {
    var branch = "عام";
    try { branch = localStorage.getItem("userBranch") === "أزهر" ? "أزهر" : "عام"; } catch (e) {}
    if (branch !== "أزهر") return;
    var grid = document.getElementById("subjectsGrid") || document.getElementById("notesGrid") || document.getElementById("assessGrid");
    if (!grid || document.getElementById("switchToAamBtn")) return;
    var hasCards = grid.querySelector(".card-item, .pdf-card, .subject-card-3d, button[data-subject-key], .pdf-item, article");
    if (hasCards) return;
    grid.innerHTML = '<div class="lesson-empty" style="text-align:center;padding:26px 16px;border-radius:18px;background:#fff;border:1.5px solid #e6e1f7;margin:8px 0">' +
      '<h3 style="margin:0 0 8px;font-size:17px">محتوى أزهر بينزل قريب</h3>' +
      '<p style="margin:0 0 14px;color:#5b5570;font-size:13.5px;line-height:1.8">مذكرات وامتحانات النظام الأزهري لسه بتتجهز. تقدر تكمل على النظام العام دلوقتي، وكل حاجة هتفضل محفوظة في حسابك.</p>' +
      '<button type="button" id="switchToAamBtn" style="border:0;border-radius:14px;padding:12px 22px;background:#6d4bd8;color:#fff;font-family:inherit;font-size:14px;font-weight:800;cursor:pointer">غيّر للنظام العام</button></div>';
    var btn = document.getElementById("switchToAamBtn");
    if (btn) {
      btn.addEventListener("click", function () {
        try { localStorage.setItem("userBranch", "عام"); } catch (e) {}
        location.reload();
      });
    }
  }


  // ===== كارت "اختبر نفسك" في صفحة تقييمات العلوم =====
  function addSciencePracticeCard() {
    var host = document.getElementById("sciUnits");
    if (!host || document.getElementById("sciPracticeCard")) return;
    var card = document.createElement("div");
    card.id = "sciPracticeCard";
    card.style.cssText = "margin:0 0 14px;padding:16px;border-radius:16px;background:#fff;border:1.5px solid #e6e1f7;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap";
    card.innerHTML = '<div style="min-width:0"><b style="display:block;font-size:15px;margin-bottom:4px">بنك أسئلة PDF — الغلاف المائي</b>' +
      '<span style="font-size:13px;color:#5b5570">٦٠ سؤال اختيار من متعدد مع الإجابات، جاهز للطباعة أو المذاكرة من الموبايل.</span></div>' +
      '<a href="notes.html?memo=' + encodeURIComponent("اختبر نفسك — الوحدة الأولى") + '" style="border:0;border-radius:14px;padding:11px 18px;background:#6d4bd8;color:#fff;font-family:inherit;font-size:13.5px;font-weight:800;text-decoration:none;white-space:nowrap">افتح البنك ←</a>';
    host.parentNode.insertBefore(card, host);
  }

  // ===== فتح مذكرة معينة من رابط ?memo=نص من العنوان =====
  function openMemoFromQuery() {
    var params = new URLSearchParams(location.search);
    var wanted = params.get("memo");
    if (!wanted || !/notes\.html$/i.test(location.pathname)) return;
    var tries = 0;
    var tick = function () {
      tries += 1;
      var cards = document.querySelectorAll(".pdf-card");
      for (var i = 0; i < cards.length; i += 1) {
        if ((cards[i].innerText || "").indexOf(wanted) !== -1) {
          var btn = cards[i].querySelector(".btn-read");
          if (btn) {
            btn.click();
            try { history.replaceState(null, "", location.pathname); } catch (e) {}
            return;
          }
        }
      }
      if (tries < 16) setTimeout(tick, 600);
    };
    setTimeout(tick, 800);
  }

  // ===== تنظيف بقايا الهيدر القديم (عناصر مخفية أصلاً) =====
  function removeLegacyHeaderBits() {
    try {
      var nodes = document.querySelectorAll("header .nav-actions, header #navLinks, header .search-bar, header #menuBtn, header #themeToggle");
      for (var i = 0; i < nodes.length; i += 1) nodes[i].remove();
    } catch (e) {}
  }

  // ===== حالة فاضية أوضح للتقييمات الأسبوعية =====
  function polishAssessmentsEmptyState() {
    var grid = document.getElementById("assessGrid");
    if (!grid || document.getElementById("assessEmptyCta")) return;
    var hasCards = grid.querySelector(".pdf-card, .card-item, article, a[href]");
    if (hasCards) return;
    if (!/التقييمات|لا توجد/.test(grid.innerText || "")) return;
    grid.innerHTML = '<div style="text-align:center;padding:24px 16px;border-radius:18px;background:#fff;border:1.5px solid #e6e1f7">' +
      '<h3 style="margin:0 0 8px;font-size:16px">التقييمات الأسبوعية لسه بتتجهز</h3>' +
      '<p style="margin:0 0 14px;color:#5b5570;font-size:13.5px;line-height:1.8">مفيش تقييمات منشورة دلوقتي. تقدر تتمرن من تقييمات العلوم التفاعلية، أو تذاكر من المذكرات.</p>' +
      '<a id="assessEmptyCta" href="science.html" style="display:inline-block;margin-inline-end:8px;border:0;border-radius:14px;padding:11px 18px;background:#6d4bd8;color:#fff;font-family:inherit;font-size:13.5px;font-weight:800;text-decoration:none">تقييمات العلوم</a>' +
      '<a href="notes.html" style="display:inline-block;border:1.5px solid #d9cefb;border-radius:14px;padding:11px 18px;background:#fff;color:#4b3f8f;font-family:inherit;font-size:13.5px;font-weight:800;text-decoration:none">المذكرات</a></div>';
  }

  function init() {
    hideOldNav();
    buildNav();
    hideOldNav();
    hideHomeClutter();
    fillStartCard();
    trackPageView();
    polishLoggedInUi();
    setTimeout(polishAzharEmptyState, 1200);
    setTimeout(polishAzharEmptyState, 2600);
    setTimeout(polishAzharEmptyState, 5000);
    setTimeout(polishAzharEmptyState, 8000);
    setTimeout(polishAzharEmptyState, 12000);
    setTimeout(addSciencePracticeCard, 900);
    setTimeout(addSciencePracticeCard, 3000);
    openMemoFromQuery();
    for (var ai = 0; ai < 12; ai += 1) setTimeout(polishAssessmentsEmptyState, 1500 + ai * 1500);
    removeLegacyHeaderBits();
    setTimeout(raiseTinyText, 400);
    setTimeout(raiseTinyText, 1400);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
