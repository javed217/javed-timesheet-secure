// Browser-safe configuration only. The publishable key is intended for frontend use.
// Never place a Supabase secret/service-role key in this file.
const SUPABASE_URL = 'https://rafwarhtybmljuflcaex.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_8sHgcVY8jFdrRfRreNJJHw_yDo7rR_2';

// Holidays are managed in Admin Settings (public.holidays table). This built-in list is
// used only if that table cannot be read, e.g. before its migration has been run.
const HOLIDAYS = {
  '2026-11-08': 'Diwali Laxmi Pujan',
  '2026-11-10': 'Diwali-Balipratipada',
  '2026-11-24': 'Prakash Gurpurab Sri Guru Nanak Dev',
  '2026-12-25': 'Christmas'
};

const WFO_REQUIRED_DAYS = 12;
// HR cycle for the WFO KPI: the 26th of the previous month to the 25th of the selected month.
const CYCLE_START_DAY = 26;
const CYCLE_END_DAY = CYCLE_START_DAY - 1;
const LEAVE_TYPES = ['Personal leave', 'Emergency leave', 'Paternity leave'];
const SELECTABLE_MODES = ['WFO', 'WFH'];
const DEFAULT_WORK_MODE = ''; // blank until the user chooses

const $ = (id) => document.getElementById(id);
let supabaseClient, currentUser, currentProfile, currentRole = 'user';
let currentRows = [], previousCycleRows = [], autoSaveTimer = null, sessionStarting = false, recoveryMode = false;
let calendarEditingIndex = -1, loadedMonth = null, adminDirectory = [];

// Use the browser's local calendar month (not UTC) so every user opens the current month.
const currentMonthKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};
const monthKey = () => $('month')?.value || currentMonthKey();
const dateKey = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const isAdminPage = document.body.dataset.page === 'admin';

function dayType(date) {
  const weekday = new Date(`${date}T12:00:00`).getDay();
  if (weekday === 0 || weekday === 6) return 'Weekend';
  if (HOLIDAYS[date]) return 'Holiday';
  return 'Working';
}
// A day is "workable" only if it is a normal weekday and not a leave day.
function isLeaveRow(row) {
  return row.day_type === 'Working' && LEAVE_TYPES.includes(row.day_status);
}
function isWorkableRow(row) {
  return row.day_type === 'Working' && !isLeaveRow(row);
}
// Weekends, holidays and leave days are always NA. Workable days are blank until the user picks WFO or WFH.
function effectiveMode(row) {
  if (!isWorkableRow(row)) return 'NA';
  return SELECTABLE_MODES.includes(row.work_mode) ? row.work_mode : DEFAULT_WORK_MODE;
}
function populateModeSelect(select, row) {
  select.replaceChildren();
  if (isWorkableRow(row)) {
    select.add(new Option('Select', ''));
    for (const value of SELECTABLE_MODES) select.add(new Option(value, value));
    select.disabled = false;
  } else {
    select.add(new Option('NA', 'NA'));
    select.disabled = true;
  }
  select.value = effectiveMode(row);
}
function rowClass(type) {
  if (type === 'Weekend') return 'weekend';
  if (type === 'Holiday') return 'holiday';
  if (['Personal leave', 'Emergency leave', 'Paternity leave'].includes(type)) return 'leave';
  return 'working';
}
function displayType(row) {
  if (row.day_type === 'Weekend') return 'Weekend';
  if (row.day_type === 'Holiday') return `Holiday - ${HOLIDAYS[row.work_date]}`;
  return ['Personal leave', 'Emergency leave', 'Paternity leave'].includes(row.day_status) ? row.day_status : 'Working';
}
function say(id, message) {
  const el = $(id);
  if (el) el.textContent = message;
}
function setSignedIn(on) {
  $('auth-panel')?.classList.toggle('hidden', on);
  $('app-panel')?.classList.toggle('hidden', !on);
  $('admin-page-panel')?.classList.toggle('hidden', !on || currentRole !== 'admin');
  const sessionArea = $('session-area');
  if (!sessionArea) return;
  sessionArea.replaceChildren();
  if (!on) return;
  menuAbort.abort();
  menuAbort = new AbortController();
  const wrapper = document.createElement('div');
  wrapper.className = 'user-menu';
  const toggle = document.createElement('button');
  toggle.className = 'user-menu-trigger';
  toggle.type = 'button';
  toggle.title = 'Account menu';
  toggle.setAttribute('aria-label', 'Account menu');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-8 8-8s8 3 8 8"/></svg>';
  const panel = document.createElement('div');
  panel.className = 'user-menu-panel hidden';
  if (currentRole === 'admin') {
    const link = document.createElement('a');
    link.href = 'admin.html';
    link.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/></svg><span>Admin Settings</span>';
    panel.append(link);
  }
  const logout = document.createElement('button');
  logout.type = 'button';
  logout.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 3H4v18h5M13 7l5 5-5 5M8 12h10"/></svg><span>Sign out</span>';
  logout.onclick = signOut;
  panel.append(logout);
  toggle.onclick = () => {
    const isOpen = panel.classList.toggle('hidden') === false;
    toggle.setAttribute('aria-expanded', String(isOpen));
  };
  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target)) {
      panel.classList.add('hidden');
      toggle.setAttribute('aria-expanded', 'false');
    }
  }, { signal: menuAbort.signal });
  wrapper.append(toggle, panel);
  sessionArea.append(wrapper);
}
let menuAbort = new AbortController();
async function init() {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || SUPABASE_URL.includes('YOUR_') || SUPABASE_PUBLISHABLE_KEY.includes('YOUR_')) {
    $('setup-warning')?.classList.remove('hidden');
    return;
  }
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  $('login-form')?.addEventListener('submit', login);
  $('forgot-password')?.addEventListener('click', requestPasswordReset);
  $('reset-password-form')?.addEventListener('submit', updatePassword);
  $('month')?.addEventListener('change', async () => {
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
      // Preserve edits in the previously displayed month before switching.
      await saveRows({ reload: false });
    }
    await loadMonth();
  });
  $('view-mode')?.addEventListener('change', renderView);
  $('day-editor-apply')?.addEventListener('click', applyDayEditor);
  $('day-editor-status')?.addEventListener('change', () => {
    const leave = LEAVE_TYPES.includes($('day-editor-status').value);
    $('day-editor-mode-wrap').classList.toggle('hidden', leave);
    if (!leave) $('day-editor-mode').value = '';
  });
  $('save-all')?.addEventListener('click', saveRows);
  $('export-own')?.addEventListener('click', exportOwn);
  $('invite-form')?.addEventListener('submit', inviteUser);
  $('export-form')?.addEventListener('submit', adminExport);
  $('export-all-users')?.addEventListener('change', updateExportPicker);
  $('export-picker-toggle')?.addEventListener('click', () => {
    const panel = $('export-picker-panel');
    const open = panel.classList.toggle('hidden') === false;
    $('export-picker-toggle').setAttribute('aria-expanded', String(open));
  });
  $('admin-view-load')?.addEventListener('click', viewUserTimesheet);
  $('admin-view-user')?.addEventListener('change', () => say('admin-view-message', ''));
  $('refresh-users')?.addEventListener('click', loadUsers);
  $('holiday-template')?.addEventListener('click', downloadHolidayTemplate);
  $('holiday-form')?.addEventListener('submit', importHolidays);
  $('holiday-year')?.addEventListener('input', () => { say('holiday-message', ''); renderHolidayList(); });

  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      recoveryMode = true;
      $('auth-panel')?.classList.add('hidden');
      $('app-panel')?.classList.add('hidden');
      $('admin-page-panel')?.classList.add('hidden');
      $('password-reset-panel')?.classList.remove('hidden');
      say('reset-message', 'Enter a new password for your account.');
      return;
    }
    if (session && !recoveryMode) startSession(session.user);
    else if (!session) {
      currentUser = null;
      currentProfile = null;
      currentRole = 'user';
      setSignedIn(false);
    }
  });
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session && !recoveryMode) await startSession(session.user);
}
async function login(event) {
  event.preventDefault();
  say('auth-message', 'Signing in…');
  const { error } = await supabaseClient.auth.signInWithPassword({
    email: $('email').value.trim(),
    password: $('password').value
  });
  say('auth-message', error ? error.message : 'Signed in. Loading your timesheet…');
}

