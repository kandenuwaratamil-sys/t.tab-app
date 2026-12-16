/**
 * Timetable Management System
 * Google Apps Script backend for Google Sheets.
 *
 * The web app is served by Apps Script HTML Service. The client uses
 * google.script.run; do not deploy the old public JSON API.
 *
 * Spreadsheet: 1oR9XzAe4OUxKR-VPkP_BKYIfG2cHuGabEx_V19gGcAc
 */

const SPREADSHEET_ID = '1oR9XzAe4OUxKR-VPkP_BKYIfG2cHuGabEx_V19gGcAc';
const SESSION_TTL_SECONDS = 21600; // Maximum CacheService TTL: 6 hours.
const PASSWORD_ITERATIONS = 60000;
const LOGIN_MAX_FAILURES = 8;
const LOGIN_LOCK_SECONDS = 600;

const TABLE_HEADERS = {
  Classes: ['id', 'name', 'section', 'capacity', 'room'],
  Subjects: ['id', 'code', 'name', 'duration', 'color', 'limits'],
  Teachers: ['id', 'name', 'email', 'phone', 'subjects', 'assignedClass'],
  Timetables: ['classId', 'day', 'period', 'subjectId', 'teacherId'],
  Settings: ['key', 'value'],
  ActivityLog: ['time', 'message', 'userName', 'userRole'],
  Users: ['id', 'username', 'email', 'displayName', 'role', 'teacherId',
          'salt', 'passwordHash', 'active', 'mustChangePassword', 'createdAt', 'updatedAt'],
  DataMeta: ['key', 'value']
};

const APP_ROLES = {
  ADMIN: 'ADMIN',
  PRINCIPAL: 'PRINCIPAL',
  TEACHER: 'TEACHER'
};

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Timetable Management System');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function testConnection() {
  const ss = getSpreadsheet_();
  const message = 'Connected to Google Sheet: ' + ss.getName() + ' (' + ss.getUrl() + ')';
  Logger.log(message);
  return message;
}

/**
 * Run once from the Apps Script editor.
 * Creates missing tabs/columns without deleting existing timetable data.
 * If no administrator exists, creates a one-time temporary admin password
 * and writes it to the execution log. Copy it and change it at first login.
 */
function setupSheets() {
  const ss = getSpreadsheet_();

  Object.keys(TABLE_HEADERS).forEach(function (name) {
    ensureSheet_(ss, name, TABLE_HEADERS[name]);
  });

  const users = readRecords_(ss, 'Users');
  const hasAdmin = users.some(function (u) {
    return String(u.role || '').toUpperCase() === APP_ROLES.ADMIN;
  });

  let message = 'Sheets and headers are ready. Existing data was preserved.';
  if (!hasAdmin) {
    const temporaryPassword = Utilities.getUuid().replace(/-/g, '').slice(0, 20) + 'aA7!';
    const now = new Date().toISOString();
    const user = makeUserRecord_({
      username: 'admin',
      email: '',
      displayName: 'System Administrator',
      role: APP_ROLES.ADMIN,
      teacherId: '',
      password: temporaryPassword,
      mustChangePassword: true
    }, now);
    users.push(user);
    writeRecords_(ss, 'Users', users);
    Logger.log('INITIAL ADMIN USERNAME: admin');
    Logger.log('INITIAL ADMIN TEMPORARY PASSWORD: ' + temporaryPassword);
    Logger.log('Copy this password now. It will not be displayed again. Change it at first login.');
    message += ' A temporary administrator account was created. Copy its password from the execution log.';
  }

  ensureMeta_(ss);
  Logger.log(message);
  return message;
}

/** Run from the editor if the administrator password needs to be reset. */
function resetAdminPasswordFromEditor() {
  const ss = getSpreadsheet_();
  ensureSheet_(ss, 'Users', TABLE_HEADERS.Users);
  const ui = SpreadsheetApp.getUi();
  const prompt = ui.prompt('Reset administrator password',
    'Enter a new temporary password (at least 12 characters):',
    ui.ButtonSet.OK_CANCEL);
  if (prompt.getSelectedButton() !== ui.Button.OK) return 'Cancelled.';

  const password = prompt.getResponseText();
  if (password.length < 12) throw new Error('Password must be at least 12 characters.');

  const users = readRecords_(ss, 'Users');
  const admin = users.find(function (u) {
    return String(u.role || '').toUpperCase() === APP_ROLES.ADMIN;
  });
  if (!admin) throw new Error('No administrator account exists. Run setupSheets() first.');

  const salt = newSalt_();
  admin.salt = salt;
  admin.passwordHash = hashPassword_(password, salt);
  admin.mustChangePassword = true;
  admin.active = true;
  admin.updatedAt = new Date().toISOString();
  writeRecords_(ss, 'Users', users);
  return 'Administrator password reset. The new password must be changed at next login.';
}

