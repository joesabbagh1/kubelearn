import { create } from "zustand"

/** What the reader has finished. It is kept in this browser only and never sent anywhere. */
interface Progress {
  lessons: string[]
  cases: string[]
  finish: (what: "lessons" | "cases", id: string) => void
}

const KEY = "kubelearn-progress"

const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [])

function read(): Pick<Progress, "lessons" | "cases"> {
  try {
    const saved = typeof window === "undefined" ? null : JSON.parse(window.localStorage.getItem(KEY) ?? "null")
    return { lessons: ids(saved?.lessons), cases: ids(saved?.cases) }
  } catch {
    // storage can be blocked, or hold something else; the site works the same without it
    return { lessons: [], cases: [] }
  }
}

export const useProgress = create<Progress>((set, get) => ({
  ...read(),
  finish: (what, id) => {
    // another tab may have finished something since this one opened
    const saved = read()
    const merge = (key: "lessons" | "cases") => [...new Set([...saved[key], ...get()[key], ...(key === what ? [id] : [])])]
    const next = { lessons: merge("lessons"), cases: merge("cases") }
    set(next)
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      // it still counts for this visit
    }
  },
}))
