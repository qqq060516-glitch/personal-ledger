"use strict";

const STORAGE_KEY = "personal-ledger.entries.v1";
const BACKUP_SNAPSHOT_KEY = "personal-ledger.replacement-backup.v1";
const BACKUP_FORMAT = "my-ledger-backup";
const BACKUP_VERSION = 1;
const validTypes = new Set(["income", "expense"]);

const form = document.querySelector("#entry-form");
const typeInput = document.querySelector("#entry-type");
const amountInput = document.querySelector("#entry-amount");
const dateInput = document.querySelector("#entry-date");
const categoryInput = document.querySelector("#entry-category");
const noteInput = document.querySelector("#entry-note");
const formMessage = document.querySelector("#form-message");
const storageMessage = document.querySelector("#storage-message");
const incomeTotal = document.querySelector("#total-income");
const expenseTotal = document.querySelector("#total-expense");
const balanceTotal = document.querySelector("#total-balance");
const entryList = document.querySelector("#entry-list");
const emptyState = document.querySelector("#empty-state");
const exportButton = document.querySelector("#export-button");
const selectBackupButton = document.querySelector("#select-backup-button");
const backupFileInput = document.querySelector("#backup-file");
const backupMessage = document.querySelector("#backup-message");
const importReview = document.querySelector("#import-review");
const importSummary = document.querySelector("#import-summary");
const mergeButton = document.querySelector("#merge-button");
const replaceButton = document.querySelector("#replace-button");

const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

let entries = [];
let storageReady = false;
let latestCreatedAt = 0;
let pendingImport = null;

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateStoredEntries(value, { allowDuplicateIds = false } = {}) {
  if (!Array.isArray(value)) {
    throw new TypeError("账本数据不是记录列表");
  }

  const seenIds = new Set();
  for (const entry of value) {
    if (
      entry === null ||
      typeof entry !== "object" ||
      typeof entry.id !== "string" ||
      entry.id.length === 0 ||
      (!allowDuplicateIds && seenIds.has(entry.id)) ||
      !validTypes.has(entry.type) ||
      typeof entry.amount !== "number" ||
      !Number.isFinite(entry.amount) ||
      entry.amount <= 0 ||
      typeof entry.date !== "string" ||
      !isValidDate(entry.date) ||
      typeof entry.category !== "string" ||
      entry.category.trim().length === 0 ||
      typeof entry.note !== "string" ||
      typeof entry.createdAt !== "number" ||
      !Number.isFinite(entry.createdAt)
    ) {
      throw new TypeError("账本数据包含无法识别的记录");
    }

    seenIds.add(entry.id);
  }

  return value;
}

function showStorageError(message) {
  storageMessage.textContent = message;
  storageMessage.hidden = false;
}

function clearStorageError() {
  storageMessage.textContent = "";
  storageMessage.hidden = true;
}

function setFormEnabled(enabled) {
  for (const control of form.querySelectorAll("input, select, textarea, button")) {
    control.disabled = !enabled;
  }
}

function setBackupEnabled(enabled) {
  exportButton.disabled = !enabled;
  selectBackupButton.disabled = !enabled;
  backupFileInput.disabled = !enabled;
  mergeButton.disabled = !enabled || !pendingImport;
  replaceButton.disabled = !enabled || !pendingImport;
}

function setBackupMessage(message, kind = "") {
  backupMessage.textContent = message;
  backupMessage.classList.toggle("backup-message--error", kind === "error");
  backupMessage.classList.toggle("backup-message--success", kind === "success");
}

function renderUnavailable() {
  incomeTotal.textContent = "—";
  expenseTotal.textContent = "—";
  balanceTotal.textContent = "—";
  entryList.replaceChildren();
  emptyState.textContent = "暂时无法读取账本内容，请查看上方提示并重新加载页面。";
  emptyState.hidden = false;
}

function formatDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function makeEntryCard(entry) {
  const item = document.createElement("li");
  item.className = `entry-card entry-card--${entry.type}`;

  const main = document.createElement("div");
  main.className = "entry-main";

  const topline = document.createElement("div");
  topline.className = "entry-topline";

  const category = document.createElement("h3");
  category.className = "entry-category";
  category.textContent = entry.category;

  const date = document.createElement("time");
  date.className = "entry-date";
  date.dateTime = entry.date;
  date.textContent = formatDate(entry.date);

  topline.append(category, date);
  main.append(topline);

  if (entry.note) {
    const note = document.createElement("p");
    note.className = "entry-note";
    note.textContent = entry.note;
    main.append(note);
  }

  const actions = document.createElement("div");
  actions.className = "entry-actions";

  const amount = document.createElement("p");
  amount.className = "entry-amount";
  amount.textContent = `${entry.type === "income" ? "+" : "−"}${currency.format(entry.amount)}`;

  const deleteButton = document.createElement("button");
  deleteButton.className = "delete-button";
  deleteButton.type = "button";
  deleteButton.dataset.entryId = entry.id;
  deleteButton.textContent = "删除";
  deleteButton.setAttribute("aria-label", `删除${entry.category}记录`);

  actions.append(amount, deleteButton);
  item.append(main, actions);
  return item;
}

function render() {
  if (!storageReady) {
    renderUnavailable();
    return;
  }

  const totals = entries.reduce(
    (result, entry) => {
      result[entry.type] += entry.amount;
      return result;
    },
    { income: 0, expense: 0 },
  );

  incomeTotal.textContent = currency.format(totals.income);
  expenseTotal.textContent = currency.format(totals.expense);
  balanceTotal.textContent = currency.format(totals.income - totals.expense);

  const sortedEntries = [...entries].sort(
    (first, second) =>
      second.date.localeCompare(first.date) || second.createdAt - first.createdAt,
  );
  entryList.replaceChildren(...sortedEntries.map(makeEntryCard));
  emptyState.hidden = entries.length > 0;
  emptyState.textContent = "还没有记录。记下第一笔收入或支出，账本就开始啦。";
}

function loadEntries() {
  let storedValue;
  try {
    storedValue = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    storageReady = false;
    showStorageError("无法访问浏览器本地存储，账本数据暂不可用。请检查浏览器存储设置后重新加载页面。");
    setFormEnabled(false);
    setBackupEnabled(false);
    render();
    return;
  }

  try {
    entries = storedValue === null ? [] : validateStoredEntries(JSON.parse(storedValue));
  } catch {
    storageReady = false;
    showStorageError("无法读取本地账本：保存内容格式不正确，原数据未被覆盖。请检查存储内容后重新加载页面。");
    setFormEnabled(false);
    setBackupEnabled(false);
    render();
    return;
  }

  latestCreatedAt = entries.reduce(
    (latest, entry) => Math.max(latest, entry.createdAt),
    0,
  );
  storageReady = true;
  setFormEnabled(true);
  setBackupEnabled(true);
  render();
}

function persist(nextEntries) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextEntries));
  } catch {
    showStorageError("保存失败：浏览器没有保存这次更改。请检查存储空间或浏览器设置后重试。");
    return false;
  }

  entries = nextEntries;
  clearStorageError();
  render();
  return true;
}

function makeBackupDocument(records) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    entries: records,
  };
}

function localDateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function triggerBackupDownload(records) {
  const documentData = makeBackupDocument(records);
  const blob = new Blob([`${JSON.stringify(documentData, null, 2)}\n`], {
    type: "application/json",
  });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `my-ledger-backup-${localDateStamp()}.json`;
  link.hidden = true;

  try {
    document.body.append(link);
    link.click();
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  } finally {
    link.remove();
  }

  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function validateBackupDocument(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    value.format !== BACKUP_FORMAT ||
    value.version !== BACKUP_VERSION ||
    typeof value.exportedAt !== "string" ||
    !Number.isFinite(Date.parse(value.exportedAt)) ||
    !Array.isArray(value.entries)
  ) {
    throw new TypeError("备份格式或版本不受支持");
  }

  return validateStoredEntries(value.entries, { allowDuplicateIds: true });
}

function resetPendingImport() {
  pendingImport = null;
  importReview.hidden = true;
  importSummary.textContent = "";
  setBackupEnabled(storageReady);
}

async function handleBackupFile(file) {
  resetPendingImport();
  setBackupMessage("");

  if (!file) {
    return;
  }

  if (!/\.json$/i.test(file.name)) {
    setBackupMessage("请选择 JSON 格式的备份文件（.json）。", "error");
    return;
  }

  if (file.size === 0) {
    setBackupMessage("备份文件为空，无法导入。", "error");
    return;
  }

  try {
    const text = await file.text();
    if (!text.trim()) {
      throw new TypeError("备份文件内容为空");
    }

    const backup = validateBackupDocument(JSON.parse(text));
    pendingImport = {
      entries: backup,
      fileName: file.name,
    };
    importSummary.textContent = `文件：${file.name}；包含 ${backup.length} 条记录。请选择合并或替换。`;
    importReview.hidden = false;
    setBackupEnabled(storageReady);
    setBackupMessage("备份文件已完整解析并通过数据校验。", "success");
  } catch (error) {
    const reason =
      error instanceof SyntaxError
        ? "JSON 内容无法解析"
        : error instanceof TypeError
          ? error.message
          : "读取文件时发生错误";
    setBackupMessage(`导入失败：${reason}。原有账本未更改。`, "error");
  } finally {
    backupFileInput.value = "";
  }
}