/* -------------------------------------------------------------------------- */
/* Authentication                                                            */
/* -------------------------------------------------------------------------- */

function apiLogin(usernameOrEmail, password) {
  const username = String(usernameOrEmail || '').trim().toLowerCase();
  const suppliedPassword = String(password || '');
  if (!username || !suppliedPassword) {
    return { success: false, message: 'Enter your username and password.' };
  }

  const cache = CacheService.getScriptCache();
  const attemptKey = 'loginfail:' + bytesToHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, username));
  const failures = Number(cache.get(attemptKey) || 0);

  if (failures >= LOGIN_MAX_FAILURES) {
    return { success: false, message: 'Too many unsuccessful attempts. Please try again in 10 minutes.' };
  }

  const ss = getSpreadsheet_();
  ensureSheet_(ss, 'Users', TABLE_HEADERS.Users);
  const users = readRecords_(ss, 'Users');
  const user = users.find(function (row) {
    return String(row.username || '').toLowerCase() === username ||
      String(row.email || '').toLowerCase() === username;
  });

  const candidateHash = user ? hashPassword_(suppliedPassword, String(user.salt || '')) : '';
  const valid = !!user &&
    isTruthy_(user.active) &&
    constantTimeEquals_(String(user.passwordHash || ''), candidateHash);

  if (!valid) {
    cache.put(attemptKey, String(failures + 1), LOGIN_LOCK_SECONDS);
    return { success: false, message: 'Invalid username/email or password.' };
  }

  cache.remove(attemptKey);
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  cache.put('session:' + token, JSON.stringify({
    userId: String(user.id),
    createdAt: Date.now()
  }), SESSION_TTL_SECONDS);

  return {
    success: true,
    token: token,
    user: publicUser_(user),
    mustChangePassword: isTruthy_(user.mustChangePassword)
  };
}

function apiValidateSession(token) {
  try {
    const user = requireUser_(token);
    return { success: true, user: publicUser_(user) };
  } catch (err) {
    return { success: false, message: 'Your session has expired. Please sign in again.' };
  }
}

function apiLogout(token) {
  if (token) CacheService.getScriptCache().remove('session:' + String(token));
  return { success: true };
}

function apiChangePassword(token, newPassword) {
  const user = requireUser_(token);
  const password = String(newPassword || '');
  validatePassword_(password);

  const ss = getSpreadsheet_();
  const users = readRecords_(ss, 'Users');
  const record = users.find(function (u) { return String(u.id) === String(user.id); });
  if (!record) throw new Error('User account was not found.');

  const salt = newSalt_();
  record.salt = salt;
  record.passwordHash = hashPassword_(password, salt);
  record.mustChangePassword = false;
  record.updatedAt = new Date().toISOString();
  writeRecords_(ss, 'Users', users);

  return { success: true, user: publicUser_(record) };
}

function requireUser_(token) {
  const value = String(token || '');
  if (!value) throw new Error('Please sign in.');

  const cache = CacheService.getScriptCache();
  const sessionText = cache.get('session:' + value);
  if (!sessionText) throw new Error('Session expired. Please sign in again.');

  let session;
  try {
    session = JSON.parse(sessionText);
  } catch (err) {
    cache.remove('session:' + value);
    throw new Error('Invalid session. Please sign in again.');
  }

  const ss = getSpreadsheet_();
  const users = readRecords_(ss, 'Users');
  const user = users.find(function (u) { return String(u.id) === String(session.userId); });
  if (!user || !isTruthy_(user.active)) {
    cache.remove('session:' + value);
    throw new Error('Account is inactive. Contact the administrator.');
  }
  return user;
}

function requireAdmin_(token) {
  const user = requireUser_(token);
  if (isTruthy_(user.mustChangePassword)) {
    throw new Error('Change your temporary password before using administrator functions.');
  }
  if (String(user.role).toUpperCase() !== APP_ROLES.ADMIN) {
    throw new Error('Permission denied. Administrator access is required.');
  }
  return user;
}

