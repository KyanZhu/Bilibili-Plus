import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  net,
  safeStorage,
  shell,
  powerMonitor,
} from 'electron'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve, isAbsolute, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Store } from './store'
import { Queue, type Spec } from './queue'
import { MediaTools } from './media-tools'
import {
  action,
  defaults,
  localDay,
  provider,
  plan,
  defaultPlan,
  type Provider,
  type Account,
  type State,
  type Cache,
} from './types'
import { scan } from './cache'
import { Api, parseCookie } from './api'
import { error, read } from './files'
import { normalizeProvider } from './reports'
import { requestChat } from './chat'
import { listLibrary } from './library'
import { nextRun, tick } from './scheduler'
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
  const tools = new MediaTools(
    store,
    join(dir, 'tools'),
    app.isPackaged
      ? join(process.resourcesPath, 'tools', '7za.exe')
      : resolve(__dirname, '../node_modules/7zip-bin/win/x64/7za.exe'),
    changed,
    (url, init) => net.fetch(url, init),
  )
  const initial = defaults(root, join(root, 'converted'), join(app.getPath('downloads'), 'Bilibili Plus'))
  let config = store.config(initial)
  let notice = ''
  const isolated = app.commandLine.hasSwitch('bplus-test')
  if (isolated && !store.get('config'))
    config = defaults(join(dir, 'cache'), join(dir, 'converted'), join(dir, 'downloads'))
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
  let ai = provider.parse(JSON.parse(store.get('provider') || 'null') ?? { baseUrl: '', model: '' })
  let schedule = plan.parse(JSON.parse(store.get('plan') || 'null') ?? defaultPlan)
  function checkTarget(target: Provider) {
    if (!ai.baseUrl || !ai.model) throw Error('请先在设置中配置 AI 服务')
    if (ai.baseUrl !== target.baseUrl || ai.model !== target.model)
      throw Error('AI 服务已变更，请重新选择并生成报告')
  }
  function keyFor(target: Provider) {
    checkTarget(target)
    const secret = store.get('modelKey')
    if (!secret) return ''
    try {
      return safeStorage.decryptString(Buffer.from(secret, 'base64'))
    } catch {
      throw Error('API 密钥无法解密，请重新保存')
    }
  }
  const queue = new Queue(
    store,
    () => tools.requireDirectory(),
    () => (account.state === 'invalid' ? '' : cookie),
    changed,
    undefined,
    keyFor,
  )
  let previousDay = localDay()
  function checkSchedule() {
    const now = new Date()
    try {
      if (tick(store, queue, config, schedule, ai, now) || previousDay !== localDay(now)) changed()
      previousDay = localDay(now)
    } catch {
      notice = '定时更新未能加入队列，请检查输出目录和应用数据'
      changed()
    }
  }
  const state = (): State => ({
    tools: tools.status,
    config,
    provider: ai,
    hasKey: !!store.get('modelKey'),
    plan: schedule,
    nextRun: nextRun(store, schedule, new Date()),
    lastRun: store.get('lastSchedule') || '',
    groups: store.groups(),
    members: store.members(),
    jobs: queue.jobs
      .slice(0, 200)
      .concat(queue.jobs.slice(200).filter((j) => ['waiting', 'running'].includes(j.status))),
    account,
    notice,
  })
  let catalog: State['library']
  let modelTest: AbortController | undefined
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
      case 'toolDetect':
      case 'toolAuto':
        await tools.detect(a.type === 'toolAuto')
        break
      case 'toolPick': {
        const path = await pick(
          '选择包含 ffmpeg.exe 和 ffprobe.exe 的目录',
          tools.status.phase === 'ready' ? tools.status.dir : undefined,
        )
        if (path) await tools.choose(path)
        break
      }
      case 'toolInstall':
        await tools.install()
        break
      case 'toolCancel':
        tools.cancel()
        break
      case 'toolOpen': {
        if (
          tools.status.phase !== 'ready' ||
          !statSync(tools.status.dir, { throwIfNoEntry: false })?.isDirectory()
        )
          throw Error('工具目录不可用，请重新检测')
        const result = await shell.openPath(tools.status.dir)
        if (result) throw Error(result)
        break
      }
      case 'testModel': {
        checkTarget(a.target)
        if (modelTest) throw Error('接口测试仍在进行')
        modelTest = new AbortController()
        const start = Date.now()
        try {
          await requestChat({ target: ai, key: keyFor(ai), input: '只回复 OK', signal: modelTest.signal })
          return {
            ...state(),
            modelTest: {
              ok: true,
              message:
                '接口测试成功，模型已返回正文，用时 ' + ((Date.now() - start) / 1000).toFixed(1) + ' 秒',
            },
          }
        } catch (e) {
          return {
            ...state(),
            modelTest: { ok: false, message: modelTest.signal.aborted ? '已取消接口测试' : error(e) },
          }
        } finally {
          modelTest = undefined
        }
      }
      case 'cancelTest':
        modelTest?.abort()
        break
      case 'provider': {
        const target = normalizeProvider(a.value)
        const changedTarget = target.baseUrl !== ai.baseUrl || target.model !== ai.model
        let secret = target.baseUrl === ai.baseUrl ? store.get('modelKey') || '' : ''
        if (a.apiKey !== undefined) {
          if (a.apiKey && !safeStorage.isEncryptionAvailable()) throw Error('系统加密不可用，未保存密钥')
          if (a.apiKey && !/^[\x21-\x7e]+$/.test(a.apiKey)) throw Error('API 密钥格式不正确')
          secret = a.apiKey && target.baseUrl ? safeStorage.encryptString(a.apiKey).toString('base64') : ''
        }
        const updated = changedTarget ? { ...schedule, summarize: false } : schedule
        store.transaction(() => {
          store.set('provider', JSON.stringify(target))
          store.set('modelKey', secret)
          store.set('plan', JSON.stringify(updated))
        })
        if (schedule.summarize && !updated.summarize) notice = 'AI 服务已更改，请重新确认是否开启自动总结'
        else notice = 'AI 设置已保存'
        if (changedTarget || a.apiKey === '') queue.cancelScheduledReports()
        ai = target
        schedule = updated
        break
      }
      case 'plan': {
        const v = a.value
        if (v.enabled) {
          if (v.summarize) checkTarget(ai)
          if (v.group !== '*' && v.group !== '' && !store.groups().includes(v.group))
            throw Error('该分组已删除，请重新选择')
        }
        store.set('plan', JSON.stringify(v))
        if (!v.enabled || !v.summarize || v.group !== schedule.group || v.time !== schedule.time)
          queue.cancelScheduledReports()
        schedule = v
        notice = schedule.enabled ? '定时更新计划已保存' : '定时更新已关闭'
        checkSchedule()
        break
      }
      case 'library': {
        const root = config.downloads
        const library = await listLibrary(root)
        if (root !== config.downloads) throw Error('字幕目录已更改，请刷新列表')
        catalog = library
        return { ...state(), library }
      }
      case 'summarize': {
        checkTarget(a.target)
        const requested = new Map(a.selected.map((v) => [v.id, v.fingerprint]))
        const videos = catalog?.filter((v) => requested.get(v.id) === v.fingerprint)
        if (!videos?.length || videos.length !== a.selected.length) throw Error('请刷新后重新勾选字幕')
        const date = videos[0].day
        const range = videos.at(-1)!.day === date ? date : videos.at(-1)!.day + ' 至 ' + date
        const input =
          range + ' · ' + (videos.length === 1 ? videos[0].title : videos.length + ' 个视频合集')
        queue.submit({
          kind: 'summary',
          config,
          date,
          input,
          target: ai,
          selected: videos.map(({ id, fingerprint }) => ({ id, fingerprint })),
        })
        notice = 'AI 总结已加入任务中心'
        break
      }
      case 'videoSource':
        await shell.openExternal('https://www.bilibili.com/video/' + a.id)
        break
      case 'report': {
        const job = queue.jobs.find((j) => j.id === a.id)
        if (
          !job?.report ||
          job.kind !== 'summary' ||
          basename(job.report) !== job.report ||
          !job.report.endsWith('.md')
        )
          throw Error('没有可读取的报告')
        const preview = await read(join(job.dir, job.report))
        if (!preview) throw Error('未找到报告文件，请重新生成')
        return { ...state(), preview }
      }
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
          else catalog = undefined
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
      case 'create':
        store.create(a.value)
        break
      case 'remove':
        store.remove(a.value)
        if (schedule.group === a.value) {
          queue.cancelScheduledReports()
          schedule = { ...defaultPlan }
          store.set('plan', JSON.stringify(schedule))
          notice = '计划使用的分组已删除，定时更新已关闭'
        }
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
        if (a.kind === 'cache') await tools.requireDirectory()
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
        queue.enqueue(batch)
        break
      }
    }
    return state()
  })
  let closing = false
  win.on('close', (e) => {
    if (closing || (!queue.busy && !tools.installing)) return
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
      tools.cancel()
      for (const j of queue.jobs) if (j.status === 'waiting' || j.status === 'running') queue.cancel(j.id)
      const poll = setInterval(() => {
        if (!queue.busy && !tools.installing) {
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
  const timer = setInterval(checkSchedule, 15000)
  powerMonitor.on('resume', checkSchedule)
  app.on('will-quit', () => {
    clearInterval(timer)
    if (update) clearTimeout(update)
    powerMonitor.removeListener('resume', checkSchedule)
    store.sql.close()
  })
  if (cookie) void check().finally(checkSchedule)
  else checkSchedule()
  win.once('ready-to-show', () => win.show())
  await win.loadFile(home)
}
