const App = {
    classes: [],
    subjects: [],
    teachers: [],
    timetables: {},
    settings: {
        schoolName: '',
        academicYear: '',
        numPeriods: 8,
        startTime: '08:00',
        periodDuration: 45,
        breakDuration: 10,
        selectedDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    },
    allDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    timetableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    timetableView: 'class',
    activityLog: []
};

const CONFIG = {
    LOCAL_KEY: 'timetableApp',          // Used only for one-time legacy migration.
    SESSION_KEY: 'timetableSession',
    REMEMBER_KEY: 'timetableRemember'
};

const Auth = {
    user: null,
    token: null,
    revision: 0,
    navReady: false,
    saveTimer: null,
    saveInFlight: false,
    queuedPayload: null,
    conflict: false,
    saveError: false,
    pendingRemember: false
};

function gasCall(methodName, ...args) {
    return new Promise((resolve, reject) => {
        if (!window.google || !google.script || !google.script.run) {
            reject(new Error('Open the deployed Google Apps Script web app URL. This application cannot use the secure backend from GitHub Pages.'));
            return;
        }
        const runner = google.script.run
            .withSuccessHandler(resolve)
            .withFailureHandler(error => reject(new Error(error && error.message ? error.message : String(error))));
        if (typeof runner[methodName] !== 'function') {
            reject(new Error('Backend function not found: ' + methodName));
            return;
        }
        runner[methodName](...args);
    });
}

function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeColor(value) {
    const color = String(value || '').trim();
    return /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(color) ? color : '#64748b';
}

function showLoginError(message) {
    const error = document.getElementById('error-msg');
    if (!error) return;
    error.innerHTML = '<span>&#9888;</span> ' + escapeHtml(message || 'Unable to sign in.');
    error.classList.add('show');
}

function clearLoginError() {
    const error = document.getElementById('error-msg');
    if (error) {
        error.classList.remove('show');
        error.textContent = '';
    }
}

function setLoginBusy(busy) {
    const button = document.querySelector('#login-form .btn-login');
    if (button) {
        button.disabled = !!busy;
        button.textContent = busy ? 'Signing In…' : 'Sign In';
    }
}

function storeSession(token, remember) {
    sessionStorage.removeItem(CONFIG.SESSION_KEY);
    localStorage.removeItem(CONFIG.SESSION_KEY);
    if (remember) localStorage.setItem(CONFIG.SESSION_KEY, token);
    else sessionStorage.setItem(CONFIG.SESSION_KEY, token);
}

function readStoredSession() {
    return localStorage.getItem(CONFIG.SESSION_KEY) ||
        sessionStorage.getItem(CONFIG.SESSION_KEY) || '';
}

function clearStoredSession() {
    localStorage.removeItem(CONFIG.SESSION_KEY);
    sessionStorage.removeItem(CONFIG.SESSION_KEY);
}

function showPasswordChangePanel() {
    const loginForm = document.getElementById('login-form');
    const panel = document.getElementById('force-password-form');
    if (loginForm) loginForm.hidden = true;
    if (panel) panel.hidden = false;
    const newPassword = document.getElementById('new-password');
    if (newPassword) newPassword.focus();
}

function resetLoginScreen() {
    const loginForm = document.getElementById('login-form');
    const panel = document.getElementById('force-password-form');
    if (loginForm) loginForm.hidden = false;
    if (panel) panel.hidden = true;
    const form = document.getElementById('force-password-form');
    if (form) form.reset();
    clearLoginError();
}

async function loginUser(event) {
    event.preventDefault();
    clearLoginError();

    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;
    const remember = document.getElementById('remember').checked;

    setLoginBusy(true);
    try {
        const response = await gasCall('apiLogin', username, password);
        if (!response || !response.success) {
            showLoginError(response && response.message ? response.message : 'Invalid username/email or password.');
            return;
        }

        Auth.token = response.token;
        Auth.user = response.user;
        Auth.pendingRemember = remember;

        if (response.mustChangePassword) {
            showPasswordChangePanel();
            return;
        }

        await completeLogin(response.token, remember);
    } catch (error) {
        showLoginError(error.message || 'Unable to connect to the online database.');
    } finally {
        setLoginBusy(false);
    }
}

async function changeTemporaryPassword(event) {
    event.preventDefault();
    clearLoginError();

    const password = document.getElementById('new-password').value;
    const confirmPassword = document.getElementById('confirm-new-password').value;

    if (password.length < 12) {
        showLoginError('Use a password with at least 12 characters.');
        return;
    }
    if (password !== confirmPassword) {
        showLoginError('The new passwords do not match.');
        return;
    }

    const button = document.querySelector('#force-password-form .btn-login');
    if (button) {
        button.disabled = true;
        button.textContent = 'Updating…';
    }

    try {
        await gasCall('apiChangePassword', Auth.token, password);
        await completeLogin(Auth.token, Auth.pendingRemember);
    } catch (error) {
        showLoginError(error.message || 'Could not update the password.');
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = 'Set New Password';
        }
    }
}

function setupLoginEvents() {
    const loginForm = document.getElementById('login-form');
    if (loginForm) loginForm.addEventListener('submit', loginUser);

    const passwordForm = document.getElementById('force-password-form');
    if (passwordForm) passwordForm.addEventListener('submit', changeTemporaryPassword);

    const eyeButton = document.querySelector('#login-screen .eye-btn');
    if (eyeButton) {
        eyeButton.addEventListener('click', () => {
            const password = document.getElementById('password');
            if (!password) return;
            password.type = password.type === 'password' ? 'text' : 'password';
            eyeButton.setAttribute('aria-label', password.type === 'password' ? 'Show password' : 'Hide password');
        });
    }

    const forgot = document.getElementById('forgot-password');
    if (forgot) {
        forgot.addEventListener('click', event => {
            event.preventDefault();
            alert('Please contact the school administrator to reset your password.');
        });
    }

    const logout = document.getElementById('logout-btn');
    if (logout) logout.addEventListener('click', logoutUser);

    const reload = document.getElementById('reload-data-btn');
    if (reload) reload.addEventListener('click', reloadLatestData);
    const retry = document.getElementById('retry-save-btn');
    if (retry) retry.addEventListener('click', retryPendingSave);

    const roleSelect = document.getElementById('user-role');
    if (roleSelect) roleSelect.addEventListener('change', updateUserTeacherField);

    const userForm = document.getElementById('user-form');
    if (userForm) userForm.addEventListener('submit', createUserAccount);
}

async function restoreSession() {
    const token = readStoredSession();
    if (!token) return;

    try {
        const response = await gasCall('apiGetData', token);
        if (!response || !response.success) {
            clearStoredSession();
            return;
        }
        Auth.token = token;
        Auth.user = response.user;
        Auth.pendingRemember = !!localStorage.getItem(CONFIG.SESSION_KEY);

        if (response.user && response.user.mustChangePassword) {
            showPasswordChangePanel();
            return;
        }

        await enterApplication(response);
    } catch (error) {
        clearStoredSession();
        console.warn('Saved session could not be restored:', error);
    }
}

async function completeLogin(token, remember) {
    const response = await gasCall('apiGetData', token);
    if (!response || !response.success) {
        throw new Error('Signed in, but the timetable data could not be loaded. Please try again.');
    }
    storeSession(token, remember);
    Auth.token = token;
    Auth.user = response.user;
    await enterApplication(response);
}

async function enterApplication(response) {
    Auth.revision = Number(response.revision) || 0;
    Auth.conflict = false;

    document.getElementById('login-screen').hidden = true;
    document.getElementById('app-shell').hidden = false;

    populateApp(response.data || {});
    applyRoleUI();

    if (!Auth.navReady) {
        setupNavigation();
        Auth.navReady = true;
    }

    updateCurrentDate();
    loadTeacherSubjects();
    loadSettingsValues();
    loadTimetableControls();

    if (Auth.user.role === 'TEACHER') {
        App.timetableView = 'teacher';
        const teacherSelect = document.getElementById('select-teacher');
        if (teacherSelect) teacherSelect.value = Auth.user.teacherId;
        renderTimetableGrid();
        showSection('timetable');
    } else {
        App.timetableView = 'class';
        showSection('dashboard');
    }

    renderAll();
    updateCurrentDate();

    if (Auth.user.role === 'ADMIN') {
        try {
            await migrateLegacyDataIfNeeded(response.data || {});
        } catch (migrationError) {
            alert('The old browser data could not be migrated: ' + (migrationError.message || migrationError));
        }
    }

    const userName = document.getElementById('current-user-name');
    const userRole = document.getElementById('current-user-role');
    if (userName) userName.textContent = Auth.user.displayName || Auth.user.username;
    if (userRole) userRole.textContent = Auth.user.role;
    setSyncStatus('Online • Connected');
}

async function migrateLegacyDataIfNeeded(remoteData) {
    const saved = localStorage.getItem(CONFIG.LOCAL_KEY);
    if (!saved) return;

    const hasRemoteData = (remoteData.classes || []).length ||
        (remoteData.subjects || []).length ||
        (remoteData.teachers || []).length ||
        Object.keys(remoteData.timetables || {}).length ||
        Object.keys(remoteData.settings || {}).length ||
        (remoteData.activityLog || []).length;
    if (hasRemoteData) return;

    let legacy;
    try { legacy = JSON.parse(saved); } catch (error) { return; }

    const hasLegacyData = (legacy.classes || []).length ||
        (legacy.subjects || []).length ||
        (legacy.teachers || []).length ||
        Object.keys(legacy.timetables || {}).length;
    if (!hasLegacyData) return;

    const shouldImport = confirm(
        'This browser contains older timetable data, but the online Google Sheet is empty. Import this browser data into the central school database now?'
    );
    if (!shouldImport) return;

    const result = await gasCall('apiImportLegacyData', Auth.token, legacy);
    if (!result || !result.success) {
        alert(result && result.message ? result.message : 'The old browser data could not be imported.');
        return;
    }
    localStorage.removeItem(CONFIG.LOCAL_KEY);
    await reloadLatestData();
    alert('Your old browser data has been migrated to Google Sheets.');
}

function setSyncStatus(message, isError) {
    const status = document.getElementById('sync-status');
    if (!status) return;
    status.textContent = message || '';
    status.classList.toggle('sync-error', !!isError);
}