function readOriginalStorage() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    const matchesCurrentEntries =
      value === JSON.stringify(entries) || (value === null && entries.length === 0);
    if (!matchesCurrentEntries) {
      setBackupMessage("当前账本与页面中的数据不一致，请刷新页面后重新导入。", "error");
      return { ok: false, value: null };
    }
    return { ok: true, value };
  } catch {
    setBackupMessage("无法读取当前账本，已取消导入。", "error");
    return { ok: false, value: null };
  }
}

function saveRecoverySnapshot(originalRaw) {
  const snapshot = JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    savedAt: new Date().toISOString(),
    originalRaw,
  });

  try {
    window.localStorage.setItem(BACKUP_SNAPSHOT_KEY, snapshot);
    return true;
  } catch {
    setBackupMessage("无法保存导入前的数据快照，已取消导入以保护原账本。", "error");
    return false;
  }
}

function restoreOriginalStorage(originalRaw) {
  try {
    if (originalRaw === null) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, originalRaw);
    }
    return true;
  } catch {
    return false;
  }
}

function commitImportedEntries(nextEntries, originalRaw) {
  const serializedEntries = JSON.stringify(nextEntries);
  let latestRaw;
  try {
    latestRaw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    setBackupMessage("无法再次确认当前账本内容，已取消导入。", "error");
    return false;
  }

  if (latestRaw !== originalRaw) {
    setBackupMessage("当前账本在导入期间发生变化，已取消操作，请重新选择备份后再试。", "error");
    return false;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, serializedEntries);
  } catch {
    const restored = restoreOriginalStorage(originalRaw);
    let recoveryNote = restored ? "原账本已恢复。" : "自动恢复失败；原数据快照仍保存在浏览器本地备份中。";
    if (!restored) {
      try {
        triggerBackupDownload(entries);
        recoveryNote += "并已触发原账本备份下载。";
      } catch {
        recoveryNote += "请勿清除浏览器数据。";
      }
    }
    setBackupMessage(`保存导入数据失败，${recoveryNote}请勿清除浏览器数据。`, "error");
    return false;
  }

  entries = nextEntries;
  latestCreatedAt = entries.reduce(
    (latest, entry) => Math.max(latest, entry.createdAt),
    0,
  );
  storageReady = true;
  clearStorageError();
  render();
  return true;
}

function mergePendingImport() {
  if (!storageReady || !pendingImport) {
    return;
  }

  const original = readOriginalStorage();
  if (!original.ok) {
    return;
  }
  if (!saveRecoverySnapshot(original.value)) {
    return;
  }

  const existingIds = new Set(entries.map((entry) => entry.id));
  const importedIds = new Set();
  const additions = [];
  let skippedCount = 0;

  for (const entry of pendingImport.entries) {
    if (existingIds.has(entry.id) || importedIds.has(entry.id)) {
      skippedCount += 1;
      continue;
    }
    importedIds.add(entry.id);
    additions.push(entry);
  }

  const beforeCount = entries.length;
  const nextEntries = [...entries, ...additions];
  if (!commitImportedEntries(nextEntries, original.value)) {
    return;
  }

  const fileName = pendingImport.fileName;
  resetPendingImport();
  setBackupMessage(
    `合并完成（${fileName}）：成功导入 ${additions.length} 条，跳过 ${skippedCount} 条；记录数 ${beforeCount} → ${entries.length}。`,
    "success",
  );
}

