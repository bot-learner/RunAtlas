import {createDemoAPI} from "./mock-api.js";
import {examples as gallery, seedStudy} from "./datasets.js";

const examples = demoStorage.statistics ? [seedStudy] : gallery;
const home = "#/" + examples[0].id + (demoStorage.statistics ? "/statistics" : "/workspace");
// GitHub removes target="_blank" from README links. Offer a user-initiated
// move for same-tab visits, without a redirect page or unsolicited pop-up.
const entry = new URL(location.href);
const source = entry.searchParams.get("from");
const fromReadme = source === "github" || source === "github-zh";
const offerMove = fromReadme && history.length > 1 && !location.hash;
if (fromReadme) {
  entry.searchParams.delete("from");
  history.replaceState(null,"",entry);
}
if (!location.hash) history.replaceState(null, "", home);

// Add the demo controls to the same four-language catalog used by the dashboard.
Object.assign(messages, {
  demoResume:["Resume metrics","恢复上报","恢復回報","指標を再開"],
  pageTitle: ["RunAtlas · Demo", "RunAtlas · 演示", "RunAtlas · 示範", "RunAtlas · デモ"],
  demoTitle: ["Interactive demo", "交互演示", "互動示範", "体験デモ"],
  demoShort: ["Demo", "演示", "示範", "デモ"],
  demoMove: ["Move demo to a new tab and return to GitHub", "将演示移到新标签页并返回 GitHub", "將示範移到新分頁並返回 GitHub", "デモを新しいタブに移して GitHub に戻る"],
  demoBlocked: ["Allow pop-ups to move this demo.", "请允许弹出窗口后重试。", "請允許彈出視窗後再試。", "ポップアップを許可してください。"],
  demoReset: ["Reset demo", "重置演示", "重設示範", "デモをリセット"],
  demoQuestion: ["Reset this demo?", "要重置演示吗？", "要重設示範嗎？", "デモをリセットしますか？"],
  demoResetHelp: [
    "Restart the simulations and restore all sample projects, notes and chart settings in this tab.",
    "重新开始模拟训练，恢复此标签页中的示例项目、备注和图表设置。",
    "重新開始模擬訓練，還原此分頁中的範例專案、備註與圖表設定。",
    "このタブのシミュレーションを再開し、プロジェクト、メモ、グラフの設定を初期状態に戻します。"
  ],
  demoInfo: [
    "All runs and GPU readings are simulated. Changes stay in this tab. No account, uploads or training server are connected.",
    "实验和 GPU 读数均为模拟数据。修改只保存在当前标签页，未接入账号、文件上传或训练服务器。",
    "實驗與 GPU 讀數均為模擬資料。變更只保留在目前分頁，未連接帳號、檔案上傳或訓練伺服器。",
    "実験と GPU の数値はシミュレーションです。変更はこのタブ内だけに保存され、アカウント、アップロード、学習サーバーには接続しません。"
  ],
  demoTips: [
    "Drag across a chart to zoom. Double-click to reset. Open a run to explore GPU readings, logs and files.",
    "拖动框选曲线可局部放大，双击恢复。点开单个实验，查看 GPU、日志和文件。",
    "拖曳框選圖表可放大，按兩下即可還原。開啟單次實驗即可查看 GPU、日誌和檔案。",
    "グラフをドラッグして拡大し、ダブルクリックで戻します。実験を開くと GPU、ログ、ファイルも確認できます。"
  ],
  demoInstall: ["Try it on your machine", "在自己的电脑上使用", "在自己的電腦上使用", "自分の環境で試す"],
  local: ["Simulated", "模拟数据", "模擬資料", "模擬データ"],
  localWorkspace: ["Demo workspace", "演示工作区", "示範工作區", "デモワークスペース"],
  logToProject: ["Example for a local server", "本地服务接入示例", "本機服務串接範例", "ローカルサーバー用の例"],
  trashHelp: [
    "Restore sample runs here until you reset or close this tab.",
    "重置或关闭此标签页前，可在这里恢复示例实验。",
    "重設或關閉此分頁前，可在這裡復原範例實驗。",
    "リセットするかタブを閉じるまで、ここでサンプルを復元できます。"
  ],
  trashWarning: [
    "Restoring a live run brings it back to the current simulated step.",
    "恢复正在运行的实验时，进度会同步到当前模拟步数。",
    "復原執行中的實驗時，進度會同步至目前的模擬步數。",
    "実行中のサンプルは、復元時に現在のシミュレーションのステップに戻ります。"
  ],
  expiresAt: ["This tab only", "仅限当前标签页", "僅限此分頁", "このタブ内のみ"],
  fileLimit: ["Sample files", "示例文件", "範例檔案", "サンプルファイル"],
  projectLogPath: ["Project log database · simulated path", "项目日志数据库 · 模拟路径", "專案日誌資料庫 · 模擬路徑", "プロジェクトのログデータベース · サンプルパス"],
  dbNote: ["Estimated from simulated data.", "根据模拟数据估算。", "根據模擬資料估算。", "模擬データからの推定値です。"],
  uploadNote: ["", "", "", ""],
  firstHelp: ["Choose a sample project to explore simulated runs.", "选择一个示例项目体验模拟训练。", "請選擇範例專案體驗模擬訓練。", "サンプルプロジェクトを選び、模擬実験を体験できます。"]
});