function applyRoleUI() {
    const role = Auth.user ? Auth.user.role : '';
    document.querySelectorAll('[data-roles]').forEach(element => {
        const allowed = String(element.dataset.roles || '').split(',').map(v => v.trim());
        element.hidden = !allowed.includes(role);
    });
    document.querySelectorAll('[data-admin-only]').forEach(element => {
        element.hidden = role !== 'ADMIN';
    });

    const quickActions = document.getElementById('quick-actions');
    const recentActivity = document.getElementById('recent-activity');
    if (quickActions) quickActions.hidden = role !== 'ADMIN';
    if (recentActivity) recentActivity.hidden = role === 'TEACHER';

    const viewTabs = document.querySelector('.view-tabs');
    const classFilter = document.getElementById('class-filter-group');
    const teacherFilter = document.getElementById('teacher-filter-group');
    const teacherLabel = document.getElementById('teacher-own-view-label');

    if (role === 'TEACHER') {
        if (viewTabs) viewTabs.hidden = true;
        if (classFilter) classFilter.hidden = true;
        if (teacherFilter) teacherFilter.hidden = true;
        if (teacherLabel) teacherLabel.hidden = false;
    } else {
        if (viewTabs) viewTabs.hidden = false;
        if (classFilter) classFilter.hidden = false;
        if (teacherFilter) teacherFilter.hidden = false;
        if (teacherLabel) teacherLabel.hidden = true;
    }
}

function populateApp(data) {
    App.classes = Array.isArray(data.classes) ? data.classes : [];
    App.subjects = Array.isArray(data.subjects) ? data.subjects : [];
    App.teachers = Array.isArray(data.teachers) ? data.teachers : [];
    App.teachers.forEach(t => { if (!Array.isArray(t.subjects)) t.subjects = []; });
    App.subjects.forEach(s => { if (!s.limits || typeof s.limits !== 'object') s.limits = {}; });
    App.timetables = data.timetables && typeof data.timetables === 'object' ? data.timetables : {};
    App.settings = { ...App.settings, ...(data.settings || {}) };
    App.activityLog = Array.isArray(data.activityLog) ? data.activityLog : [];
    syncDays();
}

function syncDays() {
    const selected = Array.isArray(App.settings.selectedDays) ? App.settings.selectedDays : App.allDays;
    App.days = App.allDays.filter(day => selected.includes(day));
    if (App.days.length === 0) App.days = [...App.allDays];
    App.timetableDays = [...App.days];
}

function updateCurrentDate() {
    const element = document.getElementById('current-date');
    if (!element) return;
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    element.textContent = new Date().toLocaleDateString('en-US', options);
}

function setupNavigation() {
    document.querySelectorAll('.nav-links li').forEach(item => {
        item.addEventListener('click', () => {
            const section = item.dataset.section;
            showSection(section);
        });
    });
}

function showSection(section) {
    const role = Auth.user ? Auth.user.role : '';
    const allowedSections = {
        ADMIN: ['dashboard', 'teachers', 'subjects', 'classes', 'timetable', 'periods', 'settings', 'users'],
        PRINCIPAL: ['dashboard', 'timetable'],
        TEACHER: ['dashboard', 'timetable']
    };
    if (!(allowedSections[role] || []).includes(section)) return;

    document.querySelectorAll('.nav-links li').forEach(item => {
        item.classList.toggle('active', item.dataset.section === section);
    });
    document.querySelectorAll('.section').forEach(sec => {
        sec.classList.toggle('active', sec.id === section);
    });
    const titles = {
        dashboard: 'Dashboard',
        teachers: 'Teacher Management',
        subjects: 'Subject Management',
        classes: 'Class Management',
        timetable: role === 'TEACHER' ? 'My Timetable' : 'Timetable',
        periods: 'Subject Period Limits',
        settings: 'Settings',
        users: 'User Accounts'
    };
    const title = document.getElementById('page-title');
    if (title) title.textContent = titles[section] || 'Dashboard';
    if (section === 'periods') renderPeriods();
    if (section === 'users') renderUsers();
}

function getAppPayload() {
    return {
        classes: App.classes,
        subjects: App.subjects,
        teachers: App.teachers,
        timetables: App.timetables,
        settings: App.settings,
        activityLog: App.activityLog
    };
}

function saveData() {
    if (!Auth.user || Auth.user.role !== 'ADMIN' || !Auth.token || Auth.conflict) return;
    Auth.queuedPayload = JSON.parse(JSON.stringify(getAppPayload()));
    setSyncStatus('Saving…');
    if (Auth.saveTimer) clearTimeout(Auth.saveTimer);
    Auth.saveTimer = setTimeout(flushSaveQueue, 300);
}

async function flushSaveQueue() {
    if (Auth.saveInFlight || !Auth.queuedPayload || Auth.conflict || Auth.saveError) return;
    Auth.saveInFlight = true;
    const payload = Auth.queuedPayload;
    Auth.queuedPayload = null;

    try {
        const result = await gasCall('apiSaveData', Auth.token, payload, Auth.revision);
        if (result && result.conflict) {
            Auth.conflict = true;
            setSyncStatus('Conflict detected — reload latest data', true);
            const reloadButton = document.getElementById('reload-data-btn');
            const retryButton = document.getElementById('retry-save-btn');
            if (reloadButton) reloadButton.hidden = false;
            if (retryButton) retryButton.hidden = true;
            alert('Another administrator saved changes after your last refresh. Your latest edits have not been saved. Use “Reload Latest” to load the central version before making further changes.');
            return;
        }
        if (!result || !result.success) throw new Error(result && result.message ? result.message : 'The server did not confirm the save.');
        Auth.revision = Number(result.revision) || Auth.revision;
        Auth.saveError = false;
        const retryButton = document.getElementById('retry-save-btn');
        if (retryButton) retryButton.hidden = true;
        setSyncStatus('Saved online • ' + new Date().toLocaleTimeString());
    } catch (error) {
        Auth.queuedPayload = payload;
        Auth.saveError = true;
        setSyncStatus('Save failed — check and retry', true);
        const retryButton = document.getElementById('retry-save-btn');
        const reloadButton = document.getElementById('reload-data-btn');
        if (retryButton) retryButton.hidden = false;
        if (reloadButton) reloadButton.hidden = false;
        console.error('Online save failed:', error);
        alert('The changes could not be saved to Google Sheets. ' + (error.message || error) + '\nYour edits are still in this browser session. Retry the save or reload the latest online data.');
    } finally {
        Auth.saveInFlight = false;
        if (Auth.queuedPayload && !Auth.conflict && !Auth.saveError) {
            Auth.saveTimer = setTimeout(flushSaveQueue, 250);
        }
    }
}

async function retryPendingSave() {
    if (!Auth.queuedPayload || !Auth.user || Auth.user.role !== 'ADMIN') return;
    Auth.saveError = false;
    Auth.conflict = false;
    const retryButton = document.getElementById('retry-save-btn');
    if (retryButton) retryButton.disabled = true;
    setSyncStatus('Retrying save…');
    try {
        await flushSaveQueue();
    } finally {
        if (retryButton) retryButton.disabled = false;
    }
}

async function reloadLatestData() {
    if (!Auth.token) return;
    if (Auth.queuedPayload && !confirm('Reload the latest online data? Any unsaved changes in this browser will be discarded.')) return;

    try {
        if (Auth.saveTimer) clearTimeout(Auth.saveTimer);
        Auth.queuedPayload = null;
        const response = await gasCall('apiGetData', Auth.token);
        if (!response || !response.success) throw new Error('Could not retrieve the latest data.');
        Auth.revision = Number(response.revision) || 0;
        Auth.conflict = false;
        Auth.saveError = false;
        populateApp(response.data || {});
        loadSettingsValues();
        renderAll();
        if (Auth.user.role === 'TEACHER') {
            App.timetableView = 'teacher';
            document.getElementById('select-teacher').value = Auth.user.teacherId;
            renderTimetableGrid();
        }
        const reloadButton = document.getElementById('reload-data-btn');
        if (reloadButton) reloadButton.hidden = true;
        setSyncStatus('Online • Latest data loaded');
    } catch (error) {
        setSyncStatus('Reload failed', true);
        alert(error.message || String(error));
    }
}

async function logoutUser() {
    if ((Auth.queuedPayload || Auth.saveInFlight) &&
        !confirm('There may be unsaved changes. Log out anyway?')) return;
    const token = Auth.token;
    clearStoredSession();
    Auth.user = null;
    Auth.token = null;
    Auth.revision = 0;
    Auth.queuedPayload = null;
    Auth.conflict = false;
    Auth.saveError = false;
    try { if (token) await gasCall('apiLogout', token); } catch (error) { console.warn(error); }

    document.getElementById('app-shell').hidden = true;
    document.getElementById('login-screen').hidden = false;
    document.getElementById('login-form').reset();
    resetLoginScreen();
    setSyncStatus('');
}

function requireAdminAction() {
    if (Auth.user && Auth.user.role === 'ADMIN') return true;
    alert('You do not have permission to perform this action.');
    return false;
}

function logActivity(message) {
    const entry = {
        time: new Date().toLocaleString(),
        message: String(message || ''),
        userName: Auth.user ? Auth.user.displayName : '',
        userRole: Auth.user ? Auth.user.role : ''
    };
    App.activityLog.unshift(entry);
    if (App.activityLog.length > 50) App.activityLog.pop();
    renderActivity();
}

function renderDashboard() {
    document.getElementById('total-teachers').textContent = App.teachers.length;
    document.getElementById('total-subjects').textContent = App.subjects.length;
    document.getElementById('total-classes').textContent = App.classes.length;
    
    let totalSlots = 0;
    Object.values(App.timetables).forEach(tt => {
        Object.values(tt).forEach(day => {
            Object.values(day).forEach(slot => {
                if (slot && slot.subjectId) totalSlots++;
            });
        });
    });
    document.getElementById('total-slots').textContent = totalSlots;
    renderActivity();
}

function renderActivity() {
    const container = document.getElementById('activity-list');
    if (!container) return;
    if (App.activityLog.length === 0) {
        container.innerHTML = '<p class="empty-state">No recent activity. Start by adding teachers and subjects.</p>';
        return;
    }
    container.innerHTML = App.activityLog.slice(0, 10).map(entry => `
        <div class="activity-item">
            <small style="color: var(--text-secondary)">${escapeHtml(entry.time || '')}</small>
            <p style="margin-top: 5px">${escapeHtml(entry.message || '')}</p>
            ${entry.userName ? `<small class="activity-user">${escapeHtml(entry.userName)}${entry.userRole ? ' • ' + escapeHtml(entry.userRole) : ''}</small>` : ''}
        </div>
    `).join('');
}

