import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  protocol,
  net,
  Tray,
  Menu,
  nativeImage,
} from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID, createHash } from "node:crypto";

// The detached development fixture is excluded from the shipped runtime.
if (app.isPackaged && process.env.COMPETITION_STUDIO_THEME_SMOKE !== undefined)
  throw new Error("Theme smoke is development-only");
const devSmoke: typeof import("./theme-smoke") | null =
  !app.isPackaged && process.env.COMPETITION_STUDIO_THEME_SMOKE !== undefined
    ? require("./theme-smoke") : null;
const smoke = devSmoke?.smokeConfig(process.env, app.isPackaged);
const smokeDispatch = smoke && devSmoke ? devSmoke.themeFixture(smoke.theme) : null;
const python = process.env.COMPETITION_STUDIO_PYTHON || "python";
const defaultData = path.join(app.getPath("home"), ".competition-studio");
const data =
  smoke ? path.join(smoke.root, "data") : process.env.COMPETITION_STUDIO_DATA || defaultData;
process.env.COMPETITION_STUDIO_DATA = data;
require("node:fs").mkdirSync(path.join(data, "shell"), {recursive:true});
app.setPath("userData", path.join(data, "shell"));
if (smoke) {
  for (const name of ["sessionData", "logs", "crashDumps"] as const) {
    const target = path.join(smoke.root, name);
    require("node:fs").mkdirSync(target, {recursive:true});
    app.setPath(name, target);
  }
  process.env.TEMP = process.env.TMP = smoke.root;
}
const backend = app.isPackaged
  ? path.join(process.resourcesPath, "backend", "service.py")
  : path.join(__dirname, "..", "backend", "service.py");
const icon = app.isPackaged
  ? path.join(process.resourcesPath, "assets", "icon.png")
  : path.join(__dirname, "..", "assets", "icon.png");
let win: BrowserWindow | null = null,
  tray: Tray | null = null,
  quitting = false;
