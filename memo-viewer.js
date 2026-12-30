/* ============================================================
   عارض المذكرات — دكتور مستقبلي
   بيفتح مذكرات PDF جوه المنصة باستخدام pdf.js (تحميل تدريجي،
   صفحات تتقلّب، زووم، ومؤشر صفحة) بدل ما الطالب يطلع لدرايف.

   الاستخدام:
     MemoViewer.open({ id, title, subject, fileUrl, token })
     MemoViewer.mount(document.getElementById("box"), {...})
     MemoViewer.download({ id, title, fileUrl, token })
   ============================================================ */
(function () {
  "use strict";

  var PDFJS_PATH = "/vendor/pdfjs/pdf.min.mjs";
  var WORKER_PATH = "/vendor/pdfjs/pdf.worker.min.mjs";
  var CMAP_PATH = "/vendor/pdfjs/cmaps/";
  var FONTS_PATH = "/vendor/pdfjs/standard_fonts/";
  var ZOOM_STEPS = [1, 1.5, 2, 2.5, 3];
  var AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

  var pdfjsPromise = null;

  function arNum(value) {
    return String(value).replace(/[0-9]/g, function (d) {
      return AR_DIGITS[Number(d)];
    });
  }

  function loadPdfjs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(PDFJS_PATH).then(function (mod) {
        mod.GlobalWorkerOptions.workerSrc = WORKER_PATH;
        return mod;
      });
    }
    return pdfjsPromise;
  }

  function isDrive(url) {
    return /^https?:\/\/(?:drive|docs)\.google\.com\//i.test(String(url || ""));
  }

  function isAbsolute(url) {
    return /^https?:\/\//i.test(String(url || ""));
  }

  function isSameOrigin(url) {
    if (!isAbsolute(url)) return true;
    try {
      return new URL(url, location.href).origin === location.origin;
    } catch (e) {
      return false;
    }
  }

  function isSupabaseStorage(url) {
    return /\/storage\/v1\/object\/(?:sign|public)\//i.test(String(url || ""));
  }

  function safeName(title) {
    var name = String(title || "مذكرة").replace(/[\\/:*?"<>|]+/g, " ").trim();
    return (name || "مذكرة") + ".pdf";
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  var ERR_ICONS = {
    auth:
      '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="#8FD3FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="10" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/><circle cx="12" cy="15" r="1.3" fill="#8FD3FF"/></svg>',
    drive:
      '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="#8FD3FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5"/><path d="M9 14h6M9 17.5h4"/></svg>',
    nofile:
      '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="#8FD3FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/></svg>',
    load:
      '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="#8FD3FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 8v5"/><circle cx="12" cy="16" r="0.9" fill="#8FD3FF" stroke="none"/></svg>',
  };

  var ICONS = {
    close:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    download:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19h14"/></svg>',
    open:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5"/><path d="M19 5l-7 7"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
  };

  /* ------------------------------------------------------------
     جلب بيانات الملف: رابط عرض جديد كل مرة (روابط Supabase
     بتخلص بعد ساعة) + رابط بديل على درايف لو موجود.
     ------------------------------------------------------------ */
  function fetchFileInfo(opts) {
    return fetch("/api/notes/" + encodeURIComponent(opts.id) + "/file", {
      headers: { "x-student-token": opts.token },
    }).then(function (res) {
      if (res.status === 401) return { status: 401 };
      if (!res.ok) return { status: res.status, failed: true };
      return res.json().then(
        function (data) {
          if (!data || !data.success) return { status: res.status, failed: true };
          return { status: res.status, data: data };
        },
        function () {
          return { status: res.status, failed: true };
        },
      );
    });
  }

  function resolveFile(opts) {
    var info = {
      title: opts.title || "مذكرة",
      kind: "unknown",
      viewUrl: opts.fileUrl || null,
      downloadUrl: null,
      fallbackUrl: null,
      needsToken: false,
      // هل السيرفر قال إن الملف نفسه مش موجود (مش مشكلة شبكة)؟
      missing: false,
      // هل طلب بيانات الملف فشل (شبكة/سيرفر)؟
      apiFailed: false,
    };
    if (isDrive(info.viewUrl)) {
      info.kind = "drive";
      info.fallbackUrl = info.viewUrl;
      info.viewUrl = null;
    }
    if (!opts.id || !opts.token) return Promise.resolve(info);

    // محاولة، ومحاولة تانية لو الشبكة/السيرفر قصّر (الطلب ده خفيف ومهم).
    var attempt = function () {
      return fetchFileInfo(opts).catch(function () {
        return { failed: true };
      });
    };

    return attempt()
      .then(function (result) {
        if (result && result.failed) return attempt();
        return result;
      })
      .then(function (result) {
        if (!result || result.status === 401) {
          info.authError = true;
          return info;
        }
        if (result.failed || !result.data) {
          info.apiFailed = true;
          return info;
        }
        var data = result.data;
        if (data.title) info.title = data.title;
        if (data.kind) info.kind = data.kind;
        if (data.viewUrl) info.viewUrl = data.viewUrl;
        if (data.downloadUrl) info.downloadUrl = data.downloadUrl;
        if (data.fallbackUrl) info.fallbackUrl = data.fallbackUrl;
        // السيرفر رد بنجاح: لو مفيش رابط عرض يبقى الملف نفسه مش متاح فعلًا.
        info.missing = !info.viewUrl;
        return info;
      })
      .catch(function () {
        info.apiFailed = true;
        return info;
      });
  }

  // رابط تنزيل من تخزين Supabase: باراميتر download واحد بالظبط.
  // السيرفر بيرجّع الرابط ومعاه download جاهز ساعات، ولو زوّدنا واحد تاني
  // Supabase بيرفض الطلب كله: querystring/download must be string.
  function storageDownloadUrl(url, name) {
    var raw = String(url || "");
    var hash = "";
    var hashIndex = raw.indexOf("#");
    if (hashIndex > -1) {
      hash = raw.slice(hashIndex);
      raw = raw.slice(0, hashIndex);
    }
    var queryIndex = raw.indexOf("?");
    var base = queryIndex > -1 ? raw.slice(0, queryIndex) : raw;
    var query = queryIndex > -1 ? raw.slice(queryIndex + 1) : "";
    var parts = query ? query.split("&") : [];
    var kept = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var key = part.split("=")[0];
      try {
        key = decodeURIComponent(key);
      } catch (e) {}
      if (key.toLowerCase() === "download") continue;
      kept.push(part);
    }
    kept.push("download=" + encodeURIComponent(name));
    return base + "?" + kept.join("&") + hash;
  }

  // تنزيل الملف. الأهم هنا: ما نعتمدش على window.open بعد انتظار
  // (المتصفحات بتمنع النافذة الجديدة وقتها)، فنستخدم رابط مباشر.
  function downloadFile(info, token) {
    var url = info.downloadUrl || info.viewUrl || info.fallbackUrl;
    if (!url) return Promise.reject(new Error("no-file"));
    var name = safeName(info.title);

    if (isSupabaseStorage(url)) {
      // رابط التخزين بيرجع الملف كمرفق (Content-Disposition)، فالانتقال
      // ليه بينزّل الملف من غير ما الصفحة تسيب المنصة.
      var dl = document.createElement("a");
      dl.href = storageDownloadUrl(url, name);
      dl.download = name;
      dl.rel = "noopener noreferrer";
      document.body.appendChild(dl);
      dl.click();
      dl.remove();
      return Promise.resolve();
    }

    if (isSameOrigin(url) && token) {
      return fetch(url, { headers: { "x-student-token": token } })
        .then(function (res) {
          if (!res.ok) throw new Error("bad");
          return res.blob();
        })
        .then(function (blob) {
          var href = URL.createObjectURL(blob);
          var a = document.createElement("a");
          a.href = href;
          a.download = name;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () {
            URL.revokeObjectURL(href);
          }, 60000);
        })
        .catch(function () {
          window.open(url, "_blank", "noopener,noreferrer");
        });
    }

    var anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return Promise.resolve();
  }

  /* ------------------------------------------------------------
     العارض نفسه
     ------------------------------------------------------------ */
  function createViewer(opts, host, options) {
    options = options || {};
    var overlay = options.overlay !== false;

    var root = el("div", "mv-root" + (overlay ? "" : " mv-inline"));
    var panel = el("div", "mv-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", overlay ? "true" : "false");
    panel.setAttribute("aria-label", "عارض المذكرة");

    /* --- الهيدر --- */
    var head = el("div", "mv-head");
    var closeBtn = el("button", "mv-ico mv-close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "اقفل العارض");
    closeBtn.innerHTML = ICONS.close;

    var heading = el("div", "mv-heading");
    var sub = el("span", "mv-sub", opts.subject ? opts.subject : "مذكرة");
    var titleEl = el("h2", "mv-title", opts.title || "مذكرة");
    heading.appendChild(sub);
    heading.appendChild(titleEl);

    var dlBtn = el("button", "mv-ico mv-dl");
    dlBtn.type = "button";
    dlBtn.setAttribute("aria-label", "تحميل المذكرة");
    dlBtn.title = "تحميل المذكرة";
    dlBtn.innerHTML = ICONS.download;

    var openBtn = el("a", "mv-ico mv-newtab");
    openBtn.href = "#";
    openBtn.target = "_blank";
    openBtn.rel = "noopener noreferrer";
    openBtn.setAttribute("aria-label", "افتح الملف في تاب جديد");
    openBtn.title = "فتح في تاب جديد";
    openBtn.innerHTML = ICONS.open;
    openBtn.hidden = true;

    head.appendChild(closeBtn);
    head.appendChild(heading);
    head.appendChild(dlBtn);
    head.appendChild(openBtn);

    /* --- المسرح --- */
    var stage = el("div", "mv-stage");
    var progress = el("div", "mv-progress");
    var progressBar = el("i");
    progress.appendChild(progressBar);
    var pageWrap = el("div", "mv-pagewrap");
    var canvas = el("canvas");
    pageWrap.appendChild(canvas);
    var loading = el("div", "mv-loading");
    var loadingPill = el("span");
    var spinner = el("i", "mv-spinner");
    var loadingText = el("em", "", "بحمّل المذكرة…");
    loadingText.style.fontStyle = "normal";
    var loadingPct = el("b", "", "");
    loadingPill.appendChild(spinner);
    loadingPill.appendChild(loadingText);
    loadingPill.appendChild(loadingPct);
    loading.appendChild(loadingPill);
    var errorBox = el("div", "mv-error");
    errorBox.hidden = true;
    stage.appendChild(progress);
    stage.appendChild(pageWrap);
    stage.appendChild(loading);
    stage.appendChild(errorBox);

    /* --- الشريط السفلي --- */
    var bar = el("div", "mv-bar");
    var prevBtn = el("button", "mv-nav mv-prev", "›");
    prevBtn.type = "button";
    prevBtn.setAttribute("aria-label", "الصفحة السابقة");
    var nextBtn = el("button", "mv-nav mv-next", "‹");
    nextBtn.type = "button";
    nextBtn.setAttribute("aria-label", "الصفحة اللي بعدها");
    var counter = el("button", "mv-counter", "—");
    counter.type = "button";
    counter.setAttribute("aria-label", "الصفحة الحالية، اضغط تروح لصفحة معينة");
    var zoomBox = el("div", "mv-zoom");
    var zoomOut = el("button", "mv-zbtn", "−");
    zoomOut.type = "button";
    zoomOut.setAttribute("aria-label", "تصغير");
    var zoomLabel = el("span", "mv-zlabel", "ملاءمة");
    var zoomIn = el("button", "mv-zbtn", "+");
    zoomIn.type = "button";
    zoomIn.setAttribute("aria-label", "تكبير");
    zoomBox.appendChild(zoomOut);
    zoomBox.appendChild(zoomLabel);
    zoomBox.appendChild(zoomIn);

    bar.appendChild(prevBtn);
    bar.appendChild(counter);
    bar.appendChild(nextBtn);
    bar.appendChild(zoomBox);

    panel.appendChild(head);
    panel.appendChild(stage);
    panel.appendChild(bar);
    root.appendChild(panel);
    host.appendChild(root);

    var state = {
      info: null,
      pdf: null,
      pages: 0,
      page: 1,
      zoom: 1,
      fitScale: 1,
      task: null,
      token: 0,
      loaded: false,
      destroyed: false,
      lastFocus: document.activeElement,
    };

    /* --- أدوات --- */
    function setProgress(pct) {
      if (pct == null) {
        progress.hidden = true;
        return;
      }
      progress.hidden = false;
      progressBar.style.width = Math.max(2, Math.min(100, pct)) + "%";
    }

    function setLoading(pct) {
      if (pct == null) {
        loading.hidden = true;
        loading.style.display = "none";
        return;
      }
      loading.hidden = false;
      loading.style.display = "";
      loadingPct.textContent = pct == null ? "" : arNum(pct) + "٪";
    }

    function updateCounter() {
      if (!state.pages) {
        counter.textContent = "—";
        return;
      }
      counter.textContent = arNum(state.page) + " من " + arNum(state.pages);
    }

    function updateNav() {
      prevBtn.disabled = !state.pages || state.page <= 1;
      nextBtn.disabled = !state.pages || state.page >= state.pages;
    }

    function updateZoomLabel() {
      zoomLabel.textContent = state.zoom === 1 ? "ملاءمة" : arNum(Math.round(state.zoom * 100)) + "٪";
      zoomOut.disabled = state.zoom <= 1;
      zoomIn.disabled = state.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1];
    }

    function computeFit(base) {
      var style = getComputedStyle(stage);
      var padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      var padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      var availW = Math.max(120, stage.clientWidth - padX);
      var availH = Math.max(120, stage.clientHeight - padY);
      var byWidth = availW / base.width;
      var byHeight = availH / base.height;
      var narrow = stage.clientWidth < 720;
      var scale = narrow ? byWidth : Math.min(byWidth, byHeight);
      return Math.max(0.12, Math.min(scale, 3));
    }

    function clearCanvas() {
      canvas.width = 0;
      canvas.height = 0;
      canvas.style.width = "0px";
      canvas.style.height = "0px";
    }

    function renderPage(n) {
      if (!state.pdf) return Promise.resolve();
      n = Math.max(1, Math.min(state.pages || 1, n));
      state.page = n;
      updateCounter();
      updateNav();

      var myToken = ++state.token;
      if (state.task) {
        try {
          state.task.cancel();
        } catch (e) {}
        state.task = null;
      }

      return state.pdf
        .getPage(n)
        .then(function (page) {
          if (myToken !== state.token || state.destroyed) return null;
          var base = page.getViewport({ scale: 1 });
          var fit = computeFit(base);
          state.fitScale = fit;
          var scale = state.zoom === 1 ? fit : fit * state.zoom;
          var viewport = page.getViewport({ scale: scale });
          var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
          canvas.width = Math.round(viewport.width * dpr);
          canvas.height = Math.round(viewport.height * dpr);
          canvas.style.width = Math.round(viewport.width) + "px";
          canvas.style.height = Math.round(viewport.height) + "px";
          var ctx = canvas.getContext("2d", { alpha: false });
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, viewport.width, viewport.height);
          var task = page.render({ canvasContext: ctx, viewport: viewport });
          state.task = task;
          return task.promise
            .catch(function (err) {
              if (err && err.name === "RenderingCancelledException") return null;
              throw err;
            })
            .then(function () {
              if (myToken !== state.token) return;
              // تسخين الصفحة اللي بعدها عشان التقليب يبقى سريع
              if (state.page < state.pages) {
                state.pdf.getPage(state.page + 1).catch(function () {});
              }
              if (state.page > 1) {
                state.pdf.getPage(state.page - 1).catch(function () {});
              }
            });
        })
        .catch(function () {});
    }

    function go(delta) {
      if (!state.pages) return;
      var next = state.page + delta;
      if (next < 1 || next > state.pages) return;
      renderPage(next);
    }

    function setZoom(next) {
      var clamped = Math.max(1, Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], next));
      if (clamped === state.zoom) return;
      state.zoom = clamped;
      root.classList.toggle("mv-zoomed", state.zoom > 1);
      updateZoomLabel();
      renderPage(state.page);
    }

    function stepZoom(dir) {
      var current = state.zoom;
      var index = 0;
      for (var i = 0; i < ZOOM_STEPS.length; i++) {
        if (ZOOM_STEPS[i] === current) index = i;
      }
      if (dir > 0) {
        for (var j = 0; j < ZOOM_STEPS.length; j++) {
          if (ZOOM_STEPS[j] > current) {
            index = j;
            break;
          }
        }
      } else {
        for (var k = ZOOM_STEPS.length - 1; k >= 0; k--) {
          if (ZOOM_STEPS[k] < current) {
            index = k;
            break;
          }
        }
      }
      setZoom(ZOOM_STEPS[index]);
    }

    function showError(reason) {
      setLoading(null);
      setProgress(null);
      errorBox.hidden = false;
      errorBox.textContent = "";
      var card = el("div", "mv-error-card");
      var emoji = el("div", "mv-emoji");
      var title = el("h3");
      var text = el("p");
      var actions = el("div", "mv-error-actions");

      if (reason === "auth") {
        emoji.innerHTML = ERR_ICONS.auth;
        title.textContent = "جلسة الطالب انتهت";
        text.textContent = "سجّل دخولك تاني وارجع للمذكرة، وبعدها هتفتح هنا على طول من غير درايف.";
        var login = el("a", "mv-cta mv-cta-primary", "تسجيل الدخول");
        login.href = "login.html?next=" + encodeURIComponent(location.pathname + location.search);
        actions.appendChild(login);
      } else if (reason === "drive") {
        emoji.innerHTML = ERR_ICONS.drive;
        title.textContent = "المذكرة دي لسه على Google Drive";
        text.textContent = "الملف ده ماانتقلش للمنصة بعد، فمش بيقدر يتفتح جوه العارض. تقدر تفتحه على درايف دلوقتي، ولو المدير نقله للمنصة هيبقى يفتح هنا على طول.";
        if (state.info && state.info.fallbackUrl) {
          var driveBtn = el("a", "mv-cta mv-cta-primary", "افتح على درايف");
          driveBtn.href = state.info.fallbackUrl;
          driveBtn.target = "_blank";
          driveBtn.rel = "noopener noreferrer";
          actions.appendChild(driveBtn);
        }
      } else if (reason === "nofile") {
        emoji.innerHTML = ERR_ICONS.nofile;
        title.textContent = "الملف مش متاح دلوقتي";
        text.textContent = "جرّب تاني بعد شوية، ولو المشكلة كملت كلّم إدارة المنصة.";
        if (state.info && state.info.fallbackUrl) {
          var fallback = el("a", "mv-cta", "افتح على درايف");
          fallback.href = state.info.fallbackUrl;
          fallback.target = "_blank";
          fallback.rel = "noopener noreferrer";
          actions.appendChild(fallback);
        }
      } else {
        emoji.innerHTML = ERR_ICONS.load;
        title.textContent = "الملف مش عايز يفتح";
        text.textContent = "يمكن النت فصل أو الملف كبير. جرّب تاني، ولو كمل كده تقدر تنزّله وتفتحه على جهازك.";
        var retry = el("button", "mv-cta mv-cta-primary", "جرّب تاني");
        retry.type = "button";
        retry.addEventListener("click", function () {
          errorBox.hidden = true;
          boot();
        });
        actions.appendChild(retry);
        if (state.info && (state.info.downloadUrl || state.info.viewUrl)) {
          var dlNow = el("button", "mv-cta", "حمّل الملف");
          dlNow.type = "button";
          dlNow.addEventListener("click", function () {
            downloadFile(state.info, opts.token).catch(function () {});
          });
          actions.appendChild(dlNow);
        }
        if (state.info && state.info.fallbackUrl) {
          var driveLink = el("a", "mv-cta", "افتح على درايف");
          driveLink.href = state.info.fallbackUrl;
          driveLink.target = "_blank";
          driveLink.rel = "noopener noreferrer";
          actions.appendChild(driveLink);
        }
      }

      card.appendChild(emoji);
      card.appendChild(title);
      card.appendChild(text);
      card.appendChild(actions);
      errorBox.appendChild(card);
    }

    /* --- تحميل الملف --- */
    function boot() {
      setLoading(0);
      setProgress(0);
      errorBox.hidden = true;
      clearCanvas();

      resolveFile(opts)
        .then(function (info) {
          state.info = info;
          if (info.title) titleEl.textContent = info.title;
          if (info.fallbackUrl && isDrive(info.fallbackUrl)) {
            openBtn.hidden = false;
            openBtn.href = info.fallbackUrl;
          }
          if (info.authError) {
            showError("auth");
            return null;
          }
          if (info.kind === "drive" || (!info.viewUrl && info.fallbackUrl)) {
            showError("drive");
            return null;
          }
          if (!info.viewUrl) {
            // لو الطلب نفسه فشل (شبكة/سيرفر) المشكلة مؤقتة مش إن الملف مش موجود.
            showError(info.apiFailed ? "load" : "nofile");
            return null;
          }
          if (info.viewUrl && isAbsolute(info.viewUrl) && isSameOrigin(info.viewUrl) === false) {
            // رابط خارجي (Supabase مثلاً) — مش محتاج توكن
          } else if (!isAbsolute(info.viewUrl)) {
            info.needsToken = !!opts.token;
          }
          return loadPdfjs().then(function (pdfjs) {
            function docParams(url, withToken) {
              var params = {
                url: url,
                rangeChunkSize: 131072,
                disableAutoFetch: false,
                disableStream: false,
                cMapUrl: CMAP_PATH,
                cMapPacked: true,
                standardFontDataUrl: FONTS_PATH,
              };
              if (withToken) params.httpHeaders = { "x-student-token": opts.token };
              return params;
            }
            function tryUrl(url, withToken) {
              var task = pdfjs.getDocument(docParams(url, withToken));
              task.onProgress = function (data) {
                if (data && data.total) {
                  setProgress(Math.min(99, Math.round((data.loaded / data.total) * 100)));
                }
              };
              return task.promise;
            }
            function tryBuffer(url, withToken) {
              return fetch(url, withToken ? { headers: { "x-student-token": opts.token } } : undefined)
                .then(function (res) {
                  if (!res.ok) throw new Error("bad-status");
                  return res.arrayBuffer();
                })
                .then(function (buffer) {
                  return pdfjs.getDocument({ data: buffer }).promise;
                });
            }
            // تحميل مباشر، ولو فشل (سيرفر مش بيدعم النطاقات أو رفض الهيدر)
            // بنجيب الملف كامل ونمرره لـ pdf.js.
            function attempt(url, withToken) {
              return tryUrl(url, withToken).catch(function () {
                return tryBuffer(url, withToken);
              });
            }
            return attempt(info.viewUrl, info.needsToken)
              .catch(function (firstError) {
                // محاولة تانية برابط طازة: رابط التخزين صالح ساعة واحدة بس،
                // وأي عطل شبكة مؤقت بيتحل بإعادة الطلب بدل ما نقول إن الملف مش متاح.
                if (!opts.id || !opts.token) throw firstError;
                return fetchFileInfo(opts).then(function (result) {
                  if (!result || result.failed || !result.data || !result.data.viewUrl) throw firstError;
                  info.viewUrl = result.data.viewUrl;
                  if (result.data.downloadUrl) info.downloadUrl = result.data.downloadUrl;
                  if (result.data.fallbackUrl) info.fallbackUrl = result.data.fallbackUrl;
                  return attempt(info.viewUrl, info.needsToken);
                });
              })
              .then(function (pdf) {
                return { pdf: pdf };
              });
          });
        })
        .then(function (result) {
          if (!result || !result.pdf) return;
          state.pdf = result.pdf;
          state.pages = result.pdf.numPages || 0;
          state.loaded = true;
          setProgress(100);
          setTimeout(function () {
            setProgress(null);
          }, 320);
          setLoading(null);
          updateCounter();
          updateNav();
          updateZoomLabel();
          renderPage(1);
        })
        .catch(function () {
          // وصلنا هنا والملف ليه رابط عرض → المشكلة في التحميل مش إن الملف مش موجود.
          showError("load");
        });
    }

    /* --- الأحداث --- */
    function close() {
      if (state.destroyed) return;
      state.destroyed = true;
      try {
        if (state.task) state.task.cancel();
      } catch (e) {}
      try {
        if (state.pdf) state.pdf.destroy();
      } catch (e) {}
      root.remove();
      if (overlay) {
        document.body.style.overflow = "";
        if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus();
      }
      if (typeof options.onClose === "function") options.onClose();
    }

    closeBtn.addEventListener("click", close);
    prevBtn.addEventListener("click", function () {
      go(-1);
    });
    nextBtn.addEventListener("click", function () {
      go(1);
    });
    zoomIn.addEventListener("click", function () {
      stepZoom(1);
    });
    zoomOut.addEventListener("click", function () {
      stepZoom(-1);
    });
    dlBtn.addEventListener("click", function () {
      if (!state.info) return;
      downloadFile(state.info, opts.token).catch(function () {});
    });

    // مؤشر الصفحة → إدخال رقم صفحة
    counter.addEventListener("click", function () {
      if (!state.pages) return;
      var input = el("input", "mv-jump");
      input.type = "number";
      input.min = "1";
      input.max = String(state.pages);
      input.value = String(state.page);
      input.setAttribute("aria-label", "رقم الصفحة");
      counter.replaceWith(input);
      input.focus();
      input.select();
      var done = function (commit) {
        var value = parseInt(input.value, 10);
        input.replaceWith(counter);
        if (commit && value >= 1 && value <= state.pages) renderPage(value);
      };
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") done(true);
        if (e.key === "Escape") done(false);
      });
      input.addEventListener("blur", function () {
        done(true);
      });
    });

    if (overlay) {
      root.addEventListener("mousedown", function (e) {
        if (e.target === root) close();
      });
      document.addEventListener("keydown", onKeydown);
    }

    function onKeydown(e) {
      if (state.destroyed) return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") go(1);
      else if (e.key === "ArrowRight") go(-1);
      else if (e.key === "+" || e.key === "=") stepZoom(1);
      else if (e.key === "-") stepZoom(-1);
    }

    // تمرير/زووم بالإصبع
    var touch = { x: 0, y: 0, active: false, pinch: 0, zoomStart: 1 };
    stage.addEventListener(
      "touchstart",
      function (e) {
        if (e.touches.length === 1) {
          touch.active = true;
          touch.x = e.touches[0].clientX;
          touch.y = e.touches[0].clientY;
        } else if (e.touches.length === 2) {
          touch.active = false;
          touch.pinch = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
          touch.zoomStart = state.zoom;
        }
      },
      { passive: true },
    );

    stage.addEventListener(
      "touchmove",
      function (e) {
        if (e.touches.length === 2 && touch.pinch) {
          var distance = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY,
          );
          var ratio = distance / touch.pinch;
          var preview = Math.max(1, Math.min(3, touch.zoomStart * ratio));
          pageWrap.style.transform = "scale(" + preview + ")";
          pageWrap.classList.add("is-pinching");
          if (e.cancelable) e.preventDefault();
        }
      },
      { passive: false },
    );

    stage.addEventListener("touchend", function (e) {
      if (pageWrap.classList.contains("is-pinching")) {
        var match = /scale\(([\d.]+)\)/.exec(pageWrap.style.transform || "");
        var target = match ? parseFloat(match[1]) : state.zoom;
        pageWrap.style.transform = "";
        pageWrap.classList.remove("is-pinching");
        touch.pinch = 0;
        if (target > 1.05) setZoom(Math.min(3, target));
        else setZoom(1);
        return;
      }
      if (!touch.active) return;
      touch.active = false;
      if (state.zoom !== 1) return;
      var endX = e.changedTouches[0].clientX;
      var endY = e.changedTouches[0].clientY;
      var dx = endX - touch.x;
      var dy = endY - touch.y;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) go(1);
        else go(-1);
      }
    });

    // إعادة الرسم عند تغيير المقاس (لف الموبايل مثلاً)
    var resizeTimer = null;
    var onResize = function () {
      if (state.destroyed || !state.pdf) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (state.zoom === 1) renderPage(state.page);
      }, 180);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);

    updateZoomLabel();
    updateCounter();
    updateNav();

    if (overlay) {
      document.body.style.overflow = "hidden";
      setTimeout(function () {
        closeBtn.focus();
      }, 30);
    }

    boot();

    return {
      close: close,
      root: root,
      reload: function () {
        state.page = 1;
        state.zoom = 1;
        updateZoomLabel();
        boot();
      },
    };
  }

  /* ------------------------------------------------------------
     الواجهة العامة
     ------------------------------------------------------------ */
  var MemoViewer = {
    open: function (opts) {
      if (!opts) return null;
      return createViewer(opts, document.body, { overlay: true });
    },
    mount: function (host, opts) {
      if (!host || !opts) return null;
      return createViewer(opts, host, { overlay: false, onClose: opts.onClose });
    },
    download: function (opts) {
      if (!opts) return Promise.reject(new Error("no-opts"));
      return resolveFile(opts).then(function (info) {
        if (info.authError) {
          location.href = "login.html?next=" + encodeURIComponent(location.pathname + location.search);
          return;
        }
        return downloadFile(info, opts.token);
      });
    },
    isDrive: isDrive,
    resolve: resolveFile,
  };

  window.MemoViewer = MemoViewer;
})();