/* User account management — administrator only */
async function renderUsers() {
    const table = document.getElementById('users-table');
    if (!table || !Auth.user || Auth.user.role !== 'ADMIN') return;

    table.innerHTML = '<tr class="empty-row"><td colspan="7">Loading accounts…</td></tr>';
    try {
        const users = await gasCall('apiListUsers', Auth.token);
        table.innerHTML = users.map(user => {
            const linkedTeacher = user.teacherId
                ? App.teachers.find(t => String(t.id) === String(user.teacherId))
                : null;
            const status = user.active ? 'Active' : 'Disabled';
            const action = user.role === 'ADMIN' ? '<span class="field-help">Protected</span>' : (user.active
                ? `<button class="btn-danger btn-small" onclick="setAccountActive('${escapeHtml(user.id)}', false)">Disable</button>`
                : `<button class="btn-secondary btn-small" onclick="setAccountActive('${escapeHtml(user.id)}', true)">Enable</button>`);
            const reset = user.role === 'ADMIN' ? '' :
                `<button class="btn-secondary btn-small" onclick="resetAccountPassword('${escapeHtml(user.id)}')">Reset password</button>`;
            return `<tr>
                <td>${escapeHtml(user.username)}</td>
                <td>${escapeHtml(user.displayName)}</td>
                <td>${escapeHtml(user.email || '—')}</td>
                <td><span class="role-pill role-${escapeHtml(user.role.toLowerCase())}">${escapeHtml(user.role)}</span></td>
                <td>${escapeHtml(linkedTeacher ? linkedTeacher.name : (user.teacherId || '—'))}</td>
                <td><span class="${user.active ? 'status-active' : 'status-disabled'}">${status}</span></td>
                <td><div class="table-actions">${reset}${action}</div></td>
            </tr>`;
        }).join('') || '<tr class="empty-row"><td colspan="7">No user accounts found.</td></tr>';
    } catch (error) {
        table.innerHTML = `<tr class="empty-row"><td colspan="7">${escapeHtml(error.message || error)}</td></tr>`;
    }
}

function updateUserTeacherField() {
    const role = document.getElementById('user-role');
    const group = document.getElementById('user-teacher-group');
    const select = document.getElementById('user-teacher-id');
    if (!role || !group || !select) return;

    const isTeacher = role.value === 'TEACHER';
    group.hidden = !isTeacher;
    select.required = isTeacher;
    select.innerHTML = '<option value="">Select teacher profile</option>';
    App.teachers.forEach(teacher => {
        const option = document.createElement('option');
        option.value = teacher.id;
        option.textContent = `${teacher.id} — ${teacher.name}`;
        select.appendChild(option);
    });
}

function openUserModal() {
    if (!requireAdminAction()) return;
    const form = document.getElementById('user-form');
    if (form) form.reset();
    updateUserTeacherField();
    openModal('user-modal');
}

async function createUserAccount(event) {
    event.preventDefault();
    if (!requireAdminAction()) return;

    const details = {
        username: document.getElementById('user-username').value.trim(),
        displayName: document.getElementById('user-display-name').value.trim(),
        email: document.getElementById('user-email').value.trim(),
        role: document.getElementById('user-role').value,
        teacherId: document.getElementById('user-teacher-id').value,
        password: document.getElementById('user-temp-password').value
    };

    const submit = document.querySelector('#user-form button[type="submit"]');
    if (submit) { submit.disabled = true; submit.textContent = 'Creating…'; }

    try {
        await gasCall('apiCreateUser', Auth.token, details);
        closeModal('user-modal');
        await renderUsers();
        alert('Account created. Give the temporary password to the user; they must change it at first login.');
    } catch (error) {
        alert(error.message || String(error));
    } finally {
        if (submit) { submit.disabled = false; submit.textContent = 'Create Account'; }
    }
}

async function setAccountActive(userId, active) {
    if (!requireAdminAction()) return;
    const action = active ? 'enable' : 'disable';
    if (!confirm(`Are you sure you want to ${action} this account?`)) return;
    try {
        await gasCall('apiSetUserActive', Auth.token, userId, active);
        await renderUsers();
    } catch (error) {
        alert(error.message || String(error));
    }
}

async function resetAccountPassword(userId) {
    if (!requireAdminAction()) return;
    const password = prompt('Enter a temporary password (at least 12 characters). The user must change it after signing in:');
    if (password === null) return;
    try {
        await gasCall('apiResetUserPassword', Auth.token, userId, password);
        alert('Temporary password updated. Share it securely with the user.');
    } catch (error) {
        alert(error.message || String(error));
    }
}

// Teacher functions// Teacher functions
function loadTeacherSubjects() {
    const container = document.getElementById('teacher-subjects');
    if (!container) return;
    if (App.subjects.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary); padding: 10px;">No subjects available. Add subjects first.</p>';
    } else {
        container.innerHTML = App.subjects.map(subject => `
            <label class="checkbox-item">
                <input type="checkbox" value="${escapeHtml(subject.id)}">
                <span>${escapeHtml(subject.code)} - ${escapeHtml(subject.name)}</span>
            </label>
        `).join('');
    }

    const classSelect = document.getElementById('teacher-class');
    if (classSelect) {
        classSelect.innerHTML = '<option value="">None (Not a class teacher)</option>';
        App.classes.forEach(cls => {
            const option = document.createElement('option');
            option.value = cls.id;
            option.textContent = `${cls.name} - ${cls.section}`;
            classSelect.appendChild(option);
        });
    }

    if (document.getElementById('teacher-edit-id').value) {
        const editId = document.getElementById('teacher-edit-id').value;
        const teacher = App.teachers.find(t => t.id === editId);
        if (teacher) {
            container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                if ((teacher.subjects || []).includes(cb.value)) cb.checked = true;
            });
            if (classSelect && teacher.assignedClass) {
                classSelect.value = teacher.assignedClass;
            }
        }
    }
}

function teacherClassCell(teacher) {
    if (!teacher.assignedClass) return '<span style="color: var(--text-secondary);">—</span>';
    const cls = App.classes.find(c => c.id === teacher.assignedClass);
    return cls
        ? `<span class="class-badge" style="background: var(--primary)">${escapeHtml(cls.name)}-${escapeHtml(cls.section)}<span style="font-size:0.7rem;"> 👑</span></span>`
        : '<span style="color: var(--text-secondary);">—</span>';
}

