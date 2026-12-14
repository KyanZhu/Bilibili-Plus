import { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage, shell } from 'electron'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join, dirname, resolve, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Store } from './store'
import { Queue, type Spec } from './queue'
import { action, defaults, localDay, type Account, type State, type Cache } from './types'
import { scan } from './cache'
import { Api, parseCookie } from './api'
import { error } from './files'
app.setName('Bilibili Plus')
if (!app.requestSingleInstanceLock()) app.quit()
else
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox('无法启动 Bilibili Plus', error(e))
      app.quit()
    })
async function start() {
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  const store = new Store(join(dir, 'bilibili-plus.sqlite'))
  const root = join(app.getPath('videos'), 'bilibili')
  const bin = app.isPackaged ? join(process.resourcesPath, 'bin') : resolve(__dirname, '../resources/bin')
  const initial = defaults(root, join(root, 'converted'), join(app.getPath('downloads'), 'Bilibili Plus'))
  let config = store.config(initial)
  let notice = ''
  const isolated = app.commandLine.hasSwitch('bplus-test')
  if (isolated && !store.get('config'))
    config = defaults(join(dir, 'cache'), join(dir, 'converted'), join(dir, 'downloads'))
  if (!isolated && !store.get('imported')) {
    const base = app.isPackaged ? dirname(process.execPath) : app.getAppPath()
    const parents = app.isPackaged ? [base, resolve(base, '../..')] : [base]
    try {
      for (const p of parents)
        if (store.migrate(join(p, 'bilibili-subtitle-downloader'))) {
          notice = '已从旧版导入订阅和分组，原文件已保留'
          break
        }
    } catch {
      notice = '旧版订阅导入失败，请在设置中重新选择旧项目目录'
    }
  }
  let cookie = '',
    account: Account = { state: 'empty' },
    generation = 0
  if (store.get('secret')) {
    try {
      cookie = safeStorage.decryptString(Buffer.from(store.get('secret')!, 'base64'))
    } catch {
      account = { state: 'invalid' }
      notice = '登录凭据无法解密，请重新导入'
    }
  }
  const win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 970,
    minHeight: 685,
    backgroundColor: '#f6f7fa',
    icon: join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: !app.isPackaged || isolated,
    },
  })
  win.removeMenu()
  const home = join(__dirname, 'ui', 'index.html')
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  const queue = new Queue(store, bin, () => (account.state === 'invalid' ? '' : cookie), changed)
  const state = (): State => ({
    config,
    groups: store.groups(),
    members: store.members(),
    jobs: queue.jobs
      .slice(0, 200)
      .concat(queue.jobs.slice(200).filter((j) => ['waiting', 'running'].includes(j.status))),
    account,
    notice,
  })
  let update: NodeJS.Timeout | undefined
  function changed() {
    if (!update)
      update = setTimeout(() => {
        update = undefined
        if (!win.isDestroyed()) win.webContents.send('update', state())
      }, 70)
  }
  async function check(candidate?: string) {
    const seq = ++generation
    const previous = account
    const value = candidate || cookie
    if (!value) {
      account = { state: 'empty' }
      changed()
      return
    }
    account = { state: 'checking' }
    changed()
    try {
      const nav = await new Api(value, new AbortController().signal).nav()
      if (seq !== generation) return
      if (!nav.isLogin) {
        if (candidate) throw Error('Cookie 无效，未更改原登录状态')
        account = { state: 'invalid' }
        return
      }
      if (candidate) {
        if (!safeStorage.isEncryptionAvailable()) throw Error('系统加密不可用，未保存 Cookie')
        store.set('secret', safeStorage.encryptString(value).toString('base64'))
        cookie = value
      }
      account = { state: 'valid', name: nav.uname || '已登录' }
    } catch (e) {
      if (seq !== generation) return
      if (candidate) {
        account = previous
        throw e
      }
      account = { state: 'offline' }
    } finally {
      changed()
    }
  }
  const pick = async (title: string, defaultPath?: string) => {
    const result = await dialog.showOpenDialog(win, {
      title,
      properties: ['openDirectory', 'createDirectory'],
      defaultPath,
    })
    return result.filePaths[0]
  }
  let scanned: Cache[] = []
  ipcMain.handle('desktop', async (event, raw) => {
    if (event.sender !== win.webContents || event.senderFrame?.url !== pathToFileURL(home).href)
      throw Error('无效页面')
    const a = action.parse(raw)
    if (a.type !== 'state') notice = ''
    switch (a.type) {
      case 'scan': {
        const { root, out } = config
        if (!existsSync(root)) {
          scanned = []
          return { ...state(), rows: [], notice: '缓存目录不存在，请选择本机缓存文件夹' }
        }
        const rows = await scan(root, out)
        if (root === config.root && out === config.out) scanned = rows
        return { ...state(), rows }
      }
      case 'openFolder': {
        const path = config[a.key]
        if (!isAbsolute(path)) throw Error('请先选择有效目录')
        if (!existsSync(path)) {
          if (a.key === 'root') throw Error('缓存目录不存在，请先浏览并选择缓存目录')
          mkdirSync(path, { recursive: true })
        }
        if (!statSync(path).isDirectory()) throw Error('请选择文件夹')
        const result = await shell.openPath(path)
        if (result) throw Error(result)
        break
      }
      case 'path': {
        const path = a.drop || (await pick('选择目录', config[a.key]))
        if (path) {
          if (!isAbsolute(path) || !statSync(path).isDirectory()) throw Error('请选择文件夹')
          if (a.key !== 'downloads') scanned = []
          config = { ...config, [a.key]: path }
          store.set('config', JSON.stringify(config))
        }
        break
      }
      case 'configure': {
        config = { ...a.config, root: config.root, out: config.out, downloads: config.downloads }
        store.set('config', JSON.stringify(config))
        break
      }
      case 'migrate': {
        const path = await pick('选择旧版 bilibili-subtitle-downloader 目录')
        if (path) {
          if (!store.migrate(path)) throw Error('未找到旧版订阅文件')
          notice = '已导入订阅和分组，原文件已保留'
        }
        break
      }
      case 'create':
        store.create(a.value)
        break
      case 'remove':
        store.remove(a.value)
        break
      case 'unsubscribe':
        store.unsubscribe(a.value)
        break
      case 'check':
        await check()
        break
      case 'import':
        await check(parseCookie(clipboard.readText()))
        break
      case 'logout':
        generation++
        store.set('secret', '')
        cookie = ''
        account = { state: 'empty' }
        break
      case 'cancel':
        queue.cancel(a.id)
        break
      case 'retry':
        queue.retry(a.id)
        break
      case 'open': {
        const job = queue.jobs.find((j) => j.id === a.id)
        if (!job?.dir || !existsSync(job.dir) || !statSync(job.dir).isDirectory())
          throw Error('尚未生成输出目录')
        const result = await shell.openPath(job.dir)
        if (result) throw Error(result)
        break
      }
      case 'start': {
        const date = localDay()
        const members = store.members()
        const inputs = [...new Set(a.items.map((v) => v.trim()).filter(Boolean))]
        if (!inputs.length) throw Error('请先选择内容')
        const unique = new Set<string>()
        const batch: Spec[] = []
        for (const input of inputs) {
          const cache =
            a.kind === 'cache'
              ? scanned.find((r) => r.folder === input && !r.issue && !r.exists)
              : undefined
          if (a.kind === 'cache' && !cache) throw Error('缓存列表已变化，请刷新')
          const member = a.kind === 'sub' ? members.find((m) => m.mid === input) : undefined
          if (a.kind === 'sub' && !member) throw Error('订阅已变化，请重新选择')
          const key = a.kind === 'video' ? input.match(/BV[a-zA-Z0-9]{10}/)?.[0] || input : input
          if (unique.has(key)) continue
          unique.add(key)
          batch.push({
            kind: a.kind,
            config,
            date,
            input: key,
            member,
            cache,
            linked: !!a.linked,
            group: a.group,
          })
        }
        store.transaction(() => batch.forEach((item) => queue.submit(item)))
        break
      }
    }
    return state()
  })
  let closing = false
  win.on('close', (e) => {
    if (closing || !queue.busy) return
    e.preventDefault()
    const result = dialog.showMessageBoxSync(win, {
      title: '任务尚未完成',
      type: 'question',
      message: '仍有任务运行，确定取消任务并退出吗？',
      buttons: ['继续运行', '取消任务并退出'],
      defaultId: 0,
      cancelId: 0,
    })
    if (result === 1) {
      for (const j of queue.jobs) if (j.status === 'waiting' || j.status === 'running') queue.cancel(j.id)
      const poll = setInterval(() => {
        if (!queue.busy) {
          clearInterval(poll)
          closing = true
          win.close()
        }
      }, 100)
    }
  })
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => store.sql.close())
  if (cookie) void check()
  win.once('ready-to-show', () => win.show())
  await win.loadFile(home)
}