function replaceWithPendingImport() {
  if (!storageReady || !pendingImport) {
    return;
  }

  const backupIds = new Set();
  for (const entry of pendingImport.entries) {
    if (backupIds.has(entry.id)) {
      setBackupMessage("替换失败：备份文件中存在重复记录 ID。原有账本未更改。", "error");
      return;
    }
    backupIds.add(entry.id);
  }

  const beforeCount = entries.length;
  const replacementCount = pendingImport.entries.length;
  const fileName = pendingImport.fileName;
  const firstConfirmation = window.confirm(
    `即将用备份中的 ${replacementCount} 条记录替换当前全部 ${beforeCount} 条记录。此操作会移除当前账本中不在备份里的记录。继续前将先保存本地快照并下载一份当前账本备份。是否继续？`,
  );
  if (!firstConfirmation) {
    return;
  }

  const original = readOriginalStorage();
  if (!original.ok || !saveRecoverySnapshot(original.value)) {
    return;
  }

  try {
    triggerBackupDownload(entries);
  } catch {
    setBackupMessage("无法生成替换前的备份文件，已取消替换；原账本未更改。", "error");
    return;
  }

  const finalConfirmation = window.confirm(
    `替换前备份已生成并触发下载。请确认：是否现在将当前 ${beforeCount} 条记录全部替换为 ${replacementCount} 条备份记录？`,
  );
  if (!finalConfirmation) {
    setBackupMessage("已取消替换；原账本保持不变，替换前快照已保留。", "success");
    return;
  }

  if (!commitImportedEntries([...pendingImport.entries], original.value)) {
    return;
  }

  resetPendingImport();
  setBackupMessage(
    `替换完成（${fileName}）：成功导入 ${entries.length} 条，跳过 0 条；原有 ${beforeCount} 条记录已由备份替换。`,
    "success",
  );
}

exportButton.addEventListener("click", () => {
  if (!storageReady) {
    setBackupMessage("账本当前不可用，无法导出。", "error");
    return;
  }

  try {
    triggerBackupDownload(entries);
    setBackupMessage("已生成备份下载，请在浏览器下载列表中确认文件。", "success");
  } catch {
    setBackupMessage("导出失败：无法生成 JSON 备份文件。", "error");
  }
});

selectBackupButton.addEventListener("click", () => backupFileInput.click());
backupFileInput.addEventListener("change", () => {
  void handleBackupFile(backupFileInput.files?.[0]);
});
mergeButton.addEventListener("click", mergePendingImport);
replaceButton.addEventListener("click", replaceWithPendingImport);

function showFormError(message, invalidControl) {
  formMessage.textContent = message;
  if (invalidControl) {
    invalidControl.setAttribute("aria-invalid", "true");
    invalidControl.focus();
  }
}

function clearFormError() {
  formMessage.textContent = "";
  for (const control of [typeInput, amountInput, dateInput, categoryInput]) {
    control.removeAttribute("aria-invalid");
  }
}

form.addEventListener("input", clearFormError);
form.addEventListener("change", clearFormError);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  clearFormError();

  if (!storageReady) {
    showStorageError("本地数据尚不可用，无法安全保存记录。");
    return;
  }

  const amount = Number(amountInput.value);
  if (!Number.isFinite(amount) || amount <= 0) {
    showFormError("请输入大于 0 的有效金额。", amountInput);
    return;
  }

  if (!validTypes.has(typeInput.value)) {
    showFormError("请选择收入或支出类型。", typeInput);
    return;
  }

  if (!isValidDate(dateInput.value)) {
    showFormError("请选择有效日期。", dateInput);
    return;
  }

  const category = categoryInput.value.trim();
  if (!category) {
    showFormError("请填写分类，例如餐饮或工资。", categoryInput);
    return;
  }

  const entry = {
    id: createId(),
    type: typeInput.value,
    amount,
    date: dateInput.value,
    category,
    note: noteInput.value.trim(),
    createdAt: Math.max(Date.now(), latestCreatedAt + 1),
  };

  if (persist([...entries, entry])) {
    latestCreatedAt = entry.createdAt;
    form.reset();
    typeInput.value = "expense";
    formMessage.textContent = "记录已保存。";
    amountInput.focus();
  }
});

function createId() {
  const existingIds = new Set(entries.map((entry) => entry.id));
  let id;

  do {
    id =
      typeof window.crypto?.randomUUID === "function"
        ? window.crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  } while (existingIds.has(id));

  return id;
}

entryList.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }

  const deleteButton = target.closest("button[data-entry-id]");
  if (!deleteButton || !storageReady) {
    return;
  }

  const nextEntries = entries.filter((entry) => entry.id !== deleteButton.dataset.entryId);
  if (nextEntries.length === entries.length) {
    return;
  }

  if (persist(nextEntries)) {
    formMessage.textContent = "记录已删除。";
  }
});

loadEntries();