async function requestPasswordReset() {
  const email = $('email')?.value.trim();
  if (!email) {
    say('auth-message', 'Enter your registered email address first.');
    $('email')?.focus();
    return;
  }
  say('auth-message', 'Sending password reset email…');
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
  say('auth-message', error
    ? `Could not send reset email: ${error.message}`
    : 'If an account exists for this email, a password reset link has been sent. Check your inbox and spam folder.');
}
async function updatePassword(event) {
  event.preventDefault();
  const password = $('new-password')?.value || '';
  const confirm = $('confirm-password')?.value || '';
  if (password.length < 10) {
    say('reset-message', 'Use a password with at least 10 characters.');
    return;
  }
  if (password !== confirm) {
    say('reset-message', 'The passwords do not match.');
    return;
  }
  say('reset-message', 'Updating password…');
  const { error } = await supabaseClient.auth.updateUser({ password });
  if (error) {
    say('reset-message', `Password update failed: ${error.message}`);
    return;
  }
  recoveryMode = false;
  await supabaseClient.auth.signOut();
  $('password-reset-panel')?.classList.add('hidden');
  $('auth-panel')?.classList.remove('hidden');
  $('reset-password-form')?.reset();
  say('auth-message', 'Your password has been updated. Please sign in with your new password.');
}