function renderTeachers() {
    const table = document.getElementById('teachers-table');
    if (!table) return;
    if (App.teachers.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="7">No teachers added yet</td></tr>';
        return;
    }
    table.innerHTML = App.teachers.map(teacher => {
        const subjectNames = (teacher.subjects || []).map(id => {
            const subject = App.subjects.find(s => s.id === id);
            return subject ? `<span class="subject-badge" style="background: ${safeColor(subject.color)}">${escapeHtml(subject.code)}</span>` : '';
        }).join('');
        return `
            <tr>
                <td>${escapeHtml(teacher.id)}</td>
                <td>${escapeHtml(teacher.name)}</td>
                <td>${escapeHtml(teacher.email)}</td>
                <td>${escapeHtml(teacher.phone || '—')}</td>
                <td>${subjectNames || '—'}</td>
                <td>${teacherClassCell(teacher)}</td>
                <td>
                    <div class="table-actions">
                        <button class="edit-btn" onclick="editTeacher('${escapeHtml(teacher.id)}')" title="Edit">✏️</button>
                        <button class="delete-btn" onclick="deleteTeacher('${escapeHtml(teacher.id)}')" title="Delete">🗑️</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

function filterTeachers() {
    const searchTerm = document.getElementById('search-teacher').value.toLowerCase();
    const table = document.getElementById('teachers-table');
    const filtered = App.teachers.filter(t =>
        String(t.name || '').toLowerCase().includes(searchTerm) ||
        String(t.email || '').toLowerCase().includes(searchTerm)
    );
    if (filtered.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="7">No teachers found</td></tr>';
        return;
    }
    const original = App.teachers;
    App.teachers = filtered;
    renderTeachers();
    App.teachers = original;
}

function openModal(modalId) {
    if (['teacher-modal', 'subject-modal', 'class-modal', 'slot-modal', 'user-modal'].includes(modalId) && !requireAdminAction()) return;
    document.getElementById(modalId).classList.add('active');
    if (modalId === 'teacher-modal') loadTeacherSubjects();
    if (modalId === 'subject-modal') loadSubjectTeachers();
}

function loadSubjectTeachers() {
    const container = document.getElementById('subject-teachers');
    if (!container) return;
    const editId = document.getElementById('subject-edit-id').value;
    if (App.teachers.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary); padding: 10px;">No teachers available. Add teachers first.</p>';
        return;
    }
    container.innerHTML = App.teachers.map(teacher => `
        <label class="checkbox-item">
            <input type="checkbox" value="${escapeHtml(teacher.id)}">
            <span>${escapeHtml(teacher.name)}</span>
        </label>
    `).join('');
    // Pre-select teachers already assigned to this subject
    if (editId) {
        const subject = App.subjects.find(s => s.id === editId);
        if (subject) {
            const assigned = App.teachers.filter(t => (t.subjects || []).includes(editId)).map(t => t.id);
            container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                if (assigned.includes(cb.value)) cb.checked = true;
            });
        }
    }
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
    if (modalId === 'teacher-modal') {
        document.getElementById('teacher-form').reset();
        document.getElementById('teacher-edit-id').value = '';
        document.getElementById('teacher-id').value = '';
        document.getElementById('teacher-modal').querySelector('h2').textContent = 'Add Teacher';
    }
    if (modalId === 'subject-modal') {
        document.getElementById('subject-form').reset();
        document.getElementById('subject-edit-id').value = '';
        document.getElementById('subject-color').value = '#3498db';
        document.querySelectorAll('#subject-teachers input[type="checkbox"]').forEach(cb => { cb.checked = false; });
        document.getElementById('subject-modal').querySelector('h2').textContent = 'Add Subject';
    }
    if (modalId === 'class-modal') {
        document.getElementById('class-form').reset();
        document.getElementById('class-edit-id').value = '';
    }
}

function saveTeacher(event) {
    if (!requireAdminAction()) return;
    event.preventDefault();
    const editId = document.getElementById('teacher-edit-id').value;
    const customId = document.getElementById('teacher-id').value.trim();
    const name = document.getElementById('teacher-name').value.trim();
    const email = document.getElementById('teacher-email').value.trim();
    const phone = document.getElementById('teacher-phone').value.trim();
    const subjects = Array.from(document.querySelectorAll('#teacher-subjects input:checked')).map(cb => cb.value);
    const assignedClass = document.getElementById('teacher-class') ? document.getElementById('teacher-class').value : '';

    const teacherId = customId || Date.now().toString();

    if (customId && !/^[A-Za-z0-9_-]{1,30}$/.test(customId)) {
        alert('Teacher ID can contain only letters, numbers, hyphens and underscores (maximum 30 characters).');
        return;
    }

    if (editId) {
        const teacher = App.teachers.find(t => t.id === editId);
        if (customId && customId !== editId) {
            const duplicate = App.teachers.find(t => t.id === customId && t.id !== editId);
            if (duplicate) {
                alert('A teacher with this ID already exists.');
                return;
            }
            Object.keys(App.timetables).forEach(classId => {
                App.timetableDays.forEach(day => {
                    if (App.timetables[classId][day]) {
                        Object.keys(App.timetables[classId][day]).forEach(period => {
                            const slot = App.timetables[classId][day][period];
                            if (slot && slot.teacherId === editId) slot.teacherId = customId;
                        });
                    }
                });
            });
            if (teacher.assignedClass) {
                const clsTeacher = App.teachers.find(t => t.assignedClass === teacher.assignedClass && t.id !== editId);
                if (!clsTeacher) {
                    // this teacher is class teacher; we'll reassign below
                }
            }
            teacher.id = customId;
        }
        const existing = App.teachers.find(t => t.assignedClass === assignedClass && t.id !== teacher.id && assignedClass);
        if (existing) {
            if (!confirm(`${existing.name} is already the class teacher for this class. Replace them?`)) {
                return;
            }
            existing.assignedClass = '';
        }
        teacher.name = name;
        teacher.email = email;
        teacher.phone = phone;
        teacher.subjects = subjects;
        teacher.assignedClass = assignedClass;
        logActivity(`Updated teacher: ${name}`);
    } else {
        if (customId) {
            const duplicate = App.teachers.find(t => t.id === customId);
            if (duplicate) {
                alert('A teacher with this ID already exists.');
                return;
            }
        }
        const existing = App.teachers.find(t => t.assignedClass === assignedClass && assignedClass);
        if (existing) {
            if (!confirm(`${existing.name} is already the class teacher for this class. Replace them?`)) {
                return;
            }
            existing.assignedClass = '';
        }
        App.teachers.push({
            id: teacherId,
            name,
            email,
            phone,
            subjects,
            assignedClass
        });
        logActivity(`Added teacher: ${name}`);
    }
    saveData();
    renderTeachers();
    renderDashboard();
    closeModal('teacher-modal');
}

function editTeacher(id) {
    if (!requireAdminAction()) return;
    const teacher = App.teachers.find(t => t.id === id);
    if (!teacher) return;
    document.getElementById('teacher-edit-id').value = id;
    document.getElementById('teacher-id').value = teacher.id;
    document.getElementById('teacher-name').value = teacher.name;
    document.getElementById('teacher-email').value = teacher.email;
    document.getElementById('teacher-phone').value = teacher.phone || '';
    document.getElementById('teacher-modal').querySelector('h2').textContent = 'Edit Teacher';
    openModal('teacher-modal');
    loadTeacherSubjects();
}

function deleteTeacher(id) {
    if (!requireAdminAction()) return;
    if (confirm('Are you sure you want to delete this teacher?')) {
        const teacher = App.teachers.find(t => t.id === id);
        App.teachers = App.teachers.filter(t => t.id !== id);
        logActivity(`Deleted teacher: ${teacher.name}`);
        saveData();
        renderTeachers();
        renderDashboard();
        updateTimetableTeacherOptions();
    }
}

// Subject functions// Subject functions
function subjectTeachersHtml(subject) {
    const assigned = App.teachers.filter(t => (t.subjects || []).includes(subject.id));
    if (assigned.length === 0) return '<span style="color: var(--text-secondary); font-size: 0.85rem;">No teachers</span>';
    return assigned.map(t =>
        `<span class="subject-badge" style="background: var(--primary); font-size: 0.75rem; margin: 1px;">${escapeHtml(t.name)}</span>`
    ).join('');
}

function subjectRowHtml(subject) {
    return `
        <tr>
            <td><span class="subject-badge" style="background: ${safeColor(subject.color)}">${escapeHtml(subject.code)}</span></td>
            <td>${escapeHtml(subject.name)}</td>
            <td>${escapeHtml(subject.duration)}</td>
            <td><span style="display:inline-block; width:20px; height:20px; background:${safeColor(subject.color)}; border-radius:4px;"></span></td>
            <td>${subjectTeachersHtml(subject)}</td>
            <td>
                <div class="table-actions">
                    <button class="edit-btn" onclick="editSubject('${escapeHtml(subject.id)}')" title="Edit">✏️</button>
                    <button class="delete-btn" onclick="deleteSubject('${escapeHtml(subject.id)}')" title="Delete">🗑️</button>
                </div>
            </td>
        </tr>
    `;
}

function renderSubjects() {
    const table = document.getElementById('subjects-table');
    if (!table) return;
    if (App.subjects.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="6">No subjects added yet</td></tr>';
        return;
    }
    table.innerHTML = App.subjects.map(subjectRowHtml).join('');
}

function filterSubjects() {
    const searchTerm = document.getElementById('search-subject').value.toLowerCase();
    const table = document.getElementById('subjects-table');
    const filtered = App.subjects.filter(s =>
        String(s.name || '').toLowerCase().includes(searchTerm) ||
        String(s.code || '').toLowerCase().includes(searchTerm)
    );
    if (filtered.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="6">No subjects found</td></tr>';
        return;
    }
    table.innerHTML = filtered.map(subjectRowHtml).join('');
}

function saveSubject(event) {
    if (!requireAdminAction()) return;
    event.preventDefault();
    const id = document.getElementById('subject-edit-id').value;
    const code = document.getElementById('subject-code').value.trim().toUpperCase();
    const name = document.getElementById('subject-name').value.trim();
    const duration = parseInt(document.getElementById('subject-duration').value);
    const color = document.getElementById('subject-color').value;
    const assignedTeachers = Array.from(document.querySelectorAll('#subject-teachers input:checked')).map(cb => cb.value);

    if (id) {
        const subject = App.subjects.find(s => s.id === id);
        subject.code = code;
        subject.name = name;
        subject.duration = duration;
        subject.color = color;
        App.teachers.forEach(t => {
            if (assignedTeachers.includes(t.id)) {
                if (!t.subjects.includes(id)) t.subjects.push(id);
            } else {
                t.subjects = t.subjects.filter(sId => sId !== id);
            }
        });
        logActivity(`Updated subject: ${code} - ${name}`);
    } else {
        const newId = Date.now().toString();
        App.subjects.push({ id: newId, code, name, duration, color });
        App.teachers.forEach(t => {
            if (assignedTeachers.includes(t.id)) {
                if (!t.subjects.includes(newId)) t.subjects.push(newId);
            }
        });
        logActivity(`Added subject: ${code} - ${name}`);
    }
    saveData();
    renderSubjects();
    renderTeachers();
    renderDashboard();
    loadTeacherSubjects();
    updateTimetableOptions();
    renderLegend();
    closeModal('subject-modal');
}

function editSubject(id) {
    if (!requireAdminAction()) return;
    const subject = App.subjects.find(s => s.id === id);
    if (!subject) return;
    document.getElementById('subject-edit-id').value = id;
    document.getElementById('subject-code').value = subject.code;
    document.getElementById('subject-name').value = subject.name;
    document.getElementById('subject-duration').value = subject.duration;
    document.getElementById('subject-color').value = subject.color;
    document.getElementById('subject-modal').querySelector('h2').textContent = 'Edit Subject';
    openModal('subject-modal');
}

function deleteSubject(id) {
    if (!requireAdminAction()) return;
    if (confirm('Are you sure you want to delete this subject? It will be removed from timetables.')) {
        const subject = App.subjects.find(s => s.id === id);
        App.subjects = App.subjects.filter(s => s.id !== id);
        App.teachers.forEach(t => {
            t.subjects = t.subjects.filter(subId => subId !== id);
        });
        Object.keys(App.timetables).forEach(classId => {
            App.timetableDays.forEach(day => {
                if (App.timetables[classId][day]) {
                    Object.keys(App.timetables[classId][day]).forEach(period => {
                        const slot = App.timetables[classId][day][period];
                        if (slot && slot.subjectId === id) {
                            App.timetables[classId][day][period] = null;
                        }
                    });
                }
            });
        });
        logActivity(`Deleted subject: ${subject.code} - ${subject.name}`);
        saveData();
        renderSubjects();
        renderTeachers();
        renderDashboard();
        renderTimetableGrid();
        updateTimetableOptions();
        renderLegend();
    }
}

// Class functions
function classRowHtml(cls) {
    return `
        <tr>
            <td>${escapeHtml(cls.name)}</td>
            <td>${escapeHtml(cls.section)}</td>
            <td>${escapeHtml(cls.capacity)}</td>
            <td>${escapeHtml(cls.room || '—')}</td>
            <td>
                <div class="table-actions">
                    <button class="edit-btn" onclick="editClass('${escapeHtml(cls.id)}')" title="Edit">✏️</button>
                    <button class="delete-btn" onclick="deleteClass('${escapeHtml(cls.id)}')" title="Delete">🗑️</button>
                </div>
            </td>
        </tr>
    `;
}

function renderClasses() {
    const table = document.getElementById('classes-table');
    if (!table) return;
    if (App.classes.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="5">No classes added yet</td></tr>';
        return;
    }
    table.innerHTML = App.classes.map(classRowHtml).join('');
}

function filterClasses() {
    const searchTerm = document.getElementById('search-class').value.toLowerCase();
    const table = document.getElementById('classes-table');
    const filtered = App.classes.filter(cls =>
        String(cls.name || '').toLowerCase().includes(searchTerm) ||
        String(cls.section || '').toLowerCase().includes(searchTerm) ||
        String(cls.room || '').toLowerCase().includes(searchTerm)
    );
    if (filtered.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="5">No classes found</td></tr>';
        return;
    }
    table.innerHTML = filtered.map(classRowHtml).join('');
}

function saveClass(event) {
    if (!requireAdminAction()) return;
    event.preventDefault();
    const id = document.getElementById('class-edit-id').value;
    const name = document.getElementById('class-name').value.trim();
    const section = document.getElementById('class-section').value.trim();
    const capacity = parseInt(document.getElementById('class-capacity').value);
    const room = document.getElementById('class-room').value.trim();

    if (id) {
        const cls = App.classes.find(c => c.id === id);
        cls.name = name;
        cls.section = section;
        cls.capacity = capacity;
        cls.room = room;
        logActivity(`Updated class: ${name}-${section}`);
    } else {
        const newId = Date.now().toString();
        App.classes.push({ id: newId, name, section, capacity, room });
        App.timetables[newId] = createEmptyTimetable();
        logActivity(`Added class: ${name}-${section}`);
    }
    saveData();
    renderClasses();
    renderDashboard();
    loadTimetableControls();
    closeModal('class-modal');
}

function editClass(id) {
    if (!requireAdminAction()) return;
    const cls = App.classes.find(c => c.id === id);
    if (!cls) return;
    document.getElementById('class-edit-id').value = id;
    document.getElementById('class-name').value = cls.name;
    document.getElementById('class-section').value = cls.section;
    document.getElementById('class-capacity').value = cls.capacity;
    document.getElementById('class-room').value = cls.room || '';
    document.getElementById('class-modal').querySelector('h2').textContent = 'Edit Class';
    openModal('class-modal');
}

function deleteClass(id) {
    if (!requireAdminAction()) return;
    if (confirm('Are you sure you want to delete this class and its timetable?')) {
        const cls = App.classes.find(c => c.id === id);
        App.classes = App.classes.filter(c => c.id !== id);
        delete App.timetables[id];
        // Clear class teacher assignment for this class
        App.teachers.forEach(t => {
            if (t.assignedClass === id) t.assignedClass = '';
        });
        logActivity(`Deleted class: ${cls.name}-${cls.section}`);
        saveData();
        renderClasses();
        renderTeachers();
        renderDashboard();
        loadTimetableControls();
    }
}

// Timetable functions
function createEmptyTimetable() {
    const timetable = {};
    App.timetableDays.forEach(day => {
        timetable[day] = {};
        for (let i = 1; i <= (Number(App.settings.numPeriods) || 8); i++) {
            timetable[day][i] = null;
        }
    });
    return timetable;
}

function loadTimetableControls() {
    const select = document.getElementById('select-class');
    const previousValue = select.value;
    populateClassSelect();
    if (previousValue && App.classes.some(c => c.id === previousValue)) {
        select.value = previousValue;
    }
    if (App.classes.length === 1) {
        select.value = App.classes[0].id;
    }
    populateTeacherSelect();
    renderTimetableGrid();
}

function populateClassSelect(filter) {
    const select = document.getElementById('select-class');
    const term = (filter || '').toLowerCase();
    const currentValue = select.value;
    select.innerHTML = '<option value="">Select Class</option>';
    App.classes.forEach(cls => {
        const label = `${cls.name} - ${cls.section}`;
        if (term && !label.toLowerCase().includes(term)) return;
        const option = document.createElement('option');
        option.value = cls.id;
        option.textContent = label;
        select.appendChild(option);
    });
    if (currentValue && App.classes.some(c => c.id === currentValue)) {
        select.value = currentValue;
    }
}

function filterClassSelect() {
    const searchBox = document.getElementById('timetable-class-search');
    const term = searchBox ? searchBox.value : '';
    populateClassSelect(term);
    // If the user's search matches exactly one class, auto-select it
    const select = document.getElementById('select-class');
    const matches = App.classes.filter(cls => {
        const label = `${cls.name} - ${cls.section}`;
        return label.toLowerCase().includes(term.toLowerCase());
    });
    if (matches.length === 1) {
        select.value = matches[0].id;
    }
    loadTimetable();
}

function loadTimetable() {
    const select = document.getElementById('select-class');
    const searchBox = document.getElementById('timetable-class-search');
    if (select.value && searchBox) {
        const cls = App.classes.find(c => c.id === select.value);
        if (cls) searchBox.value = `${cls.name} - ${cls.section}`;
    }
    renderTimetableGrid();
}

function switchTimetableView(view) {
    if (Auth.user && Auth.user.role === 'TEACHER') return;
    App.timetableView = view;
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.getElementById('class-filter-group').style.display = view === 'class' ? '' : 'none';
    document.getElementById('teacher-filter-group').style.display = view === 'teacher' ? '' : 'none';
    renderTimetableGrid();
}

function populateTeacherSelect(filter) {
    const select = document.getElementById('select-teacher');
    const term = (filter || '').toLowerCase();
    const currentValue = select.value;
    select.innerHTML = '<option value="">Select Teacher</option>';
    App.teachers.forEach(teacher => {
        if (term && !String(teacher.name || '').toLowerCase().includes(term)) return;
        const option = document.createElement('option');
        option.value = teacher.id;
        option.textContent = teacher.name;
        select.appendChild(option);
    });
    if (currentValue && App.teachers.some(t => t.id === currentValue)) {
        select.value = currentValue;
    }
}

function filterTeacherSelect() {
    const searchBox = document.getElementById('timetable-teacher-search');
    const term = searchBox ? searchBox.value : '';
    populateTeacherSelect(term);
    const select = document.getElementById('select-teacher');
    const matches = App.teachers.filter(t => t.name.toLowerCase().includes(term.toLowerCase()));
    if (matches.length === 1) {
        select.value = matches[0].id;
    }
    loadTeacherTimetable();
}

function loadTeacherTimetable() {
    const select = document.getElementById('select-teacher');
    const searchBox = document.getElementById('timetable-teacher-search');
    if (select.value && searchBox) {
        const teacher = App.teachers.find(t => t.id === select.value);
        if (teacher) searchBox.value = teacher.name;
    }
    renderTimetableGrid();
}

function renderSampleTimetables(colSpan, days, numPeriods, breakAfterPeriod, breakDuration) {
    const sampleColors = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
    const sampleSubjects = ['MATH', 'ENG', 'SCI', 'HIS', 'ART', 'PE', 'MUS', 'CS'];
    const sampleTeachers = ['Mr. Smith', 'Ms. Johnson', 'Mr. Lee', 'Ms. Park', 'Mr. Khan', 'Ms. Garcia', 'Mr. Brown', 'Ms. Davis'];

    if (App.classes.length === 0) {
        return `<tr><td colspan="${colSpan}" style="padding: 30px; text-align:center; color: var(--text-secondary);">
            <div style="margin-bottom: 15px; font-size: 1.1rem;">No classes yet. Add classes to create a timetable.</div>
            <div style="font-size: 0.9rem; opacity: 0.7;">Here's a preview of what your timetable will look like:</div>
        </td></tr>${generateSampleRows(colSpan, days, numPeriods, breakAfterPeriod, breakDuration, sampleColors, sampleSubjects, sampleTeachers)}`;
    }

    let rows = `<tr><td colspan="${colSpan}" style="padding: 20px; text-align:center; color: var(--text-secondary);">
        Select a class above or click a class timetable below to edit it.
    </td></tr>`;

    App.classes.forEach(cls => {
        const tt = App.timetables[cls.id];
        const hasData = tt && days.some(d => tt[d] && Object.values(tt[d]).some(s => s && s.subjectId));

        rows += `<tr><td colspan="${colSpan}" style="padding: 10px 15px; background: var(--bg-card); border-radius: 8px 8px 0 0;">
            <strong>${escapeHtml(cls.name)} - ${escapeHtml(cls.section)}</strong>
            <span style="float:right; color: var(--primary-light); cursor:pointer; font-size:0.85rem;" onclick="document.getElementById('select-class').value='${cls.id}'; loadTimetable();">Open &rarr;</span>
        </td></tr>`;

        if (hasData) {
            const startMinutes = timeToMinutes(App.settings.startTime);
            const periodDuration = App.settings.periodDuration;
            let time = startMinutes;
            let previewRows = '';
            const previewPeriods = Math.min(3, numPeriods);
            for (let period = 1; period <= previewPeriods; period++) {
                const startTime = minutesToTime(time);
                const endTime = minutesToTime(time + periodDuration);
                let cells = '';
                days.forEach(day => {
                    const slot = tt[day] ? tt[day][period] : null;
                    if (slot && slot.subjectId) {
                        const subject = App.subjects.find(s => s.id === slot.subjectId);
                        const teacher = App.teachers.find(t => t.id === slot.teacherId);
                        if (subject) {
                            cells += `<td><div class="slot-content" style="background: ${subject.color}; opacity:0.85;">
                                <span class="subject-code">${subject.code}</span>
                                ${teacher ? `<span class="teacher-name">${teacher.name}</span>` : ''}
                            </div></td>`;
                        } else {
                            cells += `<td><span class="empty-slot">—</span></td>`;
                        }
                    } else {
                        cells += `<td><span class="empty-slot">—</span></td>`;
                    }
                });
                previewRows += `<tr>
                    <td class="time-slot-label" style="font-size:0.75rem;"><strong>P${period}</strong><br>${startTime}-${endTime}</td>
                    ${cells}
                </tr>`;
                if (period === breakAfterPeriod && period < numPeriods) {
                    const bStart = minutesToTime(time + periodDuration);
                    const bEnd = minutesToTime(time + periodDuration + breakDuration);
                    previewRows += `<tr class="break-row">
                        <td class="time-slot-label" style="font-size:0.7rem; color: var(--warning);"><strong>Break</strong><br>${bStart}-${bEnd}</td>
                        ${'<td class="break-label" style="opacity:0.6;"><span>☕</span> Break</td>'.repeat(days.length)}
                    </tr>`;
                    time += periodDuration + breakDuration;
                } else {
                    time += periodDuration;
                }
            }
            if (numPeriods > previewPeriods) {
                previewRows += `<tr><td colspan="${colSpan}" style="text-align:center; color:var(--text-secondary); font-size:0.8rem; padding:6px;">... ${numPeriods - previewPeriods} more periods</td></tr>`;
            }
            rows += previewRows;
        } else {
            rows += `<tr><td colspan="${colSpan}" style="padding: 15px; text-align:center; color: var(--text-secondary); font-size: 0.85rem; background: var(--bg-input);">
                No slots assigned. Click "Open" to edit or use "Auto-Generate".
            </td></tr>`;
        }
        rows += `<tr><td colspan="${colSpan}" style="padding:0; height: 12px; border: none;"></td></tr>`;
    });

    return rows;
}

function generateSampleRows(colSpan, days, numPeriods, breakAfterPeriod, breakDuration, colors, subjects, teachers) {
    const startMinutes = timeToMinutes(App.settings.startTime);
    const periodDuration = App.settings.periodDuration;
    let time = startMinutes;
    let rows = '';
    const showPeriods = Math.min(4, numPeriods);
    for (let period = 1; period <= showPeriods; period++) {
        const startTime = minutesToTime(time);
        const endTime = minutesToTime(time + periodDuration);
        let cells = '';
        days.forEach((day, i) => {
            const subIdx = (period + i) % subjects.length;
            const color = colors[subIdx % colors.length];
            cells += `<td><div class="slot-content" style="background: ${color}; opacity: 0.5;">
                <span class="subject-code">${subjects[subIdx]}</span>
                <span class="teacher-name">${teachers[subIdx]}</span>
            </div></td>`;
        });
        rows += `<tr style="opacity: 0.6;">
            <td class="time-slot-label" style="font-size:0.75rem;"><strong>P${period}</strong><br>${startTime}-${endTime}</td>
            ${cells}
        </tr>`;
        if (period === breakAfterPeriod && period < numPeriods) {
            const bStart = minutesToTime(time + periodDuration);
            const bEnd = minutesToTime(time + periodDuration + breakDuration);
            rows += `<tr class="break-row" style="opacity:0.4;">
                <td class="time-slot-label" style="font-size:0.7rem; color: var(--warning);"><strong>Break</strong><br>${bStart}-${bEnd}</td>
                ${'<td class="break-label"><span>☕</span> Break</td>'.repeat(days.length)}
            </tr>`;
            time += periodDuration + breakDuration;
        } else {
            time += periodDuration;
        }
    }
    if (numPeriods > showPeriods) {
        rows += `<tr style="opacity:0.4;"><td colspan="${colSpan}" style="text-align:center; color:var(--text-secondary); font-size:0.8rem; padding:6px;">... ${numPeriods - showPeriods} more periods</td></tr>`;
    }
    return rows;
}

function renderTimetableGrid() {
    const tbody = document.getElementById('timetable-body');
    const thead = document.getElementById('timetable-head');
    const days = App.timetableDays;
    const colSpan = days.length + 1;
    const numPeriods = Math.max(1, Number(App.settings.numPeriods) || 8);
    const breakAfterPeriod = Math.max(1, Math.floor(numPeriods / 2));
    const breakDuration = Math.max(0, Number(App.settings.breakDuration) || 0);

    thead.innerHTML = `<tr><th class="time-header">Time</th>${days.map(d => `<th>${d}</th>`).join('')}</tr>`;

    if (App.timetableView === 'teacher') {
        tbody.innerHTML = renderTeacherTimetable(colSpan, days, numPeriods, breakAfterPeriod, breakDuration);
        updateTimetableOptions();
        renderLegend();
        return;
    }

    // Class view
    const selectedClass = document.getElementById('select-class').value;
    if (!selectedClass) {
        tbody.innerHTML = renderSampleTimetables(colSpan, days, numPeriods, breakAfterPeriod, breakDuration);
        updateTimetableOptions();
        renderLegend();
        return;
    }

    if (!App.timetables[selectedClass]) {
        if (Auth.user && Auth.user.role === 'ADMIN') {
            App.timetables[selectedClass] = createEmptyTimetable();
            const result = applyClassTeacherPriority(selectedClass);
            if (result && result.filled > 0) {
                logActivity(`Generated new timetable with class teacher priority: ${result.teacherName}'s subjects on the first periods`);
            }
            saveData();
        }
    }

    const timetable = App.timetables[selectedClass] || createEmptyTimetable();
    const startMinutes = timeToMinutes(App.settings.startTime);
    const periodDuration = App.settings.periodDuration;

    let rows = '';
    let time = startMinutes;
    for (let period = 1; period <= numPeriods; period++) {
        const startTime = minutesToTime(time);
        const endTime = minutesToTime(time + periodDuration);

        let cells = '';
        days.forEach((day, dayIndex) => {
            const slot = timetable[day] ? timetable[day][period] : null;
            let cellContent;
            if (slot && slot.subjectId) {
                const subject = App.subjects.find(s => s.id === slot.subjectId);
                const teacher = App.teachers.find(t => t.id === slot.teacherId);
                if (subject) {
                    cellContent = `<div class="slot-content" style="background: ${safeColor(subject.color)}">
                        <span class="subject-name" style="font-weight:bold; font-size:0.9rem;">${escapeHtml(subject.name)}</span><br>
                        ${teacher ? `<span class="teacher-name" style="font-size:0.7rem; opacity:0.9;">${escapeHtml(teacher.name)}</span>` : ''}
                    </div>`;
                } else {
                    cellContent = '<span class="empty-slot">Empty</span>';
                }
            } else {
                cellContent = '<span class="empty-slot">+</span>';
            }
            const slotClass = Auth.user && Auth.user.role === 'ADMIN' ? 'slot-cell' : 'slot-cell slot-readonly';
            const clickAction = Auth.user && Auth.user.role === 'ADMIN'
                ? `onclick="openSlotModal(${dayIndex}, ${period})"`
                : '';
            cells += `<td><div class="${slotClass}" ${clickAction}>${cellContent}</div></td>`;
        });

        rows += `<tr>
            <td class="time-slot-label">
                <div><strong>Period ${period}</strong></div>
                <div style="font-size: 0.7rem; margin-top: 3px;">${startTime} - ${endTime}</div>
            </td>
            ${cells}
        </tr>`;

        // Insert break row after the 4th period
        if (period === breakAfterPeriod) {
            const breakStart = minutesToTime(time + periodDuration);
            const breakEnd = minutesToTime(time + periodDuration + breakDuration);
            rows += `<tr class="break-row">
                <td class="time-slot-label">
                    <div style="color: var(--warning);"><strong>Break</strong></div>
                    <div style="font-size: 0.7rem; margin-top: 3px; color: var(--warning);">${breakStart} - ${breakEnd}</div>
                </td>
                <td colspan="${days.length}" class="break-label"><span>☕</span> Break Time (${breakDuration} min)</td>
            </tr>`;
            time += periodDuration + breakDuration;
        } else {
            time += periodDuration;
        }
    }
    tbody.innerHTML = rows;
    updateTimetableOptions();
    renderLegend();
}

