import { create } from "zustand"

/** What the reader has finished. It is kept in this browser only and never sent anywhere. */
interface Progress {
  lessons: string[]
  cases: string[]
  /** the learning path the reader set out on, which decides what comes after a lesson */
  path: string | null
  follow: (path: string) => void
  finish: (what: "lessons" | "cases", id: string) => void
}

const KEY = "kubelearn-progress"

const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [])

type Saved = Pick<Progress, "lessons" | "cases" | "path">

function read(): Saved {
  try {
    const saved = typeof window === "undefined" ? null : JSON.parse(window.localStorage.getItem(KEY) ?? "null")
    return { lessons: ids(saved?.lessons), cases: ids(saved?.cases), path: typeof saved?.path === "string" ? saved.path : null }
  } catch {
    // storage can be blocked, or hold something else; the site works the same without it
    return { lessons: [], cases: [], path: null }
  }
}

function write(saved: Saved) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    // it still counts for this visit
  }
}

export const useProgress = create<Progress>((set, get) => ({
  ...read(),
  follow: (path) => {
    set({ path })
    write({ ...read(), path })
  },
  finish: (what, id) => {
    // another tab may have finished something since this one opened
    const saved = read()
    const merge = (key: "lessons" | "cases") => [...new Set([...saved[key], ...get()[key], ...(key === what ? [id] : [])])]
    const next = { lessons: merge("lessons"), cases: merge("cases"), path: get().path }
    set(next)
    write(next)
  },
}))