async function signOut() {
  await supabaseClient.auth.signOut();
  window.location.href = 'index.html';
}
async function startSession(user) {
  if (sessionStarting) return;
  sessionStarting = true;
  try {
    currentUser = user;
    const { data: profile, error } = await supabaseClient.from('profiles')
      .select('id,full_name,is_active').eq('id', user.id).single();
    if (error || !profile || !profile.is_active) {
      say('auth-message', 'Your account is not active. Contact an administrator.');
      await supabaseClient.auth.signOut();
      return;
    }
    currentProfile = profile;
    const { data: roleData, error: roleError } = await supabaseClient.rpc('current_user_role');
    if (roleError) {
      say('auth-message', 'Could not verify your account permissions.');
      await supabaseClient.auth.signOut();
      return;
    }
    currentRole = roleData || 'user';
    const holidayError = await loadHolidays();
    setSignedIn(true);

    if (isAdminPage && currentRole !== 'admin') {
      $('admin-denied')?.classList.remove('hidden');
      return;
    }

    const fullName = currentProfile.full_name || user.email?.split('@')[0] || 'User';
    $('welcome') && ($('welcome').textContent = `Hello, ${fullName}`);
    $('resource-name') && ($('resource-name').textContent = fullName);
    $('role-label') && ($('role-label').textContent = currentRole === 'admin' ? 'Administrator' : 'Personal timesheet');

    if (isAdminPage) {
      $('admin-page-title').textContent = 'Admin Settings';
      $('admin-page-user').textContent = `Signed in as ${fullName}`;
      $('admin-month').value = currentMonthKey();
      $('admin-view-month').value = $('admin-month').value;
      $('app-panel')?.classList.add('hidden');
      $('admin-page-panel')?.classList.remove('hidden');
      $('holiday-year').value = new Date().getFullYear();
      renderHolidayList();
      if (holidayError) say('holiday-message', `Could not load holidays: ${holidayError.message}. Run the holidays migration in Supabase.`);
      await loadUsers();
    } else {
      // Always start each signed-in user's timesheet on the current month.
      $('month').value = currentMonthKey();
      await loadMonth();
      if (holidayError) say('save-message', 'Could not load the holiday list; showing the built-in 2026 holidays.');
    }
  } finally {
    sessionStarting = false;
  }
}
function buildDates(month) {
  const [year, monthNumber] = month.split('-').map(Number);
  const totalDays = new Date(year, monthNumber, 0).getDate();
  return Array.from({ length: totalDays }, (_, index) => {
    const date = dateKey(year, monthNumber - 1, index + 1);
    const dayTypeValue = dayType(date);
    return {
      work_date: date,
      day_name: new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short' }),
      day_type: dayTypeValue,
      day_status: 'Working',
      work_mode: DEFAULT_WORK_MODE,
      task: '',
      hours: 0
    };
  });
}
function previousMonthKey(month) {
  const [year, monthNumber] = month.split('-').map(Number);
  return monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, '0')}`;
}
function mergeRow(dateRow, existing) {
  const merged = {
    ...dateRow,
    ...(existing || {}),
    day_status: dateRow.day_type === 'Working' && LEAVE_TYPES.includes(existing?.day_status) ? existing.day_status : 'Working',
    task: existing ? (existing.task || '') : dateRow.task,
    hours: existing?.hours ?? 0
  };
  merged.work_mode = effectiveMode(merged);
  return merged;
}
// Days counted for WFO: the end of the previous month plus this month up to the 25th.
function cycleRows() {
  return [...previousCycleRows, ...currentRows.filter(row => Number(row.work_date.slice(-2)) <= CYCLE_END_DAY)];
}
async function loadMonth() {
  if (!currentUser || !$('month')) return;
  const month = monthKey();
  const dates = buildDates(month);
  const previousDates = buildDates(previousMonthKey(month))
    .filter(row => Number(row.work_date.slice(-2)) >= CYCLE_START_DAY);
  const { data, error } = await supabaseClient.from('timesheets')
    .select('id,user_id,work_date,task,hours,day_status,work_mode')
    .eq('user_id', currentUser.id)
    .gte('work_date', previousDates[0].work_date)
    .lte('work_date', dates[dates.length - 1].work_date)
    .order('work_date');
  if (error) {
    say('save-message', `Could not load timesheet: ${error.message}`);
    return;
  }
  // Ignore a slow response if another month was selected in the meantime.
  if (month !== monthKey()) return;
  const saved = new Map((data || []).map(row => [row.work_date, row]));
  previousCycleRows = previousDates.map(row => mergeRow(row, saved.get(row.work_date)));
  currentRows = dates.map(row => mergeRow(row, saved.get(row.work_date)));
  loadedMonth = monthKey();
  renderRows();
}
function renderRows() {
  const body = $('entries');
  if (!body) return;
  body.replaceChildren();
  currentRows.forEach((row, index) => {
    const tr = document.createElement('tr');
    tr.className = rowClass(row.day_type === 'Working' ? row.day_status : row.day_type);

    const dateCell = document.createElement('td');
    dateCell.textContent = new Date(`${row.work_date}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const dayCell = document.createElement('td');
    dayCell.textContent = row.day_name;
    const typeCell = document.createElement('td');

    if (row.day_type === 'Working') {
      const status = document.createElement('select');
      status.setAttribute('aria-label', `Day status for ${row.work_date}`);
      for (const value of ['Working', 'Personal leave', 'Emergency leave', 'Paternity leave']) status.add(new Option(value, value));
      status.value = row.day_status;
      status.addEventListener('change', () => {
        currentRows[index].day_status = status.value;
        // Leave days become NA; returning to Working restores the default mode.
        currentRows[index].work_mode = isLeaveRow(currentRows[index]) ? 'NA' : DEFAULT_WORK_MODE;
        tr.className = rowClass(status.value);
        populateModeSelect(modeSelect, currentRows[index]);
        updateKPIs();
        scheduleAutoSave();
      });
      typeCell.append(status);
    } else {
      typeCell.textContent = displayType(row);
    }

    const modeCell = document.createElement('td');
    const modeSelect = document.createElement('select');
    modeSelect.setAttribute('aria-label', `Work mode for ${row.work_date}`);
    populateModeSelect(modeSelect, row);
    modeSelect.addEventListener('change', () => {
      currentRows[index].work_mode = modeSelect.value;
      updateKPIs();
      scheduleAutoSave();
    });
    modeCell.append(modeSelect);

    const taskCell = document.createElement('td');
    const taskInput = document.createElement('input');
    taskInput.maxLength = 1000;
    taskInput.value = row.task || '';
    taskInput.placeholder = 'Enter task description';
    taskInput.addEventListener('input', () => {
      currentRows[index].task = taskInput.value;
      scheduleAutoSave();
    });
    taskCell.append(taskInput);

    const hoursCell = document.createElement('td');
    const hoursInput = document.createElement('input');
    hoursInput.type = 'number';
    hoursInput.min = '0';
    hoursInput.max = '24';
    hoursInput.step = '0.25';
    hoursInput.value = String(row.hours ?? 0);
    hoursInput.placeholder = '0';
    hoursInput.addEventListener('input', () => {
      currentRows[index].hours = hoursInput.value;
      updateKPIs();
      scheduleAutoSave();
    });
    hoursCell.append(hoursInput);
    tr.append(dateCell, dayCell, typeCell, modeCell, taskCell, hoursCell);
    body.append(tr);
  });
  updateKPIs();
  renderView();
}
function updateKPIs() {
  const total = currentRows.reduce((sum, row) => sum + (Number(row.hours) || 0), 0);
  const [year, monthNumber] = monthKey().split('-').map(Number);
  const totalDays = new Date(year, monthNumber, 0).getDate();
  // Scheduled working days exclude only Saturdays, Sundays and public holidays.
  // Leave is reported separately and does not reduce the monthly hours target.
  const workingDays = currentRows.filter(row => row.day_type === 'Working').length;
  const monthlyTarget = workingDays * 8;
  const holidays = currentRows.filter(row => row.day_type === 'Holiday');
  const leaveDays = currentRows.filter(row => row.day_type === 'Working' && ['Personal leave', 'Emergency leave', 'Paternity leave'].includes(row.day_status)).length;
  $('total-hours').textContent = `${formatHours(total)} / ${monthlyTarget}`;
  $('hours-target-note').textContent = `Target: ${workingDays} working days × 8 hours`;
  $('holiday-count').textContent = String(holidays.length);
  $('holiday-dates').textContent = holidays.map(row => {
    const date = new Date(`${row.work_date}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    return `${date} - ${HOLIDAYS[row.work_date]}`;
  }).join(', ') || 'No holidays';
  $('working-days').textContent = `${workingDays} / ${totalDays}`;
  $('leave-count').textContent = String(leaveDays);
  // WFO KPI follows the HR cycle (26th to 25th): required = 12 minus leave days minus
  // weekday holidays in the cycle (never below 0); actual = days marked WFO in the cycle.
  const cycle = cycleRows();
  const cycleLeave = cycle.filter(isLeaveRow).length;
  const cycleHolidays = cycle.filter(row => row.day_type === 'Holiday').length;
  const wfoRequired = Math.max(0, WFO_REQUIRED_DAYS - cycleLeave - cycleHolidays);
  const wfoActual = cycle.filter(row => effectiveMode(row) === 'WFO').length;
  if ($('wfo-days') && cycle.length) {
    const shortDate = value => new Date(`${value}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    $('wfo-days').textContent = `${wfoActual} / ${wfoRequired}`;
    $('wfo-note').textContent = `${shortDate(cycle[0].work_date)} – ${shortDate(cycle[cycle.length - 1].work_date)}: ${WFO_REQUIRED_DAYS} − ${cycleLeave} leave − ${cycleHolidays} holiday`;
  }
  const leaveCategories = ['Personal leave', 'Emergency leave', 'Paternity leave'];
  $('leave-types').textContent = leaveCategories.map(type => {
    const dates = currentRows.filter(row => row.day_type === 'Working' && row.day_status === type).map(row => Number(row.work_date.slice(-2)));
    return dates.length ? `${type} – ${dates.join(', ')}` : '';
  }).filter(Boolean).join('; ') || 'No leaves';
  if ($('resource-name')) $('resource-name').textContent = currentProfile?.full_name || currentUser?.email?.split('@')[0] || 'User';
}
function formatHours(value) {
  return Number(value.toFixed(2)).toString();
}
function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  say('save-message', 'Unsaved changes — saving automatically…');
  autoSaveTimer = setTimeout(saveRows, 1200);
}
async function saveRows({ reload = true } = {}) {
  if (!currentUser) return;
  clearTimeout(autoSaveTimer);
  const payload = currentRows.map(row => ({
    user_id: currentUser.id,
    work_date: row.work_date,
    task: (row.task || '').trim(),
    hours: row.hours === '' || row.hours == null ? 0 : Number(row.hours),
    day_status: row.day_type === 'Working' ? row.day_status : 'Working',
    work_mode: effectiveMode(row)
  }));
  if (payload.some(row => (!Number.isFinite(row.hours) || row.hours < 0 || row.hours > 24))) {
    say('save-message', 'Hours must be between 0 and 24.');
    return;
  }
  const { error } = await supabaseClient.from('timesheets').upsert(payload, { onConflict: 'user_id,work_date' });
  say('save-message', error ? `Save failed: ${error.message}` : 'All entries saved successfully.');
  if (!error && reload && loadedMonth === monthKey()) await loadMonth();
  return !error;
}
function addRowsToWorksheet(workbook, rows, sheetName = 'Timesheet', fallbackResourceName = currentProfile?.full_name || currentUser?.email?.split('@')[0] || 'User') {
  const worksheet = workbook.addWorksheet(sheetName);
  worksheet.columns = [
    { header: 'Date', key: 'date', width: 16 },
    { header: 'Resource', key: 'resource', width: 20 },
    { header: 'Task', key: 'task', width: 58 },
    { header: 'Hour', key: 'hours', width: 12 }
  ];
  worksheet.getRow(1).height = 24;
  const cellBorder = {
    top: { style: 'thin', color: { argb: 'FF9AA9BA' } },
    bottom: { style: 'thin', color: { argb: 'FF9AA9BA' } },
    left: { style: 'thin', color: { argb: 'FF9AA9BA' } },
    right: { style: 'thin', color: { argb: 'FF9AA9BA' } }
  };
  const columnAlignment = ['left', 'center', 'left', 'center'];
  worksheet.getRow(1).eachCell((cell, columnNumber) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102B50' } };
    cell.alignment = { vertical: 'middle', horizontal: columnAlignment[columnNumber - 1], wrapText: true };
    cell.border = cellBorder;
  });

  let totalHours = 0;
  rows.forEach(row => {
    const type = row.day_type || dayType(row.work_date);
    const holidayName = HOLIDAYS[row.work_date];
    const leaveType = ['Personal leave', 'Emergency leave', 'Paternity leave'].includes(row.day_status) ? row.day_status : '';
    const taskText = type === 'Holiday' ? (row.task ? `${row.task} (Holiday - ${holidayName})` : `Holiday - ${holidayName}`) : type === 'Weekend' ? (row.task || 'Weekend') : leaveType ? (row.task ? `${row.task} (${leaveType})` : leaveType) : (row.task || '');
    const excelRow = worksheet.addRow({
      date: new Date(`${row.work_date}T12:00:00`),
      resource: row.resource || fallbackResourceName,
      task: taskText,
      hours: row.hours === '' || row.hours == null ? 0 : Number(row.hours)
    });
    excelRow.getCell(1).numFmt = 'dd-mmm-yyyy';
    excelRow.getCell(4).numFmt = '0.00';
    totalHours += Number(row.hours) || 0;
    const fill = type === 'Weekend' ? 'FFEAF0F7' : type === 'Holiday' ? 'FFFFF0C2' : ['Personal leave', 'Emergency leave', 'Paternity leave'].includes(row.day_status) ? 'FFFBE5E7' : 'FFFFFFFF';
    excelRow.eachCell((cell, columnNumber) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      cell.alignment = { vertical: 'top', horizontal: columnAlignment[columnNumber - 1], wrapText: true };
      cell.border = cellBorder;
    });
  });

  const totalRow = worksheet.addRow({ date: '', resource: '', task: 'TOTAL HOURS', hours: totalHours });
  const totalRowNumber = totalRow.number;
  worksheet.mergeCells(`A${totalRowNumber}:C${totalRowNumber}`);
  worksheet.getCell(`A${totalRowNumber}`).value = 'TOTAL HOURS';
  worksheet.getCell(`D${totalRowNumber}`).value = totalHours;
  worksheet.getCell(`D${totalRowNumber}`).numFmt = '0.00';
  for (let column = 1; column <= 4; column++) {
    const cell = totalRow.getCell(column);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102B50' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: column === 4 ? 'center' : 'left' };
    cell.border = cellBorder;
  }
  totalRow.height = 22;
  worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  worksheet.autoFilter = { from: 'A1', to: `D${Math.max(1, rows.length + 1)}` };
  return worksheet;
}

