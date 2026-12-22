"use strict";

// The browser never stores account passwords or session credentials in web storage.
// Only older single-workspace servers use the tab-local bearer token.
let identity = null;
const accountPrefix = () => identity && identity.id !== "owner" ? "user:" + identity.id + ":" : "";
function accountHeaders() {
  if (identity) return {"X-RunAtlas-User":identity.id};
  const token = sessionStorage.getItem("token");
  return token ? {Authorization:"Bearer " + token} : {};
}

function renderIdentity() {
  const initial = identity?.username[0].toUpperCase() || "L";
  for (const node of document.querySelectorAll(".avatar")) node.textContent = initial;
  if (!identity) return;
  const label = identity.username + " · " + tr("account");
  $("account").title = label;
  $("account").setAttribute("aria-label",label);
  document.querySelector(".local-title strong").textContent = identity.username;
  $("account-name").textContent = identity.username;
  $("account-role").textContent = tr(identity.role === "admin" ? "accountAdmin" : "accountMember");
  $("members-tab").hidden = identity.role !== "admin";
}

function authenticationExpired() {
  if ($("login").open) return;
  sessionStorage.removeItem("token");
  location.reload();
}

function reloadAccount(home = false) {
  sessionStorage.removeItem("token");
  if (home) history.replaceState(null,"","#/projects");
  localStorage.setItem("runatlas:session-change",String(Date.now()));
  location.reload();
}

async function accountRequest(path, data, method = "POST") {
  const options = {headers:accountHeaders()};
  if (data) {
    options.method = method;
    options.body = JSON.stringify(data);
    options.headers["Content-Type"] = "application/json";
  }
  const response = await fetch("/api/auth/" + path,options);
  const result = await response.json();
  if (response.status === 401 && path !== "login") authenticationExpired();
  if (!response.ok) throw new Error(Object.hasOwn(messages,result.error) ? tr(result.error) : result.error);
  return result;
}