function renderTeacherTimetable(colSpan, days, numPeriods, breakAfterPeriod, breakDuration) {
    const selectedTeacherId = document.getElementById('select-teacher').value;
    if (!selectedTeacherId) {
        return `<tr><td colspan="${colSpan}" style="padding: 40px; text-align:center; color: var(--text-secondary);">
            Select a teacher to view their timetable across all classes
        </td></tr>`;
    }

    const teacher = App.teachers.find(t => t.id === selectedTeacherId);
    if (!teacher) return '';

    // Find all classes where this teacher has assignments
    const teacherClasses = [];
    App.classes.forEach(cls => {
        const tt = App.timetables[cls.id];
        if (!tt) return;
        let hasSlot = false;
        days.forEach(day => {
            if (tt[day]) {
                for (let p = 1; p <= numPeriods; p++) {
                    if (tt[day][p] && tt[day][p].teacherId === selectedTeacherId) {
                        hasSlot = true;
                        break;
                    }
                }
            }
        });
        if (hasSlot) teacherClasses.push(cls);
    });

    // Header info
    let rows = `<tr><td colspan="${colSpan}"><div class="teacher-view-header">
        <h3>${escapeHtml(teacher.name)}</h3>
        <p>Assigned Classes: ${teacherClasses.length > 0
            ? teacherClasses.map(c => `<span class="teacher-view-class-tag">${escapeHtml(c.name)} - ${escapeHtml(c.section)}</span>`).join('')
            : 'No assignments found'}</p>
    </div></td></tr>`;

    if (teacherClasses.length === 0) {
        rows += `<tr><td colspan="${colSpan}" style="padding: 20px; text-align:center; color: var(--text-secondary);">
            This teacher has no timetable slots assigned yet.
        </td></tr>`;
        return rows;
    }

    // Build a merged timetable for the teacher across all their classes
    const teacherTimetable = {};
    days.forEach(day => {
        teacherTimetable[day] = {};
        for (let p = 1; p <= numPeriods; p++) {
            teacherTimetable[day][p] = null;
        }
    });

    teacherClasses.forEach(cls => {
        const tt = App.timetables[cls.id];
        if (!tt) return;
        days.forEach(day => {
            if (tt[day]) {
                for (let p = 1; p <= numPeriods; p++) {
                    if (tt[day][p] && tt[day][p].teacherId === selectedTeacherId) {
                        teacherTimetable[day][p] = {
                            ...tt[day][p],
                            className: `${cls.name}-${cls.section}`
                        };
                    }
                }
            }
        });
    });

    const startMinutes = timeToMinutes(App.settings.startTime);
    const periodDuration = App.settings.periodDuration;
    let time = startMinutes;

    for (let period = 1; period <= numPeriods; period++) {
        const startTime = minutesToTime(time);
        const endTime = minutesToTime(time + periodDuration);

        let cells = '';
        days.forEach(day => {
            const slot = teacherTimetable[day][period];
            let cellContent;
            if (slot && slot.subjectId) {
                const subject = App.subjects.find(s => s.id === slot.subjectId);
                if (subject) {
                    cellContent = `<div class="slot-content" style="background: ${safeColor(subject.color)}">
                        <span class="subject-name" style="font-weight:bold; font-size:0.9rem;">${escapeHtml(subject.name)}</span><br>
                        <span class="teacher-name" style="font-size:0.7rem; opacity:0.9;">${escapeHtml(slot.className || '')}</span>
                    </div>`;
                } else {
                    cellContent = '<span class="empty-slot">Free</span>';
                }
            } else {
                cellContent = '<span class="empty-slot">Free</span>';
            }
            cells += `<td>${cellContent}</td>`;
        });

        rows += `<tr>
            <td class="time-slot-label">
                <div><strong>Period ${period}</strong></div>
                <div style="font-size: 0.7rem; margin-top: 3px;">${startTime} - ${endTime}</div>
            </td>
            ${cells}
        </tr>`;

        if (period === breakAfterPeriod) {
            const breakStart = minutesToTime(time + periodDuration);
            const breakEnd = minutesToTime(time + periodDuration + breakDuration);
            rows += `<tr class="break-row">
                <td class="time-slot-label">
                    <div style="color: var(--warning);"><strong>Break</strong></div>
                    <div style="font-size: 0.7rem; margin-top: 3px; color: var(--warning);">${breakStart} - ${breakEnd}</div>
                </td>
                <td colspan="${days.length}" class="break-label"><span>☕</span> Break Time (${breakDuration} min)</td>
            </tr>`;
            time += periodDuration + breakDuration;
        } else {
            time += periodDuration;
        }
    }

    return rows;
}