function downloadWorkbook(workbook, filename) {
  return workbook.xlsx.writeBuffer().then(buffer => {
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  });
}

function exportRowsToExcel(rows, filename, sheetName = 'Timesheet', fallbackResourceName = currentProfile?.full_name || currentUser?.email?.split('@')[0] || 'User') {
  const workbook = new ExcelJS.Workbook();
  addRowsToWorksheet(workbook, rows, sheetName, fallbackResourceName);
  return downloadWorkbook(workbook, filename);
}

function exportAllUsersToExcel(rows, users, filename) {
  const workbook = new ExcelJS.Workbook();
  const grouped = new Map();
  (users || []).forEach(user => grouped.set(user.id, { name: user.full_name || 'User', rows: [] }));
  rows.forEach(row => {
    const key = row.user_id || row.resource || 'unknown';
    if (!grouped.has(key)) grouped.set(key, { name: row.resource || 'User', rows: [] });
    grouped.get(key).rows.push(row);
  });

  const usedNames = new Set();
  for (const [key, group] of grouped.entries()) {
    let baseName = String(group.name || 'User').replace(/[\\/*?:\[\]]/g, ' ').trim().slice(0, 31) || 'User';
    let sheetName = baseName;
    let suffix = 2;
    while (usedNames.has(sheetName.toLowerCase())) {
      const ending = ` (${suffix++})`;
      sheetName = `${baseName.slice(0, 31 - ending.length)}${ending}`;
    }
    usedNames.add(sheetName.toLowerCase());
    const userRows = group.rows.map(row => ({ ...row, day_type: row.day_type || dayType(row.work_date) }));
    addRowsToWorksheet(workbook, userRows, sheetName, group.name);
  }

  if (!workbook.worksheets.length) addRowsToWorksheet(workbook, [], 'Timesheet');
  return downloadWorkbook(workbook, filename);
}

async function exportOwn() {
  const resourceName = currentProfile?.full_name || currentUser?.email?.split('@')[0] || 'User';
  const safeName = resourceName.replace(/[^a-z0-9_-]+/gi, '_');
  const filename = `Timesheet_${safeName}_${monthKey()}.xlsx`;
  await exportRowsToExcel(currentRows, filename, 'Timesheet', resourceName);
}
async function inviteUser(event) {
  event.preventDefault();
  say('invite-message', 'Sending invitation…');
  const { data, error } = await supabaseClient.functions.invoke('admin-invite', {
    body: { email: $('invite-email').value.trim(), full_name: $('invite-name').value.trim() }
  });
  say('invite-message', error ? `Invitation failed: ${error.message}` : (data?.message || 'Invitation sent.'));
  if (!error) {
    $('invite-form').reset();
    await loadUsers();
  }
}
async function adminExport(event) {
  event.preventDefault();
  const allUsers = $('export-all-users')?.checked === true;
  const selectedIds = [...document.querySelectorAll('#export-user-list input[name="export-user"]:checked')].map(input => input.value);
  if (!allUsers && !selectedIds.length) {
    say('export-message', 'Select All users or at least one user.');
    return;
  }
  say('export-message', 'Preparing secure export…');
  const { data, error } = await supabaseClient.functions.invoke('admin-export', {
    body: { month: $('admin-month').value, user_ids: allUsers ? 'all' : selectedIds }
  });
  if (error) {
    say('export-message', `Export failed: ${error.message}`);
    return;
  }
  const rows = (data?.rows || []).map(row => ({ ...row, day_type: dayType(row.work_date), day_status: row.day_status || 'Working' }));
  const users = data?.users || [];
  if (!users.length) {
    say('export-message', 'No users found for this selection.');
    return;
  }
  const selectionLabel = allUsers ? 'AllUsers' : (users.length === 1 ? 'SelectedUser' : 'SelectedUsers');
  await exportAllUsersToExcel(rows, users, `Timesheets_${$('admin-month').value}_${selectionLabel}.xlsx`);
  say('export-message', `Downloaded ${users.length} user worksheet${users.length === 1 ? '' : 's'}.`);
}
async function loadUsers() {
  if (currentRole !== 'admin') return;
  const { data, error } = await supabaseClient.from('admin_user_directory')
    .select('id,full_name,email,is_active,role').order('full_name');
  if (error) {
    say('invite-message', `Could not load users: ${error.message}`);
    return;
  }
  adminDirectory = data || [];
  const viewPicker = $('admin-view-user');
  if (viewPicker) {
    const oldValue = viewPicker.value;
    viewPicker.replaceChildren(new Option('Select user', ''));
    for (const user of adminDirectory) viewPicker.add(new Option(user.full_name || user.email || 'User', user.id));
    viewPicker.value = oldValue;
  }
  const picker = $('export-user-list');
  if (picker) picker.replaceChildren();
  const body = $('users-list');
  if (!body) return;
  body.replaceChildren();
  for (const user of data || []) {
    if (picker) {
      const label = document.createElement('label');
      label.className = 'export-check-row';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'export-user';
      checkbox.value = user.id;
      checkbox.checked = false;
      checkbox.disabled = false;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) $('export-all-users').checked = false;
        updateExportPicker();
      });
      const name = document.createElement('span');
      name.textContent = user.full_name || user.email || 'User';
      label.append(checkbox, name);
      picker.append(label);
    }
    const tr = document.createElement('tr');
    for (const value of [user.full_name, user.email, user.role, user.is_active ? 'Active' : 'Disabled']) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    const actions = document.createElement('td');
    const statusButton = document.createElement('button');
    statusButton.className = 'secondary';
    statusButton.textContent = user.is_active ? 'Deactivate' : 'Reactivate';
    statusButton.disabled = user.id === currentUser.id && !user.is_active;
    statusButton.onclick = () => toggleUser(user.id, !user.is_active);
    actions.append(statusButton);
    const roleButton = document.createElement('button');
    roleButton.className = 'secondary';
    roleButton.style.marginLeft = '6px';
    roleButton.textContent = user.role === 'admin' ? 'Make user' : 'Make admin';
    roleButton.onclick = () => changeRole(user.id, user.role === 'admin' ? 'user' : 'admin');
    actions.append(roleButton);
    const removeButton = document.createElement('button');
    removeButton.className = 'danger';
    removeButton.style.marginLeft = '6px';
    removeButton.textContent = 'Remove user';
    removeButton.disabled = user.id === currentUser.id;
    removeButton.title = user.id === currentUser.id ? 'You cannot remove your own account' : 'Permanently remove this user and their timesheet data';
    removeButton.onclick = () => removeUser(user.id, user.full_name || user.email || 'this user');
    actions.append(removeButton);
    tr.append(actions);
    body.append(tr);
  }
  updateExportPicker();
}
async function toggleUser(userId, isActive) {
  if (!confirm(`${isActive ? 'Reactivate' : 'Deactivate'} this account?`)) return;
  const { data, error } = await supabaseClient.functions.invoke('admin-set-user-status', { body: { user_id: userId, is_active: isActive } });
  if (error) { say('invite-message', error.message); return; }
  say('invite-message', data?.message || 'Account status updated.');
  await loadUsers();
}
async function changeRole(userId, role) {
  if (!confirm(`Change this account role to ${role}?`)) return;
  const { data, error } = await supabaseClient.functions.invoke('admin-set-role', { body: { user_id: userId, role } });
  say('invite-message', error ? error.message : (data?.message || 'Role updated.'));
  if (!error) await loadUsers();
}

async function removeUser(userId, userLabel) {
  const confirmed = confirm(`Permanently remove ${userLabel}? This deletes the account and its saved timesheet records. This action cannot be undone.`);
  if (!confirmed) return;
  say('invite-message', `Removing ${userLabel}…`);
  const { data, error } = await supabaseClient.functions.invoke('admin-delete-user', { body: { user_id: userId } });
  if (error) {
    // FunctionsFetchError means the browser could not reach the deployed function
    // (commonly an undeployed function or a failed CORS preflight).
    const detail = error.context?.message || error.message || 'Unknown network error';
    const guidance = error.name === 'FunctionsFetchError'
      ? ' The admin-delete-user Edge Function may not be deployed, or its CORS preflight was rejected. Deploy it with: supabase functions deploy admin-delete-user'
      : '';
    say('invite-message', `Could not remove user: ${detail}.${guidance}`);
    console.error('admin-delete-user invocation failed', { name: error.name, message: error.message, context: error.context });
    return;
  }
  if (data?.error) {
    say('invite-message', `Could not remove user: ${data.error}`);
    return;
  }
  say('invite-message', data?.message || 'User permanently removed.');
  await loadUsers();
}


async function loadHolidays() {
  const { data, error } = await supabaseClient.from('holidays').select('holiday_date,name').order('holiday_date');
  if (error) return error;
  for (const date of Object.keys(HOLIDAYS)) delete HOLIDAYS[date];
  for (const row of data || []) HOLIDAYS[row.holiday_date] = row.name;
  return null;
}
function selectedHolidayYear() {
  const year = Number($('holiday-year').value);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
}
function holidaysForYear(year) {
  return Object.keys(HOLIDAYS).filter(date => date.startsWith(`${year}-`)).sort()
    .map(date => ({ holiday_date: date, name: HOLIDAYS[date] }));
}
function renderHolidayList() {
  const body = $('holiday-list');
  if (!body) return;
  body.replaceChildren();
  const rows = holidaysForYear(selectedHolidayYear());
  for (const row of rows) {
    const date = new Date(`${row.holiday_date}T12:00:00`);
    const tr = document.createElement('tr');
    for (const value of [date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), date.toLocaleDateString('en-IN', { weekday: 'short' }), row.name]) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    body.append(tr);
  }
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 3;
    td.textContent = 'No holidays saved for this year.';
    tr.append(td);
    body.append(tr);
  }
}
// The template is pre-filled with the year's saved holidays so it can be edited and re-imported.
async function downloadHolidayTemplate() {
  const year = selectedHolidayYear();
  if (!year) { say('holiday-message', 'Enter a year between 2000 and 2100.'); return; }
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Holidays');
  sheet.columns = [{ header: 'Date', key: 'date', width: 18 }, { header: 'Holiday Name', key: 'name', width: 50 }];
  sheet.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF102B50' } };
  });
  sheet.getColumn(1).numFmt = 'dd-mmm-yyyy';
  // Midnight UTC keeps the calendar date unchanged inside Excel in every time zone.
  for (const row of holidaysForYear(year)) sheet.addRow({ date: new Date(`${row.holiday_date}T00:00:00Z`), name: row.name });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const help = workbook.addWorksheet('Instructions');
  help.getColumn(1).width = 90;
  help.addRows([
    [`Holiday list for ${year}`],
    ['Fill the Holidays sheet: one holiday per row. Keep the header row.'],
    [`Date: DD-MM-YYYY, for example 26-01-${year}. All dates must be in ${year}.`],
    ['Holiday Name: up to 100 characters.'],
    ['Importing REPLACES all saved holidays for this year with the rows in the file.']
  ]);
  await downloadWorkbook(workbook, `Holidays_${year}.xlsx`);
}
// Accepts Excel date cells, DD-MM-YYYY, DD/MM/YYYY, DD-Mon-YYYY and YYYY-MM-DD text.
function parseHolidayDate(value) {
  if (value && typeof value === 'object' && 'result' in value) value = value.result;
  if (Object.prototype.toString.call(value) === '[object Date]') return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value ?? '').trim();
  let year, month, day, match;
  if ((match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, year, month, day] = match;
  else if ((match = text.match(/^(\d{1,2})[-\/ ](\d{1,2}|[A-Za-z]{3,9})[-\/ ](\d{4})$/))) {
    [, day, month, year] = match;
    if (/[A-Za-z]/.test(month)) month = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(month.slice(0, 3).toLowerCase()) + 1;
  } else return null;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return null;
  return date.toISOString().slice(0, 10);
}
function readHolidaySheet(workbook, year) {
  const sheet = workbook.getWorksheet('Holidays');
  const header = column => String(sheet?.getRow(1).getCell(column).text || '').trim().toLowerCase();
  if (header(1) !== 'date' || header(2) !== 'holiday name') {
    return { rows: [], errors: ['Use the downloaded template (sheet "Holidays" with columns Date and Holiday Name).'] };
  }
  const rows = [], errors = [], seen = new Set();
  sheet.eachRow((excelRow, number) => {
    if (number === 1) return;
    const value = excelRow.getCell(1).value;
    const name = String(excelRow.getCell(2).text || '').trim();
    if ((value == null || value === '') && !name) return;
    const date = parseHolidayDate(value);
    if (!date) errors.push(`Row ${number}: invalid or missing date.`);
    else if (!date.startsWith(`${year}-`)) errors.push(`Row ${number}: date is not in ${year}.`);
    else if (seen.has(date)) errors.push(`Row ${number}: duplicate date.`);
    else if (!name || name.length > 100) errors.push(`Row ${number}: holiday name must be 1–100 characters.`);
    else { seen.add(date); rows.push({ holiday_date: date, name }); }
  });
  if (!rows.length && !errors.length) errors.push('The file has no holidays.');
  return { rows, errors };
}
async function importHolidays(event) {
  event.preventDefault();
  if (currentRole !== 'admin') return;
  const year = selectedHolidayYear();
  const file = $('holiday-file').files[0];
  if (!year || !file) { say('holiday-message', 'Choose a year and the filled template file.'); return; }
  say('holiday-message', 'Reading file…');
  let parsed;
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    parsed = readHolidaySheet(workbook, year);
  } catch (error) {
    say('holiday-message', 'Could not read the file. Upload the .xlsx template.');
    return;
  }
  if (parsed.errors.length) {
    const more = parsed.errors.length > 5 ? ` (+${parsed.errors.length - 5} more)` : '';
    say('holiday-message', `Nothing imported. ${parsed.errors.slice(0, 5).join(' ')}${more}`);
    return;
  }
  if (!confirm(`Replace the ${holidaysForYear(year).length} saved holiday(s) for ${year} with ${parsed.rows.length} from this file?`)) {
    say('holiday-message', 'Import cancelled.');
    return;
  }
  const { error } = await supabaseClient.rpc('replace_holidays', { p_year: year, p_holidays: parsed.rows });
  if (error) { say('holiday-message', `Import failed: ${error.message}`); return; }
  const loadError = await loadHolidays();
  renderHolidayList();
  $('holiday-file').value = '';
  say('holiday-message', loadError ? 'Imported. Refresh the page to see the list.' : `Imported ${parsed.rows.length} holiday(s) for ${year}.`);
}

function renderView() {
  if (!$('view-mode')) return;
  const calendar = $('view-mode').value === 'calendar';
  $('table-view')?.classList.toggle('hidden', calendar);
  $('calendar-view')?.classList.toggle('hidden', !calendar);
  if (calendar) renderCalendar();
}
function renderCalendar() {
  const grid = $('calendar-grid');
  if (!grid || !currentRows.length) return;
  grid.replaceChildren();
  const leading = new Date(`${currentRows[0].work_date}T12:00:00`).getDay();
  for (let n = 0; n < leading; n++) {
    const blank = document.createElement('span');
    blank.className = 'calendar-empty';
    grid.append(blank);
  }
  currentRows.forEach((row, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `calendar-day ${rowClass(row.day_type === 'Working' ? row.day_status : row.day_type)}`;
    const date = document.createElement('span');
    date.className = 'calendar-date';
    date.textContent = String(Number(row.work_date.slice(-2)));
    const code = document.createElement('span');
    code.className = 'calendar-code';
    code.textContent = row.day_type === 'Weekend' ? 'WE' : row.day_type === 'Holiday' ? 'H' : row.day_status === 'Personal leave' ? 'PL' : row.day_status === 'Emergency leave' ? 'EL' : row.day_status === 'Paternity leave' ? 'PT' : effectiveMode(row);
    const hours = document.createElement('span');
    hours.className = 'calendar-hours';
    hours.textContent = `${Number(row.hours) || 0}h`;
    button.append(date, code, hours);
    button.setAttribute('aria-label', `${row.work_date}: ${displayType(row)}, ${hours.textContent}. Edit day`);
    button.onclick = () => openDayEditor(index);
    grid.append(button);
  });
}
function openDayEditor(index) {
  const row = currentRows[index];
  if (!row) return;
  calendarEditingIndex = index;
  $('day-editor-title').textContent = new Date(`${row.work_date}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });
  $('day-editor-kind').textContent = displayType(row);
  $('day-editor-status-wrap').classList.toggle('hidden', row.day_type !== 'Working');
  $('day-editor-status').value = row.day_status;
  $('day-editor-mode-wrap').classList.toggle('hidden', !isWorkableRow(row));
  $('day-editor-mode').value = effectiveMode(row);
  $('day-editor-task').value = row.task || '';
  $('day-editor-hours').value = String(row.hours ?? 0);
  $('day-editor').showModal();
}
function applyDayEditor() {
  if (calendarEditingIndex < 0) return;
  const hours = Number($('day-editor-hours').value || 0);
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
    $('day-editor-hours').setCustomValidity('Hours must be between 0 and 24.');
    $('day-editor-hours').reportValidity();
    $('day-editor-hours').setCustomValidity('');
    return;
  }
  const row = currentRows[calendarEditingIndex];
  row.task = $('day-editor-task').value;
  row.hours = hours;
  if (row.day_type === 'Working') {
    row.day_status = $('day-editor-status').value;
    row.work_mode = isLeaveRow(row) ? 'NA' : ($('day-editor-mode').value || DEFAULT_WORK_MODE);
  }
  $('day-editor').close();
  renderRows();
  scheduleAutoSave();
}
function updateExportPicker() {
  if (!$('export-all-users')) return;
  const all = $('export-all-users').checked;
  const checks = [...document.querySelectorAll('#export-user-list input[name="export-user"]')];
  if (all) checks.forEach(input => { input.checked = false; });
  const names = checks.filter(input => input.checked).map(input => adminDirectory.find(user => user.id === input.value)?.full_name || 'User');
  const label = all ? 'All users' : names.length ? `${names.length} user${names.length === 1 ? '' : 's'} selected` : 'Select users';
  $('export-picker-label').textContent = label;
  $('export-picker-summary').textContent = all ? 'All users selected — one worksheet per user.' : names.length ? `${names.join(', ')} — one worksheet per selected user.` : 'Select at least one user.';
}
async function viewUserTimesheet() {
  if (currentRole !== 'admin') return;
  const userId = $('admin-view-user').value;
  const month = $('admin-view-month').value;
  if (!userId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    say('admin-view-message', 'Select a user and month first.');
    return;
  }
  say('admin-view-message', 'Loading selected user timesheet…');
  $('admin-view-results').classList.add('hidden');
  const { data, error } = await supabaseClient.functions.invoke('admin-export', { body: { month, user_ids: [userId] } });
  if (error || !data?.users?.some(user => user.id === userId)) {
    say('admin-view-message', error ? `Unable to load timesheet: ${error.message}` : 'Unable to find the selected user.');
    return;
  }
  const user = data.users.find(user => user.id === userId);
  const rowsByDate = new Map((data.rows || []).filter(row => row.user_id === userId).map(row => [row.work_date, row]));
  const rows = buildDates(month).map(row => {
    const merged = { ...row, ...(rowsByDate.get(row.work_date) || {}) };
    merged.work_mode = effectiveMode(merged);
    return merged;
  });
  $('admin-view-name').textContent = user.full_name;
  $('admin-view-total').textContent = `Total: ${formatHours(rows.reduce((sum, row) => sum + (Number(row.hours) || 0), 0))} hours`;
  const tbody = $('admin-view-entries');
  tbody.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.className = rowClass(row.day_type === 'Working' ? row.day_status : row.day_type);
    const fields = [new Date(`${row.work_date}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), row.day_name, displayType(row), row.work_mode || '—', row.task || '', String(row.hours ?? 0)];
    for (const field of fields) { const td = document.createElement('td'); td.textContent = field; tr.append(td); }
    tbody.append(tr);
  }
  $('admin-view-results').classList.remove('hidden');
  say('admin-view-message', `Viewing ${user.full_name}'s timesheet (read-only).`);
}

init();