function guide() {
  const dialog = $("guide");
  dialog.dataset.project = state.project;
  $("guide-title").textContent = tr("demoTitle");
  $("guide-steps").hidden = true;
  const links = el("div", "demo-links");
  for (const project of examples) {
    const link = projectLink(project, project.name, "workspace");
    link.prepend(projectMark(project));
    link.append(icon("arrow"));
    link.onclick = () => dialog.close();
    links.append(link);
  }
  $("guide-body").replaceChildren(el("p","",tr("demoInfo")), links, el("p","",tr("demoTips")),
    el("h3","",tr("demoInstall")), codeBlock("python -m pip install runatlas==" + document.querySelector(".brand").dataset.version + "\nrunatlas serve --background\nrunatlas demo"));
  $("guide-next").textContent = tr("close");
  $("guide-next").onclick = () => dialog.close();
  dialog.showModal();
}

function offerNewTab() {
  const notice = el("div","demo-move row");
  const initialLength = history.length;
  const status = el("span");
  status.setAttribute("role","status");
  const move = button(tr("demoMove"),"demo-move-action",() => {
    const tab = window.open(location.href, "_blank");
    if (!tab) {
      status.dataset.i18n = "demoBlocked";
      status.textContent = tr("demoBlocked");
      return;
    }
    tab.opener = null;
    notice.remove();
    if (document.referrer.startsWith("https://github.com/") && history.length === initialLength) {
      history.back();
    } else {
      const path = source === "github-zh" ? "/blob/main/README.zh-CN.md" : "#readme";
      location.replace("https://github.com/bot-learner/RunAtlas" + path);
    }
  });
  move.dataset.i18n = move.dataset.tip = move.dataset.aria = "demoMove";
  const close = button(tr("close"),"icon",() => notice.remove(),"close");
  close.dataset.tip = close.dataset.aria = "close";
  notice.append(move,close,status);
  document.body.append(notice);
}

function start() {
  if (!demoStorage.statistics && !demoStorage.getItem("runatlas:axis-break:panels")) {
    demoStorage.setItem("runatlas:axis-break:panels",JSON.stringify([
      ["critic/1. Full step",{axes:{breakMode:"off"}}],
      ["critic/3. Relative step",{axes:{axis:"relative"}}]
    ]));
  }
  const badge = button(tr("demoTitle"), "demo-badge", guide);
  badge.dataset.tip = badge.dataset.aria = "demoInfo";
  badge.setAttribute("aria-haspopup","dialog");
  badge.replaceChildren(...["demoTitle","demoShort"].map(key => {
    const label = el("span","",tr(key));
    label.dataset.i18n = key;
    return label;
  }));
  document.querySelector("header .crumb").replaceWith(badge);

  const dialog = el("dialog","demo-confirm");
  const title = el("h2");
  title.id = "demo-question";
  dialog.setAttribute("aria-labelledby",title.id);
  const explanation = el("p");
  const cancel = button("", "soft", () => dialog.close());
  cancel.autofocus = true;
  const apply = button("", "action", () => {
    demoStorage.reset();
    history.replaceState(null,"",home);
    location.reload();
  });
  const actions = el("div","row");
  actions.append(cancel,apply);
  dialog.append(title,explanation,actions);
  document.body.append(dialog);
  const reset = button(tr("demoReset"),"demo-reset",() => {
    title.textContent = tr("demoQuestion");
    explanation.textContent = tr("demoResetHelp");
    cancel.textContent = tr("cancel");
    apply.textContent = tr("demoReset");
    dialog.showModal();
  },"reset");
  reset.id = "reset-demo";
  reset.dataset.i18n = reset.dataset.tip = reset.dataset.aria = "demoReset";
  reset.setAttribute("aria-haspopup","dialog");
  if (demoStorage.inactivity && !demoStorage.getItem("resumed")) {
    const resume = button(tr("demoResume"),"demo-reset",() => {
      demoStorage.setItem("resumed","1");
      resume.remove();
      refresh(true);
    });
    resume.dataset.i18n = "demoResume";
    $("account").before(resume);
  }
  $("account").replaceWith(reset);
  $("account-dialog").remove();
  $("login").replaceChildren();
  $("help").dataset.tip = $("help").dataset.aria = "demoTitle";
  if (offerMove) offerNewTab();
  translateUI();
  refresh(true);
}

globalThis.runatlasDemo = {
  start, guide, request:createDemoAPI(demoStorage),
  get title() { return tr("pageTitle"); }
};
const script = document.createElement("script");
script.src = new URL("./app.js",import.meta.url);
document.head.append(script);