let deletingProjectFiles = false;
const debugBackground = process.env.COMPETITION_STUDIO_DEBUG_BACKGROUND === "1";
const importsOnly = debugBackground && path.resolve(data).toLowerCase() !== path.resolve(defaultData).toLowerCase();
let checkingRuntimeApproval = false;
async function checkRuntimeApproval() {
  if (checkingRuntimeApproval || !win || win.isDestroyed() || debugBackground) return;
  checkingRuntimeApproval = true;
  try {
    const notes = await call("runtimePending");
    const note = notes[0];
    if (!note || !win || win.isDestroyed()) return;
    const available = note.scope.params.availableDecisions;
    const canAccept = !available || available.includes("accept");
    // Native main-process dialog is the only approval writer; renderer IPC cannot approve.
    const result = await dialog.showMessageBox(win, {
      type: "warning", title: "Agent 执行权限确认",
      message: "是否允许本次具体操作？",
      detail: `${note.project}\n\n${JSON.stringify(note.scope, null, 2)}\n\n仅对本次请求有效，不批准渲染预算、阶段通过或投稿。`,
      buttons: canAccept ? ["拒绝", "允许本次"] : ["拒绝"],
      defaultId: 0, cancelId: 0, noLink: true,
    });
    const rejection = !available || available.includes("decline") ? "decline" : "cancel";
    await call("runtimeRespond", {...note, decision: result.response === 1 && canAccept ? "accept" : rejection});
  } catch (error) {
    // An expired request is never redirected to another turn or silently approved.
    console.error("Runtime approval was not delivered:", redactServiceError(String(error)));
  } finally { checkingRuntimeApproval = false; }
}
const progressWindows = new Map<string, BrowserWindow>();
async function openProgress(project: string) {
  if (typeof project !== "string" || project.length > 4096) throw new Error("无效项目");
  await call("openRoot", {project});
  const existing=progressWindows.get(project);
  if (existing && !existing.isDestroyed()) { if (!debugBackground) {existing.show();existing.focus();} return; }
  const monitor=new BrowserWindow({width:1040,height:800,minWidth:640,minHeight:480,title:"Competition Studio · 实时进度",icon,show:!debugBackground,autoHideMenuBar:true,backgroundColor:"#15191f",webPreferences:{preload:path.join(__dirname,"preload.js"),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
  progressWindows.set(project,monitor);
  monitor.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  monitor.webContents.on("will-navigate",e=>e.preventDefault());
  monitor.on("closed",()=>progressWindows.delete(project));
  await monitor.loadFile(path.join(__dirname,"..","dist","index.html"),{query:{progress:project}});
  if(debugBackground){monitor.showInactive();const handle=monitor.getNativeWindowHandle();const hwnd=handle.length===8?handle.readBigUInt64LE().toString():String(handle.readUInt32LE());spawn(python,["-B",path.join(path.dirname(backend),"window_layer.py"),hwnd],{windowsHide:true,stdio:"ignore"}).on("error",()=>{});}
}
const assets = new Map<string, string>();
const pickedImages = new Map<string, { project: string; path: string }>();
protocol.registerSchemesAsPrivileged([
  {
    scheme: "studio-asset",
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
const allowed = new Set([
  "creativeState", "creativeResolve", "creativeEdit", "creativeMemory", "creativeRemember", "creativeDeliver",
  "archivePreview",
  "projectSummary",
  "projectFiles",
  "doctor",
  "detail",
  "prepare",
  "start",
  "log",
  "activity",
  "experience",
  "experienceReview",
  "inherited",
  "reconcileJob",
  "controlJob",
  "steer",
  "note",
  "opinion",
  "deadline",
  "inspect",
  "preferences",
  "models",
  "boardLibrary",
  "boardTraining",
  "boardStatus",
  "boardGenerate",
  "boardReview",
  "boardFeedback",
  "imageSettings",
  "imageSave",
  "imageModels",
  "imageScope",
  "imageApprovalRequest",
  "imageApprovalStatus",
  "imageRegistry",
  "imageQuote",
  "imageQuality",
  "imageBilling",
  "imageProviderUsage",
  "imageBenchmarks",
  "imageReview",
  "imageHistory",
  "imagePending",
  "imageRetry",
  "imageGenerate",
]);
function redactServiceError(text: string) {
  return text
    .replace(/(Bearer\s+)[\w.-]+/gi, "$1[REDACTED]")
    .replace(
      /((?:api[_-]?key|password|secret|access[_-]?token)[\s"':=]+)[^\s,"'}]+/gi,
      "$1[REDACTED]",
    )
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED]");
}
function call(op: string, payload: unknown = {}): Promise<any> {
  if (smokeDispatch) return Promise.reject(new Error("Theme smoke cannot call backend"));
  return new Promise((resolve, reject) => {
    const child = spawn(
      python,
      ["-X", "utf8", "-B", backend, "--data-root", data, ...(importsOnly ? ["--imports-only"] : [])],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "",
      stderr = "",
      done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        reject(new Error("本地服务响应超时；不要重复启动，请检查任务记录。"));
      }
    }, op === "archiveProject" ? 2147483647 : ["archivePreview","creativeDeliver","creativeImport","creativeEdit","creativeResolve"].includes(op) ? 1800000 : op === "imageGenerate" ? 380000 : op === "imageRetry" ? 140000 : 120000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (v) => {
      stdout += v;
      if (stdout.length > 32 * 1024 * 1024) {
        child.kill();
      }
    });
    child.stderr.on("data", (v) => {
      stderr += v;
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      if (!done) {
        done = true;
        reject(new Error("Python 服务启动失败：" + e.message));
      }
    });
    child.on("close", async () => {
      clearTimeout(timer);
      if (stderr) {
        try {
          await fs.mkdir(data, { recursive: true });
          await fs.appendFile(
            path.join(data, "service-stderr.log"),
            new Date().toISOString() + " " + redactServiceError(stderr) + "\n",
          );
        } catch {
          if (!done) {
            done = true;
            reject(new Error("本地服务 stderr 无法保存，请检查数据目录权限。"));
          }
          return;
        }
      }
      if (done) return;
      done = true;
      try {
        const r = JSON.parse(stdout);
        if (!r.ok) throw new Error(r.error);
        resolve(r.value);
      } catch (e) {
        reject(
          new Error(
            (e instanceof Error ? e.message : "本地服务返回无效结果") +
              (stderr
                ? "\n服务错误：" + redactServiceError(stderr.slice(0, 4000))
                : ""),
          ),
        );
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ op, payload }));
  });
}
function validate(op: string, payload: unknown) {
  if (
    payload !== undefined &&
    (payload === null || typeof payload !== "object" || Array.isArray(payload))
  )
    throw new Error("无效参数");
  if (JSON.stringify(payload || {}).length > 150000)
    throw new Error("请求过大");
  const args = (payload || {}) as Record<string, unknown>;
  if (op === "snapshot" && Object.keys(args).some(key => key !== "mode" || args.mode !== "index"))
    throw new Error("无效的工作台索引选项");
  if (op === "projectSummary" || op === "projectCover" || op === "projectFiles" || op === "detail") {
    if (typeof args.project !== "string" || !args.project || args.project.length > 4096 ||
        Object.keys(args).some(key => key !== "project" &&
          !(op === "detail" && key === "includeFiles" && typeof args.includeFiles === "boolean")))
      throw new Error("无效的项目读取参数");
  }
}
function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: "#1f2125",
    title: "Competition Studio",
    icon,
    show: !debugBackground,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      backgroundThrottling: false,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("focus",()=>win?.flashFrame(false));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, cb) =>
    cb(false),
  );
  win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  if (debugBackground && !smoke)
    win.once("ready-to-show", () => {
      win?.showInactive();
      if (win && process.platform === "win32") {
        const handle = win.getNativeWindowHandle();
        const hwnd =
          handle.length === 8
            ? handle.readBigUInt64LE().toString()
            : String(handle.readUInt32LE());
        spawn(
          python,
          ["-B", path.join(path.dirname(backend), "window_layer.py"), hwnd],
          { windowsHide: true, stdio: "ignore" },
        ).on("error", () => {});
      }
    });
  win.on("close", (e) => {
    if (!quitting && !smoke) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on("closed", () => {
    win = null;
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    win?.show();
    win?.focus();
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  app.whenReady().then(() => {
    if (!smoke) {
      const approvalTimer = setInterval(checkRuntimeApproval, 3000);
      app.once("before-quit", () => clearInterval(approvalTimer));
    }
    protocol.handle("studio-asset", async (request) => {
      const id = new URL(request.url).hostname;
      const file = assets.get(id);
      if (!file) return new Response("Not found", { status: 404 });
      const response = await net.fetch(pathToFileURL(file).toString());
      // file:// fetch has status 0. PDF.js requires an explicit successful protocol response.
      const mime: Record<string, string> = {
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
      };
      return new Response(response.body, {
        status: 200,
        headers: {
          "Content-Type":
            mime[path.extname(file).toLowerCase()] ||
            "application/octet-stream",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        },
      });
    });
    ipcMain.handle(
      "studio:request",
      async (event, op: string, payload: unknown) => {
        const monitor=[...progressWindows.entries()].find(([,window])=>window.webContents===event.sender);
        const trusted=win?.webContents===event.sender || !!monitor;
        if (!trusted || event.senderFrame !== event.sender.mainFrame) throw new Error("不可信调用来源");
        // Only failures here, before the backend is called, are safe to retry.
        const rejectBeforeDispatch = (error: string) => {
          const id = (payload as {clientRequestId?:unknown})?.clientRequestId;
          if (op === "start" && !monitor && typeof id === "string" && id.length === 36)
            return {startRejectedBeforeDispatch:true,clientRequestId:id,error};
          throw new Error(error);
        };
        try {validate(op, payload);}
        catch(error){return rejectBeforeDispatch(error instanceof Error ? error.message : "参数无效");}
        if (smokeDispatch) return smokeDispatch(op, payload);
        if(monitor){
          const p=(payload || {}) as Record<string,unknown>;
          if(!["activity","controlJob"].includes(op) || p.project!==monitor[0])throw new Error("进度窗口只能读取或控制绑定项目");
          return call(op,payload);
        }
        if(!win)throw new Error("主窗口不可用");
        if(op==="requestAttention") {
          // Explicitly requested action popups may surface the app; tests stay behind.
          if(!debugBackground){if(win.isMinimized())win.restore();win.show();win.focus();win.flashFrame(true);}
          return {shown:!debugBackground};
        }
        if (deletingProjectFiles) return rejectBeforeDispatch("正在删除项目文件，请稍后重试");
        if (op === "snapshot") {
          const snapshot = await call(op, payload);
          return {...snapshot, appVersion: app.getVersion()};
        }
        if (op === "archiveProject") {
          deletingProjectFiles = true;
          try {
            const result = await call(op, payload);
            if(result.archived) await shell.openPath(result.path);
            return result;
          } finally { deletingProjectFiles = false; }
        }
        if (op === "deleteProject") {
          const p = (payload || {}) as {project: string; language?: string};
          const en = p.language === "en";
          const result = await dialog.showMessageBox(win, {
            type: "warning",
            title: en ? "Delete project" : "删除项目",
            message: en ? "Delete this project?" : "确定删除此项目？",
            detail: `${p.project}\n\n${en ? "By default, only the list entry is removed. Select the option below to also move the entire project folder and its contents to the recycle bin. Files outside this folder are preserved." : "默认仅从列表移除，保留本地文件。勾选下方选项后，将把上述项目文件夹及其中所有内容移入回收站。文件夹以外的文件保留。"}`,
            buttons: en ? ["Cancel", "Delete"] : ["取消", "删除"],
            checkboxLabel: en ? "Also delete local files (move to recycle bin)" : "同时删除本地文件（移入回收站）",
            checkboxChecked: false,
            defaultId: 0, cancelId: 0, noLink: true,
          });
          if (result.response !== 1) return {deleted: false};
          if (!result.checkboxChecked) return call(op, {project: p.project});
          if (deletingProjectFiles) throw new Error("正在删除项目文件，请稍后重试");
          deletingProjectFiles = true;
          try {
            const removed = await call(op, {project: p.project, deleteFiles: true});
            try { await shell.trashItem(removed.path); }
            catch (error) {
              await call("restoreDeletedProject", {project: p.project});
              throw new Error(`本地文件未能移入回收站，项目已恢复到列表：${String(error)}`);
            }
            return {...removed, filesPreserved: false};
          } finally { deletingProjectFiles = false; }
        }
        if(op==="openProgress") {await openProgress((payload as {project:string}).project);return {opened:true};}
        if (op === "imagePreview" || op === "imageReveal") {
          const result = await call("imageMedia", payload);
          if (op === "imageReveal") {
            shell.showItemInFolder(result.path);
            return true;
          }
          const mime = path.extname(result.path) === ".jpg" ? "jpeg" : path.extname(result.path).slice(1);
          const bytes = await fs.readFile(result.path);
          return `data:image/${mime};base64,${bytes.toString("base64")}`;
        }
        if (op === "boardMedia" || op === "boardOpen") {
          const result = await call("boardMedia", payload);
          const ext = path.extname(result.path).toLowerCase();
          if (op === "boardOpen") {
            if (![".png", ".jpg", ".jpeg", ".webp", ".pdf", ".svg"].includes(ext))
              throw new Error("不支持的展板文件类型");
            shell.showItemInFolder(result.path);
            return true;
          }
          const mime: Record<string, string> = {".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp"};
          if (!mime[ext] || (await fs.stat(result.path)).size > 32 * 1024 * 1024)
            throw new Error("图片过大，请在文件夹查看");
          const bytes = await fs.readFile(result.path);
          if (createHash("sha256").update(bytes).digest("hex") !== result.sha256)
            throw new Error("展板图片在读取时变化");
          return `data:${mime[ext]};base64,${bytes.toString("base64")}`;
        }
        if (op === "experienceMedia") {
          const result = await call(op, payload);
          const bytes = await fs.readFile(result.path);
          if (bytes.length > 10 * 1024 * 1024 || createHash("sha256").update(bytes).digest("hex") !== result.sha256)
            throw new Error("经验图片在读取时发生变化");
          return `data:image/${path.extname(result.path).toLowerCase() === ".png" ? "png" : "jpeg"};base64,${bytes.toString("base64")}`;
        }
        const p = (payload || {}) as Record<string, any>;
        if (op === "creativeImport") {
          if (typeof p.project !== "string") throw new Error("请先选择项目");
          const choice = await dialog.showOpenDialog(win, {
            title: "导入设计文件副本", properties: ["openFile","multiSelections"],
            filters: [{ name: "设计文件", extensions: "jpg jpeg png pdf 3dm gh ghx obj bip ksp 3mf stp step stl blend svg ai psd pptx docx mp4 mov webp dxf dwg tif tiff glb gltf fbx md txt csv".split(" ") }],
          });
          return choice.canceled ? [] : call(op, {project:p.project, paths:choice.filePaths});
        }
        if (op === "pickTaskImage" || op === "readImageText") {
          if (op === "pickTaskImage" && typeof p.project !== "string")
            throw new Error("请先选择项目");
          const choice = await dialog.showOpenDialog(win, {
            title: op === "pickTaskImage" ? "选择要发给 Agent 的图片" : "选择要提取文字的图片",
            properties: op === "pickTaskImage" ? ["openFile", "multiSelections"] : ["openFile"],
            filters: [{ name: "PNG / JPEG", extensions: ["png", "jpg", "jpeg"] }],
          });
          if (choice.canceled) return null;
          if (op === "readImageText") return call(op, { path: choice.filePaths[0] });
          const selected = new Set<string>();
          if (Array.isArray(p.imageIds)) {
            for (const id of p.imageIds) {
              const image = pickedImages.get(id);
              if (image && image.project === p.project) selected.add(image.path.toLowerCase());
            }
          }
          const added = new Map<string, string>();
          for (const file of choice.filePaths) {
            const key = file.toLowerCase();
            if (!selected.has(key)) added.set(key, file);
          }
          if (selected.size + added.size > 10) throw new Error("每条任务消息最多可添加 10 张图片");
          return [...added.values()].map(file => {
            const id = randomUUID();
            pickedImages.set(id, { project: p.project, path: file });
            return { id, name: path.basename(file) };
          });
        }
        if (op === "removeTaskImage") {
          if (pickedImages.get(p.id)?.project === p.project) pickedImages.delete(p.id);
          return true;
        }
        if (op === "start") {
          const { imageIds, desktopImage: _unused, desktopImages: _unusedList, ...input } = p;
          if (imageIds === undefined) return call(op, input);
          if (!Array.isArray(imageIds) || imageIds.length > 10 || new Set(imageIds).size !== imageIds.length)
            return rejectBeforeDispatch("图片附件清单无效");
          const files: string[] = [];
          for (const id of imageIds) {
            const image = pickedImages.get(id);
            if (!image || image.project !== input.project) return rejectBeforeDispatch("图片选择已失效，请重新选择");
            files.push(image.path);
          }
          const result = await call(op, { ...input, desktopImages: files });
          if (result?.job) imageIds.forEach(id => pickedImages.delete(id));
          return result;
        }
        if (allowed.has(op)) return call(op, payload);
        if (op === "projectCover") {
          // Only a registered workspace selected by the adapter can supply this file.
          // Keep full paths and unscaled images out of the sidebar IPC response.
          const file = await call("projectCover", { project: p.project });
          if (!file || !/\.(?:png|jpe?g)$/i.test(file)) return null;
          const thumb = await nativeImage.createThumbnailFromPath(file, { width: 112, height: 88 });
          return thumb.isEmpty() ? null : thumb.toDataURL();
        }
        if (op === "pdfBytes") {
          const url = new URL(p.url);
          const file = assets.get(url.hostname);
          if (
            url.protocol !== "studio-asset:" ||
            !file ||
            path.extname(file).toLowerCase() !== ".pdf"
          )
            throw new Error("未知 PDF 预览来源");
          return new Uint8Array(await fs.readFile(file));
        }
        if (op === "import") {
          const choice = await dialog.showOpenDialog(win, {
            title: "导入 Agent run 或 Launcher 项目",
            properties: ["openDirectory"],
          });
          if (choice.canceled) return null;
          return call("import", { path: choice.filePaths[0] });
        }
        if (op === "asset" || op === "text" || op === "reveal") {
          const result = await call("asset", p);
          const ext = path.extname(result.path).toLowerCase();
          if (op === "reveal") {
            shell.showItemInFolder(result.path);
            return true;
          }
          if (op === "text") return call("text", p);
          if (![".png", ".jpg", ".jpeg", ".pdf"].includes(ext))
            throw new Error("不支持的预览类型");
          if ((await fs.stat(result.path)).size > 80 * 1024 * 1024)
            throw new Error("文件超过 80 MB，请在文件夹中查看");
          if (assets.size > 500) assets.clear();
          const id = randomUUID();
          assets.set(id, result.path);
          return "studio-asset://" + id;
        }
        if (op === "openRoot") {
          const r = await call("openRoot", p);
          const error = await shell.openPath(r.path);
          if (error) throw new Error(error);
          return true;
        }
        if (op === "export") {
          if (typeof p.text !== "string" || p.text.length > 8 * 1024 * 1024)
            throw new Error("无效导出内容");
          const target = await dialog.showSaveDialog(win, {
            title: "导出脱敏记录",
            defaultPath: path.join(data, "export-" + Date.now() + ".txt"),
            filters: [{ name: "Text", extensions: ["txt"] }],
          });
          if (target.canceled || !target.filePath) return null;
          // Exclusive create protects existing models, evidence and configuration even after a mistaken selection.
          const sanitized = await call("redact", { text: p.text });
          await fs.writeFile(target.filePath, sanitized, {
            encoding: "utf8",
            flag: "wx",
          });
          await call("recordExport", { path: target.filePath });
          return target.filePath;
        }
        throw new Error("操作未开放");
      },
    );
    createWindow();
    if (smoke) return; // No tray or extra native surface in fixture mode.
    tray = new Tray(
      nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }),
    );
    tray.setToolTip("Competition Studio · 后台任务不随窗口关闭");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: "打开工作台",
          click: () => {
            win?.show();
            win?.focus();
          },
        },
        {
          label: "后台运行（隐藏窗口，任务继续）",
          click: () => {
            win?.hide();
          },
        },
        {
          label: "结束后台驻留（Agent 任务继续）",
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on("double-click", () => {
      win?.show();
      win?.focus();
    });
  });
}