function openSlotModal(dayIndex, period) {
    if (!requireAdminAction()) return;
    const selectedClass = document.getElementById('select-class').value;
    if (!selectedClass) {
        alert('Please select a class first');
        return;
    }
    const days = App.timetableDays;
    document.getElementById('slot-day').textContent = days[dayIndex];
    document.getElementById('slot-period').textContent = `Period ${period}`;
    document.getElementById('slot-day-value').value = dayIndex;
    document.getElementById('slot-period-value').value = period;

    const timetable = App.timetables[selectedClass];
    const slot = timetable[days[dayIndex]][period];
    document.getElementById('slot-subject').value = slot ? slot.subjectId : '';
    updateTeacherOptions(slot ? slot.subjectId : '');
    document.getElementById('slot-teacher').value = slot ? slot.teacherId : '';
    
    openModal('slot-modal');
}

function updateTimetableOptions() {
    const subjectSelect = document.getElementById('slot-subject');
    subjectSelect.innerHTML = '<option value="">Select Subject</option>';
    App.subjects.forEach(subject => {
        const option = document.createElement('option');
        option.value = subject.id;
        option.textContent = `${subject.code} - ${subject.name} (${subject.duration}min)`;
        subjectSelect.appendChild(option);
    });
}

function updateTeacherOptions(subjectId) {
    const teacherSelect = document.getElementById('slot-teacher');
    teacherSelect.innerHTML = '<option value="">Select Teacher</option>';
    let teachers = App.teachers;
    if (subjectId) {
        teachers = teachers.filter(t => t.subjects.includes(subjectId));
    }
    teachers.forEach(teacher => {
        const option = document.createElement('option');
        option.value = teacher.id;
        option.textContent = teacher.name;
        teacherSelect.appendChild(option);
    });
}