function publicUser_(user) {
  return {
    id: String(user.id || ''),
    username: String(user.username || ''),
    email: String(user.email || ''),
    displayName: String(user.displayName || ''),
    role: String(user.role || '').toUpperCase(),
    teacherId: String(user.teacherId || ''),
    active: isTruthy_(user.active),
    mustChangePassword: isTruthy_(user.mustChangePassword)
  };
}

/* -------------------------------------------------------------------------- */
/* Data API                                                                   */
/* -------------------------------------------------------------------------- */

function apiGetData(token) {
  const user = requireUser_(token);
  const ss = getSpreadsheet_();
  if (isTruthy_(user.mustChangePassword)) {
    return {
      success: true,
      user: publicUser_(user),
      revision: getRevision_(ss),
      data: { classes: [], subjects: [], teachers: [], timetables: {}, settings: {}, activityLog: [] }
    };
  }
  const data = readAppData_(ss);

  let visibleData = data;
  if (String(user.role).toUpperCase() === APP_ROLES.TEACHER) {
    visibleData = filterTeacherData_(data, String(user.teacherId || ''));
  }

  return {
    success: true,
    user: publicUser_(user),
    revision: getRevision_(ss),
    data: visibleData
  };
}

function apiSaveData(token, payload, expectedRevision) {
  const user = requireAdmin_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = getSpreadsheet_();
    const currentRevision = getRevision_(ss);
    if (Number(expectedRevision) !== currentRevision) {
      return {
        success: false,
        conflict: true,
        revision: currentRevision,
        message: 'The timetable data was changed by another administrator. Reload the latest data before saving.'
      };
    }

    const cleanData = normalizeAppData_(payload);
    ensureTeacherAccountLinks_(ss, cleanData.teachers);
    writeAppData_(ss, cleanData);
    const nextRevision = currentRevision + 1;
    setRevision_(ss, nextRevision);

    return {
      success: true,
      revision: nextRevision,
      savedAt: new Date().toISOString(),
      savedBy: String(user.displayName || user.username)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * One-time migration from the old browser Local Storage.
 * Import is allowed only when the central Sheets database is still empty.
 */
function apiImportLegacyData(token, payload) {
  requireAdmin_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = getSpreadsheet_();
    const current = readAppData_(ss);
    const isEmpty = current.classes.length === 0 &&
      current.subjects.length === 0 &&
      current.teachers.length === 0 &&
      Object.keys(current.timetables).length === 0 &&
      Object.keys(current.settings).length === 0 &&
      current.activityLog.length === 0;

    if (!isEmpty || getRevision_(ss) !== 0) {
      return { success: false, message: 'The online database already contains data. Local migration was blocked to protect it.' };
    }

    const cleanData = normalizeAppData_(payload);
    ensureTeacherAccountLinks_(ss, cleanData.teachers);
    writeAppData_(ss, cleanData);
    setRevision_(ss, 1);
    return { success: true, revision: 1 };
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/* User administration                                                       */
/* -------------------------------------------------------------------------- */

function apiListUsers(token) {
  requireAdmin_(token);
  const ss = getSpreadsheet_();
  return readRecords_(ss, 'Users').map(publicUser_);
}

function apiCreateUser(token, details) {
  requireAdmin_(token);
  const input = details || {};
  const username = String(input.username || '').trim().toLowerCase();
  const email = String(input.email || '').trim().toLowerCase();
  const displayName = String(input.displayName || '').trim();
  const role = String(input.role || '').trim().toUpperCase();
  const teacherId = String(input.teacherId || '').trim();
  const password = String(input.password || '');

  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    throw new Error('Username must be 3–40 characters and use only letters, numbers, dots, underscores or hyphens.');
  }
  if (!displayName) throw new Error('Enter the user’s full name.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if ([APP_ROLES.PRINCIPAL, APP_ROLES.TEACHER].indexOf(role) === -1) {
    throw new Error('Only Principal and Teacher accounts can be created here.');
  }
  validatePassword_(password);

  const ss = getSpreadsheet_();
  const users = readRecords_(ss, 'Users');
  if (users.some(function (u) {
    return String(u.username || '').toLowerCase() === username ||
      (email && String(u.email || '').toLowerCase() === email);
  })) {
    throw new Error('That username or email address is already registered.');
  }

  if (role === APP_ROLES.TEACHER) {
    const teacher = readRecords_(ss, 'Teachers').find(function (t) {
      return String(t.id) === teacherId;
    });
    if (!teacherId || !teacher) throw new Error('Select an existing teacher profile for this account.');
    if (users.some(function (u) {
      return String(u.role).toUpperCase() === APP_ROLES.TEACHER &&
        String(u.teacherId) === teacherId && isTruthy_(u.active);
    })) {
      throw new Error('This teacher already has an active login account.');
    }
  }

  const now = new Date().toISOString();
  const record = makeUserRecord_({
    username: username,
    email: email,
    displayName: displayName,
    role: role,
    teacherId: role === APP_ROLES.TEACHER ? teacherId : '',
    password: password,
    mustChangePassword: true
  }, now);

  users.push(record);
  writeRecords_(ss, 'Users', users);
  return { success: true, user: publicUser_(record) };
}

function apiSetUserActive(token, targetUserId, active) {
  const currentUser = requireAdmin_(token);
  const ss = getSpreadsheet_();
  const users = readRecords_(ss, 'Users');
  const target = users.find(function (u) { return String(u.id) === String(targetUserId); });
  if (!target) throw new Error('User account not found.');
  if (String(target.role).toUpperCase() === APP_ROLES.ADMIN) {
    throw new Error('The administrator account cannot be disabled from this screen.');
  }
  if (String(target.id) === String(currentUser.id)) {
    throw new Error('You cannot disable your own account.');
  }
  if (active && String(target.role).toUpperCase() === APP_ROLES.TEACHER) {
    const teacherExists = readRecords_(ss, 'Teachers').some(function (t) {
      return String(t.id) === String(target.teacherId || '');
    });
    if (!teacherExists) throw new Error('This teacher profile no longer exists. Create or relink the teacher profile before enabling this account.');
  }

  target.active = !!active;
  target.updatedAt = new Date().toISOString();
  writeRecords_(ss, 'Users', users);
  return { success: true };
}

function apiResetUserPassword(token, targetUserId, temporaryPassword) {
  requireAdmin_(token);
  const password = String(temporaryPassword || '');
  validatePassword_(password);

  const ss = getSpreadsheet_();
  const users = readRecords_(ss, 'Users');
  const target = users.find(function (u) { return String(u.id) === String(targetUserId); });
  if (!target) throw new Error('User account not found.');
  if (String(target.role).toUpperCase() === APP_ROLES.ADMIN) {
    throw new Error('Reset the administrator password from the Apps Script editor.');
  }

  const salt = newSalt_();
  target.salt = salt;
  target.passwordHash = hashPassword_(password, salt);
  target.mustChangePassword = true;
  target.updatedAt = new Date().toISOString();
  writeRecords_(ss, 'Users', users);
  return { success: true };
}

/* -------------------------------------------------------------------------- */
/* Spreadsheet data helpers                                                   */
/* -------------------------------------------------------------------------- */

function getSpreadsheet_() {
  if (!SPREADSHEET_ID) throw new Error('Google Spreadsheet ID is missing.');
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function ensureSheet_(ss, name, requiredHeaders) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);

  const lastColumn = sheet.getLastColumn();
  let headers = lastColumn > 0
    ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(String)
    : [];

  if (!headers.some(function (h) { return h.trim() !== ''; })) {
    headers = requiredHeaders.slice();
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  requiredHeaders.forEach(function (header) {
    if (headers.indexOf(header) === -1) {
      headers.push(header);
      sheet.getRange(1, headers.length).setValue(header);
    }
  });
  sheet.setFrozenRows(1);
  return sheet;
}

function readRecords_(ss, name) {
  const required = TABLE_HEADERS[name] || [];
  const sheet = ensureSheet_(ss, name, required);
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow <= 1 || lastColumn === 0) return [];

  const values = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
  const headers = values[0].map(String);
  return values.slice(1).filter(function (row) {
    return row.some(function (cell) { return cell !== '' && cell !== null; });
  }).map(function (row) {
    const record = {};
    headers.forEach(function (header, index) {
      record[header] = normalizeCell_(row[index]);
    });
    return record;
  });
}

function writeRecords_(ss, name, records) {
  const required = TABLE_HEADERS[name] || [];
  const sheet = ensureSheet_(ss, name, required);
  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(String);

  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, lastColumn).clearContent();
  }
  if (!records || records.length === 0) return;

  const rows = records.map(function (record) {
    return headers.map(function (header) {
      const value = record[header];
      if (value === undefined || value === null) return '';
      if (typeof value === 'object') return JSON.stringify(value);
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string' && /^[=+\-@]/.test(value)) return "'" + value;
      return value;
    });
  });
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}