function accountAction(id, task) {
  const node = $(id);
  const isForm = node.tagName === "FORM";
  node[isForm ? "onsubmit" : "onclick"] = async event => {
    event.preventDefault();
    const button = isForm ? node.querySelector("button") : node;
    const error = node.closest("dialog").querySelector(".auth-error");
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = $("account-feedback").textContent = "";
    try {
      const data = isForm ? Object.fromEntries(new FormData(node)) : {};
      if ("confirm" in data && data.confirm !== data.password) throw new Error(tr("passwordMismatch"));
      delete data.confirm;
      await task(data);
    } catch (e) {
      error.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
}

function loginScreen(enabled, error = "") {
  const form = $("login-form");
  $("login-heading").textContent = tr(enabled ? "signIn" : "connectLocal");
  $("login-help").hidden = enabled;
  $("login-name").hidden = form.elements.username.disabled = !enabled;
  $("login-secret").textContent = tr(enabled ? "password" : "token");
  form.elements.password.autocomplete = enabled ? "current-password" : "off";
  $("sign-in").textContent = tr(enabled ? "signIn" : "connect");
  form.querySelector(".auth-error").textContent = error;
  $("login").oncancel = event => event.preventDefault();
  $("login").showModal();
  accountAction("login-form",async data => {
    if (enabled) {
      await accountRequest("login",data);
      reloadAccount();
    } else {
      sessionStorage.setItem("token",data.password);
      form.reset();
      $("login").close();
      refresh(true);
    }
  });
}

function resetKey() {
  $("new-key").hidden = true;
  $("key-value").value = "";
  $("copy-key").textContent = tr("copyKey");
  $("generate-key").textContent = tr(identity.has_key ? "rotateKey" : "createKey");
  $("revoke-key").hidden = !identity.has_key;
}

async function changeKey(action) {
  if (identity.has_key && !window.confirm(tr("replaceKeyWarning"))) return;
  const {key} = await accountRequest("key",{action});
  identity.has_key = !!key;
  resetKey();
  if (key && $("account-dialog").open && !$("personal").hidden) {
    $("new-key").hidden = false;
    $("key-value").value = key;
    $("key-value").select();
  }
}

function editMember(user) {
  const form = $("member-form");
  form.reset();
  form.dataset.id = user?.id || "";
  form.elements.username.readOnly = !!user;
  form.elements.username.value = user?.username || "";
  $("save-member").textContent = tr(user ? "resetPassword" : "createMember");
  $("cancel-member").hidden = !user;
  if (user) form.elements.password.focus();
}

async function listMembers() {
  const rows = await accountRequest("users");
  const list = $("member-list");
  list.replaceChildren();
  for (const user of rows) {
    const row = el("div","row member");
    const label = el("div");
    label.append(el("strong","",user.username),
      el("p","caption",tr(user.role === "admin" ? "accountAdmin" : user.disabled ? "disabledMember" : "accountMember")));
    row.append(label,el("div","spacer"));
    if (user.id !== identity.id) {
      const toggle = button(tr(user.disabled ? "enableMember" : "disableMember"),"soft",async () => {
        if (!user.disabled && !window.confirm(tr("disableWarning",{name:user.username}))) return;
        toggle.disabled = true;
        try {
          await accountRequest("users/" + user.id,{disabled:!user.disabled},"PATCH");
          await listMembers();
        } catch (e) {
          $("account-dialog").querySelector(".auth-error").textContent = e.message;
        } finally { toggle.disabled = false; }
      });
      row.append(button(tr("resetPassword"),"soft",() => editMember(user)),toggle);
    }
    list.append(row);
  }
}

function accountTab(members) {
  $("personal").hidden = members;
  $("members").hidden = !members;
  $("personal-tab").setAttribute("aria-pressed",!members);
  $("members-tab").setAttribute("aria-pressed",members);
  $("personal").querySelector("details").open = false;
  $("password-form").reset();
  $("password-form").elements.username.value = identity.username;
  editMember(null);
  resetKey();
  if (members) return listMembers();
}

function bindAccounts() {
  const dialog = $("account-dialog");
  $("account").onclick = () => {
    $("setup").hidden = !!identity;
    $("account-settings").hidden = !identity;
    $("disconnect").hidden = !sessionStorage.getItem("token");
    if (identity) accountTab(false);
    $("account-feedback").textContent = dialog.querySelector(".auth-error").textContent = "";
    dialog.showModal();
  };
  dialog.onclose = () => {
    for (const form of dialog.querySelectorAll("form")) form.reset();
    $("key-value").value = "";
    $("member-list").replaceChildren();
  };
  accountAction("setup-form",async data => {
    await accountRequest("setup",{...data,code:data.code.trim()});
    reloadAccount();
  });
  $("disconnect").onclick = () => { sessionStorage.removeItem("token"); location.reload(); };
  accountAction("sign-out",async () => {
    await accountRequest("logout",{});
    reloadAccount(true);
  });
  accountAction("personal-tab",() => accountTab(false));
  accountAction("members-tab",() => accountTab(true));
  accountAction("password-form",async data => {
    await accountRequest("password",data);
    $("password-form").reset();
    $("personal").querySelector("details").open = false;
    $("account-feedback").textContent = tr("passwordChanged");
  });
  accountAction("generate-key",() => changeKey("rotate"));
  accountAction("revoke-key",() => changeKey("revoke"));
  accountAction("copy-key",async () => {
    $("key-value").select();
    await navigator.clipboard.writeText($("key-value").value);
    $("copy-key").textContent = tr("keyCopied");
  });
  $("cancel-member").onclick = () => editMember(null);
  accountAction("member-form",async data => {
    const id = $("member-form").dataset.id;
    if (id && !window.confirm(tr("resetWarning",{name:data.username}))) return;
    if (id) await accountRequest("users/" + id,{password:data.password},"PATCH");
    else await accountRequest("users",data);
    editMember(null);
    await listMembers();
    $("account-feedback").textContent = tr(id ? "passwordChanged" : "memberCreated");
  });
}

async function startAccounts() {
  bindAccounts();
  // A login/logout in another tab changes this origin's cookie too.
  window.addEventListener("storage", event => {
    if (event.key === "runatlas:session-change") location.reload();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
  try {
    const info = await accountRequest("me");
    if (info.enabled) sessionStorage.removeItem("token");
    if (info.enabled && !info.user) return loginScreen(true);
    if (info.token_required && !sessionStorage.getItem("token")) return loginScreen(false);
    identity = info.user;
    renderIdentity();
    refresh(true);
  } catch (e) {
    message(e.message);
  }
}
