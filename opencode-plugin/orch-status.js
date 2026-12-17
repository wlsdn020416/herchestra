import fs from "node:fs"

const APP = "opencode"
const OSC_OPEN = "\x1b]7501;"
const OSC_CLOSE = "\x1b\\"

function encodeText(value) {
  if (value === undefined || value === null) return ""
  const text = String(value).replace(/\s+/g, " ").trim().slice(0, 240)
  return text ? Buffer.from(text, "utf8").toString("base64") : ""
}

export function buildOsc({ state, kind, title, msg }) {
  const fields = [`state=${state}`]
  if (kind) fields.push(`kind=${kind}`)
  fields.push(`app=${APP}`)
  const encodedTitle = encodeText(title)
  if (encodedTitle) fields.push(`title=${encodedTitle}`)
  const encodedMsg = encodeText(msg)
  if (encodedMsg) fields.push(`msg=${encodedMsg}`)
  return `${OSC_OPEN}${fields.join(":")}${OSC_CLOSE}`
}

let tty = undefined

function writeTerminal(sequence) {
  if (process.stdout.isTTY) {
    try {
      fs.writeSync(1, sequence)
      return true
    } catch {}
  }
  if (tty === undefined) {
    try {
      const target = process.platform === "win32" ? "\\\\.\\CONOUT$" : "/dev/tty"
      tty = fs.openSync(target, "w")
    } catch {
      tty = null
    }
  }
  if (tty) {
    try {
      fs.writeSync(tty, sequence)
      return true
    } catch {}
  }
  return false
}

function errorName(error) {
  return error?.name || error?.data?.name || ""
}

function errorMessage(error) {
  if (!error) return "OpenCode error"
  if (typeof error === "string") return error
  return error.data?.message || error.message || error.name || "OpenCode error"
}

function isAbort(error) {
  const name = errorName(error)
  return name === "MessageAbortedError" || name === "AbortError"
}

export default async function orchStatus() {
  if (!process.env.HC_TERMINAL_ID) return {}

  const sessions = new Map()
  const permissions = new Map()
  let lastPayload = null
  let cleared = false

  const getSession = (sessionID) => {
    const id = sessionID || "root"
    let session = sessions.get(id)
    if (!session) {
      session = { state: "idle", worked: false, msg: "" }
      sessions.set(id, session)
    }
    return session
  }

  const setSession = (sessionID, state, msg = "") => {
    const session = getSession(sessionID)
    if (state === "working") session.worked = true
    session.state = state
    session.msg = msg || ""
  }

  const settle = (sessionID) => {
    const session = getSession(sessionID)
    if (session.state === "error") return
    if (session.worked) {
      session.state = "done"
      session.msg = ""
    } else {
      session.state = "idle"
      session.msg = ""
    }
  }

  const aggregate = () => {
    if (permissions.size > 0) {
      const first = permissions.values().next().value || {}
      return { state: "blocked", kind: "permission", title: first.title || "Permission required" }
    }
    const values = [...sessions.values()]
    const working = values.find((session) => session.state === "working")
    if (working) return { state: "working", msg: working.msg }
    const failed = values.find((session) => session.state === "error")
    if (failed) return { state: "error", msg: failed.msg || "OpenCode error" }
    if (values.some((session) => session.state === "done")) return { state: "done" }
    return { state: "idle" }
  }

  const emit = (force = false) => {
    if (cleared) return
    const payload = aggregate()
    const key = [payload.state, payload.kind || "", payload.title || "", payload.msg || ""].join("|")
    if (!force && key === lastPayload) return
    lastPayload = key
    writeTerminal(buildOsc(payload))
  }

  const handle = (event) => {
    if (!event || typeof event.type !== "string") return
    const p = event.properties || event.data || {}
    const info = p.info || p.message || p.part || p.permission || {}
    const sessionID = p.sessionID || p.info?.sessionID || p.message?.sessionID || p.part?.sessionID || p.permission?.sessionID

    switch (event.type) {
      case "session.status": {
        const status = p.status || {}
        if (status.type === "busy") setSession(sessionID, "working")
        else if (status.type === "retry") setSession(sessionID, "working", status.message || "retrying")
        else if (status.type === "idle") settle(sessionID)
        emit()
        return
      }
      case "session.idle": {
        settle(sessionID)
        emit()
        return
      }
      case "session.error": {
        if (isAbort(p.error)) {
          settle(sessionID)
        } else {
          setSession(sessionID, "error", errorMessage(p.error))
        }
        emit()
        return
      }
      case "session.deleted": {
        const id = info.id || sessionID
        if (id) sessions.delete(id)
        emit()
        return
      }
      case "message.updated": {
        if (info.role === "assistant" && info.error) {
          const id = info.sessionID || sessionID
          if (isAbort(info.error)) settle(id)
          else setSession(id, "error", errorMessage(info.error))
          emit()
        }
        return
      }
      case "permission.asked":
      case "permission.updated": {
        const permission = p.permission && typeof p.permission === "object" ? p.permission : p
        const id = permission.id || p.id || sessionID || "permission"
        const title = permission.title || permission.message || permission.action || "Permission required"
        permissions.set(id, { sessionID: permission.sessionID || sessionID, title })
        emit()
        return
      }
      case "permission.replied": {
        const id = p.requestID || p.permissionID || p.id
        let released = null
        if (id && permissions.has(id)) {
          released = permissions.get(id)
          permissions.delete(id)
        } else if (sessionID) {
          for (const [key, value] of permissions) {
            if (value.sessionID === sessionID) {
              released = value
              permissions.delete(key)
              break
            }
          }
        } else if (id) {
          released = { sessionID }
        }
        const resumeSession = released?.sessionID || sessionID
        if (resumeSession) setSession(resumeSession, "working")
        emit()
        return
      }
      case "permission.ask": {
        const permission = p.permission || p
        const id = permission.id || p.id || sessionID || "permission"
        permissions.set(id, { sessionID: permission.sessionID || sessionID, title: permission.title || "Permission required" })
        emit()
        return
      }
      case "server.instance.disposed": {
        clear()
        return
      }
      default:
        return
    }
  }

  const clear = () => {
    if (cleared) return
    cleared = true
    writeTerminal(buildOsc({ state: "clear" }))
  }

  emit(true)

  return {
    event: async ({ event }) => {
      try {
        handle(event)
      } catch {}
    },
    "permission.ask": async (input, output) => {
      try {
        if (!input || output?.status === "deny") return
        const id = input.id || input.sessionID || "permission"
        permissions.set(id, { sessionID: input.sessionID, title: input.title || input.message || "Permission required" })
        emit()
      } catch {}
    },
    dispose: async () => {
      clear()
    },
  }
}