function normalizeCell_(value) {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function parseJsonCell_(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch (err) { return fallback; }
}

function readAppData_(ss) {
  const classes = readRecords_(ss, 'Classes');
  const subjects = readRecords_(ss, 'Subjects').map(function (s) {
    s.limits = parseJsonCell_(s.limits, {});
    return s;
  });
  const teachers = readRecords_(ss, 'Teachers').map(function (t) {
    t.subjects = parseJsonCell_(t.subjects, []);
    return t;
  });
  const activityLog = readRecords_(ss, 'ActivityLog');
  const settingsRows = readRecords_(ss, 'Settings');
  const settings = {};
  settingsRows.forEach(function (row) {
    settings[String(row.key)] = parseJsonCell_(row.value, row.value);
  });

  const timetables = {};
  readRecords_(ss, 'Timetables').forEach(function (row) {
    const classId = String(row.classId || '');
    const day = String(row.day || '');
    const period = String(row.period || '');
    if (!classId || !day || !period) return;
    if (!timetables[classId]) timetables[classId] = {};
    if (!timetables[classId][day]) timetables[classId][day] = {};
    timetables[classId][day][period] = {
      subjectId: String(row.subjectId || ''),
      teacherId: String(row.teacherId || '')
    };
  });

  return { classes: classes, subjects: subjects, teachers: teachers,
    timetables: timetables, settings: settings, activityLog: activityLog };
}

function normalizeAppData_(payload) {
  const data = payload || {};
  return {
    classes: Array.isArray(data.classes) ? data.classes : [],
    subjects: Array.isArray(data.subjects) ? data.subjects.map(function (s) {
      return Object.assign({}, s, { limits: s.limits || {} });
    }) : [],
    teachers: Array.isArray(data.teachers) ? data.teachers.map(function (t) {
      return Object.assign({}, t, { subjects: Array.isArray(t.subjects) ? t.subjects : [] });
    }) : [],
    timetables: data.timetables && typeof data.timetables === 'object' ? data.timetables : {},
    settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
    activityLog: Array.isArray(data.activityLog) ? data.activityLog.slice(0, 200) : []
  };
}

function writeAppData_(ss, data) {
  writeRecords_(ss, 'Classes', data.classes);
  writeRecords_(ss, 'Subjects', data.subjects);
  writeRecords_(ss, 'Teachers', data.teachers);
  writeRecords_(ss, 'Timetables', flattenTimetables_(data.timetables));
  writeRecords_(ss, 'Settings', Object.keys(data.settings).map(function (key) {
    return { key: key, value: JSON.stringify(data.settings[key]) };
  }));
  writeRecords_(ss, 'ActivityLog', data.activityLog);
}

function flattenTimetables_(timetables) {
  const rows = [];
  Object.keys(timetables || {}).forEach(function (classId) {
    const days = timetables[classId] || {};
    Object.keys(days).forEach(function (day) {
      const periods = days[day] || {};
      Object.keys(periods).forEach(function (period) {
        const slot = periods[period];
        if (slot && slot.subjectId) {
          rows.push({
            classId: classId,
            day: day,
            period: period,
            subjectId: slot.subjectId || '',
            teacherId: slot.teacherId || ''
          });
        }
      });
    });
  });
  return rows;
}

function filterTeacherData_(data, teacherId) {
  const teacher = data.teachers.find(function (t) { return String(t.id) === teacherId; });
  if (!teacher) throw new Error('No teacher profile is linked to this account. Contact the administrator.');

  const filteredTimetables = {};
  const classIds = [];
  const subjectIds = {};

  Object.keys(data.timetables).forEach(function (classId) {
    const sourceDays = data.timetables[classId] || {};
    const filteredDays = {};
    let hasAssignment = false;

    Object.keys(sourceDays).forEach(function (day) {
      const sourcePeriods = sourceDays[day] || {};
      const filteredPeriods = {};
      Object.keys(sourcePeriods).forEach(function (period) {
        const slot = sourcePeriods[period];
        if (slot && String(slot.teacherId) === teacherId) {
          filteredPeriods[period] = slot;
          if (slot.subjectId) subjectIds[String(slot.subjectId)] = true;
          hasAssignment = true;
        }
      });
      if (Object.keys(filteredPeriods).length) filteredDays[day] = filteredPeriods;
    });

    if (hasAssignment) {
      filteredTimetables[classId] = filteredDays;
      classIds.push(classId);
    }
  });

  (teacher.subjects || []).forEach(function (id) { subjectIds[String(id)] = true; });

  return {
    classes: data.classes.filter(function (c) { return classIds.indexOf(String(c.id)) !== -1; }),
    subjects: data.subjects.filter(function (s) { return !!subjectIds[String(s.id)]; }),
    teachers: [teacher],
    timetables: filteredTimetables,
    settings: data.settings,
    activityLog: []
  };
}

/* -------------------------------------------------------------------------- */
/* Revision control                                                           */
/* -------------------------------------------------------------------------- */

function ensureMeta_(ss) {
  const sheet = ensureSheet_(ss, 'DataMeta', TABLE_HEADERS.DataMeta);
  const rows = readRecords_(ss, 'DataMeta');
  if (!rows.some(function (r) { return String(r.key) === 'revision'; })) {
    writeRecords_(ss, 'DataMeta', [{ key: 'revision', value: '0' }]);
  }
  return sheet;
}

function getRevision_(ss) {
  ensureMeta_(ss);
  const row = readRecords_(ss, 'DataMeta').find(function (r) {
    return String(r.key) === 'revision';
  });
  return row ? Number(row.value) || 0 : 0;
}

function setRevision_(ss, revision) {
  const rows = readRecords_(ss, 'DataMeta').filter(function (r) {
    return String(r.key) !== 'revision' && String(r.key) !== 'updatedAt';
  });
  rows.push({ key: 'revision', value: String(revision) });
  rows.push({ key: 'updatedAt', value: new Date().toISOString() });
  writeRecords_(ss, 'DataMeta', rows);
}

function ensureTeacherAccountLinks_(ss, teachers) {
  const teacherIds = {};
  (teachers || []).forEach(function (teacher) {
    teacherIds[String(teacher.id)] = true;
  });

  const activeTeacherUsers = readRecords_(ss, 'Users').filter(function (user) {
    return String(user.role || '').toUpperCase() === APP_ROLES.TEACHER &&
      isTruthy_(user.active);
  });

  const missing = activeTeacherUsers.filter(function (user) {
    return !teacherIds[String(user.teacherId || '')];
  });

  if (missing.length) {
    throw new Error(
      'Cannot delete or change the ID of a teacher who has an active login account. ' +
      'Disable the linked teacher account in User Accounts first, then retry the change.'
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Password and validation helpers                                            */
/* -------------------------------------------------------------------------- */

function makeUserRecord_(input, now) {
  const salt = newSalt_();
  return {
    id: Utilities.getUuid(),
    username: input.username,
    email: input.email || '',
    displayName: input.displayName,
    role: input.role,
    teacherId: input.teacherId || '',
    salt: salt,
    passwordHash: hashPassword_(input.password, salt),
    active: true,
    mustChangePassword: input.mustChangePassword !== false,
    createdAt: now,
    updatedAt: now
  };
}

function newSalt_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function hashPassword_(password, salt) {
  const keyBytes = Utilities.newBlob(String(password)).getBytes();
  const saltBytes = Utilities.newBlob(String(salt)).getBytes();
  const firstBlock = saltBytes.concat([0, 0, 0, 1]);
  let u = Utilities.computeHmacSha256Signature(firstBlock, keyBytes);
  let result = u.slice();

  for (let i = 1; i < PASSWORD_ITERATIONS; i++) {
    u = Utilities.computeHmacSha256Signature(u, keyBytes);
    for (let j = 0; j < result.length; j++) {
      result[j] = result[j] ^ u[j];
    }
  }
  return bytesToHex_(result);
}

function bytesToHex_(bytes) {
  return bytes.map(function (b) {
    const value = (Number(b) + 256) % 256;
    return ('0' + value.toString(16)).slice(-2);
  }).join('');
}

function constantTimeEquals_(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function validatePassword_(password) {
  if (password.length < 12 || password.length > 128) {
    throw new Error('Password must be between 12 and 128 characters.');
  }
}

function isTruthy_(value) {
  return value === true || value === 1 || String(value).toLowerCase() === 'true';
}
