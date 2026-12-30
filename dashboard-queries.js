// dashboard-queries.js
// استعلامات لوحة معلومات الأدمن في مكان واحد: server.js بيستخدمها في الإنتاج،
// ونفس الملف بيتستخدم في المعاينة المحلية عشان اللي بيتجرب هو اللي بيتنشر بالظبط.
// كل الدوال بتاخد q = { all(sql, params), get(sql, params) } وبترجع Promise.

const CAIRO_TZ = "Africa/Cairo";

// قائمة أيام بتوقيت القاهرة (نفس اليوم اللي الطالب شايفه، مش UTC)
function cairoDayList(days) {
  const out = [];
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const now = Date.now();
  for (let i = days - 1; i >= 0; i -= 1) out.push(fmt.format(new Date(now - i * 86400000)));
  return out;
}

async function buildOverview(q, days) {
  const totals = await q.get(
    `SELECT
       (SELECT COUNT(*) FROM users)::int AS students,
       (SELECT COUNT(*) FROM users WHERE ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date = (NOW() AT TIME ZONE ?)::date)::int AS students_today,
       (SELECT COUNT(*) FROM users WHERE created_at >= NOW() - INTERVAL '7 days')::int AS students_new_7,
       (SELECT COUNT(*) FROM users WHERE last_seen_at >= NOW() - INTERVAL '7 days')::int AS active_7,
       (SELECT COUNT(*) FROM users WHERE last_seen_at >= NOW() - INTERVAL '1 day')::int AS active_today,
       (SELECT COUNT(*) FROM users WHERE last_login_at >= NOW() - INTERVAL '1 day')::int AS logins_today,
       (SELECT COUNT(*) FROM users WHERE disabled = 1)::int AS disabled_students,
       (SELECT COUNT(*) FROM site_events WHERE kind = 'view')::int AS views_total,
       (SELECT COUNT(*) FROM site_events WHERE kind = 'view' AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date = (NOW() AT TIME ZONE ?)::date)::int AS views_today,
       (SELECT COUNT(DISTINCT ip_hash) FROM site_events WHERE kind = 'view' AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date = (NOW() AT TIME ZONE ?)::date)::int AS visitors_today,
       (SELECT COUNT(DISTINCT phone) FROM site_events WHERE kind = 'view' AND phone IS NOT NULL AND created_at >= NOW() - INTERVAL '7 days')::int AS students_seen_7,
       (SELECT COUNT(*) FROM site_events WHERE kind = 'memo_open')::int AS memo_opens,
       (SELECT COUNT(*) FROM site_events WHERE kind = 'memo_download')::int AS memo_downloads,
       (SELECT COUNT(*) FROM site_events WHERE kind = 'memo_open' AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date = (NOW() AT TIME ZONE ?)::date)::int AS memo_opens_today,
       (SELECT COUNT(*) FROM site_events WHERE kind = 'memo_download' AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date = (NOW() AT TIME ZONE ?)::date)::int AS memo_downloads_today,
       (SELECT COUNT(*) FROM exam_attempts)::int AS exams_taken,
       (SELECT COUNT(*) FROM exam_attempts WHERE ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date = (NOW() AT TIME ZONE ?)::date)::int AS exams_today,
       (SELECT COUNT(*) FROM notes WHERE isDraft IS NULL OR isDraft = 0)::int AS notes_published,
       (SELECT COUNT(*) FROM exams)::int AS exams_published`,
    Array(12).fill(CAIRO_TZ),
  );

  const [signupRows, viewRows, memoRows] = await Promise.all([
    q.all(
      `SELECT ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date::text AS day, COUNT(*)::int AS c
         FROM users WHERE created_at >= NOW() - INTERVAL '31 days' GROUP BY 1`,
      [CAIRO_TZ],
    ),
    q.all(
      `SELECT ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date::text AS day, COUNT(*)::int AS c
         FROM site_events WHERE kind = 'view' AND created_at >= NOW() - INTERVAL '31 days' GROUP BY 1`,
      [CAIRO_TZ],
    ),
    q.all(
      `SELECT ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date::text AS day,
              COUNT(*) FILTER (WHERE kind = 'memo_open')::int AS opens,
              COUNT(*) FILTER (WHERE kind = 'memo_download')::int AS downloads
         FROM site_events
        WHERE kind IN ('memo_open', 'memo_download') AND created_at >= NOW() - INTERVAL '31 days'
        GROUP BY 1`,
      [CAIRO_TZ],
    ),
  ]);

  const signupsByDay = Object.fromEntries((signupRows || []).map((r) => [r.day, Number(r.c)]));
  const viewsByDay = Object.fromEntries((viewRows || []).map((r) => [r.day, Number(r.c)]));
  const memosByDay = Object.fromEntries((memoRows || []).map((r) => [r.day, r]));
  const series = cairoDayList(days).map((day) => ({
    date: day,
    signups: signupsByDay[day] || 0,
    views: viewsByDay[day] || 0,
    memoOpens: Number((memosByDay[day] && memosByDay[day].opens) || 0),
    memoDownloads: Number((memosByDay[day] && memosByDay[day].downloads) || 0),
  }));

  const topMemos = await q.all(
    `SELECT e.note_id AS id, COALESCE(n.title, 'مذكرة محذوفة') AS title,
            COUNT(*) FILTER (WHERE e.kind = 'memo_open')::int AS opens,
            COUNT(*) FILTER (WHERE e.kind = 'memo_download')::int AS downloads
       FROM site_events e
       LEFT JOIN notes n ON n.id = e.note_id
      WHERE e.kind IN ('memo_open', 'memo_download') AND e.note_id IS NOT NULL
      GROUP BY e.note_id, n.title
      ORDER BY COUNT(*) DESC
      LIMIT 6`,
    [],
  );

  return { totals: totals || {}, series, topMemos: topMemos || [] };
}

async function buildStudents(q, opts) {
  const options = opts || {};
  const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 100);
  const page = Math.max(Number(options.page) || 1, 1);
  const offset = (page - 1) * limit;
  const search = String(options.search || "").trim().slice(0, 60);
  const params = [];
  let where = "";
  if (search) {
    where = `WHERE (u.name ILIKE ? OR u.phone LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`);
  }
  const students = await q.all(
    `SELECT u.id, u.name, u.phone, u.branch, u.disabled, u.points,
            u.created_at, u.last_login_at, u.last_seen_at,
            (SELECT COUNT(*) FROM exam_attempts a WHERE a.phone = u.phone)::int AS exams_taken,
            (SELECT MAX(a.created_at) FROM exam_attempts a WHERE a.phone = u.phone) AS last_exam_at,
            (SELECT COUNT(*) FROM site_events e WHERE e.phone = u.phone AND e.kind IN ('memo_open', 'memo_download'))::int AS memos_opened,
            (SELECT COUNT(*) FROM site_events e WHERE e.phone = u.phone AND e.kind = 'view')::int AS pages_viewed
       FROM users u
       ${where}
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const countRow = await q.get(`SELECT COUNT(*)::int AS total FROM users u ${where}`, params);
  return { total: Number((countRow && countRow.total) || 0), page, limit, students: students || [] };
}

module.exports = { CAIRO_TZ, cairoDayList, buildOverview, buildStudents };