document.getElementById('slot-subject').addEventListener('change', function() {
    updateTeacherOptions(this.value);
});

function assignSlot(event) {
    if (!requireAdminAction()) return;
    event.preventDefault();
    const selectedClass = document.getElementById('select-class').value;
    const dayIndex = document.getElementById('slot-day-value').value;
    const period = document.getElementById('slot-period-value').value;
    const subjectId = document.getElementById('slot-subject').value;
    const teacherId = document.getElementById('slot-teacher').value;

    if (!subjectId || !teacherId) {
        alert('Please select both subject and teacher');
        return;
    }

    const day = App.timetableDays[dayIndex];
    if (!App.timetables[selectedClass][day]) {
        App.timetables[selectedClass][day] = {};
    }

    const subject = App.subjects.find(s => s.id === subjectId);
    App.timetables[selectedClass][day][period] = { subjectId, teacherId };
    logActivity(`Assigned ${subject.name} on ${day} Period ${period}`);
    saveData();
    renderTimetableGrid();
    renderDashboard();
    closeModal('slot-modal');
}

function clearSlot() {
    if (!requireAdminAction()) return;
    const selectedClass = document.getElementById('select-class').value;
    const dayIndex = document.getElementById('slot-day-value').value;
    const period = document.getElementById('slot-period-value').value;
    const day = App.timetableDays[dayIndex];

    if (App.timetables[selectedClass][day]) {
        App.timetables[selectedClass][day][period] = null;
    }
    logActivity(`Cleared slot on ${day} Period ${period}`);
    saveData();
    renderTimetableGrid();
    renderDashboard();
    closeModal('slot-modal');
}

function clearTimetable() {
    if (!requireAdminAction()) return;
    const selectedClass = document.getElementById('select-class').value;
    if (!selectedClass) {
        alert('Please select a class first');
        return;
    }
    if (confirm('Are you sure you want to clear the entire timetable for this class?')) {
        App.timetables[selectedClass] = createEmptyTimetable();
        logActivity('Cleared entire timetable');
        saveData();
        renderTimetableGrid();
        renderDashboard();
    }
}

function applyClassTeacherPriority(classId) {
    const classTeacher = App.teachers.find(t => t.assignedClass === classId);
    if (!classTeacher) return 0;

    const prioritySubjects = classTeacher.subjects
        .map(id => App.subjects.find(s => s.id === id))
        .filter(Boolean);

    if (prioritySubjects.length === 0) return 0;

    if (!App.timetables[classId]) {
        App.timetables[classId] = createEmptyTimetable();
    }

    const timetable = App.timetables[classId];
    const numPeriods = Math.max(1, Number(App.settings.numPeriods) || 8);
    const slotsPerDay = Math.min(prioritySubjects.length, numPeriods);
    let filled = 0;

    // Give class teacher's subjects priority on the FIRST periods of each day
    App.timetableDays.forEach(day => {
        for (let period = 1; period <= slotsPerDay; period++) {
            const existing = timetable[day] ? timetable[day][period] : null;
            if (existing && existing.subjectId) continue;

            const subject = prioritySubjects[(period - 1) % prioritySubjects.length];

            if (!timetable[day]) timetable[day] = {};
            timetable[day][period] = {
                subjectId: subject.id,
                teacherId: classTeacher.id
            };
            filled++;
        }
    });

    return { filled, count: prioritySubjects.length, teacherName: classTeacher.name };
}

function autoFillClassTeacher() {
    if (!requireAdminAction()) return;
    const selectedClass = document.getElementById('select-class').value;
    if (!selectedClass) {
        alert('Please select a class first');
        return;
    }

    const classTeacher = App.teachers.find(t => t.assignedClass === selectedClass);
    if (!classTeacher) {
        alert('No class teacher assigned for this class. Assign one in the Teachers tab first.');
        return;
    }

    const result = applyClassTeacherPriority(selectedClass);
    const msg = result && result.filled > 0
        ? `Assigned class teacher ${result.teacherName}'s ${result.count} subject(s) to the first ${Math.min(result.count, Number(App.settings.numPeriods) || 8)} period(s) of each day`
        : 'Timetable slots already filled';
    logActivity(msg);
    saveData();
    renderTimetableGrid();
    renderDashboard();
    if (result && result.filled > 0) alert(msg);
}

function autoGenerateTimetable() {
    if (!requireAdminAction()) return;
    const selectedClass = document.getElementById('select-class').value;
    if (!selectedClass) {
        alert('Please select a class first');
        return;
    }
    if (App.subjects.length === 0 || App.teachers.length === 0) {
        alert('Please add subjects and teachers first.');
        return;
    }
    if (!confirm('This will overwrite all existing slots for this class. Continue?')) return;

    App.timetables[selectedClass] = createEmptyTimetable();
    const timetable = App.timetables[selectedClass];
    const days = App.timetableDays;
    const numPeriods = Math.max(1, Number(App.settings.numPeriods) || 8);

    const classTeacher = App.teachers.find(t => t.assignedClass === selectedClass);

    // Build subject-teacher pairs available for this class
    const pairs = [];
    App.subjects.forEach(subject => {
        const availableTeachers = App.teachers.filter(t => (t.subjects || []).includes(subject.id));
        if (availableTeachers.length > 0) {
            pairs.push({ subject, teachers: availableTeachers });
        }
    });

    if (pairs.length === 0) {
        alert('No subject-teacher assignments available. Assign subjects to teachers first.');
        return;
    }

    // Build a usage map: teacherId -> how many slots assigned so far
    const teacherLoad = {};
    App.teachers.forEach(t => { teacherLoad[t.id] = 0; });

    // Helper: check if a teacher is free at a given day+period across ALL classes
    function isTeacherFree(teacherId, day, period) {
        for (const cid of Object.keys(App.timetables)) {
            if (cid === selectedClass) continue;
            const tt = App.timetables[cid];
            if (tt[day] && tt[day][period] && tt[day][period].teacherId === teacherId) {
                return false;
            }
        }
        return true;
    }

    // Step 1: Class teacher gets priority on first periods of each day
    if (classTeacher) {
        const classTeacherSubjects = (classTeacher.subjects || [])
            .map(id => App.subjects.find(s => s.id === id))
            .filter(Boolean);

        days.forEach(day => {
            for (let i = 0; i < classTeacherSubjects.length && i < numPeriods; i++) {
                const period = i + 1;
                if (!timetable[day]) timetable[day] = {};
                timetable[day][period] = {
                    subjectId: classTeacherSubjects[i % classTeacherSubjects.length].id,
                    teacherId: classTeacher.id
                };
                teacherLoad[classTeacher.id]++;
            }
        });
    }

    // Step 2: Fill remaining empty slots
    let pairIndex = 0;
    let maxAttempts = numPeriods * days.length * pairs.length * 2;
    let attempts = 0;

    days.forEach(day => {
        for (let period = 1; period <= numPeriods; period++) {
            if (!timetable[day]) timetable[day] = {};
            if (timetable[day][period] && timetable[day][period].subjectId) continue;

            // Try each pair in round-robin, find one that fits
            let placed = false;
            for (let p = 0; p < pairs.length && !placed; p++) {
                const idx = (pairIndex + p) % pairs.length;
                const pair = pairs[idx];
                // Pick the least-loaded teacher who is free at this day+period
                const freeTeachers = pair.teachers
                    .filter(t => isTeacherFree(t.id, day, period))
                    .sort((a, b) => teacherLoad[a.id] - teacherLoad[b.id]);

                if (freeTeachers.length > 0) {
                    const chosen = freeTeachers[0];
                    // Avoid same subject in adjacent periods on same day
                    const prev = period > 1 ? timetable[day][period - 1] : null;
                    if (prev && prev.subjectId === pair.subject.id && freeTeachers.length > 1) {
                        // Try next free teacher with a different subject
                        let altFound = false;
                        for (let altP = idx + 1; altP < pairs.length + idx; altP++) {
                            const altPair = pairs[altP % pairs.length];
                            if (altPair.subject.id === pair.subject.id) continue;
                            const altTeachers = altPair.teachers
                                .filter(t => isTeacherFree(t.id, day, period))
                                .sort((a, b) => teacherLoad[a.id] - teacherLoad[b.id]);
                            if (altTeachers.length > 0) {
                                timetable[day][period] = {
                                    subjectId: altPair.subject.id,
                                    teacherId: altTeachers[0].id
                                };
                                teacherLoad[altTeachers[0].id]++;
                                pairIndex = (altP + 1) % pairs.length;
                                altFound = true;
                                placed = true;
                                break;
                            }
                        }
                        if (altFound) continue;
                    }
                    timetable[day][period] = {
                        subjectId: pair.subject.id,
                        teacherId: chosen.id
                    };
                    teacherLoad[chosen.id]++;
                    pairIndex = (idx + 1) % pairs.length;
                    placed = true;
                }
            }

            // If nothing placed, force-fill with least loaded teacher
            if (!placed) {
                const allTeachers = pairs.flatMap(p => p.teachers);
                const uniqueTeachers = [...new Map(allTeachers.map(t => [t.id, t])).values()];
                uniqueTeachers.sort((a, b) => teacherLoad[a.id] - teacherLoad[b.id]);
                if (uniqueTeachers.length > 0) {
                    const t = uniqueTeachers[0];
                    const sub = pairs.find(p => p.teachers.some(tt => tt.id === t.id));
                    if (sub) {
                        timetable[day][period] = {
                            subjectId: sub.subject.id,
                            teacherId: t.id
                        };
                        teacherLoad[t.id]++;
                    }
                }
            }
            attempts++;
            if (attempts >= maxAttempts) break;
        }
    });

    logActivity(`Auto-generated timetable for ${App.classes.find(c => c.id === selectedClass)?.name || 'class'}`);
    saveData();
    renderTimetableGrid();
    renderDashboard();
    alert('Timetable auto-generated successfully!');
}

function updateTimetableTeacherOptions() {
    updateTeacherOptions(document.getElementById('slot-subject').value || '');
}

function printTimetable() {
    const table = document.getElementById('timetable-grid').cloneNode(true);
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert('Please allow pop-ups to print the timetable.');
        return;
    }

    let title = `${App.settings.schoolName || 'School'} - Timetable`;
    let subtitle = `Academic Year ${App.settings.academicYear || 'N/A'}`;

    if (App.timetableView === 'teacher') {
        const teacherId = document.getElementById('select-teacher').value;
        if (!teacherId) { alert('Please select a teacher first'); return; }
        const teacher = App.teachers.find(t => String(t.id) === String(teacherId));
        if (!teacher) { alert('Teacher profile not found.'); return; }
        title = `${App.settings.schoolName || 'School'} - Teacher Timetable`;
        subtitle = `${teacher.name} | Academic Year ${App.settings.academicYear || 'N/A'}`;
    } else {
        const selectedClass = document.getElementById('select-class').value;
        if (!selectedClass) { alert('Please select a class first'); return; }
        const classRecord = App.classes.find(c => String(c.id) === String(selectedClass));
        if (!classRecord) { alert('Class not found.'); return; }
        subtitle = `${classRecord.name} - Section ${classRecord.section} | Academic Year ${App.settings.academicYear || 'N/A'}`;
    }

    printWindow.document.write(`
        <!doctype html>
        <html>
          <head>
            <meta charset="utf-8">
            <title>${escapeHtml(title)}</title>
            <style>
              body { font-family: Arial, sans-serif; margin: 20px; color: #111; }
              h1 { text-align: center; margin-bottom: 5px; }
              h2 { text-align: center; font-weight: normal; color: #555; margin-bottom: 24px; }
              table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
              th, td { border: 1px solid #bbb; padding: 8px; font-size: 12px; text-align: center; }
              th { background: #e2e8f0; color: #111; }
              .time-header, .time-slot-label { background: #e2e8f0; color: #333; }
              .slot-content { border-radius: 4px; padding: 4px; color: #111; }
              .slot-content .subject-name { font-weight: bold; color: #111; }
              .slot-content .teacher-name { color: #555; }
              .break-row td { background: #fef3c7; border: 1px solid #ccc; text-align: center; }
              .break-label { color: #b45309; font-weight: 600; }
              @media print { body { margin: 8mm; } }
            </style>
          </head>
          <body>
            <h1>${escapeHtml(App.settings.schoolName || 'School')} - Timetable</h1>
            <h2>${escapeHtml(subtitle)}</h2>
            ${table.outerHTML}
          </body>
        </html>
    `);
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 400);
}

function exportTimetable(selectedClassId) {
    const role = Auth.user ? Auth.user.role : '';
    let exportData;
    let fileName;

    if (App.timetableView === 'teacher' || role === 'TEACHER') {
        const teacherId = role === 'TEACHER' ? Auth.user.teacherId : document.getElementById('select-teacher').value;
        const teacher = App.teachers.find(t => String(t.id) === String(teacherId));
        if (!teacher) {
            alert('No teacher timetable is selected.');
            return;
        }
        const slots = {};
        App.classes.forEach(cls => {
            const source = App.timetables[cls.id] || {};
            Object.keys(source).forEach(day => {
                Object.keys(source[day] || {}).forEach(period => {
                    const slot = source[day][period];
                    if (slot && String(slot.teacherId) === String(teacherId)) {
                        if (!slots[cls.id]) slots[cls.id] = {};
                        if (!slots[cls.id][day]) slots[cls.id][day] = {};
                        slots[cls.id][day][period] = slot;
                    }
                });
            });
        });
        exportData = {
            type: 'teacher-timetable',
            teacher: { id: teacher.id, name: teacher.name },
            academicYear: App.settings.academicYear,
            timetables: slots
        };
        fileName = `teacher-timetable-${String(teacher.name || 'teacher').replace(/[^a-z0-9_-]/gi, '_')}.json`;
    } else {
        const classId = selectedClassId || document.getElementById('select-class').value;
        if (!classId) {
            alert('Please select a class first.');
            return;
        }
        const cls = App.classes.find(c => String(c.id) === String(classId));
        exportData = {
            type: 'class-timetable',
            class: cls || { id: classId },
            academicYear: App.settings.academicYear,
            timetable: App.timetables[classId] || {}
        };
        fileName = `class-timetable-${String(cls ? cls.name : classId).replace(/[^a-z0-9_-]/gi, '_')}.json`;
    }

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
}

// Export/Import
// Export/Import
function exportAllData() {
    if (!requireAdminAction()) return;
    const data = {
        teachers: App.teachers,
        subjects: App.subjects,
        classes: App.classes,
        timetables: App.timetables,
        settings: App.settings,
        exportedAt: new Date().toISOString()
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `timetable-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    logActivity('Exported all data');
    saveData();
    return data;
}

function importData(event) {
    if (!requireAdminAction()) return;
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = JSON.parse(e.target.result);
            App.teachers = data.teachers || [];
            App.subjects = data.subjects || [];
            App.classes = data.classes || [];
            App.timetables = data.timetables || {};
            App.settings = { ...App.settings, ...data.settings };
            logActivity('Imported data successfully');
            saveData();
            loadSettingsValues();
            renderAll();
            alert('Data imported successfully!');
        } catch (err) {
            alert('Error importing data: ' + err.message);
        }
    };
    reader.readAsText(file);
    event.target.value = '';
}

function renderPeriods() {
    const table = document.getElementById('periods-table');
    if (!table) return;
    if (App.subjects.length === 0) {
        table.innerHTML = '<tr class="empty-row"><td colspan="9">No subjects added yet</td></tr>';
        return;
    }
    table.innerHTML = App.subjects.map(subject => {
        const limits = subject.limits || {};
        return `
        <tr>
            <td>${escapeHtml(subject.name)}</td>
            ${[6, 7, 8, 9, 10, 11, 12, 13].map(grade => `
                <td>
                    <input type="number" value="${Number(limits[grade]) || 0}" min="0" max="40"
                        ${Auth.user && Auth.user.role === 'ADMIN' ? `onchange="updatePeriodLimit('${escapeHtml(subject.id)}', '${grade}', this.value)"` : 'disabled'}
                        style="width:48px; background:var(--bg-input); color:var(--text-primary); border:1px solid var(--border); border-radius:4px; padding:5px;">
                </td>
            `).join('')}
        </tr>
    `}).join('');
}

function updatePeriodLimit(subjectId, grade, value) {
    if (!requireAdminAction()) return;
    const subject = App.subjects.find(s => s.id === subjectId);
    if (!subject) return;
    if (!subject.limits) subject.limits = {};
    subject.limits[grade] = parseInt(value) || 0;
    saveData();
}

function renderAll() {
    renderDashboard();
    renderTeachers();
    renderSubjects();
    renderClasses();
    renderPeriods();
    loadTimetableControls();
    populateTeacherSelect();
    renderLegend();
    if (Auth.user && Auth.user.role === 'ADMIN') renderUsers();
}

function clearAllData() {
    if (!requireAdminAction()) return;
    if (confirm('WARNING: This will delete ALL data permanently. Continue?')) {
        if (confirm('Are you absolutely sure? This cannot be undone.')) {
            App.classes = [];
            App.subjects = [];
            App.teachers = [];
            App.timetables = {};
            App.settings = {
                schoolName: '',
                academicYear: '',
                numPeriods: 8,
                startTime: '08:00',
                periodDuration: 45,
                breakDuration: 10,
                selectedDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
            };
            App.days = [...App.allDays];
            syncDays();
            App.activityLog = [];
            saveData();
            loadSettingsValues();
            renderAll();
            alert('All data has been cleared.');
        }
    }
}

// Settings functions
function loadSettingsValues() {
    document.getElementById('school-name').value = App.settings.schoolName || '';
    document.getElementById('academic-year').value = App.settings.academicYear || '';
    document.getElementById('num-periods').value = App.settings.numPeriods;
    document.getElementById('start-time').value = App.settings.startTime;
    document.getElementById('period-duration').value = App.settings.periodDuration;
    document.getElementById('break-duration').value = App.settings.breakDuration;
    const selectedDays = App.settings.selectedDays || App.allDays;
    document.querySelectorAll('.day-checkbox').forEach(cb => {
        cb.checked = selectedDays.includes(cb.value);
    });
}

function saveSettings() {
    if (!requireAdminAction()) return;
    App.settings.schoolName = document.getElementById('school-name').value;
    App.settings.academicYear = document.getElementById('academic-year').value;
    const selectedDays = Array.from(document.querySelectorAll('.day-checkbox:checked')).map(cb => cb.value);
    App.settings.selectedDays = selectedDays.length > 0 ? selectedDays : [...App.allDays];
    syncDays();
    logActivity('Updated school settings');
    saveData();
    alert('Settings saved successfully!');
}

function updateTimeSlots() {
    if (!requireAdminAction()) return;
    App.settings.numPeriods = parseInt(document.getElementById('num-periods').value);
    App.settings.startTime = document.getElementById('start-time').value;
    App.settings.periodDuration = parseInt(document.getElementById('period-duration').value);
    App.settings.breakDuration = parseInt(document.getElementById('break-duration').value);

    const selectedDays = Array.from(document.querySelectorAll('.day-checkbox:checked')).map(cb => cb.value);
    App.settings.selectedDays = selectedDays.length > 0 ? selectedDays : [...App.allDays];
    syncDays();

    App.classes.forEach(cls => {
        if (App.timetables[cls.id]) {
            const newTimetable = createEmptyTimetable();
            App.timetableDays.forEach(day => {
                if (App.timetables[cls.id][day]) {
                    for (let i = 1; i <= (Number(App.settings.numPeriods) || 8); i++) {
                        newTimetable[day][i] = App.timetables[cls.id][day][i] || null;
                    }
                }
            });
            App.timetables[cls.id] = newTimetable;
        }
    });

    logActivity('Updated time slot configuration');
    saveData();
    renderTimetableGrid();
    loadSettingsValues();
    alert('Time slots updated successfully!');
}

// Utility functions
function timeToMinutes(time) {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
}

function minutesToTime(minutes) {
    const hours = Math.floor(minutes / 60) % 24;
    const mins = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function renderLegend() {
    const container = document.getElementById('subject-legend');
    if (!container) return;
    if (App.subjects.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary);">No subjects to display</p>';
        return;
    }
    container.innerHTML = App.subjects.map(subject => `
        <span class="legend-item" style="background: ${safeColor(subject.color)}">
            ${escapeHtml(subject.code)} - ${escapeHtml(subject.name)}
        </span>
    `).join('');
}

// Initialize event listeners
document.addEventListener('click', (event) => {
    if (event.target.classList.contains('modal')) {
        event.target.classList.remove('active');
    }
});

function initializeTimetableApp() {
    setupLoginEvents();
    restoreSession();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeTimetableApp);
} else {
    initializeTimetableApp();
}

window.addEventListener('beforeunload', event => {
    if (Auth.saveInFlight || Auth.queuedPayload) {
        event.preventDefault();
        event.returnValue = '';
    }
});
